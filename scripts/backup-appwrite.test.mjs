import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  appwriteRequest,
  backupFolderName,
  compareToDatabase,
  main,
  paginateList,
  pruneBackupFolder,
  publicAuthUser,
  requireBackupEnv,
  runExport,
  selectCopiesToKeep,
  verifyManifestFiles,
  BACKUP_FORMAT,
} from './backup-appwrite.mjs';

const API_KEY = 'backup-key-TEST-ONLY-9f3c';
const ENV = {
  APPWRITE_ENDPOINT: 'http://backup.test/v1',
  APPWRITE_PROJECT_ID: 'project_test',
  APPWRITE_DATABASE_ID: 'database_test',
  APPWRITE_BACKUP_API_KEY: API_KEY,
};

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function queriesFrom(url) {
  const parsed = new URL(url);
  const queries = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    if (key.startsWith('queries[')) queries.push(JSON.parse(value));
  }
  return queries;
}

function pageOf(items, queries) {
  const limitQuery = queries.find((query) => query.method === 'limit');
  const cursorQuery = queries.find((query) => query.method === 'cursorAfter');
  const limit = limitQuery?.values?.[0] ?? items.length;
  let start = 0;
  if (cursorQuery) {
    const cursor = cursorQuery.values[0];
    const index = items.findIndex((item) => item.$id === cursor);
    start = index === -1 ? items.length : index + 1;
  }
  return {
    total: items.length,
    items: items.slice(start, start + limit),
  };
}

function jsonResponse(body, status = 200) {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'ERR',
    async text() {
      return text;
    },
    async arrayBuffer() {
      return Buffer.from(text);
    },
  };
}

function createFixture({ pageSize = 2, withFiles = false, errorOn = null } = {}) {
  const calls = [];
  const tables = [
    { $id: 'user_profiles', name: 'user_profiles' },
    { $id: 'invitations', name: 'invitations' },
    { $id: 'support', name: 'support' },
  ];
  const rows = {
    user_profiles: [
      { $id: 'p1', displayName: 'A', note: `leaked ${API_KEY}` },
      { $id: 'p2', displayName: 'B' },
      { $id: 'p3', displayName: 'C' },
    ],
    invitations: [{ $id: 'i1', inviteeId: 'p2' }],
    support: [],
  };
  const users = [
    {
      $id: 'u1',
      email: 'a@example.com',
      name: 'A',
      $createdAt: '2026-01-01T00:00:00.000Z',
      password: 'hash-a',
      hash: 'secret-hash',
      hashOptions: { type: 'argon2' },
      labels: ['member'],
      status: true,
    },
    {
      $id: 'u2',
      email: 'b@example.com',
      name: 'B',
      $createdAt: '2026-02-01T00:00:00.000Z',
      password: 'hash-b',
      hash: 'secret-hash-b',
    },
    {
      $id: 'u3',
      email: 'c@example.com',
      name: 'C',
      registration: '2026-03-01T00:00:00.000Z',
      password: 'hash-c',
    },
  ];
  const buckets = [{ $id: 'audio', name: 'audio' }];
  const files = [{ $id: 'file1', name: 'day1.mp3', sizeOriginal: 11, mimeType: 'audio/mpeg' }];
  const fileBytes = Buffer.from('audio-bytes');

  async function fetchImpl(url, init) {
    const method = init?.method || 'GET';
    calls.push({ method, url, headers: init?.headers || {} });
    assert.equal(method, 'GET');
    assert.equal(init.headers['X-Appwrite-Key'], API_KEY);
    if (errorOn && url.includes(errorOn)) {
      return jsonResponse({ message: `denied ${API_KEY}` }, 500);
    }
    const parsed = new URL(url);
    const queries = queriesFrom(url);
    const pathname = parsed.pathname;
    if (pathname === '/v1/tablesdb/database_test/tables') {
      const page = pageOf(tables, queries);
      return jsonResponse({ total: page.total, tables: page.items });
    }
    const rowMatch = pathname.match(/^\/v1\/tablesdb\/database_test\/tables\/([^/]+)\/rows$/);
    if (rowMatch) {
      const tableId = decodeURIComponent(rowMatch[1]);
      const page = pageOf(rows[tableId] || [], queries);
      return jsonResponse({ total: page.total, rows: page.items });
    }
    if (pathname === '/v1/users') {
      const page = pageOf(users, queries);
      return jsonResponse({ total: page.total, users: page.items });
    }
    if (!withFiles && pathname.startsWith('/v1/storage')) {
      throw new Error(`storage was requested without --with-files: ${pathname}`);
    }
    if (pathname === '/v1/storage/buckets') {
      const page = pageOf(buckets, queries);
      return jsonResponse({ total: page.total, buckets: page.items });
    }
    if (pathname === '/v1/storage/buckets/audio/files') {
      const page = pageOf(files, queries);
      return jsonResponse({ total: page.total, files: page.items });
    }
    if (pathname.endsWith('/columns')) {
      return jsonResponse({ total: 0, columns: [] });
    }
    if (pathname.endsWith('/indexes')) {
      return jsonResponse({ total: 0, indexes: [] });
    }
    if (pathname === '/v1/storage/buckets/audio/files/file1/download') {
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        async text() {
          return '';
        },
        async arrayBuffer() {
          return fileBytes;
        },
      };
    }
    throw new Error(`unexpected URL ${pathname}`);
  }

  return { fetchImpl, calls, fileBytes, pageSize };
}

async function readTree(dir) {
  const found = [];
  async function walk(current) {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else found.push({ full, text: await fs.readFile(full) });
    }
  }
  await walk(dir);
  return found;
}

function treeHasSecret(files) {
  const needle = Buffer.from(API_KEY);
  return files.some((file) => file.text.includes(needle));
}

test('HTTP helper refuses non-GET before fetch', async () => {
  let called = false;
  await assert.rejects(
    () => appwriteRequest({
      method: 'POST',
      path: '/tablesdb/database_test/tables',
      endpoint: ENV.APPWRITE_ENDPOINT,
      projectId: ENV.APPWRITE_PROJECT_ID,
      apiKey: API_KEY,
      body: '{}',
      fetchImpl: () => {
        called = true;
        throw new Error('fetch was called');
      },
    }),
    /read-only and allows GET only/,
  );
  assert.equal(called, false);

  await assert.rejects(
    () => appwriteRequest({
      method: 'GET',
      path: '/users',
      endpoint: ENV.APPWRITE_ENDPOINT,
      projectId: ENV.APPWRITE_PROJECT_ID,
      apiKey: API_KEY,
      body: '{}',
      fetchImpl: () => {
        called = true;
        throw new Error('fetch was called');
      },
    }),
    /Refusing request body/,
  );
  assert.equal(called, false);
});

test('missing env lists variable names and no secret value', () => {
  assert.throws(
    () => requireBackupEnv({ APPWRITE_ENDPOINT: 'http://backup.test/v1' }),
    (error) => {
      assert.match(error.message, /APPWRITE_PROJECT_ID/);
      assert.match(error.message, /APPWRITE_DATABASE_ID/);
      assert.match(error.message, /APPWRITE_BACKUP_API_KEY/);
      assert.equal(error.message.includes(API_KEY), false);
      return true;
    },
  );
});

test('pagination walks every page until the cursor is exhausted', async () => {
  const seen = [];
  const items = await paginateList(async (cursor) => {
    seen.push(cursor);
    if (!cursor) return { items: [{ $id: 'a' }, { $id: 'b' }], total: 3 };
    if (cursor === 'b') return { items: [{ $id: 'c' }], total: 3 };
    throw new Error('unexpected cursor');
  }, 2);
  assert.deepEqual(items.map((item) => item.$id), ['a', 'b', 'c']);
  assert.deepEqual(seen, ['', 'b']);

  await assert.rejects(
    () => paginateList(async () => ({ items: [{ $id: 'same' }, { $id: 'same' }], total: 99 }), 2),
    /duplicate id same/,
  );
  await assert.rejects(
    () => paginateList(async () => ({ items: [{ $id: 'a' }, { $id: 'b' }, { $id: 'c' }], total: 1 }), 2),
    /longer than the limit/,
  );
  await assert.rejects(
    () => paginateList(async () => ({ items: { $id: 'a' }, total: 1 }), 2),
    /not a list/,
  );
});

test('a capped total of 5000 does not stop a 5200-row export', async () => {
  const rowCount = 5200;
  const pageSize = 100;
  const rows = Array.from({ length: rowCount }, (_, index) => ({
    $id: `row-${String(index).padStart(5, '0')}`,
  }));
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nevermore-capped-total-'));
  const fetchImpl = async (url) => {
    const pathname = new URL(url).pathname;
    const queries = queriesFrom(url);
    const order = queries.find((query) => query.method === 'orderAsc');
    const limit = queries.find((query) => query.method === 'limit')?.values?.[0];
    const cursor = queries.find((query) => query.method === 'cursorAfter')?.values?.[0] || '';
    assert.equal(limit, pageSize);
    const slice = (items, attribute) => {
      assert.equal(order.attribute, attribute);
      let start = 0;
      if (cursor) {
        const index = items.findIndex((item) => item[attribute] === cursor);
        if (index === -1) throw new Error(`missing cursor ${cursor}`);
        start = index + 1;
      }
      return items.slice(start, start + limit);
    };
    if (pathname === '/v1/tablesdb/database_test/tables') {
      return jsonResponse({ total: 5000, tables: slice([{ $id: 'notes', name: 'notes' }], '$id') });
    }
    if (pathname.endsWith('/rows')) {
      return jsonResponse({ total: 5000, rows: slice(rows, '$id') });
    }
    if (pathname.endsWith('/columns')) {
      return jsonResponse({ total: 5000, columns: slice([], 'key') });
    }
    if (pathname.endsWith('/indexes')) {
      return jsonResponse({ total: 5000, indexes: slice([], 'key') });
    }
    if (pathname === '/v1/users') {
      return jsonResponse({ total: 5000, users: [] });
    }
    throw new Error(`unexpected URL ${pathname}`);
  };
  try {
    const result = await runExport({
      env: ENV,
      outDir,
      fetchImpl,
      pageSize,
      now: new Date('2026-12-16T04:00:00.000Z'),
    });
    assert.equal(result.manifest.status, 'complete');
    assert.equal(result.manifest.tables[0].rowCount, rowCount);
    const written = JSON.parse(await fs.readFile(
      path.join(result.copyDir, 'tables/notes.json'),
      'utf8',
    ));
    assert.equal(written.length, rowCount);
    assert.equal(written[0].$id, 'row-00000');
    assert.equal(written[rowCount - 1].$id, 'row-05199');
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('auth user projection keeps id, email, name, created date, labels, and status', () => {
  const projected = publicAuthUser({
    $id: 'u1',
    email: 'a@example.com',
    name: 'A',
    registration: '2026-03-01T00:00:00.000Z',
    password: 'hash-a',
    hash: 'secret-hash',
    hashOptions: { type: 'argon2' },
    labels: ['member', { hidden: true }],
    status: true,
  });
  assert.deepEqual(projected, {
    id: 'u1',
    email: 'a@example.com',
    name: 'A',
    createdAt: '2026-03-01T00:00:00.000Z',
    labels: ['member'],
    status: true,
  });
  assert.equal(Object.hasOwn(projected, 'password'), false);
  assert.equal(Object.hasOwn(projected, 'hash'), false);
  assert.equal(Object.hasOwn(projected, 'hashOptions'), false);
});

test('export paginates tables, rows, and users and never writes the API key', async () => {
  const fixture = createFixture();
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nevermore-backup-'));
  const logs = [];
  try {
    const result = await runExport({
      env: ENV,
      outDir,
      fetchImpl: fixture.fetchImpl,
      pageSize: fixture.pageSize,
      now: new Date('2026-12-16T17:19:00.000Z'),
      stdout: (line) => logs.push(line),
    });
    assert.equal(result.manifest.tables.find((table) => table.id === 'user_profiles').rowCount, 3);
    assert.equal(result.manifest.tables.find((table) => table.id === 'invitations').rowCount, 1);
    assert.equal(result.manifest.tables.find((table) => table.id === 'support').rowCount, 0);
    assert.equal(result.manifest.authUsers.count, 3);
    assert.equal(result.manifest.authUsers.passwordsIncluded, false);
    assert.deepEqual(result.manifest.authUsers.fields, [
      'id', 'email', 'name', 'createdAt', 'labels', 'status',
    ]);
    assert.equal(typeof result.manifest.totalBytes, 'number');
    assert.ok(result.manifest.totalBytes > 0);
    assert.equal(result.manifest.storage.included, false);
    assert.equal(result.manifest.readOnly, true);

    const profiles = JSON.parse(await fs.readFile(
      path.join(result.copyDir, 'tables', 'user_profiles.json'),
      'utf8',
    ));
    assert.equal(profiles.length, 3);
    assert.equal(profiles[0].note, 'leaked [redacted]');

    const authUsers = JSON.parse(await fs.readFile(path.join(result.copyDir, 'auth-users.json'), 'utf8'));
    assert.deepEqual(Object.keys(authUsers[0]).sort(), [
      'createdAt', 'email', 'id', 'labels', 'name', 'status',
    ]);
    assert.deepEqual(authUsers[0].labels, ['member']);
    assert.equal(authUsers[0].status, true);
    assert.equal(authUsers[2].createdAt, '2026-03-01T00:00:00.000Z');
    assert.equal(JSON.stringify(authUsers).includes('password'), false);
    assert.equal(JSON.stringify(authUsers).includes('hash'), false);

    const files = await readTree(result.copyDir);
    assert.equal(treeHasSecret(files), false);
    assert.equal(logs.join('\n').includes(API_KEY), false);
    assert.equal(fixture.calls.every((call) => call.method === 'GET'), true);
    assert.equal(fixture.calls.some((call) => call.url.includes('/storage')), false);
    assert.ok(fixture.calls.filter((call) => call.url.includes('/rows')).length > 3);

    const verified = await verifyManifestFiles(path.join(result.copyDir, 'manifest.json'));
    assert.equal(verified.ok, true);

    const tampered = JSON.parse(JSON.stringify(result.manifest));
    tampered.tables[0].rowCount = 99;
    await fs.writeFile(
      path.join(result.copyDir, 'manifest.json'),
      `${JSON.stringify(tampered, null, 2)}\n`,
    );
    const failed = await verifyManifestFiles(path.join(result.copyDir, 'manifest.json'));
    assert.equal(failed.ok, false);
    assert.match(failed.problems.join('\n'), /user_profiles/);
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('error responses that echo the API key are redacted', async () => {
  const fixture = createFixture({ errorOn: '/rows' });
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nevermore-backup-'));
  try {
    await assert.rejects(
      () => runExport({
        env: ENV,
        outDir,
        fetchImpl: fixture.fetchImpl,
        pageSize: 2,
        now: new Date('2026-12-16T17:20:00.000Z'),
      }),
      (error) => {
        assert.match(error.message, /\[redacted\]/);
        assert.equal(error.message.includes(API_KEY), false);
        return true;
      },
    );
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('--with-files downloads bucket bytes and the default path does not', async () => {
  const fixture = createFixture({ withFiles: true, pageSize: 25 });
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nevermore-backup-'));
  try {
    const result = await runExport({
      env: ENV,
      outDir,
      withFiles: true,
      fetchImpl: fixture.fetchImpl,
      pageSize: 25,
      now: new Date('2026-12-16T18:00:00.000Z'),
    });
    assert.equal(result.manifest.storage.included, true);
    assert.equal(result.manifest.storage.fileCount, 1);
    assert.ok(result.manifest.totalBytes >= fixture.fileBytes.length);
    const downloaded = await fs.readFile(path.join(result.copyDir, 'storage', 'audio', 'file1'));
    assert.deepEqual(downloaded, fixture.fileBytes);
    const files = await readTree(result.copyDir);
    assert.equal(treeHasSecret(files), false);
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('storageFileSink can keep a file without downloading it again', async () => {
  const fixture = createFixture({ withFiles: true, pageSize: 25 });
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nevermore-backup-'));
  const phases = [];
  try {
    const result = await runExport({
      env: ENV,
      outDir,
      withFiles: true,
      fetchImpl: fixture.fetchImpl,
      pageSize: 25,
      now: new Date('2026-12-16T18:05:00.000Z'),
      onProgress: (event) => {
        phases.push(event.phase);
      },
      storageFileSink: async (event) => {
        phases.push(event.phase);
        if (event.phase === 'before-download') return { skipDownload: true, size: 11 };
        throw new Error('bytes should not be requested when the file is reused');
      },
    });
    assert.equal(fixture.calls.some((call) => call.url.includes('/download')), false);
    assert.equal(result.manifest.storage.buckets[0].files[0].size, 11);
    assert.equal(result.manifest.storage.buckets[0].files[0].file, 'storage/audio/file1');
    await assert.rejects(() => fs.access(path.join(result.copyDir, 'storage', 'audio', 'file1')));
    assert.ok(phases.includes('file'));
    assert.ok(phases.includes('before-download'));
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('retention keeps 4 weekly and 6 monthly copies and prune ignores other files', () => {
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
  const copies = stamps.map((stamp) => ({
    id: backupFolderName(new Date(stamp)),
    createdAt: new Date(stamp),
  }));
  const kept = selectCopiesToKeep(copies);
  assert.deepEqual([...kept].sort(), [
    'backup-20260216T120000Z',
    'backup-20260316T120000Z',
    'backup-20260413T120000Z',
    'backup-20260518T120000Z',
    'backup-20260622T120000Z',
    'backup-20260629T120000Z',
    'backup-20260706T120000Z',
    'backup-20260714T120000Z',
  ]);
});

test('prune deletes only older backup copies inside the target folder', async () => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nevermore-prune-'));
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
  try {
    for (const stamp of stamps) {
      const name = backupFolderName(new Date(stamp));
      await fs.mkdir(path.join(outDir, name));
      await fs.writeFile(path.join(outDir, name, 'manifest.json'), JSON.stringify({
        format: BACKUP_FORMAT,
        createdAt: stamp,
      }));
      await fs.writeFile(path.join(outDir, name, 'marker.txt'), name);
    }
    const partial = backupFolderName(new Date('2026-07-20T12:00:00.000Z'));
    await fs.mkdir(path.join(outDir, partial, 'storage', 'audio'), { recursive: true });
    await fs.writeFile(path.join(outDir, partial, 'manifest.json'), JSON.stringify({
      format: BACKUP_FORMAT,
      status: 'partial',
      createdAt: '2026-07-20T12:00:00.000Z',
    }));
    await fs.writeFile(path.join(outDir, partial, 'storage', 'audio', 'kept.bin'), 'kept');
    await fs.writeFile(path.join(outDir, 'notes.txt'), 'keep me');
    await fs.mkdir(path.join(outDir, 'exports-manual'));
    await fs.writeFile(path.join(outDir, 'exports-manual', 'keep.txt'), 'keep');
    const foreign = 'backup-20260101T000000Z';
    await fs.mkdir(path.join(outDir, foreign));
    await fs.writeFile(path.join(outDir, foreign, 'manifest.json'), JSON.stringify({
      format: 'other-tool',
      createdAt: '2026-01-01T00:00:00.000Z',
    }));

    const result = await pruneBackupFolder(outDir);
    assert.deepEqual(result.deleted, [
      'backup-20251215T120000Z',
      'backup-20260119T120000Z',
      'backup-20260615T120000Z',
      'backup-20260713T120000Z',
    ]);
    assert.equal(await fs.readFile(path.join(outDir, 'notes.txt'), 'utf8'), 'keep me');
    assert.equal(
      await fs.readFile(path.join(outDir, 'exports-manual', 'keep.txt'), 'utf8'),
      'keep',
    );
    assert.equal(
      JSON.parse(await fs.readFile(path.join(outDir, foreign, 'manifest.json'), 'utf8')).format,
      'other-tool',
    );
    assert.equal(result.kept.includes('backup-20260714T120000Z'), true);
    assert.equal(result.deleted.includes(partial), false);
    assert.equal(await fs.readFile(path.join(outDir, partial, 'storage', 'audio', 'kept.bin'), 'utf8'), 'kept');
    for (const id of result.kept) {
      await fs.access(path.join(outDir, id, 'marker.txt'));
    }
    for (const id of result.deleted) {
      await assert.rejects(() => fs.access(path.join(outDir, id)));
    }
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('compare is a read-only row-count check against the manifest', async () => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nevermore-compare-'));
  const manifest = {
    format: BACKUP_FORMAT,
    tables: [
      { id: 'user_profiles', name: 'user_profiles', rowCount: 3, file: 'tables/user_profiles.json' },
      { id: 'invitations', name: 'invitations', rowCount: 1, file: 'tables/invitations.json' },
      { id: 'tbl_support', name: 'Support tickets', rowCount: 4, file: 'tables/tbl_support.json' },
    ],
  };
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ method: init.method, url });
    const parsed = new URL(url);
    const totals = {
      user_profiles: 3,
      invitations: 1,
      tbl_support: 9,
    };
    const match = parsed.pathname.match(/\/tables\/([^/]+)\/rows$/);
    const tableId = decodeURIComponent(match[1]);
    const queries = queriesFrom(url);
    const limit = queries.find((query) => query.method === 'limit');
    assert.equal(limit.method, 'limit');
    assert.deepEqual(limit.values, [1]);
    return jsonResponse({ total: totals[tableId], rows: [] });
  };
  try {
    await fs.writeFile(path.join(outDir, 'manifest.json'), JSON.stringify(manifest));
    const logs = [];
    await assert.rejects(
      () => main(
        ['node', 'backup-appwrite.mjs', 'compare', '--manifest', path.join(outDir, 'manifest.json')],
        { ...ENV, APPWRITE_SUPPORT_COLLECTION_ID: 'tbl_support' },
        { stdout: (line) => logs.push(line), fetchImpl },
      ),
      /Row counts do not match the manifest/,
    );
    const output = logs.join('\n');
    assert.match(output, /table=user_profiles expected=3 actual=3 match=true/);
    assert.match(output, /table=invitations expected=1 actual=1 match=true/);
    assert.match(output, /table=support expected=4 actual=9 match=false/);
    assert.match(output, /elapsedMs=/);
    assert.equal(calls.every((call) => call.method === 'GET'), true);
    assert.equal(calls.length, 3);
    assert.equal(output.includes(API_KEY), false);
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('compare reports a drill table missing from the manifest without calling fetch', async () => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nevermore-compare-'));
  let called = false;
  try {
    await fs.writeFile(path.join(outDir, 'manifest.json'), JSON.stringify({
      format: BACKUP_FORMAT,
      tables: [],
    }));
    const report = await compareToDatabase({
      manifestPath: path.join(outDir, 'manifest.json'),
      env: ENV,
      fetchImpl: () => {
        called = true;
        throw new Error('fetch was called');
      },
    });
    assert.equal(called, false);
    assert.equal(report.results.length, 3);
    assert.equal(report.results.every((row) => row.match === false), true);
    assert.equal(report.results.every((row) => row.note === 'missing from manifest'), true);
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('cli fails clearly when the required env vars are absent', () => {
  const result = spawnSync(process.execPath, ['scripts/backup-appwrite.mjs'], {
    cwd: repoRoot,
    env: { PATH: process.env.PATH },
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  const output = `${result.stdout}${result.stderr}`;
  for (const name of [
    'APPWRITE_ENDPOINT',
    'APPWRITE_PROJECT_ID',
    'APPWRITE_DATABASE_ID',
    'APPWRITE_BACKUP_API_KEY',
  ]) {
    assert.match(output, new RegExp(name));
  }
  assert.equal(output.includes(API_KEY), false);
  assert.doesNotMatch(output, /X-Appwrite-Key/);
});

test('export writes table columns and indexes for a later importer', async () => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nevermore-schema-'));
  const column = { key: 'displayName', type: 'string', required: true, size: 128 };
  const index = { key: 'idx_display_name', type: 'key', attributes: ['displayName'] };
  const fetchImpl = async (url) => {
    const pathname = new URL(url).pathname;
    if (pathname === '/v1/tablesdb/database_test/tables') {
      return jsonResponse({ total: 1, tables: [{ $id: 'user_profiles', name: 'Profiles' }] });
    }
    if (pathname.endsWith('/rows')) return jsonResponse({ total: 0, rows: [] });
    if (pathname.endsWith('/columns')) return jsonResponse({ total: 1, columns: [column] });
    if (pathname.endsWith('/indexes')) return jsonResponse({ total: 1, indexes: [index] });
    if (pathname === '/v1/users') return jsonResponse({ total: 0, users: [] });
    throw new Error(`unexpected URL ${pathname}`);
  };
  try {
    const result = await runExport({
      env: ENV,
      outDir,
      fetchImpl,
      now: new Date('2026-12-16T05:00:00.000Z'),
    });
    const schema = JSON.parse(await fs.readFile(path.join(result.copyDir, 'schema.json'), 'utf8'));
    assert.equal(schema.tables.length, 1);
    assert.equal(schema.tables[0].id, 'user_profiles');
    assert.deepEqual(schema.tables[0].columns, [column]);
    assert.deepEqual(schema.tables[0].indexes, [index]);
    assert.equal(result.manifest.schema.file, 'schema.json');
    assert.equal(result.manifest.schema.tableCount, 1);
    assert.equal(result.manifest.schema.columnCount, 1);
    assert.equal(result.manifest.schema.indexCount, 1);
    assert.equal(result.manifest.status, 'complete');
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('verify-manifest reports partial copy instead of a missing file', async () => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nevermore-partial-manifest-'));
  const copyDir = path.join(outDir, 'backup-20261216T160000Z');
  await fs.mkdir(copyDir, { recursive: true });
  await fs.writeFile(path.join(copyDir, 'manifest.json'), `${JSON.stringify({
    format: BACKUP_FORMAT,
    status: 'partial',
    tables: [{ id: 'notes', file: 'tables/notes.json', rowCount: 1 }],
    authUsers: { file: 'auth-users.json', count: 1 },
  }, null, 2)}\n`);
  try {
    const result = await verifyManifestFiles(path.join(copyDir, 'manifest.json'));
    assert.equal(result.ok, false);
    assert.deepEqual(result.problems, ['partial copy']);
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});
