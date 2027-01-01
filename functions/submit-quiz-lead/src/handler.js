const logic = require('./logic');

// Public quiz lead capture for the marketing-site form. One POST writes
// one quiz_leads row. Invalid input is 400. A write failure is logged and
// answered with { ok: false } so the quiz can still show results.
//
// Credentials come from function variables: APPWRITE_ENDPOINT,
// APPWRITE_PROJECT_ID, APPWRITE_API_KEY, APPWRITE_DATABASE_ID,
// APPWRITE_QUIZ_LEADS_COLLECTION_ID. Endpoint and project also fall back
// to the values Appwrite injects. The API key falls back to x-appwrite-key.
// CORS origins default to nevermoreapp.com and www.nevermoreapp.com.

function reply(res, body, status, headers) {
  return res.json(body, status, headers);
}

function createLeadWriter(sdk) {
  if (!sdk || !sdk.Client || !sdk.TablesDB || !sdk.ID) {
    throw new Error('submit-quiz-lead is missing the Appwrite SDK');
  }
  const ClientImpl = sdk.Client;
  const TablesDBImpl = sdk.TablesDB;
  const IdImpl = sdk.ID;

  return async function writeLead({ endpoint, projectId, apiKey, databaseId, collectionId, data }) {
    const client = new ClientImpl().setEndpoint(endpoint).setProject(projectId).setKey(apiKey);
    const tablesDB = new TablesDBImpl(client);
    return tablesDB.createRow({
      databaseId,
      tableId: collectionId,
      rowId: IdImpl.unique(),
      data,
      permissions: [],
    });
  };
}

async function handleSubmitQuizLead({ req, res, log, error, env, writeLead, now }) {
  const headers = (req && req.headers) || {};
  const allowed = logic.allowedOrigins(env && env.QUIZ_LEAD_ALLOWED_ORIGINS);
  const origin = logic.headerValue(headers, 'origin');
  const cors = logic.corsHeaders(origin, allowed);
  const method = logic.requestMethod(req);

  if (method === 'OPTIONS') {
    if (!logic.originAllowed(origin, allowed) || !cors['access-control-allow-origin']) {
      return reply(res, { ok: false }, 403, cors);
    }
    if (typeof res.text === 'function') return res.text('', 204, cors);
    if (typeof res.empty === 'function') return res.empty();
    return reply(res, {}, 204, cors);
  }

  if (method !== 'POST') {
    return reply(res, { ok: false }, 405, cors);
  }

  if (!logic.originAllowed(origin, allowed)) {
    return reply(res, { ok: false }, 403, cors);
  }

  const rawBody = logic.readExecutionBody(req);
  if (logic.bodyByteLength(rawBody) > logic.MAX_BODY_BYTES) {
    return reply(res, { ok: false }, 400, cors);
  }

  const parsed = logic.parseBody(rawBody, logic.headerValue(headers, 'content-type'));
  if (!parsed.ok) {
    return reply(res, { ok: false }, 400, cors);
  }

  const validated = logic.validateLead(parsed.payload);
  if (!validated.ok) {
    return reply(res, { ok: false }, 400, cors);
  }

  const createdAt = (now instanceof Date ? now : new Date()).toISOString();
  const data = { ...validated.data, created_at: createdAt };
  const config = logic.functionConfig(env, headers);

  if (!config.endpoint || !config.projectId || !config.apiKey || !config.databaseId || !config.collectionId) {
    error(logic.writeFailureLog(0));
    return reply(res, { ok: false }, 202, cors);
  }

  try {
    await writeLead({
      endpoint: config.endpoint,
      projectId: config.projectId,
      apiKey: config.apiKey,
      databaseId: config.databaseId,
      collectionId: config.collectionId,
      data,
    });
  } catch (err) {
    const statusCode = err && Number.isInteger(err.code) ? err.code : 0;
    error(logic.writeFailureLog(statusCode));
    return reply(res, { ok: false }, 202, cors);
  }

  if (typeof log === 'function') log('quiz lead stored');
  return reply(res, { ok: true }, 201, cors);
}

module.exports = {
  handleSubmitQuizLead,
  createLeadWriter,
};
