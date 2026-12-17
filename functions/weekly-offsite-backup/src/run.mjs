/**
 * Weekly off-site backup.
 * Reuses scripts/backup-appwrite.mjs for the read-only export and the
 * 4-week / 6-month prune rules. Uploads one dated folder to an S3-compatible
 * bucket (Cloudflare R2 or Backblaze B2). Secrets stay in the error text
 * only as [redacted].
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadExportModule } from './load-export.mjs';
import { createS3Client } from './s3.mjs';

export const FUNCTION_TIMEOUT_SECONDS = 900;
export const TIMEOUT_MARGIN_SECONDS = 60;
export const READ_ONLY_SCOPES = [
  'tables.read',
  'rows.read',
  'users.read',
  'buckets.read',
  'files.read',
];

export const REQUIRED_FUNCTION_VARIABLES = [
  'APPWRITE_ENDPOINT',
  'APPWRITE_PROJECT_ID',
  'APPWRITE_DATABASE_ID',
  'APPWRITE_BACKUP_API_KEY',
  'APPWRITE_STORAGE_BUCKET_ID',
  'BACKUP_TARGET_ENDPOINT',
  'BACKUP_TARGET_REGION',
  'BACKUP_TARGET_BUCKET',
  'BACKUP_TARGET_ACCESS_KEY_ID',
  'BACKUP_TARGET_SECRET_ACCESS_KEY',
  'BACKUP_FUNCTION_TIMEOUT_SECONDS',
];

export const OPTIONAL_FUNCTION_VARIABLES = [
  'BACKUP_TARGET_PREFIX',
  'BACKUP_TARGET_FORCE_PATH_STYLE',
  'BACKUP_FULL_FILE_DOWNLOAD',
];

export function stripSecrets(text, secrets) {
  let out = typeof text === 'string' ? text : String(text ?? '');
  for (const secret of secrets || []) {
    if (typeof secret === 'string' && secret.length >= 8) {
      out = out.split(secret).join('[redacted]');
    }
  }
  return out;
}

function secretsFromEnv(env) {
  const source = env || {};
  return [
    source.APPWRITE_BACKUP_API_KEY,
    source.BACKUP_TARGET_ACCESS_KEY_ID,
    source.BACKUP_TARGET_SECRET_ACCESS_KEY,
  ];
}

function requiredText(source, name) {
  const value = source[name];
  if (typeof value !== 'string' || value.trim() === '') return null;
  return value.trim();
}

function cleanPrefix(value) {
  if (typeof value !== 'string' || value.trim() === '') return '';
  const prefix = value.trim().replace(/^\/+|\/+$/g, '');
  if (!prefix) return '';
  if (prefix.split('/').some((part) => part === '' || part === '.' || part === '..')) {
    throw new Error('BACKUP_TARGET_PREFIX has an empty or parent path segment.');
  }
  return prefix;
}

function flag(value, name, defaultValue) {
  if (typeof value !== 'string' || value.trim() === '') return defaultValue;
  const text = value.trim().toLowerCase();
  if (text === '1' || text === 'true') return true;
  if (text === '0' || text === 'false') return false;
  throw new Error(`${name} must be 1 or 0.`);
}

export function readFunctionConfig(env) {
  const source = env || {};
  const missing = REQUIRED_FUNCTION_VARIABLES.filter((name) => !requiredText(source, name));
  if (missing.length > 0) {
    throw new Error(`Missing required function variable(s): ${missing.join(', ')}.`);
  }
  const timeoutSeconds = Number(requiredText(source, 'BACKUP_FUNCTION_TIMEOUT_SECONDS'));
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 120 || timeoutSeconds > 3600) {
    throw new Error(
      'BACKUP_FUNCTION_TIMEOUT_SECONDS must be a whole number of seconds from 120 through 3600, matching the function timeout.',
    );
  }
  const endpoint = requiredText(source, 'BACKUP_TARGET_ENDPOINT');
  let targetUrl;
  try {
    targetUrl = new URL(endpoint);
  } catch {
    throw new Error('BACKUP_TARGET_ENDPOINT is not a valid URL.');
  }
  if (targetUrl.protocol !== 'https:') {
    throw new Error('BACKUP_TARGET_ENDPOINT must use https.');
  }
  if (targetUrl.username || targetUrl.password || targetUrl.search || targetUrl.hash) {
    throw new Error('BACKUP_TARGET_ENDPOINT must not include credentials, a query, or a hash.');
  }
  if (targetUrl.pathname !== '/' && targetUrl.pathname !== '') {
    throw new Error('BACKUP_TARGET_ENDPOINT must not include a path.');
  }
  const region = requiredText(source, 'BACKUP_TARGET_REGION');
  if (region.includes('/')) throw new Error('BACKUP_TARGET_REGION must not include a slash.');
  const bucket = requiredText(source, 'BACKUP_TARGET_BUCKET');
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new Error('BACKUP_TARGET_BUCKET must be a DNS-style bucket name.');
  }
  const secrets = secretsFromEnv(source).map((value) => (typeof value === 'string' ? value.trim() : ''));
  for (const secret of secrets) {
    if (secret && endpoint.includes(secret)) {
      throw new Error('BACKUP_TARGET_ENDPOINT must not contain a key.');
    }
  }
  return {
    timeoutSeconds,
    bucketId: requiredText(source, 'APPWRITE_STORAGE_BUCKET_ID'),
    prefix: cleanPrefix(source.BACKUP_TARGET_PREFIX),
    forcePathStyle: flag(source.BACKUP_TARGET_FORCE_PATH_STYLE, 'BACKUP_TARGET_FORCE_PATH_STYLE', true),
    fullFileDownload: flag(source.BACKUP_FULL_FILE_DOWNLOAD, 'BACKUP_FULL_FILE_DOWNLOAD', false),
    s3: {
      endpoint: targetUrl.origin,
      region,
      bucket,
      accessKeyId: requiredText(source, 'BACKUP_TARGET_ACCESS_KEY_ID'),
      secretAccessKey: requiredText(source, 'BACKUP_TARGET_SECRET_ACCESS_KEY'),
    },
    secrets,
  };
}

function joinKey(prefix, ...parts) {
  return [prefix, ...parts].filter((part) => part).join('/');
}

function relativeKey(fullKey, prefix) {
  if (!prefix) return fullKey;
  const head = `${prefix}/`;
  if (!fullKey.startsWith(head)) return null;
  return fullKey.slice(head.length);
}

function assertDeletableBackupKey(fullKey, prefix) {
  const relative = relativeKey(fullKey, prefix);
  if (!relative) throw new Error('Refusing to delete an object outside the backup prefix.');
  const folder = relative.split('/')[0];
  if (!/^backup-\d{8}T\d{6}Z$/.test(folder) || !relative.startsWith(`${folder}/`)) {
    throw new Error('Refusing to delete an object outside a backup folder.');
  }
}

export function assertWithinTimeout(startedAt, timeoutSeconds, nowMs = Date.now()) {
  const budgetMs = timeoutSeconds * 1000 - TIMEOUT_MARGIN_SECONDS * 1000;
  if (budgetMs <= 0) {
    throw new Error(
      `Function timeout ${timeoutSeconds}s is shorter than the ${TIMEOUT_MARGIN_SECONDS}s safety margin.`,
    );
  }
  if (nowMs - startedAt >= budgetMs) {
    throw new Error(
      `Stopping: this run is within ${TIMEOUT_MARGIN_SECONDS}s of the ${timeoutSeconds}s function timeout. Unchanged storage files are copied inside the bucket; a run that still gets this close needs a higher timeout before the next weekly copy.`,
    );
  }
}

async function walkFiles(dir) {
  const files = [];
  async function walk(current) {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) throw new Error('Refusing to upload a symbolic link.');
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) files.push(full);
    }
  }
  await walk(dir);
  return files;
}

function previousFileIndex(manifest) {
  const index = new Map();
  const buckets = manifest && manifest.storage && Array.isArray(manifest.storage.buckets)
    ? manifest.storage.buckets
    : [];
  for (const bucket of buckets) {
    for (const file of bucket.files || []) {
      if (!file || !file.id || !file.file || typeof file.size !== 'number') continue;
      index.set(`${bucket.id}/${file.id}`, {
        size: file.size,
        relativeFile: file.file,
      });
    }
  }
  return index;
}

export async function pruneOffsiteCopies({ s3, prefix, exportApi }) {
  const { selectCopiesToKeep, parseBackupFolderName, BACKUP_FORMAT } = exportApi;
  const listed = await s3.listObjects({ prefix: prefix ? `${prefix}/` : '' });
  const groups = new Map();
  for (const item of listed) {
    const relative = relativeKey(item.key, prefix);
    if (!relative) continue;
    const folder = relative.split('/')[0];
    if (!parseBackupFolderName(folder) || !relative.startsWith(`${folder}/`)) continue;
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder).push(item.key);
  }
  const copies = [];
  const skipped = [];
  for (const [folder, keys] of groups) {
    const manifestKey = joinKey(prefix, folder, 'manifest.json');
    if (!keys.includes(manifestKey)) {
      skipped.push(folder);
      continue;
    }
    let manifest;
    try {
      manifest = JSON.parse((await s3.getObject({ key: manifestKey })).toString('utf8'));
    } catch {
      skipped.push(folder);
      continue;
    }
    if (!exportApi.isCompleteSnapshot(manifest)) {
      skipped.push(folder);
      continue;
    }
    const folderDate = parseBackupFolderName(folder);
    const createdAt = new Date(manifest.createdAt);
    copies.push({
      id: folder,
      createdAt: Number.isNaN(createdAt.getTime()) ? folderDate : createdAt,
      keys,
    });
  }
  const kept = selectCopiesToKeep(copies.map((copy) => ({ id: copy.id, createdAt: copy.createdAt })));
  const newestComplete = [...copies].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  if (newestComplete) kept.add(newestComplete.id);
  const deleteKeys = [];
  const deleted = [];
  for (const copy of copies) {
    if (kept.has(copy.id)) continue;
    for (const key of copy.keys) {
      assertDeletableBackupKey(key, prefix);
      deleteKeys.push(key);
    }
    deleted.push(copy.id);
  }
  if (deleteKeys.length > 0) await s3.deleteObjects(deleteKeys);
  return {
    kept: [...kept].sort(),
    deleted: deleted.sort(),
    skipped: skipped.sort(),
  };
}

async function readManifest(s3, key) {
  try {
    return JSON.parse((await s3.getObject({ key })).toString('utf8'));
  } catch {
    return null;
  }
}

async function inspectBackupFolders(s3, prefix, exportApi) {
  const listed = await s3.listObjects({ prefix: prefix ? `${prefix}/` : '' });
  const groups = new Map();
  for (const item of listed) {
    const relative = relativeKey(item.key, prefix);
    if (!relative) continue;
    const folder = relative.split('/')[0];
    if (!exportApi.parseBackupFolderName(folder) || !relative.startsWith(`${folder}/`)) continue;
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder).push(item);
  }
  const folders = [];
  for (const [name, items] of groups) {
    const manifestKey = joinKey(prefix, name, 'manifest.json');
    const hasManifest = items.some((item) => item.key === manifestKey);
    const manifest = hasManifest ? await readManifest(s3, manifestKey) : null;
    const storage = new Map();
    for (const item of items) {
      const relative = relativeKey(item.key, prefix);
      if (!relative.startsWith(`${name}/storage/`)) continue;
      storage.set(relative.slice(name.length + 1), item.size);
    }
    folders.push({
      name,
      manifest,
      hasStorage: storage.size > 0,
      storage,
    });
  }
  folders.sort((a, b) => b.name.localeCompare(a.name));
  return folders;
}

function isResumable(folder, exportApi) {
  if (exportApi.isCompleteSnapshot(folder.manifest)) return false;
  return folder.manifest?.status === 'partial' || folder.hasStorage;
}

export async function runWeeklyBackup({
  env,
  fetchImpl,
  s3Fetch,
  now = new Date(),
  startedAt = Date.now(),
  timeoutSeconds,
  loadModule = loadExportModule,
} = {}) {
  const config = readFunctionConfig(env);
  const limit = timeoutSeconds ?? config.timeoutSeconds;
  assertWithinTimeout(startedAt, limit);
  const exportApi = await loadModule();
  const redact = (text) => stripSecrets(text, config.secrets);
  const s3 = createS3Client({
    ...config.s3,
    forcePathStyle: config.forcePathStyle,
    fetchImpl: s3Fetch,
    redact,
  });
  const inspected = await inspectBackupFolders(s3, config.prefix, exportApi);
  const resume = inspected.find((item) => isResumable(item, exportApi)) || null;
  const folder = resume ? resume.name : exportApi.backupFolderName(now);
  const folderPrefix = joinKey(config.prefix, folder);
  if (!resume && inspected.some((item) => item.name === folder && exportApi.isCompleteSnapshot(item.manifest))) {
    throw new Error(`Backup copy already exists: ${folder}`);
  }
  const previous = config.fullFileDownload
    ? null
    : inspected.find((item) => item.name !== folder && exportApi.isCompleteSnapshot(item.manifest));
  const previousFiles = previous ? previousFileIndex(previous.manifest) : new Map();
  const present = new Map(resume && !config.fullFileDownload ? resume.storage : []);
  const storedFiles = [];
  for (const [relativeFile, size] of present) {
    const parts = relativeFile.split('/');
    if (parts.length !== 3 || parts[0] !== 'storage') continue;
    storedFiles.push({
      bucketId: parts[1],
      id: parts[2],
      name: null,
      mimeType: null,
      size,
      relativeFile,
    });
  }
  const snapshotKeys = [];
  let reusedFiles = 0;
  let downloadedFiles = 0;
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'nevermore-offsite-'));
  let manifestUploaded = false;
  const rememberFile = (event, size) => {
    const record = {
      bucketId: event.bucketId,
      id: event.file.$id,
      name: event.file.name ?? null,
      mimeType: event.file.mimeType ?? null,
      size,
      relativeFile: event.relativeFile,
    };
    const existing = storedFiles.find((file) => file.relativeFile === event.relativeFile);
    if (existing) Object.assign(existing, record);
    else storedFiles.push(record);
  };
  const writePartialManifest = async () => {
    if (storedFiles.length === 0 && present.size === 0) return;
    const buckets = new Map();
    for (const file of storedFiles) {
      if (!buckets.has(file.bucketId)) buckets.set(file.bucketId, []);
      buckets.get(file.bucketId).push({
        id: file.id,
        name: file.name,
        size: file.size,
        mimeType: file.mimeType,
        file: file.relativeFile,
      });
    }
    const body = {
      format: exportApi.BACKUP_FORMAT,
      version: 1,
      status: 'partial',
      createdAt: now.toISOString(),
      readOnly: true,
      storage: {
        included: true,
        fileCount: storedFiles.length,
        buckets: [...buckets].map(([id, files]) => ({
          id,
          name: id,
          fileCount: files.length,
          files,
        })),
      },
    };
    await s3.putObject({
      key: joinKey(folderPrefix, 'manifest.json'),
      body: Buffer.from(`${JSON.stringify(body, null, 2)}\n`),
      contentType: 'application/json',
    });
  };
  try {
    const sink = async (event) => {
      assertWithinTimeout(startedAt, limit);
      const key = joinKey(folderPrefix, event.relativeFile);
      const size = event.file.sizeOriginal ?? event.file.size;
      if (event.phase === 'before-download') {
        if (!config.fullFileDownload && present.get(event.relativeFile) === size) {
          reusedFiles += 1;
          return { skipDownload: true, size };
        }
        const prior = previousFiles.get(`${event.bucketId}/${event.file.$id}`);
        if (!config.fullFileDownload && previous && prior && prior.size === size) {
          const sourceKey = joinKey(config.prefix, previous.name, prior.relativeFile);
          await s3.copyObject({ sourceKey, key });
          present.set(event.relativeFile, size);
          rememberFile(event, size);
          reusedFiles += 1;
          return { skipDownload: true, size };
        }
        return { skipDownload: false };
      }
      await s3.putObject({
        key,
        body: event.bytes,
        contentType: event.file.mimeType || 'application/octet-stream',
      });
      present.set(event.relativeFile, event.bytes.length);
      rememberFile(event, event.bytes.length);
      downloadedFiles += 1;
      return null;
    };
    const result = await exportApi.runExport({
      env,
      outDir: tmp,
      withFiles: true,
      fetchImpl,
      now,
      folderName: folder,
      stdout: () => {},
      storageFileSink: sink,
      onProgress: () => assertWithinTimeout(startedAt, limit),
    });
    const bucketIds = result.manifest.storage.buckets.map((bucket) => bucket.id);
    if (!result.manifest.storage.included || !bucketIds.includes(config.bucketId)) {
      throw new Error(
        `Storage export did not include the required bucket ${config.bucketId}.`,
      );
    }
    const files = await walkFiles(result.copyDir);
    const manifestPath = path.join(result.copyDir, 'manifest.json');
    for (const file of files) {
      if (file === manifestPath) continue;
      if (path.relative(result.copyDir, file).split(path.sep).join('/').startsWith('storage/')) continue;
      assertWithinTimeout(startedAt, limit);
      const relative = path.relative(result.copyDir, file).split(path.sep).join('/');
      const key = joinKey(folderPrefix, relative);
      const body = await fs.readFile(file);
      await s3.putObject({
        key,
        body,
        contentType: relative.endsWith('.json') ? 'application/json' : 'application/octet-stream',
      });
      snapshotKeys.push(key);
    }
    assertWithinTimeout(startedAt, limit);
    const manifestBody = await fs.readFile(manifestPath);
    const completeManifest = JSON.parse(manifestBody.toString('utf8'));
    if (completeManifest.status !== 'complete') {
      throw new Error('Refusing to publish a snapshot whose manifest is not complete.');
    }
    await s3.putObject({
      key: joinKey(folderPrefix, 'manifest.json'),
      body: manifestBody,
      contentType: 'application/json',
    });
    manifestUploaded = true;
    const pruned = await pruneOffsiteCopies({ s3, prefix: config.prefix, exportApi });
    const rowTotal = result.manifest.tables.reduce((sum, table) => sum + table.rowCount, 0);
    return {
      folder,
      tables: result.manifest.tables.length,
      rows: rowTotal,
      authUsers: result.manifest.authUsers.count,
      storageFiles: result.manifest.storage.fileCount,
      totalBytes: result.manifest.totalBytes,
      reusedFiles,
      downloadedFiles,
      pruned,
    };
  } catch (error) {
    if (!manifestUploaded) {
      try {
        if (snapshotKeys.length > 0) await s3.deleteObjects(snapshotKeys);
        await writePartialManifest();
      } catch (rollbackError) {
        const reason = redact(error instanceof Error ? error.message : 'Backup failed');
        const extra = redact(rollbackError instanceof Error ? rollbackError.message : 'partial manifest failed');
        throw new Error(`${reason}\nKeeping partial files in ${folder} failed: ${extra}`);
      }
      if (present.size > 0 && error instanceof Error) {
        error.message = `Partial off-site copy ${folder} kept ${present.size} uploaded file(s) for the next run. ${redact(error.message)}`;
      }
    } else if (error instanceof Error) {
      error.message = `Off-site copy ${folder} was uploaded, then prune failed: ${redact(error.message)}`;
    }
    throw error;
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

export function summaryLine(result) {
  return [
    `copy=${result.folder}`,
    `tables=${result.tables}`,
    `rows=${result.rows}`,
    `authUsers=${result.authUsers}`,
    `storageFiles=${result.storageFiles}`,
    `totalBytes=${result.totalBytes}`,
    `reusedFiles=${result.reusedFiles}`,
    `downloadedFiles=${result.downloadedFiles}`,
    `pruned=${result.pruned.deleted.length}`,
  ].join(' ');
}

export async function handleExecution({
  res,
  log,
  error,
  env = process.env,
  fetchImpl,
  s3Fetch,
  now,
  startedAt,
  timeoutSeconds,
} = {}) {
  const writeLog = typeof log === 'function' ? log : () => {};
  const writeError = typeof error === 'function' ? error : () => {};
  try {
    const result = await runWeeklyBackup({
      env,
      fetchImpl,
      s3Fetch,
      now,
      startedAt,
      timeoutSeconds,
    });
    const line = stripSecrets(summaryLine(result), secretsFromEnv(env));
    writeLog(line);
    const body = { ok: true, folder: result.folder, totalBytes: result.totalBytes };
    if (res && typeof res.json === 'function') return res.json(body, 200);
    return body;
  } catch (failure) {
    const reason = stripSecrets(
      failure instanceof Error ? failure.message : 'Backup failed',
      secretsFromEnv(env),
    );
    writeError(reason);
    throw new Error(reason);
  }
}
