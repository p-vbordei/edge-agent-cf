import { str, num } from './memory';

export interface SkillRecord {
  id: string;
  name: string;
  description: string;
  instructions: string;
  parameters_schema: string;
  usage_count: number;
  success_count: number;
  created_at: number;
  updated_at: number;
}

export class SkillsManager {
  private readonly storage: DurableObjectStorage;

  constructor(storage: DurableObjectStorage) {
    this.storage = storage;
    this.initDatabase();
  }

  private initDatabase(): void {
    this.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS skills (
        id TEXT PRIMARY KEY,
        name TEXT UNIQUE NOT NULL,
        description TEXT NOT NULL,
        instructions TEXT NOT NULL,
        parameters_schema TEXT NOT NULL,
        usage_count INTEGER NOT NULL DEFAULT 0,
        success_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    );

    // Seed default executive skills if table is empty
    const countRow = this.storage.sql.exec(`SELECT COUNT(*) as cnt FROM skills`).toArray()[0];
    if (countRow && num(countRow.cnt) === 0) {
      this.seedDefaultSkills();
    }
  }

  private seedDefaultSkills(): void {
    const now = Date.now();
    const defaults = [
      {
        id: 'sk_email_triage',
        name: 'triage_inbox',
        description: 'Autonomously scans mail.example.com inbox, classifies unread emails, and drafts executive summaries.',
        instructions: '1. Call check_inbox(folder="inbox", limit=10).\n2. For each unread email, call read_email(id).\n3. Categorize emails into: Urgent, Customer Support, Billing, or Informational.\n4. Present a clean bulleted report with sender, subject, and recommended action.',
        parameters_schema: '{"type":"object","properties":{"limit":{"type":"number","description":"Number of emails to scan"}}}',
      },
      {
        id: 'sk_pmtool_sprint_sync',
        name: 'sync_pmtool_sprint',
        description: 'Audits active roadmap tasks in PMTool and identifies overdue or high-priority items.',
        instructions: '1. Call pmtool_list_tasks(workspace_id="ws_main", limit=20).\n2. Filter tasks by priority and due date.\n3. Highlight blockers or impending deadlines.\n4. Format as an executive briefing table.',
        parameters_schema: '{"type":"object","properties":{"workspace_id":{"type":"string","description":"Workspace ID, defaults to ws_main"}}}',
      },
      {
        id: 'sk_system_telemetry',
        name: 'audit_mesh_health',
        description: 'Performs an automated health check across Matrix Bridge, Cloudflare Workers, and API integrations.',
        instructions: '1. Check system time and active alarms.\n2. Query long-term memory for recent operational notes.\n3. Return a consolidated status matrix with green/yellow/red indicators.',
        parameters_schema: '{"type":"object","properties":{}}',
      }
    ];

    for (const s of defaults) {
      this.storage.sql.exec(
        `INSERT OR IGNORE INTO skills (id, name, description, instructions, parameters_schema, usage_count, success_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)`,
        s.id, s.name, s.description, s.instructions, s.parameters_schema, now, now
      );
    }
  }

  public async createSkill(
    name: string,
    description: string,
    instructions: string,
    parametersSchema = '{}'
  ): Promise<SkillRecord> {
    const cleanName = name.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 64);
    if (cleanName === '') throw new Error('skill name cannot be empty');
    if (description.trim() === '') throw new Error('skill description cannot be empty');
    if (instructions.trim() === '') throw new Error('skill instructions cannot be empty');
    const id = `sk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = Date.now();

    this.storage.sql.exec(
      `INSERT OR REPLACE INTO skills (id, name, description, instructions, parameters_schema, usage_count, success_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)`,
      id, cleanName, description.trim().slice(0, 500), instructions.trim().slice(0, 4000), parametersSchema.trim().slice(0, 2000), now, now
    );

    return {
      id,
      name: cleanName,
      description: description.trim(),
      instructions: instructions.trim(),
      parameters_schema: parametersSchema.trim(),
      usage_count: 0,
      success_count: 0,
      created_at: now,
      updated_at: now,
    };
  }

  public async getSkill(nameOrId: string): Promise<SkillRecord | null> {
    const clean = nameOrId.trim().toLowerCase();
    const rows = this.storage.sql
      .exec(`SELECT * FROM skills WHERE name = ? OR id = ? LIMIT 1`, clean, clean)
      .toArray();

    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      id: str(r.id),
      name: str(r.name),
      description: str(r.description),
      instructions: str(r.instructions),
      parameters_schema: str(r.parameters_schema),
      usage_count: num(r.usage_count),
      success_count: num(r.success_count),
      created_at: num(r.created_at),
      updated_at: num(r.updated_at),
    };
  }

  public async listSkills(): Promise<SkillRecord[]> {
    const rows = this.storage.sql
      .exec(`SELECT * FROM skills ORDER BY usage_count DESC, created_at ASC`)
      .toArray();

    return rows.map((r) => ({
      id: str(r.id),
      name: str(r.name),
      description: str(r.description),
      instructions: str(r.instructions),
      parameters_schema: str(r.parameters_schema),
      usage_count: num(r.usage_count),
      success_count: num(r.success_count),
      created_at: num(r.created_at),
      updated_at: num(r.updated_at),
    }));
  }

  public async improveSkill(name: string, updatedInstructions: string, success = true): Promise<boolean> {
    const existing = await this.getSkill(name);
    if (!existing) return false;

    const now = Date.now();
    const newUsage = existing.usage_count + 1;
    const newSuccess = existing.success_count + (success ? 1 : 0);

    this.storage.sql.exec(
      `UPDATE skills SET instructions = ?, usage_count = ?, success_count = ?, updated_at = ? WHERE id = ?`,
      updatedInstructions.trim(), newUsage, newSuccess, now, existing.id
    );
    return true;
  }

  public async recordUsage(name: string, success: boolean): Promise<void> {
    const existing = await this.getSkill(name);
    if (!existing) return;

    this.storage.sql.exec(
      `UPDATE skills SET usage_count = usage_count + 1, success_count = success_count + ? WHERE id = ?`,
      success ? 1 : 0, existing.id
    );
  }

  public async deleteSkill(nameOrId: string): Promise<boolean> {
    const clean = nameOrId.trim().toLowerCase();
    this.storage.sql.exec(`DELETE FROM skills WHERE name = ? OR id = ?`, clean, clean);
    return true;
  }
}
