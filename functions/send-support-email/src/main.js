const { Client, Users, TablesDB, Query } = require('node-appwrite');
const logic = require('./logic');

// Event function for a new support row. The app still only writes the row.
// This function emails the support inbox. A send failure is logged and the
// row is left as the app wrote it: this file never updates or deletes a row.
//
// Credential: Appwrite's dynamic execution key (x-appwrite-key), whose
// scopes are rows.read and users.read. APPWRITE_API_KEY is an optional
// override, same as the other email functions. Endpoint and project id are
// injected by Appwrite. BREVO_API_KEY is the existing Brevo variable.
// SUPPORT_INBOX_EMAIL is the inbox setting; the code default is
// nevermoreapp@gmail.com.

function readServerKey(env, headers) {
  const envKey = env && typeof env.APPWRITE_API_KEY === 'string' ? env.APPWRITE_API_KEY.trim() : '';
  if (envKey) return envKey;
  return logic.headerValue(headers, 'x-appwrite-key');
}

function keptResponse() {
  const kept = logic.afterSendFailure();
  return { status: kept.status, body: { success: true, emailed: kept.emailed } };
}

async function userIsReal(users, userId) {
  const id = typeof userId === 'string' ? userId.trim() : '';
  if (!id) return null;
  try {
    const user = await users.get(id);
    if (!user || typeof user.$id !== 'string' || !user.$id) return null;
    return user;
  } catch {
    return null;
  }
}

module.exports = async ({ req, res, log, error }) => {
  try {
    const outcome = await deliverSupportEmail({
      req,
      log,
      error,
      env: process.env,
    });
    return res.json(outcome.body, outcome.status);
  } catch {
    error(logic.failureLog({ ticketId: 'unknown', statusCode: 0 }));
    const kept = keptResponse();
    return res.json(kept.body, kept.status);
  }
};

async function deliverSupportEmail({ req, log, error, env }) {
  const headers = (req && req.headers) || {};
  const row = logic.parseEventRow(logic.readExecutionBody(req));
  const parsedEvent = logic.parseCreateEvent(logic.headerValue(headers, 'x-appwrite-event'));
  const configuredTableId = logic.supportTableId(env);
  const ticketId = row && typeof row.$id === 'string' ? row.$id : '';

  if (!logic.isSupportCreate(parsedEvent, row, configuredTableId)) {
    return { status: 200, body: { success: true, emailed: false } };
  }

  const endpoint = env.APPWRITE_FUNCTION_API_ENDPOINT;
  const projectId = env.APPWRITE_FUNCTION_PROJECT_ID;
  const serverKey = readServerKey(env, headers);
  if (!endpoint || !projectId || !serverKey) {
    error(logic.skipLog({
      ticketId,
      reason: 'not_configured',
      label: row && typeof row.reason === 'string' ? row.reason : '',
    }));
    return keptResponse();
  }

  let client;
  try {
    client = new Client().setEndpoint(endpoint).setProject(projectId).setKey(serverKey);
  } catch {
    error(logic.failureLog({ ticketId, statusCode: 0 }));
    return keptResponse();
  }

  const tablesDB = new TablesDB(client);
  const users = new Users(client);
  const databaseId = logic.databaseId(env, row);
  const profileId = logic.profileIdFromRow(row);

  let profile = null;
  if (profileId) {
    try {
      profile = await tablesDB.getRow({
        databaseId,
        tableId: logic.profilesTableId(env),
        rowId: profileId,
      });
    } catch {
      profile = null;
    }
  }

  const eventUserId = logic.headerValue(headers, 'x-appwrite-user-id');
  const profileAuthId = profile && typeof profile.auth_id === 'string' ? profile.auth_id : '';
  const eventUser = await userIsReal(users, eventUserId);
  let profileUser = null;
  if (profileAuthId && profileAuthId === eventUserId) {
    profileUser = eventUser;
  } else if (profileAuthId) {
    profileUser = await userIsReal(users, profileAuthId);
  }

  const realUserIds = [];
  if (eventUser) realUserIds.push(eventUser.$id);
  if (profileUser) realUserIds.push(profileUser.$id);

  const account = eventUser || profileUser;

  let recentRows = [];
  let rateLimitAvailable = true;
  if (profileId) {
    try {
      const windowStart = new Date(Date.now() - logic.HOUR_MS).toISOString();
      const listed = await tablesDB.listRows({
        databaseId,
        tableId: configuredTableId,
        queries: [
          Query.equal('userProfile', profileId),
          Query.greaterThanEqual('$createdAt', windowStart),
          Query.limit(25),
        ],
      });
      recentRows = listed && Array.isArray(listed.rows) ? listed.rows : [];
    } catch {
      rateLimitAvailable = false;
    }
  }

  const plan = logic.planSupportEmail({
    parsedEvent,
    row,
    configuredTableId,
    eventUserId,
    profile,
    realUserIds,
    user: account,
    recentRows,
    nowMs: Date.now(),
    rateLimitAvailable,
    inbox: env.SUPPORT_INBOX_EMAIL,
  });

  if (plan.action !== 'send') {
    if (plan.log) log(plan.log);
    return { status: plan.status, body: { success: true, emailed: false } };
  }

  const brevoApiKey = typeof env.BREVO_API_KEY === 'string' ? env.BREVO_API_KEY.trim() : '';
  if (!brevoApiKey) {
    error(logic.skipLog({
      ticketId,
      reason: 'email_not_configured',
      label: row && typeof row.reason === 'string' ? row.reason : '',
    }));
    return keptResponse();
  }

  try {
    const emailResponse = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': brevoApiKey,
      },
      body: JSON.stringify(plan.brevoBody),
    });

    if (!emailResponse.ok) {
      error(logic.failureLog({ ticketId, statusCode: emailResponse.status }));
      return keptResponse();
    }
  } catch {
    error(logic.failureLog({ ticketId, statusCode: 0 }));
    return keptResponse();
  }

  log(logic.sentLog(ticketId));
  return { status: 200, body: { success: true, emailed: true } };
}
