import { num, str } from './memory';

export interface AuditEvent {
  id: string;
  toolName: string;
  argsPreview: string;
  resultPreview: string;
  status: 'ok' | 'blocked' | 'error';
  durationMs: number;
  createdAt: number;
}

const PREVIEW_LIMIT = 500;
const AUDIT_RETENTION = 2000;

export function preview(value: string): string {
  return value.length <= PREVIEW_LIMIT ? value : `${value.slice(0, PREVIEW_LIMIT)}...(truncated)`;
}

export class AuditManager {
  private readonly sql: SqlStorage;

  constructor(storage: { sql: SqlStorage }) {
    this.sql = storage.sql;
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        tool_name TEXT NOT NULL,
        args_preview TEXT NOT NULL,
        result_preview TEXT NOT NULL,
        status TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    );
  }

  record(toolName: string, args: Record<string, unknown>, result: string, status: AuditEvent['status'], durationMs: number): void {
    let argsPreview: string;
    try {
      argsPreview = preview(JSON.stringify(args));
    } catch {
      argsPreview = '[unserializable args]';
    }
    this.sql.exec(
      `INSERT INTO audit_events (id, tool_name, args_preview, result_preview, status, duration_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(), toolName, argsPreview, preview(result), status, Math.max(0, Math.round(durationMs)), Date.now(),
    );
    this.sql.exec(
      `DELETE FROM audit_events WHERE id NOT IN (SELECT id FROM audit_events ORDER BY created_at DESC LIMIT ?)`,
      AUDIT_RETENTION,
    );
  }

  listRecent(limit = 50): AuditEvent[] {
    const capped = Math.min(200, Math.max(1, Math.floor(limit)));
    return this.sql
      .exec(`SELECT * FROM audit_events ORDER BY created_at DESC, rowid DESC LIMIT ?`, capped)
      .toArray()
      .map(row => ({
        id: str(row.id),
        toolName: str(row.tool_name),
        argsPreview: str(row.args_preview),
        resultPreview: str(row.result_preview),
        status: (str(row.status) === 'blocked' ? 'blocked' : str(row.status) === 'error' ? 'error' : 'ok') as AuditEvent['status'],
        durationMs: num(row.duration_ms),
        createdAt: num(row.created_at),
      }));
  }
}
