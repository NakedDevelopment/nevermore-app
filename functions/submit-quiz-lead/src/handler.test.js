const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('module');
const logic = require('./logic');
const { handleSubmitQuizLead, createLeadWriter } = require('./handler');

const ENV = {
  APPWRITE_ENDPOINT: 'https://quiz.test/v1',
  APPWRITE_PROJECT_ID: 'project_test',
  APPWRITE_API_KEY: 'test-only-api-key',
  APPWRITE_DATABASE_ID: 'database_test',
  APPWRITE_QUIZ_LEADS_COLLECTION_ID: 'quiz_leads',
};

const VALID = {
  email: '  Ada@Example.COM ',
  phone: ' 555-0100 ',
  score: 82.5,
  result: ' steady ',
  pov: ' self ',
  utm_source: ' facebook ',
  utm_medium: ' paid ',
  utm_campaign: ' quiz-dec ',
  fbclid: ' fb.123 ',
};

function mockRes() {
  return {
    json(body, status, headers) {
      return { body, status, headers: headers || {} };
    },
    text(body, status, headers) {
      return { body, status, headers: headers || {} };
    },
    empty() {
      return { body: '', status: 204, headers: {} };
    },
  };
}

async function invoke(overrides = {}) {
  const writes = [];
  const errors = [];
  const writeLead = overrides.writeLead || (async (args) => {
    writes.push(args);
    return { $id: 'row-1' };
  });
  const result = await handleSubmitQuizLead({
    req: {
      method: 'POST',
      headers: {
        origin: 'https://nevermoreapp.com',
        'content-type': 'application/json',
        ...(overrides.headers || {}),
      },
      bodyText: overrides.bodyText !== undefined ? overrides.bodyText : JSON.stringify(overrides.body || VALID),
      body: overrides.body,
      ...(overrides.req || {}),
    },
    res: mockRes(),
    log() {},
    error(message) {
      errors.push(message);
    },
    env: overrides.env || ENV,
    writeLead,
    now: overrides.now || new Date('2026-12-29T15:00:00.000Z'),
  });
  return { result, writes, errors };
}

test('valid submission writes one document with all fields mapped', async () => {
  const { result, writes } = await invoke();
  assert.equal(result.status, 201);
  assert.deepEqual(result.body, { ok: true });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].databaseId, 'database_test');
  assert.equal(writes[0].collectionId, 'quiz_leads');
  assert.deepEqual(writes[0].data, {
    email: 'ada@example.com',
    phone: '555-0100',
    score: 82.5,
    result: 'steady',
    pov: 'self',
    utm_source: 'facebook',
    utm_medium: 'paid',
    utm_campaign: 'quiz-dec',
    fbclid: 'fb.123',
    created_at: '2026-12-29T15:00:00.000Z',
  });
  assert.equal(result.headers['access-control-allow-origin'], 'https://nevermoreapp.com');
});

test('invalid email returns 400 and does not write', async () => {
  const { result, writes } = await invoke({ body: { email: 'not-an-email' } });
  assert.equal(result.status, 400);
  assert.deepEqual(result.body, { ok: false });
  assert.equal(writes.length, 0);
});

test('DB failure returns a non-blocking response and logs the error', async () => {
  const { result, writes, errors } = await invoke({
    writeLead: async () => {
      const err = new Error('unavailable');
      err.code = 503;
      throw err;
    },
  });
  assert.equal(result.status, 202);
  assert.deepEqual(result.body, { ok: false });
  assert.equal(writes.length, 0);
  assert.equal(errors.length, 1);
  assert.equal(errors[0], 'quiz lead write failed status=503');
  assert.equal(errors[0].includes('ada@example.com'), false);
  assert.equal(errors[0].includes(ENV.APPWRITE_API_KEY), false);
});

test('CORS preflight from an allowed origin returns 204', async () => {
  const { result, writes } = await invoke({
    req: { method: 'OPTIONS' },
    headers: { origin: 'https://www.nevermoreapp.com' },
    bodyText: '',
  });
  assert.equal(result.status, 204);
  assert.equal(writes.length, 0);
  assert.equal(result.headers['access-control-allow-origin'], 'https://www.nevermoreapp.com');
  assert.equal(result.headers['access-control-allow-methods'], 'POST, OPTIONS');
});

test('form-encoded body, honeypot, oversized body, and default CORS origins', async () => {
  const form = await invoke({
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    bodyText: 'email=ada%40example.com&utm_source=meta&score=10',
  });
  assert.equal(form.result.status, 201);
  assert.equal(form.writes[0].data.email, 'ada@example.com');
  assert.equal(form.writes[0].data.utm_source, 'meta');
  assert.equal(form.writes[0].data.score, 10);

  const honeypot = await invoke({ body: { email: 'ada@example.com', website: 'https://spam.test' } });
  assert.equal(honeypot.result.status, 400);
  assert.equal(honeypot.writes.length, 0);

  const oversized = await invoke({ bodyText: `{"email":"ada@example.com","pad":"${'x'.repeat(11 * 1024)}"}` });
  assert.equal(oversized.result.status, 400);
  assert.equal(oversized.writes.length, 0);

  assert.deepEqual(logic.allowedOrigins(''), [
    'https://nevermoreapp.com',
    'https://www.nevermoreapp.com',
  ]);
  assert.deepEqual(logic.allowedOrigins('nevermoreapp.com, www.nevermoreapp.com'), [
    'https://nevermoreapp.com',
    'https://www.nevermoreapp.com',
  ]);
});

test('handler writes through a mocked Appwrite SDK', async () => {
  const created = [];
  class FakeClient {
    setEndpoint(value) {
      this.endpoint = value;
      return this;
    }
    setProject(value) {
      this.projectId = value;
      return this;
    }
    setKey(value) {
      this.key = value;
      return this;
    }
  }
  class FakeTablesDB {
    constructor(client) {
      this.client = client;
    }
    async createRow(args) {
      created.push({ client: this.client, args });
      return { $id: args.rowId };
    }
  }

  const writeLead = createLeadWriter({
    Client: FakeClient,
    TablesDB: FakeTablesDB,
    ID: { unique: () => 'unique-row' },
  });
  const { result } = await invoke({ writeLead });
  assert.equal(result.status, 201);
  assert.equal(created.length, 1);
  assert.equal(created[0].client.endpoint, ENV.APPWRITE_ENDPOINT);
  assert.equal(created[0].client.projectId, ENV.APPWRITE_PROJECT_ID);
  assert.equal(created[0].client.key, ENV.APPWRITE_API_KEY);
  assert.equal(created[0].args.tableId, 'quiz_leads');
  assert.equal(created[0].args.rowId, 'unique-row');
  assert.deepEqual(created[0].args.permissions, []);
  assert.equal(created[0].args.data.email, 'ada@example.com');
  assert.equal(created[0].args.data.created_at, '2026-12-29T15:00:00.000Z');
});

test('main.js loads node-appwrite and the declared function config has no secrets', () => {
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'node-appwrite') {
      return {
        Client: class Client {
          setEndpoint() { return this; }
          setProject() { return this; }
          setKey() { return this; }
        },
        TablesDB: class TablesDB {},
        ID: { unique: () => 'id' },
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    const mainPath = require.resolve('./main');
    delete require.cache[mainPath];
    const handler = require('./main');
    assert.equal(typeof handler, 'function');
  } finally {
    Module._load = originalLoad;
    delete require.cache[require.resolve('./main')];
  }

  const config = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../appwrite.config.json'), 'utf8'));
  const fn = config.functions.find((entry) => entry.$id === 'submit-quiz-lead');
  assert.equal(fn.name, 'submit-quiz-lead');
  assert.equal(fn.runtime, 'node-22');
  assert.equal(fn.entrypoint, 'src/main.js');
  assert.equal(fn.path, 'functions/submit-quiz-lead');
  assert.deepEqual(fn.execute, ['any']);
  assert.equal(Object.hasOwn(fn, 'schedule'), false);
  assert.deepEqual(fn.scopes, ['rows.write']);
  for (const variable of fn.variables) {
    assert.deepEqual(Object.keys(variable), ['key']);
  }
  assert.equal(JSON.stringify(fn).includes('test-only-api-key'), false);

  const table = config.tables.find((entry) => entry.$id === 'quiz_leads');
  assert.equal(table.databaseId, '6912007500389741ee0f');
  assert.deepEqual(table.$permissions, []);
  assert.equal(table.rowSecurity, false);
  assert.deepEqual(table.columns.map((column) => column.key), [
    'email',
    'phone',
    'score',
    'result',
    'pov',
    'utm_source',
    'utm_medium',
    'utm_campaign',
    'fbclid',
    'created_at',
  ]);
  assert.equal(table.columns.find((column) => column.key === 'email').required, true);
  assert.equal(table.columns.find((column) => column.key === 'email').format, 'email');
  assert.equal(table.columns.find((column) => column.key === 'created_at').required, true);
  assert.deepEqual(table.indexes.map((index) => index.key), ['email', 'created_at']);
});
