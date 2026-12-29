import type { AiBinding } from './types';

export interface MemoryRecord {
  id: string;
  content: string;
  category: string;
  created_at: number;
}

function str(value: SqlStorageValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') return String(value);
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return new TextDecoder().decode(value);
  return String(value);
}

function num(value: SqlStorageValue): number {
  if (typeof value === 'number') return value;
  const parsed = Number(str(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

export { str, num };

const EMBED_MODEL = '@cf/baai/bge-base-en-v1.5';
const VECTORIZE_TOP_K = 5;

function charGrams(text: string): Map<string, number> {
  const grams = new Map<string, number>();
  let previous = '';
  for (const ch of text.toLowerCase()) {
    if (previous !== '') {
      const gram = previous + ch;
      grams.set(gram, (grams.get(gram) ?? 0) + 1);
    }
    previous = ch;
  }
  return grams;
}

function diceCoefficient(a: string, b: string): number {
  const normA = a.trim().toLowerCase();
  const normB = b.trim().toLowerCase();
  if (normA === normB) return 1;
  if (normA.length === 0 || normB.length === 0) return 0;
  const gramsA = charGrams(normA);
  const gramsB = charGrams(normB);
  let overlap = 0;
  for (const [gram, count] of gramsA) {
    overlap += Math.min(count, gramsB.get(gram) ?? 0);
  }
  const total = [...gramsA.values()].reduce((sum, count) => sum + count, 0)
    + [...gramsB.values()].reduce((sum, count) => sum + count, 0);
  if (total === 0) return normA.includes(normB) || normB.includes(normA) ? 0.5 : 0;
  return (2 * overlap) / total;
}

export class MemoryManager {
  private readonly storage: DurableObjectStorage;
  private readonly vectorize?: VectorizeIndex;
  private readonly ai?: AiBinding;

  constructor(storage: DurableObjectStorage, vectorize?: VectorizeIndex, ai?: AiBinding) {
    this.storage = storage;
    this.vectorize = vectorize;
    this.ai = ai;
    this.init();
  }

  private init(): void {
    this.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        category TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    );
    for (const ddl of [
      `ALTER TABLE memories ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1`,
      `ALTER TABLE memories ADD COLUMN superseded_by TEXT`,
    ]) {
      try {
        this.storage.sql.exec(ddl);
      } catch {
        // coloana exista deja pe instantele vechi
      }
    }
    let ftsReady = false;
    try {
      this.storage.sql.exec(`SELECT id FROM memories_fts LIMIT 0`);
      ftsReady = true;
    } catch {
      // schema inițială (doar content, category) — reconstruim și reindexăm
    }
    if (!ftsReady) {
      this.storage.sql.exec(`DROP TABLE IF EXISTS memories_fts`);
      this.storage.sql.exec(
        `CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts
         USING fts5(content, category, id UNINDEXED, created_at UNINDEXED)`,
      );
      for (const row of this.storage.sql
        .exec(`SELECT id, content, category, created_at FROM memories`)
        .toArray()) {
        this.storage.sql.exec(
          `INSERT INTO memories_fts (content, category, id, created_at) VALUES (?, ?, ?, ?)`,
          str(row.content), str(row.category), str(row.id), num(row.created_at),
        );
      }
    }
  }

  async storeMemory(content: string, category: string): Promise<MemoryRecord> {
    const record: MemoryRecord = {
      id: crypto.randomUUID(),
      content,
      category,
      created_at: Date.now(),
    };
    this.storage.sql.exec(
      `INSERT INTO memories (id, content, category, created_at, is_active) VALUES (?, ?, ?, ?, 1)`,
      record.id, record.content, record.category, record.created_at,
    );
    this.storage.sql.exec(
      `INSERT INTO memories_fts (content, category, id, created_at) VALUES (?, ?, ?, ?)`,
      record.content, record.category, record.id, record.created_at,
    );
    await this.vectorizedInsert(record);
    this.supersedeSimilar(record);
    return record;
  }

  supersedeSimilar(record: MemoryRecord, threshold = 0.85): string[] {
    if (record.category === 'fact' || record.category === 'system') return [];
    const candidates = this.storage.sql
      .exec(
        `SELECT id, content FROM memories
         WHERE category = ? AND is_active = 1 AND id != ?
         ORDER BY created_at DESC LIMIT 50`,
        record.category, record.id,
      )
      .toArray();
    const superseded: string[] = [];
    for (const row of candidates) {
      const id = str(row.id);
      if (diceCoefficient(record.content, str(row.content)) >= threshold) {
        this.storage.sql.exec(
          `UPDATE memories SET is_active = 0, superseded_by = ? WHERE id = ?`,
          record.id, id,
        );
        superseded.push(id);
      }
    }
    return superseded;
  }

  async listMemories(limit = 50): Promise<MemoryRecord[]> {
    const capped = Math.min(200, Math.max(1, Math.floor(limit)));
    return this.storage.sql
      .exec(`SELECT id, content, category, created_at FROM memories WHERE is_active = 1 ORDER BY created_at DESC LIMIT ?`, capped)
      .toArray()
      .map(row => this.recordFromRow(row));
  }

  async forgetMemory(id: string): Promise<boolean> {
    this.storage.sql.exec(`UPDATE memories SET is_active = 0 WHERE id = ?`, id);
    return true;
  }

  async recallMemories(query: string, topK = VECTORIZE_TOP_K): Promise<MemoryRecord[]> {
    const vectorized = await this.vectorizedRecall(query, topK);
    if (vectorized && vectorized.length > 0) return vectorized;
    return this.ftsRecall(query, topK);
  }

  async countMemories(): Promise<number> {
    const row = this.storage.sql.exec(`SELECT COUNT(*) AS n FROM memories WHERE is_active = 1`).one();
    return num(row.n);
  }

  async clearAll(): Promise<void> {
    this.storage.sql.exec(`DELETE FROM memories_fts`);
    this.storage.sql.exec(`DELETE FROM memories`);
  }

  async deleteSince(timestamp: number): Promise<void> {
    try {
      this.storage.sql.exec(`DELETE FROM memories_fts WHERE created_at >= ?`, timestamp);
    } catch {
      // FTS5 may refuse column-filtered deletes; recall paths filter by active ids anyway
    }
    this.storage.sql.exec(`DELETE FROM memories WHERE created_at >= ?`, timestamp);
  }

  private async embedText(text: string): Promise<number[] | null> {
    if (!this.ai) return null;
    try {
      const result = await this.ai.run(EMBED_MODEL, { text: [text] });
      const data = result.data;
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const vector = data[0] as unknown;
        if (Array.isArray(vector)) return vector as number[];
      }
      return null;
    } catch {
      return null;
    }
  }

  private async vectorizedInsert(record: MemoryRecord): Promise<void> {
    if (!this.vectorize || !this.ai) return;
    try {
      const embedding = await this.embedText(record.content);
      if (!embedding) return;
      await this.vectorize.insert([
        {
          id: record.id,
          values: embedding,
          metadata: {
            content: record.content,
            category: record.category,
            created_at: record.created_at,
          },
        },
      ]);
    } catch {
      // indexul local nu este disponibil — SQLite/FTS rămâne sursa de adevăr
    }
  }

  private async vectorizedRecall(query: string, topK: number): Promise<MemoryRecord[] | null> {
    if (!this.vectorize || !this.ai) return null;
    try {
      const embedding = await this.embedText(query);
      if (!embedding) return null;
      const matches = await this.vectorize.query(embedding, { topK, returnMetadata: 'all' });
      if (matches.matches.length === 0) return [];
      const rows = this.rowsByIds(matches.matches.map(match => match.id));
      const active = this.activeIds();
      const results: MemoryRecord[] = [];
      for (const match of matches.matches) {
        if (!active.has(match.id)) continue;
        const row = rows.get(match.id);
        if (row) {
          results.push({ id: str(row.id), content: str(row.content), category: str(row.category), created_at: num(row.created_at) });
        } else if (match.metadata && typeof match.metadata.content === 'string') {
          results.push({
            id: match.id,
            content: match.metadata.content,
            category: typeof match.metadata.category === 'string' ? match.metadata.category : 'fact',
            created_at: typeof match.metadata.created_at === 'number' ? match.metadata.created_at : 0,
          });
        }
      }
      return results;
    } catch {
      return null;
    }
  }

  private rowsByIds(ids: string[]): Map<string, Record<string, SqlStorageValue>> {
    const map = new Map<string, Record<string, SqlStorageValue>>();
    if (ids.length === 0) return map;
    const found = this.storage.sql
      .exec(
        `SELECT id, content, category, created_at FROM memories WHERE is_active = 1 AND id IN (${ids.map(() => '?').join(',')})`,
        ...ids,
      )
      .toArray();
    for (const row of found) map.set(str(row.id), row);
    return map;
  }

  private ftsRecall(query: string, topK: number): MemoryRecord[] {
    const words = (query.match(/[\p{L}\p{N}_-]+/gu) ?? [])
      .map(word => word.replace(/"/g, '""'))
      .filter(word => word.length > 0);
    if (words.length === 0) return [];
    const ftsQuery = words.map(word => `"${word}"`).join(' ');
    try {
      const rows = this.storage.sql
        .exec(
          `SELECT id, content, category, created_at
           FROM memories_fts
           WHERE memories_fts MATCH ?
           ORDER BY bm25(memories_fts)
           LIMIT ?`,
          ftsQuery, topK * 3 + 5,
        )
        .toArray();
      const active = this.activeIds();
      const results: MemoryRecord[] = [];
      for (const row of rows) {
        if (results.length >= topK) break;
        if (active.has(str(row.id))) results.push(this.recordFromRow(row));
      }
      if (results.length > 0) return results;
    } catch {
      // Fallback on any SQLite FTS parse/syntax issue
    }
    return this.similarityFallback(query, topK);
  }

  private activeIds(): Set<string> {
    const ids = new Set<string>();
    for (const row of this.storage.sql.exec(`SELECT id FROM memories WHERE is_active = 1`).toArray()) {
      ids.add(str(row.id));
    }
    return ids;
  }

  private recordFromRow(row: Record<string, SqlStorageValue>): MemoryRecord {
    return {
      id: str(row.id),
      content: str(row.content),
      category: str(row.category),
      created_at: num(row.created_at),
    };
  }

  private similarityFallback(query: string, topK: number): MemoryRecord[] {
    const all = this.storage.sql
      .exec(`SELECT id, content, category, created_at FROM memories WHERE is_active = 1 ORDER BY created_at DESC LIMIT 200`)
      .toArray()
      .map(row => this.recordFromRow(row));
    return all
      .map(record => ({ record, score: diceCoefficient(query, record.content) }))
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .map(entry => entry.record);
  }
}
