import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { Db } from '../db.ts';

export function apriDb(percorso: string): Db & { backup(dest: string): void; chiudi(): void } {
  const d = new DatabaseSync(percorso);
  d.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000');
  const pronte = new Map<string, StatementSync>();
  const st = (sql: string) => { let x = pronte.get(sql); if (!x) pronte.set(sql, (x = d.prepare(sql))); return x; };
  return {
    all: (sql, ...p) => st(sql).all(...p) as any,
    get: (sql, ...p) => st(sql).get(...p) as any,
    run: (sql, ...p) => { const r = st(sql).run(...p); return { changes: Number(r.changes), id: Number(r.lastInsertRowid) }; },
    exec: (sql) => d.exec(sql),
    backup: (dest) => { d.prepare('VACUUM INTO ?').run(dest); },
    chiudi: () => d.close(),
  };
}
