import { num, str } from './memory';

export interface LearnedHeuristic {
  id: string;
  trigger: string;
  lesson: string;
  createdAt: number;
}

export interface EvolutionMetrics {
  heuristicCount: number;
  lastTunedAt: number | null;
  directivesLength: number;
}

const FALLBACK_LESSON_PREFIX = 'Avoid repeating the previous failure';

export class EvolutionManager {
  private readonly sql: SqlStorage;

  constructor(storage: { sql: SqlStorage }) {
    this.sql = storage.sql;
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS heuristics (
        id TEXT PRIMARY KEY,
        trigger TEXT NOT NULL,
        lesson TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS directives (
        key TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    );
  }

  recordPostMortem(trigger: string, lesson?: string): LearnedHeuristic {
    const record: LearnedHeuristic = {
      id: crypto.randomUUID(),
      trigger: trigger.slice(0, 500),
      lesson: (lesson && lesson.trim() !== '' ? lesson : `${FALLBACK_LESSON_PREFIX}: ${trigger}`).slice(0, 1000),
      createdAt: Date.now(),
    };
    this.sql.exec(
      `INSERT INTO heuristics (id, trigger, lesson, created_at) VALUES (?, ?, ?, ?)`,
      record.id, record.trigger, record.lesson, record.createdAt,
    );
    return record;
  }

  listHeuristics(limit = 20): LearnedHeuristic[] {
    const capped = Math.min(100, Math.max(1, Math.floor(limit)));
    return this.sql
      .exec(`SELECT * FROM heuristics ORDER BY created_at DESC LIMIT ?`, capped)
      .toArray()
      .map(row => ({
        id: str(row.id),
        trigger: str(row.trigger),
        lesson: str(row.lesson),
        createdAt: num(row.created_at),
      }));
  }

  getDirectives(): string {
    const rows = this.sql.exec(`SELECT content FROM directives WHERE key = 'current'`).toArray();
    if (rows.length === 0) return '';
    return str(rows[0].content);
  }

  async runSelfTuning(distill: (lessons: string[]) => Promise<string>): Promise<string> {
    const recent = this.listHeuristics(10).map(entry => entry.lesson);
    if (recent.length === 0) return '';
    const directives = (await distill(recent)).trim().slice(0, 2000);
    if (directives === '') return '';
    this.sql.exec(
      `INSERT OR REPLACE INTO directives (key, content, updated_at) VALUES ('current', ?, ?)`,
      directives, Date.now(),
    );
    return directives;
  }

  getMetrics(): EvolutionMetrics {
    const countRow = this.sql.exec(`SELECT COUNT(*) AS n FROM heuristics`).one();
    const dirRows = this.sql.exec(`SELECT content, updated_at FROM directives WHERE key = 'current'`).toArray();
    return {
      heuristicCount: num(countRow.n),
      lastTunedAt: dirRows.length > 0 ? num(dirRows[0].updated_at) : null,
      directivesLength: dirRows.length > 0 ? str(dirRows[0].content).length : 0,
    };
  }
}
