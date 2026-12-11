import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AuditEntry, Incident, RawAlarm } from './types.ts';

export class CoreGuardStore {
  private db: DatabaseSync;

  constructor(dbPath?: string) {
    if (dbPath && dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath ?? ':memory:');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS alarms (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        node_id TEXT NOT NULL,
        alarm_code TEXT NOT NULL,
        severity TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        correlated_incident_id TEXT,
        suppressed INTEGER NOT NULL DEFAULT 0,
        payload TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        root_node_id TEXT NOT NULL,
        root_alarm_code TEXT NOT NULL,
        status TEXT NOT NULL,
        payload TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        target_id TEXT NOT NULL,
        level TEXT NOT NULL,
        message TEXT NOT NULL
      );
    `);
  }

  saveAlarm(alarm: RawAlarm): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO alarms
      (id, timestamp, node_id, alarm_code, severity, fingerprint, correlated_incident_id, suppressed, payload)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      alarm.id,
      alarm.timestamp,
      alarm.nodeId,
      alarm.alarmCode,
      alarm.severity,
      alarm.fingerprint,
      alarm.correlatedIncidentId ?? null,
      alarm.suppressedByRoot ? 1 : 0,
      JSON.stringify(alarm),
    );
  }

  saveIncident(incident: Incident): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO incidents
      (id, created_at, updated_at, root_node_id, root_alarm_code, status, payload)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      incident.id,
      incident.createdAt,
      incident.updatedAt,
      incident.rootNodeId,
      incident.rootAlarmCode,
      incident.status,
      JSON.stringify(incident),
    );
  }

  saveAudit(entry: AuditEntry): void {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO audit_log
      (id, timestamp, actor, action, target_id, level, message)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      entry.id,
      entry.timestamp,
      entry.actor,
      entry.action,
      entry.targetId,
      entry.level,
      entry.message,
    );
  }

  loadRecentIncidents(limit = 50): Incident[] {
    const rows = this.db
      .prepare('SELECT payload FROM incidents ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<{ payload: string }>;
    return rows.map((r) => JSON.parse(r.payload) as Incident);
  }

  loadRecentAlarms(limit = 100): RawAlarm[] {
    const rows = this.db
      .prepare('SELECT payload FROM alarms ORDER BY timestamp DESC LIMIT ?')
      .all(limit) as Array<{ payload: string }>;
    return rows.map((r) => JSON.parse(r.payload) as RawAlarm);
  }

  loadRecentAudit(limit = 80): AuditEntry[] {
    const rows = this.db
      .prepare(
        'SELECT id, timestamp, actor, action, target_id as targetId, level, message FROM audit_log ORDER BY timestamp DESC LIMIT ?',
      )
      .all(limit) as unknown as AuditEntry[];
    return rows;
  }

  clearAll(): void {
    this.db.exec('DELETE FROM alarms; DELETE FROM incidents; DELETE FROM audit_log;');
  }

  close(): void {
    this.db.close();
  }
}
