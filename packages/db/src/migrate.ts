// Applies the SQL migrations in packages/db/drizzle to DATABASE_URL.
//
// This is the prod / e2e container's migration entry point. The prod image
// ships Next's standalone output, which has no pnpm and no drizzle-kit, so
// `drizzle-kit migrate` can't run there. The Dockerfile bundles this file
// with esbuild into a single dependency-free `migrate.mjs` next to a copy of
// the drizzle/ folder; `pnpm prod:db:migrate` runs it via `docker compose
// exec web node migrate/migrate.mjs`.
//
// drizzle-orm's migrator is the one drizzle-kit calls, with the same default
// bookkeeping table (drizzle.__drizzle_migrations), so the two are
// interchangeable against the same database. Dev, CI and e2e-prep scripts
// keep using drizzle-kit.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    process.stderr.write('DATABASE_URL is not set\n');
    process.exit(1);
  }
  const migrationsFolder =
    process.env.MIGRATIONS_DIR ??
    path.join(path.dirname(fileURLToPath(import.meta.url)), 'drizzle');

  const client = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await migrate(drizzle(client), { migrationsFolder });
    process.stdout.write(`Migrations applied from ${migrationsFolder}\n`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  process.stderr.write(`${(err as Error)?.stack ?? String(err)}\n`);
  process.exit(1);
});
