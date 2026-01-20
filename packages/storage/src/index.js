import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export class Storage {
  constructor(dbPath) {
    this.dbPath = dbPath;
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });
    this.db = new Database(dbPath);
    this.migrate();
  }

  migrate() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS commands (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL UNIQUE,
        command TEXT NOT NULL,
        description TEXT,
        tags TEXT,
        cwd_scope TEXT,
        env_scope TEXT,
        template_vars TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE TABLE IF NOT EXISTS context_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        repo_id TEXT,
        cwd_prefix TEXT,
        stack_hints TEXT,
        shell TEXT,
        os TEXT,
        node_version TEXT,
        raw TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS usage_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        command_id INTEGER NOT NULL,
        context_id INTEGER,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        duration_ms INTEGER,
        exit_code INTEGER,
        success INTEGER,
        aborted INTEGER,
        FOREIGN KEY(command_id) REFERENCES commands(id),
        FOREIGN KEY(context_id) REFERENCES context_snapshots(id)
      );
      CREATE INDEX IF NOT EXISTS idx_usage_command_id ON usage_events(command_id);
      CREATE INDEX IF NOT EXISTS idx_usage_context_id ON usage_events(context_id);
      CREATE INDEX IF NOT EXISTS idx_commands_title ON commands(title);
      CREATE INDEX IF NOT EXISTS idx_context_repo ON context_snapshots(repo_id);
    `);
  }

  addCommand({ title, command, description, tags, cwdScope, envScope, templateVars }) {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO commands (title, command, description, tags, cwd_scope, env_scope, template_vars, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(
      title,
      command,
      description ?? null,
      tags ? JSON.stringify(tags) : null,
      cwdScope ?? 'global',
      envScope ? JSON.stringify(envScope) : null,
      templateVars ? JSON.stringify(templateVars) : null,
      now,
      now
    );
    return info.lastInsertRowid;
  }

  updateCommand(id, updates) {
    const fields = [];
    const values = [];
    for (const [key, value] of Object.entries(updates)) {
      if (key === 'tags' || key === 'envScope' || key === 'templateVars') {
        fields.push(`${this.mapField(key)} = ?`);
        values.push(value ? JSON.stringify(value) : null);
      } else {
        fields.push(`${this.mapField(key)} = ?`);
        values.push(value ?? null);
      }
    }
    fields.push('updated_at = ?');
    values.push(new Date().toISOString());
    const stmt = this.db.prepare(`UPDATE commands SET ${fields.join(', ')} WHERE id = ?`);
    stmt.run(...values, id);
  }

  mapField(key) {
    switch (key) {
      case 'cwdScope':
        return 'cwd_scope';
      case 'envScope':
        return 'env_scope';
      case 'templateVars':
        return 'template_vars';
      default:
        return key;
    }
  }

  getCommandByIdOrTitle(input) {
    const byId = Number.isInteger(Number(input))
      ? this.db.prepare('SELECT * FROM commands WHERE id = ? AND deleted_at IS NULL').get(Number(input))
      : null;
    if (byId) return this.hydrateCommand(byId);
    const byTitle = this.db.prepare('SELECT * FROM commands WHERE title = ? AND deleted_at IS NULL').get(input);
    return byTitle ? this.hydrateCommand(byTitle) : null;
  }

  deleteCommand(id) {
    const stmt = this.db.prepare('UPDATE commands SET deleted_at = ? WHERE id = ?');
    stmt.run(new Date().toISOString(), id);
  }

  listCommands({ includeDeleted = false } = {}) {
    const rows = includeDeleted
      ? this.db.prepare('SELECT * FROM commands').all()
      : this.db.prepare('SELECT * FROM commands WHERE deleted_at IS NULL').all();
    return rows.map((row) => this.hydrateCommand(row));
  }

  listCommandsWithStats() {
    const rows = this.db.prepare(`
      SELECT
        c.*,
        COUNT(u.id) AS total_runs,
        SUM(CASE WHEN u.success = 1 THEN 1 ELSE 0 END) AS success_runs,
        MAX(u.started_at) AS last_run,
        AVG(u.duration_ms) AS avg_duration
      FROM commands c
      LEFT JOIN usage_events u ON c.id = u.command_id
      WHERE c.deleted_at IS NULL
      GROUP BY c.id
      ORDER BY c.id ASC
    `).all();
    return rows.map((row) => ({
      ...this.hydrateCommand(row),
      stats: {
        totalRuns: row.total_runs ?? 0,
        successRuns: row.success_runs ?? 0,
        lastRun: row.last_run ?? null,
        avgDuration: row.avg_duration ?? null
      }
    }));
  }

  getCommandWithStatsByIdOrTitle(input) {
    const isId = Number.isInteger(Number(input));
    const field = isId ? 'c.id' : 'c.title';
    const value = isId ? Number(input) : input;
    const row = this.db.prepare(`
      SELECT
        c.*,
        COUNT(u.id) AS total_runs,
        SUM(CASE WHEN u.success = 1 THEN 1 ELSE 0 END) AS success_runs,
        MAX(u.started_at) AS last_run,
        AVG(u.duration_ms) AS avg_duration
      FROM commands c
      LEFT JOIN usage_events u ON c.id = u.command_id
      WHERE c.deleted_at IS NULL AND ${field} = ?
      GROUP BY c.id
    `).get(value);
    if (!row) return null;
    return {
      ...this.hydrateCommand(row),
      stats: {
        totalRuns: row.total_runs ?? 0,
        successRuns: row.success_runs ?? 0,
        lastRun: row.last_run ?? null,
        avgDuration: row.avg_duration ?? null
      }
    };
  }

  hydrateCommand(row) {
    return {
      id: row.id,
      title: row.title,
      command: row.command,
      description: row.description,
      tags: row.tags ? JSON.parse(row.tags) : [],
      cwdScope: row.cwd_scope ?? 'global',
      envScope: row.env_scope ? JSON.parse(row.env_scope) : null,
      templateVars: row.template_vars ? JSON.parse(row.template_vars) : [],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at ?? null
    };
  }

  upsertContextSnapshot(context) {
    const payload = {
      repo_id: context.repoId ?? null,
      cwd_prefix: context.cwdPrefix ?? null,
      stack_hints: context.stackHints ? JSON.stringify(context.stackHints) : null,
      shell: context.shell ?? null,
      os: context.os ?? null,
      node_version: context.nodeVersion ?? null,
      raw: context.raw ? JSON.stringify(context.raw) : null,
      created_at: new Date().toISOString()
    };

    const existing = this.db.prepare(`
      SELECT id FROM context_snapshots
      WHERE repo_id IS ? AND cwd_prefix IS ? AND shell IS ? AND os IS ? AND node_version IS ? AND stack_hints IS ?
      ORDER BY id DESC LIMIT 1
    `).get(payload.repo_id, payload.cwd_prefix, payload.shell, payload.os, payload.node_version, payload.stack_hints);

    if (existing) return existing.id;

    const stmt = this.db.prepare(`
      INSERT INTO context_snapshots (repo_id, cwd_prefix, stack_hints, shell, os, node_version, raw, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(
      payload.repo_id,
      payload.cwd_prefix,
      payload.stack_hints,
      payload.shell,
      payload.os,
      payload.node_version,
      payload.raw,
      payload.created_at
    );
    return info.lastInsertRowid;
  }

  addUsageEvent({ commandId, contextId, startedAt, endedAt, durationMs, exitCode, success, aborted }) {
    const stmt = this.db.prepare(`
      INSERT INTO usage_events (command_id, context_id, started_at, ended_at, duration_ms, exit_code, success, aborted)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(
      commandId,
      contextId ?? null,
      startedAt,
      endedAt ?? null,
      durationMs ?? null,
      exitCode ?? null,
      success ?? null,
      aborted ?? null
    );
    return info.lastInsertRowid;
  }

  getCommandContextStats(commandId) {
    const rows = this.db.prepare(`
      SELECT cs.repo_id as repoId, cs.cwd_prefix as cwdPrefix, COUNT(*) as runs
      FROM usage_events ue
      JOIN context_snapshots cs ON ue.context_id = cs.id
      WHERE ue.command_id = ?
      GROUP BY cs.repo_id, cs.cwd_prefix
    `).all(commandId);
    return rows;
  }

  getLastContextForCommand(commandId) {
    const row = this.db.prepare(`
      SELECT cs.raw as raw
      FROM usage_events ue
      JOIN context_snapshots cs ON ue.context_id = cs.id
      WHERE ue.command_id = ?
      ORDER BY ue.started_at DESC
      LIMIT 1
    `).get(commandId);
    return row?.raw ? JSON.parse(row.raw) : null;
  }

  purgeUsageAndContext() {
    this.db.exec('DELETE FROM usage_events; DELETE FROM context_snapshots;');
  }

  close() {
    this.db.close();
  }
}
