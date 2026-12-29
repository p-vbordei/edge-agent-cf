import { str, num } from './memory';

export interface ScheduleRecord {
  id: string;
  prompt: string;
  interval_minutes: number;
  target_channel: 'matrix' | 'email' | 'web' | 'whatsapp';
  recipient: string;
  enabled: number;
  next_run: number;
  last_run: number | null;
  last_result: string | null;
  created_at: number;
}

export class ScheduleManager {
  private readonly storage: DurableObjectStorage;

  constructor(storage: DurableObjectStorage) {
    this.storage = storage;
    this.initDatabase();
  }

  private initDatabase(): void {
    this.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS schedules (
        id TEXT PRIMARY KEY,
        prompt TEXT NOT NULL,
        interval_minutes INTEGER NOT NULL,
        target_channel TEXT NOT NULL DEFAULT 'web',
        recipient TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        next_run INTEGER NOT NULL,
        last_run INTEGER,
        last_result TEXT,
        created_at INTEGER NOT NULL
      )`,
    );
  }

  public async addSchedule(
    prompt: string,
    intervalMinutes: number,
    targetChannel: 'matrix' | 'email' | 'web' | 'whatsapp' = 'web',
    recipient = ''
  ): Promise<ScheduleRecord> {
    const cleanPrompt = prompt.trim().slice(0, 2000);
    if (cleanPrompt === '') throw new Error('schedule prompt cannot be empty');
    const id = `sched_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = Date.now();
    const intervalMs = Math.max(1, Math.min(525600, Math.floor(intervalMinutes))) * 60 * 1000;
    const nextRun = now + intervalMs;

    const safeInterval = Math.max(1, Math.min(525600, Math.floor(intervalMinutes)));
    this.storage.sql.exec(
      `INSERT INTO schedules (id, prompt, interval_minutes, target_channel, recipient, enabled, next_run, last_run, last_result, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, NULL, NULL, ?)`,
      id, cleanPrompt, safeInterval, targetChannel, recipient.trim(), nextRun, now
    );

    return {
      id,
      prompt: cleanPrompt,
      interval_minutes: safeInterval,
      target_channel: targetChannel,
      recipient: recipient.trim(),
      enabled: 1,
      next_run: nextRun,
      last_run: null,
      last_result: null,
      created_at: now,
    };
  }

  public async listSchedules(): Promise<ScheduleRecord[]> {
    const rows = this.storage.sql
      .exec(`SELECT * FROM schedules ORDER BY created_at DESC`)
      .toArray();

    return rows.map((r) => ({
      id: str(r.id),
      prompt: str(r.prompt),
      interval_minutes: num(r.interval_minutes),
      target_channel: (str(r.target_channel) || 'web') as 'matrix' | 'email' | 'web' | 'whatsapp',
      recipient: str(r.recipient),
      enabled: num(r.enabled),
      next_run: num(r.next_run),
      last_run: r.last_run ? num(r.last_run) : null,
      last_result: r.last_result ? str(r.last_result) : null,
      created_at: num(r.created_at),
    }));
  }

  public async getDueSchedules(now = Date.now()): Promise<ScheduleRecord[]> {
    const rows = this.storage.sql
      .exec(`SELECT * FROM schedules WHERE enabled = 1 AND next_run <= ?`, now)
      .toArray();

    return rows.map((r) => ({
      id: str(r.id),
      prompt: str(r.prompt),
      interval_minutes: num(r.interval_minutes),
      target_channel: (str(r.target_channel) || 'web') as 'matrix' | 'email' | 'web' | 'whatsapp',
      recipient: str(r.recipient),
      enabled: num(r.enabled),
      next_run: num(r.next_run),
      last_run: r.last_run ? num(r.last_run) : null,
      last_result: r.last_result ? str(r.last_result) : null,
      created_at: num(r.created_at),
    }));
  }

  public async updateScheduleRun(id: string, result: string, now = Date.now()): Promise<void> {
    const rows = this.storage.sql.exec(`SELECT interval_minutes FROM schedules WHERE id = ?`, id).toArray();
    if (rows.length === 0) return;
    const intervalMinutes = num(rows[0].interval_minutes);
    const nextRun = now + intervalMinutes * 60 * 1000;
    const capped = result.length > 2000 ? `${result.slice(0, 2000)}...(truncated)` : result;

    this.storage.sql.exec(
      `UPDATE schedules SET last_run = ?, last_result = ?, next_run = ? WHERE id = ?`,
      now, capped, nextRun, id
    );
  }

  public async toggleSchedule(id: string, enabled: boolean): Promise<boolean> {
    this.storage.sql.exec(`UPDATE schedules SET enabled = ? WHERE id = ?`, enabled ? 1 : 0, id);
    return true;
  }

  public async deleteSchedule(id: string): Promise<boolean> {
    this.storage.sql.exec(`DELETE FROM schedules WHERE id = ?`, id);
    return true;
  }
}
