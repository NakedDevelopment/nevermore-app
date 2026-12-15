const { Client, Account, Users, TablesDB, Query } = require('node-appwrite');
const logic = require('./logic');

// Guest-callable password reset. The dynamic execution key
// (x-appwrite-key) carries this function's scopes from appwrite.config.json:
// users.read (list by email), users.write (createToken, updatePrefs,
// updatePassword, deleteSession), and rows.read (admin audience only:
// user_profiles by auth_id).
// APPWRITE_API_KEY is an optional override. Endpoint and project id are
// injected by Appwrite.
//
// Calls without `audience: 'coach'` (mobile) never read user_profiles.
// Admin calls with that flag send only when the account is an eligible
// coach. Every other post-validation outcome, including a non-coach or an
// unknown email, uses the same padded { success: true }.
//
// Older reset tokens cannot be revoked. node-appwrite Users has createToken
// and session delete, and no list/delete for the tokens collection. A new
// request does not invalidate a secret that was already emailed. Secrets
// expire after RESET_TOKEN_EXPIRE_SECONDS (15 minutes).

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function finishGeneric(res, startedAt) {
  const wait = logic.padDelayMs(startedAt, Date.now());
  if (wait > 0) await sleep(wait);
  const response = logic.genericSuccessResponse();
  return res.json(response.body, response.status);
}

async function confirmPasswordReset({ res, log, error, endpoint, projectId, serverKey, payload }) {
  const input = logic.validateConfirmInput(payload);
  if (!input.ok) {
    const response = logic.confirmInvalidResponse();
    return res.json(response.body, response.status);
  }

  if (!endpoint || !projectId || !serverKey) {
    error('Password reset confirm is missing its Appwrite endpoint, project, or key');
    const response = logic.confirmExchangeResponse('other');
    return res.json(response.body, response.status);
  }

  // Keyless client: the secret is a users.createToken secret, proved by
  // exchanging it. The session this creates stays on this client. The device
  // never receives it. users.updatePassword does not need the old password,
  // including for accounts that already have one.
  let sessionId = '';
  let exchangeError = null;
  try {
    const guest = new Client().setEndpoint(endpoint).setProject(projectId);
    const session = await new Account(guest).createSession({
      userId: input.userId,
      secret: input.secret,
    });
    sessionId = session && typeof session.$id === 'string' ? session.$id : '';
  } catch (err) {
    exchangeError = err;
  }

  const decision = logic.decideConfirm({ sessionId, error: exchangeError });
  if (!decision.updatePassword) {
    log('Password reset confirm rejected: ' + decision.outcome);
    const response = logic.confirmExchangeResponse(decision.outcome);
    return res.json(response.body, response.status);
  }

  let updated = false;
  try {
    const users = new Users(new Client().setEndpoint(endpoint).setProject(projectId).setKey(serverKey));
    await users.updatePassword({ userId: input.userId, password: input.password });
    updated = true;
  } catch (err) {
    error(
      'Password reset confirm could not set the password: ' +
        logic.redactConfirmText(err && err.message, input.secret, input.password)
    );
  } finally {
    if (decision.deleteSession && sessionId) {
      try {
        const users = new Users(new Client().setEndpoint(endpoint).setProject(projectId).setKey(serverKey));
        await users.deleteSession({ userId: input.userId, sessionId });
      } catch (deleteErr) {
        error('Password reset confirm could not delete the temporary session');
      }
    }
  }

  const response = logic.confirmWriteResponse({ updated });
  return res.json(response.body, response.status);
}

module.exports = async ({ req, res, log, error }) => {
  const startedAt = Date.now();

  const parsed = logic.parseBody(logic.readExecutionBody(req));
  if (!parsed.ok) {
    const response = logic.publicResponse('invalid_json');
    return res.json(response.body, response.status);
  }

  if (logic.isConfirmRequest(parsed.payload)) {
    const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT;
    const projectId = process.env.APPWRITE_FUNCTION_PROJECT_ID;
    const headerKey = req.headers && (req.headers['x-appwrite-key'] || req.headers['X-Appwrite-Key']);
    const serverKey = logic.readServerKey({
      envKey: process.env.APPWRITE_API_KEY,
      headerKey,
    });
    return confirmPasswordReset({
      res,
      log,
      error,
      endpoint,
      projectId,
      serverKey,
      payload: parsed.payload,
    });
  }

  const input = logic.validateResetInput(parsed.payload);
  if (!input.ok) {
    const response = logic.publicResponse(input.reason);
    return res.json(response.body, response.status);
  }

  const email = input.email;
  const masked = logic.maskEmail(email);

  if (!logic.isAllowedDeepLink(input.deepLink)) {
    log(`Password reset skipped for ${masked}: deep link is not allowlisted`);
    return finishGeneric(res, startedAt);
  }

  const brevoApiKey = process.env.BREVO_API_KEY;
  const brevoTemplateId = logic.parseTemplateId(process.env.BREVO_PASSWORD_RESET_TEMPLATE_ID);
  if (!brevoApiKey || !brevoTemplateId) {
    error('Password reset email is not configured');
    return finishGeneric(res, startedAt);
  }

  const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT;
  const projectId = process.env.APPWRITE_FUNCTION_PROJECT_ID;
  const headerKey = req.headers && (req.headers['x-appwrite-key'] || req.headers['X-Appwrite-Key']);
  const serverKey = logic.readServerKey({
    envKey: process.env.APPWRITE_API_KEY,
    headerKey,
  });

  if (!endpoint || !projectId || !serverKey) {
    error('Password reset is missing its Appwrite endpoint, project, or key');
    return finishGeneric(res, startedAt);
  }

  let users;
  let client;
  try {
    client = new Client().setEndpoint(endpoint).setProject(projectId).setKey(serverKey);
    users = new Users(client);
  } catch (err) {
    error('Failed to construct Appwrite client: ' + logic.redactSecrets(err && err.message, email));
    return finishGeneric(res, startedAt);
  }

  let user = null;
  try {
    const existing = await users.list([Query.equal('email', email)]);
    if (existing.total > 0 && existing.users && existing.users[0]) {
      user = existing.users[0];
    }
  } catch (err) {
    error('Failed to look up user: ' + logic.redactSecrets(err && err.message, email));
    return finishGeneric(res, startedAt);
  }

  if (!user) {
    log(`Password reset requested for unknown email ${masked}`);
    return finishGeneric(res, startedAt);
  }

  // Mobile omits the flag and skips this block entirely.
  if (logic.resetAudience(parsed.payload) === 'coach') {
    let profile = null;
    try {
      const databaseId = process.env.APPWRITE_DATABASE_ID || logic.DEFAULT_DATABASE_ID;
      const tableId = process.env.APPWRITE_USER_PROFILES_COLLECTION_ID || logic.DEFAULT_USER_PROFILES_TABLE_ID;
      const tablesDB = new TablesDB(client);
      const profiles = await tablesDB.listRows({
        databaseId,
        tableId,
        queries: [Query.equal('auth_id', user.$id), Query.limit(1)],
      });
      profile = profiles && profiles.rows && profiles.rows[0] ? profiles.rows[0] : null;
    } catch (err) {
      error('Failed to read coach profile: ' + logic.redactSecrets(err && err.message, email));
      return finishGeneric(res, startedAt);
    }
    if (!logic.shouldSendReset({ audience: 'coach', account: user, profile })) {
      log(`Password reset skipped for ${masked}: not an eligible coach`);
      return finishGeneric(res, startedAt);
    }
  }

  const decision = logic.decideCooldown(logic.timestampsFromPrefs(user.prefs), Date.now());
  if (!decision.send) {
    log(`Password reset skipped for ${masked}: ${decision.reason}`);
    return finishGeneric(res, startedAt);
  }

  let secret;
  try {
    const token = await users.createToken(
      user.$id,
      logic.RESET_TOKEN_LENGTH,
      logic.RESET_TOKEN_EXPIRE_SECONDS
    );
    secret = token.secret;
  } catch (err) {
    error('Failed to create reset token: ' + logic.redactSecrets(err && err.message, email));
    return finishGeneric(res, startedAt);
  }

  const redirect = logic.buildResetRedirect(input.deepLink, user.$id, secret);

  try {
    const emailResponse = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': brevoApiKey,
      },
      body: JSON.stringify({
        to: [{ email }],
        templateId: brevoTemplateId,
        params: {
          FIRSTNAME: user.name || 'there',
          REDIRECT: redirect,
        },
      }),
    });

    if (!emailResponse.ok) {
      const text = await emailResponse.text();
      error('Brevo API error: ' + logic.redactSecrets(text, email));
      return finishGeneric(res, startedAt);
    }
  } catch (err) {
    error('Failed to call Brevo API: ' + logic.redactSecrets(err && err.message, email));
    return finishGeneric(res, startedAt);
  }

  try {
    const prefs = logic.mergeResetPrefs(user.prefs, decision.timestamps);
    await users.updatePrefs(user.$id, prefs);
  } catch (err) {
    // The mail already went out. A missed stamp only means the next request
    // inside the window is not counted. Do not fail the caller.
    error('Failed to store password reset cooldown: ' + logic.redactSecrets(err && err.message, email));
  }

  log(`Password reset email sent to ${masked}`);
  return finishGeneric(res, startedAt);
};
