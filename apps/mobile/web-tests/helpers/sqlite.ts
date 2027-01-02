import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Page } from '@playwright/test';

/** The phone's database, which the web build goes without. It outlasts a reload, like the app's file. */
export async function useRealDatabase(page: Page): Promise<DatabaseSync> {
  const db = new DatabaseSync(':memory:');
  await page.exposeFunction('__testSqlite', (op: 'exec' | 'run' | 'get' | 'all', sql: string, params: SQLInputValue[]) => {
    if (op === 'exec') return db.exec(sql);
    const statement = db.prepare(sql);
    if (op === 'run') return void statement.run(...params);
    return op === 'get' ? (statement.get(...params) ?? null) : statement.all(...params);
  });
  return db;
}
