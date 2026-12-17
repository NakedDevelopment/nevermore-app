/**
 * Read-only Appwrite export for Nevermore.
 *
 * Writes timestamped JSON under the folder passed with --out (default ./backups/,
 * gitignored). Does not import dotenv and does not read the committed .env.
 * Pass credentials in the shell. The API key is sent only as the X-Appwrite-Key
 * header and is never printed or written. HTTP is GET-only.
 *
 * The weekly off-site function imports this file. The copy under
 * functions/weekly-offsite-backup/src/ must stay byte-identical. Do not edit
 * that copy; run npm run backup:stage-function.
 *
 * Env names: APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_DATABASE_ID,
 * APPWRITE_BACKUP_API_KEY. Optional folder: APPWRITE_BACKUP_DIR or --out.
 *
 *   node scripts/backup-appwrite.mjs [--out dir] [--with-files] [--prune]
 *   node scripts/backup-appwrite.mjs prune [--out dir]
 *   node scripts/backup-appwrite.mjs verify-manifest --manifest <manifest.json>
 *   node scripts/backup-appwrite.mjs compare --manifest <manifest.json>
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const PAGE_SIZE = 100;
export const BACKUP_FORMAT = 'nevermore-appwrite-backup';
export const WEEKLY_COPIES = 4;
export const MONTHLY_COPIES = 6;
export const ALLOWED_HTTP_METHOD = 'GET';
export const REQUIRED_ENV = [
  'APPWRITE_ENDPOINT',
  'APPWRITE_PROJECT_ID',
  'APPWRITE_DATABASE_ID',
  'APPWRITE_BACKUP_API_KEY',
];

export const DRILL_TABLES = [
  { name: 'user_profiles', env: 'APPWRITE_USER_PROFILES_COLLECTION_ID' },
  { name: 'invitations', env: 'APPWRITE_INVITATIONS_COLLECTION_ID' },
  { name: 'support', env: 'APPWRITE_SUPPORT_COLLECTION_ID' },
];

const BACKUP_DIR_RE = /^backup-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;

export function assertReadOnlyRequest(method, body) {
  const verb = String(method ?? '').toUpperCase();
  if (verb !== ALLOWED_HTTP_METHOD) {
    throw new Error(
      `Refusing ${verb || 'unknown'} request. Backup export is read-only and allows GET only.`,
    );
  }
  if (body != null) {
    throw new Error('Refusing request body. Backup export is read-only and allows GET only.');
  }
}

export function stripSecret(text, secret) {
  if (!secret || typeof text !== 'string') return text;
  return text.split(secret).join('[redacted]');
}

export function redactValue(value, secret) {
  if (!secret) return value;
  if (typeof value === 'string') return value.split(secret).join('[redacted]');
  if (typeof value === 'number' || typeof value === 'boolean' || value == null) return value;
  if (Array.isArray(value)) return value.map((item) => redactValue(item, secret));
  if (typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key.split(secret).join('[redacted]')] = redactValue(item, secret);
    }
    return out;
  }
  return value;
}

function assertTextHasNoSecret(text, secret) {
  if (secret && typeof text === 'string' && text.includes(secret)) {
    throw new Error('Refusing to write output that contains the API key.');
  }
}

export function requireBackupEnv(env) {
  const source = env ?? {};
  const missing = REQUIRED_ENV.filter((name) => {
    const value = source[name];
    return typeof value !== 'string' || value.trim() === '';
  });
  if (missing.length > 0) {
    throw new Error(`Missing required environment variable(s): ${missing.join(', ')}.`);
  }
  const endpoint = source.APPWRITE_ENDPOINT.trim().replace(/\/$/, '');
  const apiKey = source.APPWRITE_BACKUP_API_KEY.trim();
  if (endpoint.includes(apiKey)) {
    throw new Error('APPWRITE_ENDPOINT must not contain the API key.');
  }
  let endpointHost;
  try {
    endpointHost = new URL(endpoint).host;
  } catch {
    throw new Error('APPWRITE_ENDPOINT is not a valid URL.');
  }
  return {
    endpoint,
    endpointHost,
    projectId: source.APPWRITE_PROJECT_ID.trim(),
    databaseId: source.APPWRITE_DATABASE_ID.trim(),
    apiKey,
  };
}

export function withQueries(resourcePath, cursor, limit = PAGE_SIZE, orderAttribute = '$id') {
  const params = new URLSearchParams();
  const queries = [
    JSON.stringify({ method: 'orderAsc', attribute: orderAttribute }),
    JSON.stringify({ method: 'limit', values: [limit] }),
  ];
  if (cursor) {
    queries.push(JSON.stringify({ method: 'cursorAfter', values: [cursor] }));
  }
  queries.forEach((query, index) => {
    params.append(`queries[${index}]`, query);
  });
  return `${resourcePath}?${params.toString()}`;
}

export function cursorOf(item, orderAttribute = '$id') {
  const value = item?.[orderAttribute];
  if (typeof value === 'string' && value.length > 0) return value;
  return null;
}

export async function paginateList(fetchPage, pageSize = PAGE_SIZE, orderAttribute = '$id') {
  const items = [];
  let cursor = '';
  const seenCursors = new Set();
  const seenIds = new Set();
  for (;;) {
    if (cursor) {
      if (seenCursors.has(cursor)) {
        throw new Error('Pagination stopped: cursor did not advance.');
      }
      seenCursors.add(cursor);
    }
    const page = await fetchPage(cursor);
    const rows = page?.items;
    if (!Array.isArray(rows)) {
      throw new Error('Pagination stopped: page was not a list.');
    }
    if (rows.length > pageSize) {
      throw new Error('Pagination stopped: page was longer than the limit.');
    }
    if (rows.length === 0) break;
    for (const row of rows) {
      const id = cursorOf(row, orderAttribute);
      if (!id) throw new Error('Pagination stopped: an item had no id.');
      if (seenIds.has(id)) throw new Error(`Pagination stopped: duplicate id ${id}.`);
      seenIds.add(id);
    }
    items.push(...rows);
    if (rows.length < pageSize) break;
    const lastId = cursorOf(rows[rows.length - 1], orderAttribute);
    if (!lastId || lastId === cursor) {
      throw new Error('Pagination stopped: cursor did not advance.');
    }
    cursor = lastId;
  }
  return items;
}

export function isCompleteSnapshot(manifest) {
  if (!manifest || manifest.format !== BACKUP_FORMAT) return false;
  return !manifest.status || manifest.status === 'complete';
}

export async function appwriteRequest({
  method = 'GET',
  path: resourcePath,
  endpoint,
  projectId,
  apiKey,
  fetchImpl = globalThis.fetch,
  binary = false,
  body = null,
}) {
  assertReadOnlyRequest(method, body);
  if (!endpoint || !projectId || !apiKey) {
    throw new Error('Appwrite request is missing endpoint, project id, or API key.');
  }
  if (!resourcePath.startsWith('/')) {
    throw new Error('Appwrite request path must start with /.');
  }
  const url = `${endpoint}${resourcePath}`;
  let response;
  try {
    response = await fetchImpl(url, {
      method: ALLOWED_HTTP_METHOD,
      headers: {
        'X-Appwrite-Project': projectId,
        'X-Appwrite-Key': apiKey,
        Accept: binary ? '*/*' : 'application/json',
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'request failed';
    throw new Error(stripSecret(`GET ${resourcePath} failed: ${message}`, apiKey));
  }
  if (binary) {
    if (!response.ok) {
      const text = typeof response.text === 'function' ? await response.text() : '';
      throw new Error(stripSecret(`GET ${resourcePath} failed (${response.status}): ${text}`, apiKey));
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    return { bytes, status: response.status };
  }
  const text = typeof response.text === 'function' ? await response.text() : '';
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(stripSecret(`GET ${resourcePath} returned non-JSON (${response.status}).`, apiKey));
    }
  }
  if (!response.ok) {
    const message = parsed?.message || text || 'request failed';
    throw new Error(stripSecret(`GET ${resourcePath} failed (${response.status}): ${message}`, apiKey));
  }
  return redactValue(parsed, apiKey);
}

function createClient(config, fetchImpl) {
  return {
    get(resourcePath) {
      return appwriteRequest({
        method: 'GET',
        path: resourcePath,
        endpoint: config.endpoint,
        projectId: config.projectId,
        apiKey: config.apiKey,
        fetchImpl,
      });
    },
    getBytes(resourcePath) {
      return appwriteRequest({
        method: 'GET',
        path: resourcePath,
        endpoint: config.endpoint,
        projectId: config.projectId,
        apiKey: config.apiKey,
        fetchImpl,
        binary: true,
      });
    },
  };
}

async function listAll(get, resourcePath, field, pageSize, orderAttribute = '$id') {
  return paginateList(async (cursor) => {
    const body = await get(withQueries(resourcePath, cursor, pageSize, orderAttribute));
    if (!body || !Array.isArray(body[field])) {
      throw new Error(`Unexpected list response: missing ${field}.`);
    }
    return { items: body[field] };
  }, pageSize, orderAttribute);
}

export function publicAuthUser(user) {
  if (!user || typeof user !== 'object') {
    throw new Error('Auth user record was not an object.');
  }
  const labels = Array.isArray(user.labels)
    ? user.labels.filter((label) => typeof label === 'string')
    : [];
  let status = null;
  if (typeof user.status === 'boolean' || typeof user.status === 'string' || typeof user.status === 'number') {
    status = user.status;
  }
  return {
    id: user.$id ?? user.id ?? null,
    email: user.email ?? null,
    name: user.name ?? null,
    createdAt: user.$createdAt ?? user.registration ?? null,
    labels,
    status,
  };
}

export function safeFileName(id) {
  const cleaned = String(id).replace(/[^A-Za-z0-9._-]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Unsafe id for a backup filename.');
  }
  return cleaned;
}

export function backupFolderName(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return [
    'backup-',
    String(date.getUTCFullYear()),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    'T',
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
    'Z',
  ].join('');
}

export function parseBackupFolderName(name) {
  const match = BACKUP_DIR_RE.exec(name);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  return new Date(Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  ));
}

export function isoWeekKey(date) {
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function monthKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function keepNewestPerBucket(sortedNewestFirst, slots, keyFn) {
  const seen = new Set();
  const kept = [];
  for (const copy of sortedNewestFirst) {
    const key = keyFn(copy.createdAt);
    if (seen.has(key)) continue;
    if (seen.size >= slots) continue;
    seen.add(key);
    kept.push(copy.id);
  }
  return kept;
}

export function selectCopiesToKeep(copies, {
  weeklySlots = WEEKLY_COPIES,
  monthlySlots = MONTHLY_COPIES,
} = {}) {
  const sorted = [...copies].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const kept = new Set([
    ...keepNewestPerBucket(sorted, weeklySlots, isoWeekKey),
    ...keepNewestPerBucket(sorted, monthlySlots, monthKey),
  ]);
  return kept;
}

export function resolveOutputDir(args, env, cwd = process.cwd()) {
  const chosen = (args && args.out) || (env && env.APPWRITE_BACKUP_DIR) || './backups';
  if (typeof chosen !== 'string' || chosen.trim() === '') {
    throw new Error('Backup folder is empty. Pass --out or set APPWRITE_BACKUP_DIR.');
  }
  const resolved = path.resolve(cwd, chosen.trim());
  if (resolved === path.parse(resolved).root) {
    throw new Error('Refusing to use the filesystem root as the backup folder.');
  }
  return resolved;
}

function assertDirectBackupChild(root, target) {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  if (path.dirname(resolvedTarget) !== resolvedRoot) {
    throw new Error('Refusing to delete a path that is not a direct child of the backup folder.');
  }
  if (!parseBackupFolderName(path.basename(resolvedTarget))) {
    throw new Error('Refusing to delete a path that is not a backup copy.');
  }
}

function copyInstant(manifest, folderDate) {
  const parsed = new Date(manifest.createdAt);
  if (Number.isNaN(parsed.getTime())) return folderDate;
  return parsed;
}

export async function pruneBackupFolder(outDir, options = {}) {
  const root = path.resolve(outDir);
  if (root === path.parse(root).root) {
    throw new Error('Refusing to prune the filesystem root.');
  }
  let dirents;
  try {
    dirents = await fs.readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new Error(`Backup folder does not exist: ${root}`);
    }
    throw error;
  }
  const copies = [];
  const skipped = [];
  for (const dirent of dirents) {
    if (dirent.isSymbolicLink() || !dirent.isDirectory()) {
      skipped.push(dirent.name);
      continue;
    }
    const folderDate = parseBackupFolderName(dirent.name);
    if (!folderDate) {
      skipped.push(dirent.name);
      continue;
    }
    const manifestPath = path.join(root, dirent.name, 'manifest.json');
    let manifest;
    try {
      manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    } catch {
      skipped.push(dirent.name);
      continue;
    }
    if (!isCompleteSnapshot(manifest)) {
      skipped.push(dirent.name);
      continue;
    }
    copies.push({
      id: dirent.name,
      createdAt: copyInstant(manifest, folderDate),
    });
  }
  const kept = selectCopiesToKeep(copies, options);
  const newest = [...copies].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  if (newest) kept.add(newest.id);
  const deleted = [];
  for (const copy of copies) {
    if (kept.has(copy.id)) continue;
    const target = path.join(root, copy.id);
    assertDirectBackupChild(root, target);
    await fs.rm(target, { recursive: true });
    deleted.push(copy.id);
  }
  return {
    kept: [...kept].sort(),
    deleted: deleted.sort(),
    skipped: skipped.sort(),
  };
}

async function writeJson(file, value, secret) {
  const safe = redactValue(value, secret);
  const text = `${JSON.stringify(safe, null, 2)}\n`;
  assertTextHasNoSecret(text, secret);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text, 'utf8');
  return Buffer.byteLength(text);
}

export async function runExport({
  env,
  outDir,
  withFiles = false,
  prune = false,
  fetchImpl = globalThis.fetch,
  now = new Date(),
  pageSize = PAGE_SIZE,
  stdout = () => {},
  storageFileSink = null,
  onProgress = null,
  folderName = null,
} = {}) {
  const config = requireBackupEnv(env);
  const client = createClient(config, fetchImpl);
  const root = path.resolve(outDir || resolveOutputDir({}, env));
  if (root === path.parse(root).root) {
    throw new Error('Refusing to use the filesystem root as the backup folder.');
  }
  const folder = folderName || backupFolderName(now);
  const copyDir = path.join(root, folder);
  await fs.mkdir(root, { recursive: true });
  try {
    await fs.mkdir(copyDir);
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      throw new Error(`Backup copy already exists: ${folder}`);
    }
    throw error;
  }

  const databasePath = `/tablesdb/${encodeURIComponent(config.databaseId)}`;
  const tables = await listAll(client.get, `${databasePath}/tables`, 'tables', pageSize);
  const tableEntries = [];
  const schemaTables = [];
  let payloadBytes = 0;
  const report = async (event) => {
    if (typeof onProgress === 'function') await onProgress(event);
  };
  for (const table of tables) {
    const tableId = table.$id;
    if (!tableId) throw new Error('A table list entry had no id.');
    await report({ phase: 'table', tableId });
    const fileName = `${safeFileName(tableId)}.json`;
    const relativeFile = path.posix.join('tables', fileName);
    const rows = await listAll(
      client.get,
      `${databasePath}/tables/${encodeURIComponent(tableId)}/rows`,
      'rows',
      pageSize,
    );
    payloadBytes += await writeJson(path.join(copyDir, 'tables', fileName), rows, config.apiKey);
    const columns = await listAll(
      client.get,
      `${databasePath}/tables/${encodeURIComponent(tableId)}/columns`,
      'columns',
      pageSize,
      'key',
    );
    const indexes = await listAll(
      client.get,
      `${databasePath}/tables/${encodeURIComponent(tableId)}/indexes`,
      'indexes',
      pageSize,
      'key',
    );
    schemaTables.push({
      id: tableId,
      name: table.name ?? tableId,
      columns,
      indexes,
    });
    tableEntries.push({
      id: tableId,
      name: table.name ?? tableId,
      rowCount: rows.length,
      file: relativeFile,
    });
  }
  const columnCount = schemaTables.reduce((sum, table) => sum + table.columns.length, 0);
  const indexCount = schemaTables.reduce((sum, table) => sum + table.indexes.length, 0);
  payloadBytes += await writeJson(path.join(copyDir, 'schema.json'), { tables: schemaTables }, config.apiKey);

  await report({ phase: 'users' });
  const users = await listAll(client.get, '/users', 'users', pageSize);
  const authUsers = users.map((user) => publicAuthUser(user));
  payloadBytes += await writeJson(path.join(copyDir, 'auth-users.json'), authUsers, config.apiKey);

  const storage = {
    included: false,
    fileCount: 0,
    buckets: [],
  };
  if (withFiles) {
    storage.included = true;
    const buckets = await listAll(client.get, '/storage/buckets', 'buckets', pageSize);
    for (const bucket of buckets) {
      const bucketId = bucket.$id;
      if (!bucketId) throw new Error('A bucket list entry had no id.');
      const files = await listAll(
        client.get,
        `/storage/buckets/${encodeURIComponent(bucketId)}/files`,
        'files',
        pageSize,
      );
      const fileEntries = [];
      for (const file of files) {
        const fileId = file.$id;
        if (!fileId) throw new Error('A storage file entry had no id.');
        await report({ phase: 'file', bucketId, fileId });
        const relativeFile = path.posix.join(
          'storage',
          safeFileName(bucketId),
          safeFileName(fileId),
        );
        const downloadPath = `/storage/buckets/${encodeURIComponent(bucketId)}/files/${encodeURIComponent(fileId)}/download`;
        let reportedSize;
        let storedBytes;
        if (typeof storageFileSink === 'function') {
          const decision = await storageFileSink({
            phase: 'before-download',
            bucketId,
            file,
            relativeFile,
          });
          if (decision && decision.skipDownload) {
            reportedSize = decision.size ?? file.sizeOriginal ?? file.size;
            if (typeof reportedSize !== 'number') {
              throw new Error(`Reused storage file ${fileId} is missing a size.`);
            }
            storedBytes = reportedSize;
          } else {
            const downloaded = await client.getBytes(downloadPath);
            reportedSize = file.sizeOriginal ?? file.size ?? downloaded.bytes.length;
            storedBytes = downloaded.bytes.length;
            await storageFileSink({
              phase: 'bytes',
              bucketId,
              file,
              relativeFile,
              bytes: downloaded.bytes,
            });
          }
        } else {
          const downloaded = await client.getBytes(downloadPath);
          reportedSize = file.sizeOriginal ?? file.size ?? downloaded.bytes.length;
          storedBytes = downloaded.bytes.length;
          const absolute = path.join(copyDir, ...relativeFile.split('/'));
          await fs.mkdir(path.dirname(absolute), { recursive: true });
          await fs.writeFile(absolute, downloaded.bytes);
        }
        payloadBytes += storedBytes;
        fileEntries.push({
          id: fileId,
          name: file.name ?? null,
          size: reportedSize,
          mimeType: file.mimeType ?? null,
          file: relativeFile,
        });
      }
      storage.buckets.push({
        id: bucketId,
        name: bucket.name ?? bucketId,
        fileCount: fileEntries.length,
        files: fileEntries,
      });
      storage.fileCount += fileEntries.length;
    }
  }

  const manifest = {
    format: BACKUP_FORMAT,
    version: 1,
    status: 'complete',
    createdAt: now.toISOString(),
    readOnly: true,
    schema: {
      file: 'schema.json',
      tableCount: schemaTables.length,
      columnCount,
      indexCount,
    },
    totalBytes: payloadBytes,
    endpointHost: config.endpointHost,
    projectId: config.projectId,
    databaseId: config.databaseId,
    tables: tableEntries,
    authUsers: {
      count: authUsers.length,
      file: 'auth-users.json',
      fields: ['id', 'email', 'name', 'createdAt', 'labels', 'status'],
      passwordsIncluded: false,
    },
    storage,
  };
  await writeJson(path.join(copyDir, 'manifest.json'), manifest, config.apiKey);

  let pruned = { kept: [], deleted: [], skipped: [] };
  if (prune) {
    pruned = await pruneBackupFolder(root);
  }

  const rowTotal = tableEntries.reduce((sum, table) => sum + table.rowCount, 0);
  const lines = [
    `copy=${folder}`,
    `tables=${tableEntries.length}`,
    `rows=${rowTotal}`,
    `authUsers=${authUsers.length}`,
    `storageFiles=${storage.fileCount}`,
    `pruned=${pruned.deleted.length}`,
  ];
  for (const line of lines) {
    assertTextHasNoSecret(line, config.apiKey);
    stdout(line);
  }
  return { folder, copyDir, manifest, pruned, lines };
}

function findDrillTable(manifest, drill, env) {
  const tables = Array.isArray(manifest.tables) ? manifest.tables : [];
  const wanted = drill.name.toLowerCase();
  const byName = tables.find((table) => {
    const id = String(table.id ?? '').toLowerCase();
    const name = String(table.name ?? '').toLowerCase();
    return id === wanted || name === wanted;
  });
  if (byName) return byName;
  const configured = env && typeof env[drill.env] === 'string' ? env[drill.env].trim() : '';
  if (!configured) return null;
  return tables.find((table) => table.id === configured || table.name === configured) ?? null;
}

export async function verifyManifestFiles(manifestPath) {
  const absoluteManifest = path.resolve(manifestPath);
  const manifest = JSON.parse(await fs.readFile(absoluteManifest, 'utf8'));
  const copyDir = path.dirname(absoluteManifest);
  if (manifest.status === 'partial') {
    return { ok: false, problems: ['partial copy'], manifest };
  }
  const problems = [];
  if (manifest.format !== BACKUP_FORMAT) {
    problems.push('manifest format is not a Nevermore backup.');
  }
  const tables = Array.isArray(manifest.tables) ? manifest.tables : [];
  for (const table of tables) {
    const filePath = path.resolve(copyDir, table.file);
    if (path.dirname(path.dirname(filePath)) !== copyDir && path.dirname(filePath) !== path.join(copyDir, 'tables')) {
      problems.push(`${table.id}: table file is outside the backup copy.`);
      continue;
    }
    const rows = JSON.parse(await fs.readFile(filePath, 'utf8'));
    if (!Array.isArray(rows) || rows.length !== table.rowCount) {
      const actual = Array.isArray(rows) ? rows.length : 'not-an-array';
      problems.push(`${table.id}: file has ${actual}, manifest says ${table.rowCount}`);
    }
  }
  const usersPath = path.resolve(copyDir, manifest.authUsers?.file || 'auth-users.json');
  if (path.dirname(usersPath) !== copyDir) {
    problems.push('auth user file is outside the backup copy.');
  } else {
    const users = JSON.parse(await fs.readFile(usersPath, 'utf8'));
    if (!Array.isArray(users) || users.length !== manifest.authUsers?.count) {
      problems.push('auth user count does not match the manifest.');
    }
    for (const user of Array.isArray(users) ? users : []) {
      const keys = Object.keys(user);
      for (const forbidden of ['password', 'hash', 'hashOptions']) {
        if (keys.includes(forbidden)) {
          problems.push(`auth user file contains ${forbidden}.`);
        }
      }
    }
  }
  if (manifest.storage?.included) {
    for (const bucket of manifest.storage.buckets || []) {
      for (const file of bucket.files || []) {
        const filePath = path.resolve(copyDir, file.file);
        try {
          await fs.access(filePath);
        } catch {
          problems.push(`missing storage file ${file.file}`);
        }
      }
    }
  }
  return { ok: problems.length === 0, problems, manifest };
}

export async function compareToDatabase({ manifestPath, env, fetchImpl = globalThis.fetch } = {}) {
  const config = requireBackupEnv(env);
  const started = Date.now();
  const manifest = JSON.parse(await fs.readFile(path.resolve(manifestPath), 'utf8'));
  const client = createClient(config, fetchImpl);
  const results = [];
  for (const drill of DRILL_TABLES) {
    const entry = findDrillTable(manifest, drill, env);
    if (!entry) {
      results.push({
        table: drill.name,
        expected: null,
        actual: null,
        match: false,
        note: 'missing from manifest',
      });
      continue;
    }
    const body = await client.get(withQueries(
      `/tablesdb/${encodeURIComponent(config.databaseId)}/tables/${encodeURIComponent(entry.id)}/rows`,
      '',
      1,
    ));
    if (typeof body?.total !== 'number') {
      throw new Error(`Row total missing for table ${entry.id}.`);
    }
    results.push({
      table: drill.name,
      expected: entry.rowCount,
      actual: body.total,
      match: body.total === entry.rowCount,
    });
  }
  return {
    results,
    elapsedMs: Date.now() - started,
    databaseId: config.databaseId,
  };
}

export function parseArgs(argv) {
  const tokens = argv.slice(2);
  const args = {
    command: 'export',
    out: null,
    withFiles: false,
    prune: false,
    manifest: null,
  };
  const commands = new Set(['export', 'prune', 'verify-manifest', 'compare']);
  if (tokens[0] && commands.has(tokens[0])) {
    args.command = tokens.shift();
  }
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === '--with-files') {
      args.withFiles = true;
    } else if (token === '--prune') {
      args.prune = true;
    } else if (token === '--out') {
      args.out = tokens[index + 1];
      index += 1;
      if (!args.out) throw new Error('Pass a folder after --out.');
    } else if (token === '--manifest') {
      args.manifest = tokens[index + 1];
      index += 1;
      if (!args.manifest) throw new Error('Pass a manifest.json path after --manifest.');
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  return args;
}

export async function main(argv = process.argv, env = process.env, io = {}) {
  const args = parseArgs(argv);
  const log = io.stdout || ((line) => console.log(line));
  if (args.command === 'prune') {
    const outDir = resolveOutputDir(args, env);
    const result = await pruneBackupFolder(outDir);
    log(`pruned=${result.deleted.length} kept=${result.kept.length}`);
    return result;
  }
  if (args.command === 'verify-manifest') {
    if (!args.manifest) throw new Error('Pass --manifest with the backup manifest.json path.');
    const result = await verifyManifestFiles(args.manifest);
    log(result.ok ? 'verify=ok' : 'verify=fail');
    for (const problem of result.problems) log(`problem=${problem}`);
    if (!result.ok) {
      const error = new Error('Backup manifest does not match the exported files.');
      error.exitCode = 2;
      throw error;
    }
    return result;
  }
  if (args.command === 'compare') {
    if (!args.manifest) throw new Error('Pass --manifest with the backup manifest.json path.');
    const report = await compareToDatabase({
      manifestPath: args.manifest,
      env,
      fetchImpl: io.fetchImpl,
    });
    for (const row of report.results) {
      log(`table=${row.table} expected=${row.expected} actual=${row.actual} match=${row.match}`);
    }
    log(`elapsedMs=${report.elapsedMs}`);
    log(`databaseId=${report.databaseId}`);
    if (report.results.some((row) => !row.match)) {
      const error = new Error('Row counts do not match the manifest.');
      error.exitCode = 2;
      throw error;
    }
    return report;
  }
  if (args.command !== 'export') {
    throw new Error(`Unknown command: ${args.command}`);
  }
  return runExport({
    env,
    outDir: resolveOutputDir(args, env),
    withFiles: args.withFiles,
    prune: args.prune,
    fetchImpl: io.fetchImpl,
    stdout: log,
  });
}

function isCliEntry() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (isCliEntry()) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : 'Backup failed';
    console.error(message);
    process.exit(error.exitCode || 1);
  });
}
