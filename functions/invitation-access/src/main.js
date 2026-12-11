const { Client, Account, TablesDB, Query, Users } = require('node-appwrite');
const logic = require('./logic');

// Server-side invitation and profile reads that the client must not do
// once user_profiles and invitations stop allowing cross-user access.
//
// The normal credential is Appwrite's dynamic execution key
// (x-appwrite-key). Its permissions are the function scopes in
// appwrite.config.json. APPWRITE_API_KEY is an optional override.
// Endpoint and project id are injected by Appwrite. Database and
// collection ids fall back in code, so no custom variables are required.
module.exports = async ({ req, res, error }) => {
  const parsed = logic.parseBody(req.body);
  if (!parsed.ok) {
    return res.json({ success: false, reason: 'invalid_request', message: 'Invalid JSON payload' }, 400);
  }

  const serverKey = logic.readServerKey({
    envKey: process.env.APPWRITE_API_KEY,
    headerKey: req.headers && (req.headers['x-appwrite-key'] || req.headers['X-Appwrite-Key']),
  });
  const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT;
  const projectId = process.env.APPWRITE_FUNCTION_PROJECT_ID;
  const databaseId = process.env.APPWRITE_DATABASE_ID || logic.DEFAULT_DATABASE_ID;
  const invitationsCollectionId = process.env.APPWRITE_INVITATIONS_COLLECTION_ID || 'invitations';
  const userProfilesCollectionId = process.env.APPWRITE_USER_PROFILES_COLLECTION_ID || 'user_profiles';

  if (!serverKey || !endpoint || !projectId || !databaseId) {
    error('invitation-access is missing its dynamic key or the injected endpoint and project');
    return res.json({ success: false, reason: 'server_error', message: 'Function is not configured' }, 500);
  }

  const adminClient = new Client().setEndpoint(endpoint).setProject(projectId).setKey(serverKey);
  const tablesDB = new TablesDB(adminClient);
  const users = new Users(adminClient);
  const action = typeof parsed.payload.action === 'string' ? parsed.payload.action : '';

  if (action === 'lookupInvitation') {
    return lookupInvitation({ res, error, tablesDB, databaseId, invitationsCollectionId, token: parsed.payload.token });
  }
  if (action === 'acceptInvitation') {
    return acceptInvitation({
      res,
      error,
      tablesDB,
      databaseId,
      invitationsCollectionId,
      endpoint,
      projectId,
      token: parsed.payload.token,
      jwt: parsed.payload.jwt,
    });
  }
  if (action === 'inviterCanShare') {
    return inviterCanShare({
      res,
      error,
      tablesDB,
      databaseId,
      userProfilesCollectionId,
      endpoint,
      projectId,
      inviterId: parsed.payload.inviterId,
      jwt: parsed.payload.jwt,
    });
  }
  if (action === 'coachEmailEligible') {
    return coachEmailEligible({
      res,
      error,
      users,
      tablesDB,
      databaseId,
      userProfilesCollectionId,
      email: parsed.payload.email,
    });
  }

  return res.json({ success: false, reason: 'invalid_request', message: 'Unknown action' }, 400);
};

async function lookupInvitation({ res, error, tablesDB, databaseId, invitationsCollectionId, token }) {
  const lookupToken = typeof token === 'string' ? token.trim() : '';
  if (!lookupToken) {
    return res.json({ success: false, reason: 'not_found' }, 404);
  }

  try {
    const rows = await tablesDB.listRows({
      databaseId,
      tableId: invitationsCollectionId,
      queries: [Query.equal('invitationToken', lookupToken), Query.limit(1)],
    });
    const row = rows.rows && rows.rows[0];
    if (!row) {
      return res.json({ success: false, reason: 'not_found' }, 404);
    }
    return res.json({ success: true, invitation: logic.publicInvitationView(row) });
  } catch (err) {
    error('Failed to look up invitation: ' + err.message);
    return res.json({ success: false, reason: 'server_error', message: 'Failed to look up invitation' }, 500);
  }
}

async function callerFromJwt({ endpoint, projectId, jwt }) {
  if (!jwt || typeof jwt !== 'string') {
    return null;
  }
  const userClient = new Client().setEndpoint(endpoint).setProject(projectId).setJWT(jwt);
  return new Account(userClient).get();
}

async function acceptInvitation({
  res,
  error,
  tablesDB,
  databaseId,
  invitationsCollectionId,
  endpoint,
  projectId,
  token,
  jwt,
}) {
  let user;
  try {
    user = await callerFromJwt({ endpoint, projectId, jwt });
  } catch (err) {
    return res.json({ success: false, reason: 'unauthenticated', message: 'Invalid or expired session' }, 401);
  }
  if (!user || !user.$id) {
    return res.json({ success: false, reason: 'unauthenticated', message: 'Invalid or expired session' }, 401);
  }

  const lookupToken = typeof token === 'string' ? token.trim() : '';
  if (!lookupToken) {
    return res.json({ success: false, reason: 'invalid_request', message: 'token is required' }, 400);
  }

  let row;
  try {
    const rows = await tablesDB.listRows({
      databaseId,
      tableId: invitationsCollectionId,
      queries: [Query.equal('invitationToken', lookupToken), Query.limit(1)],
    });
    row = rows.rows && rows.rows[0];
  } catch (err) {
    error('Failed to look up invitation for accept: ' + err.message);
    return res.json({ success: false, reason: 'server_error', message: 'Failed to look up invitation' }, 500);
  }

  const reason = logic.acceptRejection(row, Date.now());
  if (reason) {
    const status = reason === 'not_found' ? 404 : 409;
    return res.json({ success: false, reason, message: `Invitation is ${reason.replace('_', ' ')}` }, status);
  }

  const acceptedAt = new Date().toISOString();
  const permissions = logic.permissionsAfterAccept(logic.existingPermissions(row), row.inviterId, user.$id);

  try {
    await tablesDB.updateRow({
      databaseId,
      tableId: invitationsCollectionId,
      rowId: row.$id,
      data: {
        status: 'accepted',
        acceptedAt,
        inviteeId: user.$id,
      },
      permissions,
    });
  } catch (err) {
    error('Failed to accept invitation: ' + err.message);
    return res.json({ success: false, reason: 'server_error', message: 'Failed to accept invitation' }, 500);
  }

  return res.json({
    success: true,
    invitation: logic.acceptedInvitationView(row, user.$id, acceptedAt),
  });
}

async function inviterCanShare({
  res,
  error,
  tablesDB,
  databaseId,
  userProfilesCollectionId,
  endpoint,
  projectId,
  inviterId,
  jwt,
}) {
  let user;
  try {
    user = await callerFromJwt({ endpoint, projectId, jwt });
  } catch (err) {
    return res.json({ success: true, canShare: false, inviterName: null });
  }
  if (!user || !user.$id || typeof inviterId !== 'string' || !inviterId.trim()) {
    return res.json({ success: true, canShare: false, inviterName: null });
  }

  const inviter = inviterId.trim();
  let related = false;
  try {
    const byInvitee = await tablesDB.listRows({
      databaseId,
      tableId: process.env.APPWRITE_INVITATIONS_COLLECTION_ID || 'invitations',
      queries: [
        Query.equal('inviterId', inviter),
        Query.equal('status', 'accepted'),
        Query.equal('inviteeId', user.$id),
        Query.limit(1),
      ],
    });
    related = !!(byInvitee.rows && byInvitee.rows.length > 0);
    if (!related && user.email) {
      const byEmail = await tablesDB.listRows({
        databaseId,
        tableId: process.env.APPWRITE_INVITATIONS_COLLECTION_ID || 'invitations',
        queries: [
          Query.equal('inviterId', inviter),
          Query.equal('status', 'accepted'),
          Query.equal('email', user.email),
          Query.limit(1),
        ],
      });
      related = !!(byEmail.rows && byEmail.rows.length > 0);
    }
  } catch (err) {
    error('Failed to confirm invitee relationship: ' + err.message);
    return res.json({ success: true, canShare: false, inviterName: null });
  }
  if (!related) {
    return res.json({ success: true, canShare: false, inviterName: null });
  }

  let profile = null;
  let readFailed = false;
  try {
    const rows = await tablesDB.listRows({
      databaseId,
      tableId: userProfilesCollectionId,
      queries: [Query.equal('auth_id', inviter), Query.limit(1)],
    });
    profile = rows.rows && rows.rows[0] ? rows.rows[0] : null;
  } catch (err) {
    readFailed = true;
    error('Failed to read inviter profile: ' + err.message);
  }

  // The client must not be trusted for this. rows.read already allows the
  // list. Do not add a collection-specific scope in appwrite.config.json.
  const redemptionsCollectionId =
    process.env.APPWRITE_ACCESS_CODE_REDEMPTIONS_COLLECTION_ID || 'access_code_redemptions';
  const redemptionLookup = { readFailed: false, rows: [], nowMs: Date.now() };
  if (!readFailed && profile) {
    try {
      const redemptionRows = await tablesDB.listRows({
        databaseId,
        tableId: redemptionsCollectionId,
        queries: [Query.equal('userId', inviter), Query.limit(100)],
      });
      redemptionLookup.rows = redemptionRows.rows || [];
    } catch (err) {
      redemptionLookup.readFailed = true;
      error('Failed to read inviter access-code redemptions: ' + err.message);
    }
  }

  const decision = logic.decideShareAccess(profile, readFailed, redemptionLookup);
  return res.json({ success: true, canShare: decision.canShare, inviterName: decision.inviterName });
}

async function coachEmailEligible({
  res,
  error,
  users,
  tablesDB,
  databaseId,
  userProfilesCollectionId,
  email,
}) {
  const normalized = logic.normalizeEmail(email);
  if (!normalized) {
    return res.json({ success: true, eligible: false });
  }

  // Profiles do not store email. Resolve the Auth user, then that user's
  // own profile by auth_id. The response is only the boolean.
  try {
    const listed = await users.list({
      queries: [Query.equal('email', normalized), Query.limit(1)],
    });
    const account = listed && listed.users && listed.users[0];
    if (!account || !account.$id) {
      return res.json({ success: true, eligible: false });
    }
    const profiles = await tablesDB.listRows({
      databaseId,
      tableId: userProfilesCollectionId,
      queries: [Query.equal('auth_id', account.$id), Query.limit(1)],
    });
    const profile = profiles.rows && profiles.rows[0];
    return res.json({ success: true, eligible: logic.isCoachAccount(account, profile) });
  } catch (err) {
    error('Failed to check coach email: ' + err.message);
    return res.json({ success: false, reason: 'server_error', message: 'Failed to check coach email' }, 500);
  }
}
