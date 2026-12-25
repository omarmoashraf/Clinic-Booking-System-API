/**
 * Per-file database isolation. Migrations are applied once by
 * tests/global-setup.js; every test file calls setupTestDatabase() in a
 * top-level before() and teardownTestDatabase() in after().
 */
import prisma from '../../src/lib/prisma.js';

/** Truncate every application table, leaving the schema and migration history. */
export async function resetDatabase() {
  const tables = await prisma.$queryRaw`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length === 0) return;

  const tableList = tables.map(({ tablename }) => `"${tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`);
}

export const setupTestDatabase = resetDatabase;

export async function teardownTestDatabase() {
  await resetDatabase();
  await prisma.$disconnect();
}

export { prisma };
