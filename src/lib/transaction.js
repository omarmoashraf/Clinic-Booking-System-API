import prisma from './prisma.js';

/**
 * Run `work(tx)` inside one database transaction. Services use this instead
 * of importing the Prisma client, and pass `tx` to repository functions,
 * which all accept an optional client as their last argument.
 */
export const withTransaction = (work) => prisma.$transaction(work);
