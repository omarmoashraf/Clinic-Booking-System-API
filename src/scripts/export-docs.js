import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { openApiSpec } from '../docs/openapi.js';

/**
 * Write the OpenAPI document served at /api/docs.json to docs/openapi.json,
 * so the contract is reviewable in Git and usable without a running server.
 * CI fails if the committed file is stale (`npm run export:docs` + git diff).
 */
const target = fileURLToPath(new URL('../../docs/openapi.json', import.meta.url));

await fs.writeFile(target, `${JSON.stringify(openApiSpec, null, 2)}\n`, 'utf8');
process.stdout.write(`OpenAPI contract exported to ${target}\n`);
