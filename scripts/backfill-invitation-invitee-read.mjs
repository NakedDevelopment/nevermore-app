/**
 * Adds read("user:<inviteeId>") to invitation rows that already have an
 * inviteeId. Additive and idempotent. Dry-run unless --apply is passed.
 *
 * List queries are JSON (node-appwrite 18 Query.toString()). The script
 * itself is not executed by tests or install. Requires env (names only):
 * APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY,
 * APPWRITE_DATABASE_ID, APPWRITE_INVITATIONS_COLLECTION_ID.
 */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const logic = require('../functions/invitation-access/src/logic.js');

const PAGE_SIZE = 100;

function requiredEnv(name) {
  const value = process.env[name];
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${name} is required.`);
  }
  return value.trim();
}

async function appwrite(path, options = {}) {
  const endpoint = requiredEnv('APPWRITE_ENDPOINT').replace(/\/$/, '');
  const response = await fetch(`${endpoint}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Appwrite-Project': requiredEnv('APPWRITE_PROJECT_ID'),
      'X-Appwrite-Key': requiredEnv('APPWRITE_API_KEY'),
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const message = body?.message || `${response.status} ${response.statusText}`;
    throw new Error(`${options.method || 'GET'} ${path} failed: ${message}`);
  }
  return body;
}

function listPath(databaseId, tableId, queries) {
  const params = new URLSearchParams();
  queries.forEach((query, index) => {
    params.append(`queries[${index}]`, query);
  });
  return `/tablesdb/${databaseId}/tables/${tableId}/rows?${params.toString()}`;
}

/**
 * JSON list queries accepted by Appwrite Cloud. Same shape as node-appwrite
 * 18 Query.isNotNull / Query.limit / Query.cursorAfter (undefined fields omitted).
 */
export function invitationListQueries(cursor) {
  const queries = [
    JSON.stringify({ method: 'isNotNull', attribute: 'inviteeId' }),
    JSON.stringify({ method: 'limit', values: [PAGE_SIZE] }),
  ];
  if (cursor) {
    queries.push(JSON.stringify({ method: 'cursorAfter', values: [cursor] }));
  }
  return queries;
}

async function listInvitationPage(databaseId, tableId, cursor) {
  const body = await appwrite(listPath(databaseId, tableId, invitationListQueries(cursor)));
  return Array.isArray(body?.rows) ? body.rows : [];
}

async function main() {
  const mode = logic.backfillMode(process.argv.slice(2));
  const databaseId = requiredEnv('APPWRITE_DATABASE_ID');
  const tableId = requiredEnv('APPWRITE_INVITATIONS_COLLECTION_ID');

  const rows = [];
  let cursor = '';
  for (;;) {
    const page = await listInvitationPage(databaseId, tableId, cursor);
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    cursor = page[page.length - 1].$id;
    if (!cursor) break;
  }

  const plan = logic.planInviteeReadBackfill(rows, mode);
  console.log(`mode=${plan.mode} scanned=${rows.length} toUpdate=${plan.changes.length}`);
  for (const change of plan.changes) {
    console.log(`${plan.mode} ${change.rowId}`);
    if (plan.mode !== 'apply') continue;
    await appwrite(`/tablesdb/${databaseId}/tables/${tableId}/rows/${change.rowId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        data: { inviteeId: change.inviteeId },
        permissions: change.permissions,
      }),
    });
  }
  if (plan.mode === 'dry-run') {
    console.log('Dry run only. Re-run with --apply to write permissions.');
  }
}

function isCliEntry() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (isCliEntry()) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Backfill failed');
    process.exit(1);
  });
}
