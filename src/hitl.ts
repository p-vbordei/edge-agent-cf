import { num, str } from './memory';

export interface PendingApproval {
  id: string;
  toolName: string;
  argsJson: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: number;
  resolvedAt: number | null;
}

export interface SensitivityCheck {
  required: boolean;
  reason: string;
}

const DESTRUCTIVE_CODE_MARKERS = ['delete', 'workspace.delete', 'DROP TABLE', 'rm -rf', 'destroy'];

function hasDestructiveCode(args: Record<string, unknown>): boolean {
  const code = typeof args.code === 'string' ? args.code : '';
  if (code === '') return false;
  const lowered = code.toLowerCase();
  return DESTRUCTIVE_CODE_MARKERS.some(marker => lowered.includes(marker.toLowerCase()));
}

function hasDestructiveArgs(args: Record<string, unknown>): boolean {
  const raw = JSON.stringify(args).toLowerCase();
  return raw.includes('delete') || raw.includes('drop') || raw.includes('destroy');
}

export class HitlManager {
  private readonly sql: SqlStorage;

  constructor(storage: { sql: SqlStorage }) {
    this.sql = storage.sql;
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        tool_name TEXT NOT NULL,
        args_json TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL,
        resolved_at INTEGER
      )`,
    );
  }

  isSensitive(toolName: string, args: Record<string, unknown>, strict: boolean): SensitivityCheck {
    if (toolName === 'workspace_delete_file') {
      return { required: true, reason: 'Deleting a workspace file is irreversible without a backup.' };
    }
    if (toolName === 'configure_whatsapp') {
      return { required: true, reason: 'Changing WhatsApp credentials affects the live messaging gateway.' };
    }
    if (toolName === 'publish_patch') {
      return { required: true, reason: 'Publishing code to GitHub affects the live agent source.' };
    }
    if (toolName === 'run_code' && hasDestructiveCode(args)) {
      return { required: true, reason: 'The code snippet contains potentially destructive operations.' };
    }
    if (toolName === 'cf_dns_delete') {
      return { required: true, reason: 'Deleting a Cloudflare DNS record affects live traffic.' };
    }
    if (toolName === 'cf_dns_create' && hasDestructiveArgs(args)) {
      return { required: true, reason: 'Changing Cloudflare DNS records affects live traffic.' };
    }
    if (toolName === 'call_mcp_server' && hasDestructiveArgs(args)) {
      return { required: true, reason: 'The MCP call arguments look destructive.' };
    }
    if (strict && (toolName === 'send_email' || toolName === 'send_whatsapp_message' || toolName === 'send_telegram_message')) {
      return { required: true, reason: 'Strict mode: every outbound message needs human approval.' };
    }
    if (strict && toolName === 'pmtool_create_task') {
      return { required: true, reason: 'Strict mode: creating PMTool tasks needs human approval.' };
    }
    return { required: false, reason: '' };
  }

  requestApproval(toolName: string, args: Record<string, unknown>, reason: string): PendingApproval {
    const record: PendingApproval = {
      id: crypto.randomUUID(),
      toolName,
      argsJson: JSON.stringify(args),
      reason,
      status: 'pending',
      createdAt: Date.now(),
      resolvedAt: null,
    };
    this.sql.exec(
      `INSERT INTO approvals (id, tool_name, args_json, reason, status, created_at, resolved_at)
       VALUES (?, ?, ?, ?, 'pending', ?, NULL)`,
      record.id, record.toolName, record.argsJson, record.reason, record.createdAt,
    );
    return record;
  }

  resolveApproval(id: string, approved: boolean): PendingApproval | null {
    const now = Date.now();
    this.sql.exec(
      `UPDATE approvals SET status = ?, resolved_at = ? WHERE id = ? AND status = 'pending'`,
      approved ? 'approved' : 'rejected', now, id,
    );
    const rows = this.sql.exec(`SELECT * FROM approvals WHERE id = ?`, id).toArray();
    if (rows.length === 0) return null;
    return this.rowToApproval(rows[0]);
  }

  listPending(): PendingApproval[] {
    return this.sql
      .exec(`SELECT * FROM approvals WHERE status = 'pending' ORDER BY created_at ASC`)
      .toArray()
      .map(row => this.rowToApproval(row));
  }

  countPending(): number {
    const row = this.sql.exec(`SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending'`).one();
    return num(row.n);
  }

  pruneResolved(olderThanMs = 7 * 86400 * 1000): void {
    this.sql.exec(
      `DELETE FROM approvals WHERE status != 'pending' AND resolved_at IS NOT NULL AND resolved_at < ?`,
      Date.now() - olderThanMs,
    );
  }

  private rowToApproval(row: Record<string, SqlStorageValue>): PendingApproval {
    return {
      id: str(row.id),
      toolName: str(row.tool_name),
      argsJson: str(row.args_json),
      reason: str(row.reason),
      status: str(row.status) === 'rejected' ? 'rejected' : str(row.status) === 'approved' ? 'approved' : 'pending',
      createdAt: num(row.created_at),
      resolvedAt: row.resolved_at === null || row.resolved_at === undefined ? null : num(row.resolved_at),
    };
  }
}
