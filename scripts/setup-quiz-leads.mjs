/**
 * Create the quiz_leads table in a non-production Appwrite project.
 *
 * Does not read the committed .env. Pass credentials in the shell.
 * Refuses the production project id 690e3baa001394c27759.
 *
 *   APPWRITE_ENDPOINT=https://nyc.cloud.appwrite.io/v1 \
 *   APPWRITE_PROJECT_ID=<staging-project-id> \
 *   APPWRITE_DATABASE_ID=<staging-database-id> \
 *   APPWRITE_API_KEY=<staging-server-key> \
 *   node scripts/setup-quiz-leads.mjs
 */
import { pathToFileURL } from 'node:url';

export const PRODUCTION_PROJECT_ID = '690e3baa001394c27759';
export const TABLE_ID = 'quiz_leads';

export const COLUMNS = [
  { kind: 'email', key: 'email', required: true },
  { kind: 'string', key: 'phone', size: 40, required: false },
  { kind: 'float', key: 'score', required: false },
  { kind: 'string', key: 'result', size: 500, required: false },
  { kind: 'string', key: 'pov', size: 200, required: false },
  { kind: 'string', key: 'utm_source', size: 200, required: false },
  { kind: 'string', key: 'utm_medium', size: 200, required: false },
  { kind: 'string', key: 'utm_campaign', size: 200, required: false },
  { kind: 'string', key: 'fbclid', size: 500, required: false },
  { kind: 'datetime', key: 'created_at', required: true },
];

export const INDEXES = [
  { key: 'email', type: 'key', columns: ['email'], orders: ['ASC'] },
  { key: 'created_at', type: 'key', columns: ['created_at'], orders: ['ASC'] },
];

export function readSetupConfig(env) {
  const endpoint = typeof env.APPWRITE_ENDPOINT === 'string' ? env.APPWRITE_ENDPOINT.trim() : '';
  const projectId = typeof env.APPWRITE_PROJECT_ID === 'string' ? env.APPWRITE_PROJECT_ID.trim() : '';
  const databaseId = typeof env.APPWRITE_DATABASE_ID === 'string' ? env.APPWRITE_DATABASE_ID.trim() : '';
  const apiKey = typeof env.APPWRITE_API_KEY === 'string' ? env.APPWRITE_API_KEY.trim() : '';
  const missing = [];
  if (!endpoint) missing.push('APPWRITE_ENDPOINT');
  if (!projectId) missing.push('APPWRITE_PROJECT_ID');
  if (!databaseId) missing.push('APPWRITE_DATABASE_ID');
  if (!apiKey) missing.push('APPWRITE_API_KEY');
  if (missing.length > 0) {
    throw new Error(`Missing ${missing.join(', ')}.`);
  }
  if (projectId === PRODUCTION_PROJECT_ID) {
    throw new Error('Refusing to run against the production Appwrite project. Use a staging project id.');
  }
  return { endpoint, projectId, databaseId, apiKey };
}

async function request(config, path, options = {}) {
  const response = await fetch(`${config.endpoint}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Appwrite-Response-Format': '1.9.5',
      'X-Appwrite-Project': config.projectId,
      'X-Appwrite-Key': config.apiKey,
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const message = body?.message || `${response.status} ${response.statusText}`;
    const error = new Error(`${options.method || 'GET'} ${path} failed: ${message}`);
    error.status = response.status;
    error.type = body?.type;
    throw error;
  }
  return body;
}

async function ensureTable(config) {
  try {
    await request(config, `/tablesdb/${config.databaseId}/tables/${TABLE_ID}`);
    console.log(`Exists table ${TABLE_ID}`);
  } catch (error) {
    if (error.status !== 404) throw error;
    console.log(`Creating table ${TABLE_ID}`);
    await request(config, `/tablesdb/${config.databaseId}/tables`, {
      method: 'POST',
      body: JSON.stringify({
        tableId: TABLE_ID,
        name: TABLE_ID,
        permissions: [],
        rowSecurity: false,
        enabled: true,
      }),
    });
  }

  await request(config, `/tablesdb/${config.databaseId}/tables/${TABLE_ID}`, {
    method: 'PUT',
    body: JSON.stringify({
      name: TABLE_ID,
      permissions: [],
      rowSecurity: false,
      enabled: true,
    }),
  });
}

async function listColumns(config) {
  const body = await request(config, `/tablesdb/${config.databaseId}/tables/${TABLE_ID}/columns`);
  return body?.columns || [];
}

async function ensureColumns(config) {
  let columns = await listColumns(config);
  const existing = new Set(columns.map((column) => column.key));
  for (const column of COLUMNS) {
    if (existing.has(column.key)) {
      console.log(`Exists ${TABLE_ID}.${column.key}`);
      continue;
    }
    console.log(`Creating ${TABLE_ID}.${column.key}`);
    if (column.kind === 'email') {
      await request(config, `/tablesdb/${config.databaseId}/tables/${TABLE_ID}/columns/email`, {
        method: 'POST',
        body: JSON.stringify({ key: column.key, required: column.required, array: false }),
      });
    } else if (column.kind === 'float') {
      await request(config, `/tablesdb/${config.databaseId}/tables/${TABLE_ID}/columns/float`, {
        method: 'POST',
        body: JSON.stringify({ key: column.key, required: column.required, array: false }),
      });
    } else if (column.kind === 'datetime') {
      await request(config, `/tablesdb/${config.databaseId}/tables/${TABLE_ID}/columns/datetime`, {
        method: 'POST',
        body: JSON.stringify({ key: column.key, required: column.required, array: false }),
      });
    } else {
      await request(config, `/tablesdb/${config.databaseId}/tables/${TABLE_ID}/columns/string`, {
        method: 'POST',
        body: JSON.stringify({
          key: column.key,
          size: column.size,
          required: column.required,
          array: false,
          encrypt: false,
        }),
      });
    }
    columns = await listColumns(config);
    existing.add(column.key);
  }
}

async function ensureIndexes(config) {
  const body = await request(config, `/tablesdb/${config.databaseId}/tables/${TABLE_ID}/indexes`);
  const existing = new Set((body?.indexes || []).map((index) => index.key));
  for (const index of INDEXES) {
    if (existing.has(index.key)) {
      console.log(`Exists index ${index.key}`);
      continue;
    }
    console.log(`Creating index ${index.key}`);
    await request(config, `/tablesdb/${config.databaseId}/tables/${TABLE_ID}/indexes`, {
      method: 'POST',
      body: JSON.stringify(index),
    });
  }
}

export async function setupQuizLeads(env = process.env) {
  const config = readSetupConfig(env);
  await ensureTable(config);
  await ensureColumns(config);
  await ensureIndexes(config);
  console.log(`quiz_leads is ready on project ${config.projectId}.`);
}

const isDirectRun = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isDirectRun) {
  setupQuizLeads().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
