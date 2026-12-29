import { num, str } from './memory';

export type PatchStatus = 'proposed' | 'approved' | 'published' | 'rejected';

export interface PatchFile {
  path: string;
  newContent: string;
}

export interface CodePatch {
  id: string;
  title: string;
  reason: string;
  filesJson: string;
  status: PatchStatus;
  origin: string;
  createdAt: number;
  resolvedAt: number | null;
}

export interface PatchWithFiles extends CodePatch {
  files: PatchFile[];
}

const MAX_FILES_PER_PATCH = 5;
const MAX_FILE_CHARS = 12000;

export function isValidPatchPath(path: string): boolean {
  return path.startsWith('src/') && path.endsWith('.ts') && !path.includes('..');
}

export function validatePatchFiles(files: unknown): { ok: boolean; reason: string; files: PatchFile[] } {
  if (!Array.isArray(files) || files.length === 0) {
    return { ok: false, reason: 'files must be a non-empty array', files: [] };
  }
  if (files.length > MAX_FILES_PER_PATCH) {
    return { ok: false, reason: `at most ${MAX_FILES_PER_PATCH} files per patch`, files: [] };
  }
  const clean: PatchFile[] = [];
  for (const entry of files) {
    if (typeof entry !== 'object' || entry === null) {
      return { ok: false, reason: 'each file must be an object', files: [] };
    }
    const item = entry as Record<string, unknown>;
    const path = typeof item.path === 'string' ? item.path.trim() : '';
    const newContent = typeof item.newContent === 'string' ? item.newContent : '';
    if (!isValidPatchPath(path)) {
      return { ok: false, reason: `invalid path "${path}": only src/*.ts files, no ".."`, files: [] };
    }
    if (newContent.trim() === '') {
      return { ok: false, reason: `empty content for "${path}"`, files: [] };
    }
    if (newContent.length > MAX_FILE_CHARS) {
      return { ok: false, reason: `"${path}" exceeds ${MAX_FILE_CHARS} chars`, files: [] };
    }
    clean.push({ path, newContent });
  }
  return { ok: true, reason: '', files: clean };
}

export function branchNameFor(patchId: string): string {
  return `agent-patch-${patchId.slice(0, 8)}`;
}

export function prBodyFor(patch: PatchWithFiles): string {
  const files = patch.files.map(file => `- \`${file.path}\``).join('\n');
  return `Proposed by Edge Agent self-review (${patch.origin}).\n\n**Reason:** ${patch.reason}\n\n**Files:**\n${files}\n\nCI must pass before merge.`;
}

export class PatchManager {
  private readonly sql: SqlStorage;

  constructor(storage: { sql: SqlStorage }) {
    this.sql = storage.sql;
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS patches (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        reason TEXT NOT NULL,
        files_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'proposed',
        origin TEXT NOT NULL DEFAULT 'chat',
        created_at INTEGER NOT NULL,
        resolved_at INTEGER
      )`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS agent_meta (
        key TEXT PRIMARY KEY,
        val TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    );
  }

  propose(title: string, reason: string, files: PatchFile[], origin = 'chat'): CodePatch {
    const record: CodePatch = {
      id: crypto.randomUUID(),
      title: title.trim().slice(0, 200) || 'Untitled patch',
      reason: reason.trim().slice(0, 1000),
      filesJson: JSON.stringify(files),
      status: 'proposed',
      origin,
      createdAt: Date.now(),
      resolvedAt: null,
    };
    this.sql.exec(
      `INSERT INTO patches (id, title, reason, files_json, status, origin, created_at, resolved_at)
       VALUES (?, ?, ?, ?, 'proposed', ?, ?, NULL)`,
      record.id, record.title, record.reason, record.filesJson, record.origin, record.createdAt,
    );
    return record;
  }

  get(id: string): PatchWithFiles | null {
    const rows = this.sql.exec(`SELECT * FROM patches WHERE id = ?`, id).toArray();
    if (rows.length === 0) return null;
    return this.rowToPatch(rows[0]);
  }

  list(status?: PatchStatus): PatchWithFiles[] {
    const rows = status
      ? this.sql.exec(`SELECT * FROM patches WHERE status = ? ORDER BY created_at DESC`, status).toArray()
      : this.sql.exec(`SELECT * FROM patches ORDER BY created_at DESC`).toArray();
    return rows.map(row => this.rowToPatch(row));
  }

  setStatus(id: string, status: PatchStatus): PatchWithFiles | null {
    const from = status === 'published' ? 'approved' : 'proposed';
    this.sql.exec(
      `UPDATE patches SET status = ?, resolved_at = ? WHERE id = ? AND status = ?`,
      status, Date.now(), id, from,
    );
    return this.get(id);
  }

  getMeta(key: string): string | null {
    const rows = this.sql.exec(`SELECT val FROM agent_meta WHERE key = ?`, key).toArray();
    return rows.length > 0 ? str(rows[0].val) : null;
  }

  setMeta(key: string, val: string): void {
    this.sql.exec(
      `INSERT OR REPLACE INTO agent_meta (key, val, updated_at) VALUES (?, ?, ?)`,
      key, val, Date.now(),
    );
  }

  private rowToPatch(row: Record<string, SqlStorageValue>): PatchWithFiles {
    let files: PatchFile[] = [];
    try {
      const parsed = JSON.parse(str(row.files_json)) as PatchFile[];
      if (Array.isArray(parsed)) files = parsed;
    } catch {
      files = [];
    }
    const status = str(row.status);
    return {
      id: str(row.id),
      title: str(row.title),
      reason: str(row.reason),
      filesJson: str(row.files_json),
      status: status === 'approved' || status === 'published' || status === 'rejected' ? status : 'proposed',
      origin: str(row.origin) || 'chat',
      createdAt: num(row.created_at),
      resolvedAt: row.resolved_at === null || row.resolved_at === undefined ? null : num(row.resolved_at),
      files,
    };
  }
}

export interface GitHubFile {
  path: string;
  content: string;
}

function githubHeaders(token: string): Record<string, string> {
  return {
    'authorization': `Bearer ${token}`,
    'accept': 'application/vnd.github+json',
    'content-type': 'application/json',
    'user-agent': 'Edge Agent-Agent/2.0',
  };
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function fetchSourceFile(token: string, repo: string, path: string, ref = 'main'): Promise<string> {
  const res = await fetch(
    `https://api.github.com/repos/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`,
    { headers: githubHeaders(token) },
  );
  if (!res.ok) throw new Error(`GitHub contents API: HTTP ${res.status}`);
  const data = (await res.json()) as { content?: string; encoding?: string };
  if (typeof data.content !== 'string') throw new Error('GitHub returned no file content');
  const binary = atob(data.content.replace(/\n/g, ''));
  const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export async function publishPatchAsPR(
  token: string,
  repo: string,
  patch: PatchWithFiles,
  base = 'main',
): Promise<{ prUrl: string; branch: string }> {
  const headers = githubHeaders(token);
  const api = `https://api.github.com/repos/${repo}`;

  const refRes = await fetch(`${api}/git/ref/heads/${base}`, { headers });
  if (!refRes.ok) throw new Error(`GitHub ref lookup: HTTP ${refRes.status}`);
  const refData = (await refRes.json()) as { object?: { sha?: string } };
  const baseSha = refData.object?.sha;
  if (!baseSha) throw new Error('GitHub returned no base SHA');

  const branch = branchNameFor(patch.id);
  const blobs: Array<{ path: string; sha: string }> = [];
  for (const file of patch.files) {
    const blobRes = await fetch(`${api}/git/blobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: toBase64(file.newContent), encoding: 'base64' }),
    });
    if (!blobRes.ok) throw new Error(`GitHub blob create: HTTP ${blobRes.status}`);
    const blobData = (await blobRes.json()) as { sha?: string };
    if (!blobData.sha) throw new Error('GitHub returned no blob SHA');
    blobs.push({ path: file.path, sha: blobData.sha });
  }

  const treeRes = await fetch(`${api}/git/trees`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      base_tree: baseSha,
      tree: blobs.map(blob => ({ path: blob.path, mode: '100644', type: 'blob', sha: blob.sha })),
    }),
  });
  if (!treeRes.ok) throw new Error(`GitHub tree create: HTTP ${treeRes.status}`);
  const treeData = (await treeRes.json()) as { sha?: string };
  if (!treeData.sha) throw new Error('GitHub returned no tree SHA');

  const commitRes = await fetch(`${api}/git/commits`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ message: `${patch.title}\n\n${patch.reason}`, tree: treeData.sha, parents: [baseSha] }),
  });
  if (!commitRes.ok) throw new Error(`GitHub commit create: HTTP ${commitRes.status}`);
  const commitData = (await commitRes.json()) as { sha?: string };
  if (!commitData.sha) throw new Error('GitHub returned no commit SHA');

  const branchRes = await fetch(`${api}/git/refs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commitData.sha }),
  });
  if (!branchRes.ok) throw new Error(`GitHub branch create: HTTP ${branchRes.status}`);

  const prRes = await fetch(`${api}/pulls`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ title: patch.title, head: branch, base, body: prBodyFor(patch) }),
  });
  if (!prRes.ok) throw new Error(`GitHub PR create: HTTP ${prRes.status}`);
  const prData = (await prRes.json()) as { html_url?: string };
  if (!prData.html_url) throw new Error('GitHub returned no PR URL');
  return { prUrl: prData.html_url, branch };
}
