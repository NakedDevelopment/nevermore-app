import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { exportModulePaths, loadExportModule } from './load-export.mjs';
import { stageBackupSource } from '../stage.mjs';
import {
  FUNCTION_TIMEOUT_SECONDS,
  OPTIONAL_FUNCTION_VARIABLES,
  READ_ONLY_SCOPES,
  REQUIRED_FUNCTION_VARIABLES,
  handleExecution,
  pruneOffsiteCopies,
  readFunctionConfig,
  runWeeklyBackup,
} from './run.mjs';
import { createS3Client, sha256Hex, signV4 } from './s3.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const SECRET = 'test-only-secret-access-key';
const ACCESS_KEY = 'test-only-access-key';
const APPWRITE_KEY = 'test-only-appwrite-key';
const DYNAMIC_KEY = 'test-only-dynamic-key';

const ENV = {
  APPWRITE_ENDPOINT: 'https://backup.test/v1',
  APPWRITE_PROJECT_ID: 'project_test',
  APPWRITE_DATABASE_ID: 'database_test',
  APPWRITE_BACKUP_API_KEY: APPWRITE_KEY,
  APPWRITE_STORAGE_BUCKET_ID: 'audio',
  BACKUP_TARGET_ENDPOINT: 'https://s3.test',
  BACKUP_TARGET_REGION: 'auto',
  BACKUP_TARGET_BUCKET: 'backup-bucket',
  BACKUP_TARGET_ACCESS_KEY_ID: ACCESS_KEY,
  BACKUP_TARGET_SECRET_ACCESS_KEY: SECRET,
  BACKUP_FUNCTION_TIMEOUT_SECONDS: '900',
  BACKUP_TARGET_PREFIX: 'nevermore',
  BACKUP_TARGET_FORCE_PATH_STYLE: '1',
  BACKUP_FULL_FILE_DOWNLOAD: '0',
};

function decodeXml(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function createFakeS3({ failPut = false, failDelete = false } = {}) {
  const objects = new Map();
  const copies = [];
  let puts = 0;
  async function fetchImpl(url, init = {}) {
    const method = init.method || 'GET';
    const headers = {};
    for (const [name, value] of Object.entries(init.headers || {})) {
      headers[name.toLowerCase()] = value;
    }
    assert.equal(String(headers.authorization || '').includes(SECRET), false);
    assert.match(headers.authorization || '', /^AWS4-HMAC-SHA256 /);
    const payload = init.body ? Buffer.from(init.body) : Buffer.alloc(0);
    assert.equal(headers['x-amz-content-sha256'], createHash('sha256').update(payload).digest('hex'));
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
    assert.equal(segments[0], 'backup-bucket');
    const key = segments.slice(1).join('/');
    const xml = (body, status = 200) => ({
      ok: status < 300,
      status,
      async text() { return body; },
      async arrayBuffer() { return Buffer.from(body); },
    });
    if (method === 'GET' && parsed.searchParams.get('list-type') === '2') {
      const prefix = parsed.searchParams.get('prefix') || '';
      const maxKeys = Number(parsed.searchParams.get('max-keys') || 1000);
      const start = Number(String(parsed.searchParams.get('continuation-token') || '').replace('next:', '')) || 0;
      const keys = [...objects.keys()].filter((item) => item.startsWith(prefix)).sort();
      const slice = keys.slice(start, start + maxKeys);
      const truncated = start + maxKeys < keys.length;
      const token = truncated ? `next:${start + maxKeys}` : '';
      const body = [
        '<ListBucketResult>',
        ...slice.map((item) => `<Contents><Key>${item}</Key><Size>${objects.get(item).length}</Size></Contents>`),
        `<IsTruncated>${truncated}</IsTruncated>`,
        token ? `<NextContinuationToken>${token}</NextContinuationToken>` : '',
        '</ListBucketResult>',
      ].join('');
      return xml(body);
    }
    if (method === 'POST' && parsed.searchParams.has('delete')) {
      if (failDelete) return xml(`<Error><Message>denied ${SECRET}</Message></Error>`, 500);
      const keys = [...payload.toString().matchAll(/<Key>([\s\S]*?)<\/Key>/g)].map((match) => decodeXml(match[1]));
      for (const item of keys) objects.delete(item);
      return xml('<DeleteResult></DeleteResult>');
    }
    if (method === 'PUT' && headers['x-amz-copy-source']) {
      const source = headers['x-amz-copy-source'].replace(/^\//, '');
      const sourceKey = source.split('/').slice(1).map((part) => decodeURIComponent(part)).join('/');
      if (!objects.has(sourceKey)) return xml('<Error><Message>missing</Message></Error>', 404);
      objects.set(key, Buffer.from(objects.get(sourceKey)));
      copies.push({ from: sourceKey, to: key });
      return xml('<CopyObjectResult></CopyObjectResult>');
    }
    if (method === 'PUT') {
      puts += 1;
      if (failPut) return xml(`<Error><Message>denied ${SECRET}</Message></Error>`, 500);
      objects.set(key, Buffer.from(payload));
      return xml('');
    }
    if (method === 'GET') {
      if (!objects.has(key)) return xml('<Error><Message>missing</Message></Error>', 404);
      const body = objects.get(key);
      return {
        ok: true,
        status: 200,
        async text() { return body.toString('utf8'); },
        async arrayBuffer() { return body; },
      };
    }
    throw new Error(`unexpected S3 ${method} ${parsed.pathname}`);
  }
  return { fetchImpl, objects, copies, puts: () => puts };
}

function createAppwrite({ files = null, failDownloadIds = [] } = {}) {
  const calls = [];
  const fileBytes = Buffer.from('audio-bytes');
  const fileList = files || [{
    $id: 'file1',
    name: 'day1.mp3',
    sizeOriginal: fileBytes.length,
    mimeType: 'audio/mpeg',
  }];
  async function fetchImpl(url, init) {
    calls.push({ method: init.method, url, headers: init.headers || {} });
    assert.equal(init.method, 'GET');
    assert.equal(init.body, undefined);
    assert.equal(init.headers['X-Appwrite-Key'], APPWRITE_KEY);
    assert.notEqual(init.headers['X-Appwrite-Key'], DYNAMIC_KEY);
    const pathname = new URL(url).pathname;
    const json = (body) => ({
      ok: true,
      status: 200,
      async text() { return JSON.stringify(body); },
      async arrayBuffer() { return Buffer.from(JSON.stringify(body)); },
    });
    if (pathname === '/v1/tablesdb/database_test/tables') {
      return json({
        total: 2,
        tables: [
          { $id: 'user_profiles', name: 'user_profiles' },
          { $id: 'invitations', name: 'invitations' },
        ],
      });
    }
    if (pathname.endsWith('/tables/user_profiles/rows')) {
      return json({ total: 1, rows: [{ $id: 'p1', displayName: 'A' }] });
    }
    if (pathname.endsWith('/tables/invitations/rows')) {
      return json({ total: 0, rows: [] });
    }
    if (pathname === '/v1/users') {
      return json({
        total: 1,
        users: [{
          $id: 'u1',
          email: 'a@example.com',
          name: 'A',
          $createdAt: '2026-01-01T00:00:00.000Z',
          password: 'hash-a',
          hash: 'secret-hash',
          hashOptions: { type: 'argon2' },
          labels: ['member'],
          status: true,
        }],
      });
    }
    if (pathname === '/v1/storage/buckets') {
      return json({ total: 1, buckets: [{ $id: 'audio', name: 'audio' }] });
    }
    if (pathname.endsWith('/columns')) return json({ total: 0, columns: [] });
    if (pathname.endsWith('/indexes')) return json({ total: 0, indexes: [] });
    if (pathname === '/v1/storage/buckets/audio/files') {
      return json({ total: fileList.length, files: fileList });
    }
    const download = pathname.match(/^\/v1\/storage\/buckets\/audio\/files\/([^/]+)\/download$/);
    if (download) {
      const fileId = decodeURIComponent(download[1]);
      if (failDownloadIds.includes(fileId)) {
        return {
          ok: false,
          status: 500,
          async text() { return JSON.stringify({ message: `download failed ${fileId}` }); },
          async arrayBuffer() { return Buffer.from(''); },
        };
      }
      return {
        ok: true,
        status: 200,
        async text() { return ''; },
        async arrayBuffer() { return fileBytes; },
      };
    }
    throw new Error(`unexpected Appwrite URL ${pathname}`);
  }
  return { fetchImpl, calls, fileBytes };
}

function folderKey(folder, relative) {
  return `nevermore/${folder}/${relative}`;
}

test('signer locks the canonical request and does not put the secret in the signature header', () => {
  const payloadHash = sha256Hex(Buffer.from('{}'));
  const signed = signV4({
    method: 'PUT',
    canonicalUri: '/backup-bucket/nevermore/manifest.json',
    canonicalQuery: '',
    headers: {
      host: 's3.test',
      'content-type': 'application/json',
      'x-amz-date': '20261216T020000Z',
      'x-amz-content-sha256': payloadHash,
    },
    payloadHash,
    accessKeyId: ACCESS_KEY,
    secretAccessKey: SECRET,
    region: 'auto',
    amzDate: '20261216T020000Z',
  });
  assert.equal(signed.canonicalRequest, [
    'PUT',
    '/backup-bucket/nevermore/manifest.json',
    '',
    'content-type:application/json',
    'host:s3.test',
    'x-amz-content-sha256:44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
    'x-amz-date:20261216T020000Z',
    '',
    'content-type;host;x-amz-content-sha256;x-amz-date',
    '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
  ].join('\n'));
  assert.equal(signed.signature, 'cbefd808d901b800d27d7e2a406761270ce43d9d44f58697a426f283b20b16ff');
  assert.equal(signed.authorization.includes(SECRET), false);
});

test('listObjects follows a continuation token', async () => {
  const fake = createFakeS3();
  const client = createS3Client({
    endpoint: 'https://s3.test',
    region: 'auto',
    bucket: 'backup-bucket',
    accessKeyId: ACCESS_KEY,
    secretAccessKey: SECRET,
    forcePathStyle: true,
    fetchImpl: fake.fetchImpl,
    maxKeys: 1,
  });
  await client.putObject({ key: 'nevermore/a.txt', body: Buffer.from('a') });
  await client.putObject({ key: 'nevermore/b.txt', body: Buffer.from('b') });
  const listed = await client.listObjects({ prefix: 'nevermore/' });
  assert.deepEqual(listed.map((item) => item.key).sort(), ['nevermore/a.txt', 'nevermore/b.txt']);
});

test('virtual-hosted URLs are used only when path style is off', async () => {
  const urls = [];
  const client = createS3Client({
    endpoint: 'https://s3.test',
    region: 'us-west-004',
    bucket: 'backup-bucket',
    accessKeyId: ACCESS_KEY,
    secretAccessKey: SECRET,
    forcePathStyle: false,
    fetchImpl: async (url) => {
      urls.push(url);
      return { ok: true, status: 200, async text() { return ''; }, async arrayBuffer() { return Buffer.alloc(0); } };
    },
  });
  await client.putObject({ key: 'backup-20261216T020000Z/manifest.json', body: Buffer.from('{}') });
  assert.equal(urls[0].startsWith('https://backup-bucket.s3.test/backup-20261216T020000Z/manifest.json'), true);
});

test('function config lists names only and the weekly schedule', () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'appwrite.config.json'), 'utf8'));
  const fn = config.functions.find((item) => item.$id === 'weekly-offsite-backup');
  assert.ok(fn);
  assert.equal(fn.schedule, '0 2 * * 0');
  assert.equal(fn.timeout, FUNCTION_TIMEOUT_SECONDS);
  assert.deepEqual(fn.scopes, READ_ONLY_SCOPES);
  assert.deepEqual(fn.execute, []);
  assert.equal(fn.logging, true);
  assert.deepEqual(
    fn.variables.map((item) => item.key).sort(),
    [...REQUIRED_FUNCTION_VARIABLES, ...OPTIONAL_FUNCTION_VARIABLES].sort(),
  );
  for (const variable of fn.variables) {
    assert.deepEqual(Object.keys(variable), ['key']);
  }
  assert.equal(JSON.stringify(fn).includes(SECRET), false);
  assert.equal(JSON.stringify(fn).includes(APPWRITE_KEY), false);
});

test('missing function variables name the gaps and hide values', () => {
  assert.throws(
    () => readFunctionConfig({ APPWRITE_BACKUP_API_KEY: APPWRITE_KEY, BACKUP_TARGET_SECRET_ACCESS_KEY: SECRET }),
    (error) => {
      assert.match(error.message, /BACKUP_TARGET_BUCKET/);
      assert.match(error.message, /APPWRITE_ENDPOINT/);
      assert.equal(error.message.includes(SECRET), false);
      assert.equal(error.message.includes(APPWRITE_KEY), false);
      return true;
    },
  );
  assert.throws(
    () => readFunctionConfig({ ...ENV, BACKUP_TARGET_ENDPOINT: 'http://s3.test' }),
    /https/,
  );
});

test('the deploy copy matches the export script', async () => {
  const staged = stageBackupSource(path.join(root, 'functions/weekly-offsite-backup/src/backup-appwrite.mjs'));
  const source = fs.readFileSync(staged.source);
  const copy = fs.readFileSync(staged.destination);
  assert.equal(Buffer.compare(source, copy), 0);
  const loaded = await loadExportModule();
  const direct = await import(exportModulePaths().source);
  assert.equal(loaded.runExport, direct.runExport);
  assert.equal(loaded.selectCopiesToKeep, direct.selectCopiesToKeep);
});

test('weekly run uploads one dated folder and reuses unchanged files', async () => {
  const appwrite = createAppwrite();
  const s3 = createFakeS3();
  s3.objects.set('nevermore/notes/keep.txt', Buffer.from('keep'));
  s3.objects.set('other/keep.txt', Buffer.from('keep'));
  const logs = [];
  const first = await handleExecution({
    req: { headers: { 'x-appwrite-key': DYNAMIC_KEY } },
    env: ENV,
    fetchImpl: appwrite.fetchImpl,
    s3Fetch: s3.fetchImpl,
    now: new Date('2026-12-16T02:00:00.000Z'),
    log: (line) => logs.push(line),
    error: () => {},
    res: { json: (body, status) => ({ body, status }) },
  });
  assert.equal(first.status, 200);
  assert.equal(first.body.folder, 'backup-20261216T020000Z');
  const folder = first.body.folder;
  const manifest = JSON.parse(s3.objects.get(folderKey(folder, 'manifest.json')).toString('utf8'));
  assert.equal(manifest.tables.find((table) => table.id === 'user_profiles').rowCount, 1);
  assert.equal(manifest.tables.find((table) => table.id === 'invitations').rowCount, 0);
  assert.equal(manifest.authUsers.count, 1);
  assert.equal(manifest.status, 'complete');
  assert.equal(manifest.schema.file, 'schema.json');
  assert.equal(manifest.storage.fileCount, 1);
  assert.equal(manifest.passwordsIncluded, undefined);
  assert.equal(manifest.authUsers.passwordsIncluded, false);
  const users = JSON.parse(s3.objects.get(folderKey(folder, 'auth-users.json')).toString('utf8'));
  assert.deepEqual(users[0].labels, ['member']);
  assert.equal(users[0].status, true);
  assert.equal(JSON.stringify(users).includes('password'), false);
  assert.equal(JSON.stringify(users).includes('hash'), false);
  assert.deepEqual(s3.objects.get(folderKey(folder, 'storage/audio/file1')), appwrite.fileBytes);
  let payload = 0;
  for (const [key, body] of s3.objects) {
    if (!key.startsWith(`nevermore/${folder}/`) || key.endsWith('/manifest.json')) continue;
    payload += body.length;
  }
  assert.equal(manifest.totalBytes, payload);
  assert.equal(appwrite.calls.every((call) => call.method === 'GET'), true);
  assert.equal(logs.join('\n').includes(SECRET), false);
  assert.equal(logs.join('\n').includes(APPWRITE_KEY), false);
  assert.equal(s3.objects.get('nevermore/notes/keep.txt').toString(), 'keep');
  assert.equal(s3.objects.get('other/keep.txt').toString(), 'keep');

  const callsAfterFirst = appwrite.calls.length;
  const second = await runWeeklyBackup({
    env: ENV,
    fetchImpl: appwrite.fetchImpl,
    s3Fetch: s3.fetchImpl,
    now: new Date('2026-12-23T02:00:00.000Z'),
  });
  assert.equal(second.folder, 'backup-20261223T020000Z');
  assert.equal(second.reusedFiles, 1);
  assert.equal(second.downloadedFiles, 0);
  assert.equal(s3.copies.length, 1);
  assert.equal(appwrite.calls.slice(callsAfterFirst).some((call) => call.url.includes('/download')), false);
  assert.deepEqual(
    s3.objects.get(folderKey(second.folder, 'storage/audio/file1')),
    appwrite.fileBytes,
  );

  const third = await runWeeklyBackup({
    env: { ...ENV, BACKUP_FULL_FILE_DOWNLOAD: '1' },
    fetchImpl: appwrite.fetchImpl,
    s3Fetch: s3.fetchImpl,
    now: new Date('2026-12-30T02:00:00.000Z'),
  });
  assert.equal(third.downloadedFiles, 1);
  assert.equal(third.reusedFiles, 0);
});

test('off-site prune keeps 4 weekly and 6 monthly copies and leaves other keys', async () => {
  const exportApi = await loadExportModule();
  const fake = createFakeS3();
  const stamps = [
    '2026-07-14T12:00:00.000Z',
    '2026-07-13T12:00:00.000Z',
    '2026-07-06T12:00:00.000Z',
    '2026-06-29T12:00:00.000Z',
    '2026-06-22T12:00:00.000Z',
    '2026-06-15T12:00:00.000Z',
    '2026-05-18T12:00:00.000Z',
    '2026-04-13T12:00:00.000Z',
    '2026-03-16T12:00:00.000Z',
    '2026-02-16T12:00:00.000Z',
    '2026-01-19T12:00:00.000Z',
    '2025-12-15T12:00:00.000Z',
  ];
  for (const stamp of stamps) {
    const folder = exportApi.backupFolderName(new Date(stamp));
    fake.objects.set(folderKey(folder, 'manifest.json'), Buffer.from(JSON.stringify({
      format: exportApi.BACKUP_FORMAT,
      createdAt: stamp,
    })));
    fake.objects.set(folderKey(folder, 'marker.txt'), Buffer.from(folder));
  }
  fake.objects.set(folderKey('backup-20260101T000000Z', 'manifest.json'), Buffer.from(JSON.stringify({
    format: 'other-tool',
    createdAt: '2026-01-01T00:00:00.000Z',
  })));
  const partialFolder = 'backup-20260720T120000Z';
  fake.objects.set(folderKey(partialFolder, 'manifest.json'), Buffer.from(JSON.stringify({
    format: exportApi.BACKUP_FORMAT,
    status: 'partial',
    createdAt: '2026-07-20T12:00:00.000Z',
  })));
  fake.objects.set(folderKey(partialFolder, 'storage/audio/file1'), Buffer.from('kept-file'));
  fake.objects.set('nevermore/notes/keep.txt', Buffer.from('keep'));
  fake.objects.set('other/keep.txt', Buffer.from('keep'));
  const client = createS3Client({
    endpoint: 'https://s3.test',
    region: 'auto',
    bucket: 'backup-bucket',
    accessKeyId: ACCESS_KEY,
    secretAccessKey: SECRET,
    forcePathStyle: true,
    fetchImpl: fake.fetchImpl,
  });
  const result = await pruneOffsiteCopies({ s3: client, prefix: 'nevermore', exportApi });
  assert.deepEqual(result.deleted, [
    'backup-20251215T120000Z',
    'backup-20260119T120000Z',
    'backup-20260615T120000Z',
    'backup-20260713T120000Z',
  ]);
  assert.equal(result.kept.includes('backup-20260714T120000Z'), true);
  assert.equal(result.deleted.includes(partialFolder), false);
  assert.equal(fake.objects.get(folderKey(partialFolder, 'storage/audio/file1')).toString(), 'kept-file');
  assert.equal(fake.objects.has(folderKey('backup-20260101T000000Z', 'manifest.json')), true);
  assert.equal(fake.objects.get('nevermore/notes/keep.txt').toString(), 'keep');
  assert.equal(fake.objects.get('other/keep.txt').toString(), 'keep');
  for (const id of result.deleted) {
    assert.equal(fake.objects.has(folderKey(id, 'marker.txt')), false);
  }
  for (const id of result.kept) {
    assert.equal(fake.objects.has(folderKey(id, 'marker.txt')), true);
  }
});

test('a failed upload is a failed execution and does not keep a partial folder', async () => {
  const appwrite = createAppwrite();
  const s3 = createFakeS3({ failPut: true });
  s3.objects.set('nevermore/notes/keep.txt', Buffer.from('keep'));
  const errors = [];
  await assert.rejects(
    () => handleExecution({
      env: ENV,
      fetchImpl: appwrite.fetchImpl,
      s3Fetch: s3.fetchImpl,
      now: new Date('2026-12-16T02:00:00.000Z'),
      log: () => {},
      error: (line) => errors.push(line),
    }),
    (error) => {
      assert.match(error.message, /\[redacted\]/);
      assert.equal(error.message.includes(SECRET), false);
      return true;
    },
  );
  assert.match(errors.join('\n'), /\[redacted\]/);
  assert.equal(errors.join('\n').includes(SECRET), false);
  assert.equal([...s3.objects.keys()].some((key) => key.includes('backup-20261216T020000Z')), false);
  assert.equal(s3.objects.get('nevermore/notes/keep.txt').toString(), 'keep');
});

test('a run that gets close to the timeout fails before it calls Appwrite', async () => {
  let called = false;
  const errors = [];
  await assert.rejects(
    () => handleExecution({
      env: ENV,
      fetchImpl: () => {
        called = true;
        throw new Error('fetch');
      },
      s3Fetch: () => {
        called = true;
        throw new Error('s3');
      },
      timeoutSeconds: 90,
      startedAt: Date.now() - 40_000,
      log: () => {},
      error: (line) => errors.push(line),
    }),
    /function timeout/,
  );
  assert.equal(called, false);
  assert.match(errors[0], /900|90s|function timeout/);
  assert.match(errors[0], /60s/);
});

test('a missing required bucket rolls the partial copy back', async () => {
  const appwrite = createAppwrite();
  const s3 = createFakeS3();
  await assert.rejects(
    () => runWeeklyBackup({
      env: { ...ENV, APPWRITE_STORAGE_BUCKET_ID: 'other-bucket' },
      fetchImpl: appwrite.fetchImpl,
      s3Fetch: s3.fetchImpl,
      now: new Date('2026-12-16T03:00:00.000Z'),
    }),
    /other-bucket/,
  );
  const folder = 'backup-20261216T030000Z';
  assert.equal(s3.objects.has(folderKey(folder, 'storage/audio/file1')), true);
  const manifest = JSON.parse(s3.objects.get(folderKey(folder, 'manifest.json')).toString('utf8'));
  assert.equal(manifest.status, 'partial');
  assert.equal([...s3.objects.keys()].some((key) => key.includes(`${folder}/tables/`)), false);
  assert.equal([...s3.objects.keys()].some((key) => key.endsWith('/auth-users.json')), false);
  assert.equal([...s3.objects.keys()].some((key) => key.endsWith('/schema.json')), false);
});

test('a timed-out file copy resumes and becomes one complete snapshot', async () => {
  const fileBytes = Buffer.from('audio-bytes');
  const files = [
    { $id: 'file1', name: 'day1.mp3', sizeOriginal: fileBytes.length, mimeType: 'audio/mpeg' },
    { $id: 'file2', name: 'day2.mp3', sizeOriginal: fileBytes.length, mimeType: 'audio/mpeg' },
  ];
  const firstAppwrite = createAppwrite({ files, failDownloadIds: ['file2'] });
  const s3 = createFakeS3();
  const folder = 'backup-20261216T020000Z';
  await assert.rejects(
    () => runWeeklyBackup({
      env: ENV,
      fetchImpl: firstAppwrite.fetchImpl,
      s3Fetch: s3.fetchImpl,
      now: new Date('2026-12-16T02:00:00.000Z'),
    }),
    /kept 1 uploaded file/,
  );
  assert.deepEqual(s3.objects.get(folderKey(folder, 'storage/audio/file1')), fileBytes);
  assert.equal(s3.objects.has(folderKey(folder, 'storage/audio/file2')), false);
  assert.equal(
    JSON.parse(s3.objects.get(folderKey(folder, 'manifest.json')).toString('utf8')).status,
    'partial',
  );
  assert.equal([...s3.objects.keys()].some((key) => key.includes(`${folder}/tables/`)), false);

  const secondAppwrite = createAppwrite({ files });
  const second = await runWeeklyBackup({
    env: ENV,
    fetchImpl: secondAppwrite.fetchImpl,
    s3Fetch: s3.fetchImpl,
    now: new Date('2026-12-23T02:00:00.000Z'),
  });
  assert.equal(second.folder, folder);
  assert.equal(second.reusedFiles, 1);
  assert.equal(second.downloadedFiles, 1);
  assert.equal(secondAppwrite.calls.some((call) => call.url.includes('/files/file1/download')), false);
  assert.equal(secondAppwrite.calls.some((call) => call.url.includes('/files/file2/download')), true);
  const manifest = JSON.parse(s3.objects.get(folderKey(folder, 'manifest.json')).toString('utf8'));
  assert.equal(manifest.status, 'complete');
  assert.equal(manifest.storage.fileCount, 2);
  assert.equal(s3.objects.has(folderKey(folder, 'tables/user_profiles.json')), true);
  assert.equal(s3.objects.has(folderKey(folder, 'schema.json')), true);
  assert.deepEqual(s3.objects.get(folderKey(folder, 'storage/audio/file1')), fileBytes);
  assert.deepEqual(s3.objects.get(folderKey(folder, 'storage/audio/file2')), fileBytes);
});

test('the runbook describes the weekly off-site copy and the restore steps', () => {
  const text = fs.readFileSync(path.join(root, 'docs/backup-restore-runbook.md'), 'utf8');
  assert.equal(/local disk/i.test(text), false);
  assert.equal(/human cron/i.test(text), false);
  assert.match(text, /0 2 \* \* 0/);
  assert.match(text, /BACKUP_TARGET_ENDPOINT/);
  assert.match(text, /tables\.read/);
  assert.match(text, /files\.read/);
  assert.match(text, /must reset their password/);
  assert.match(text, /new database/i);
  assert.match(text, /original file ids/);
  assert.match(text, /later ticket/);
  assert.match(text, /OneSignal/);
  assert.match(text, /\$0\.0185/);
  assert.match(text, /\$6\.95/);
  assert.match(text, /not part of the off-site cost/);
  assert.match(text, /npm run backup:stage-function/);
  const require = createRequire(import.meta.url);
  assert.equal(typeof require('./main.js'), 'function');
});
