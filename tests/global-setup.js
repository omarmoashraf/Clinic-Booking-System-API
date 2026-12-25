/**
 * Runs once before the whole test suite (node --test-global-setup).
 *
 * 1. Refuses to run against anything but a dedicated test database.
 * 2. Creates that database if it does not exist (needs a CREATEDB role).
 * 3. Applies all migrations with the Prisma CLI.
 *
 * Per-file isolation (truncating tables) lives in tests/helpers/db.js.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const PRISMA_CLI = fileURLToPath(new URL('../node_modules/prisma/build/index.js', import.meta.url));

const testDatabaseName = () => {
  const name = decodeURIComponent(new URL(process.env.DATABASE_URL).pathname.slice(1));
  if (!/_test$/.test(name)) {
    throw new Error(`Refusing to run tests against "${name}": the database name must end in _test`);
  }
  return name;
};

async function ensureDatabaseExists(name) {
  const maintenanceUrl = new URL(process.env.DATABASE_URL);
  maintenanceUrl.pathname = '/postgres';
  const client = new Client({ connectionString: maintenanceUrl.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (rowCount === 0) {
      // Identifier cannot be parameterized; the name was validated above.
      await client.query(`CREATE DATABASE "${name.replaceAll('"', '""')}"`);
    }
  } finally {
    await client.end();
  }
}

export async function globalSetup() {
  const name = testDatabaseName();
  await ensureDatabaseExists(name);

  const result = spawnSync(process.execPath, [PRISMA_CLI, 'migrate', 'deploy'], {
    env: process.env,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`prisma migrate deploy failed:\n${result.stdout}\n${result.stderr}`);
  }
}
