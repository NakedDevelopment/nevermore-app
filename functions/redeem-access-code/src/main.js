const { Client, Account, TablesDB, Query, ID, Permission, Role } = require('node-appwrite');
const { signedCodeValue, verifyRedemptionRow, hasSignaturePrefix, isGrantPepperSet } = require('./grantSignature');

// Redeems an administrator-issued access code (pilot/research/bulk/promo —
// see admin/src/lib/accessCodes.ts) for the calling user.
//
// This has to run server-side rather than from the client: the
// access_code_redemptions collection allows any authenticated user to
// create a row (Appwrite has no way to validate row *contents* at the
// permission layer), so a client that could write redemption rows directly
// could forge itself free access by inserting a row with a real code's id
// and a far-future accessExpiresAt, or bump access_codes.redemptionCount on
// a code it was never issued. Doing the validate-then-write here, with an
// API key, means the only rows that ever get created are ones this function
// decided were legitimate.
//
// Caller identity comes from a short-lived JWT (see accessCode.service.ts,
// account.createJWT()) rather than a client-supplied userId, so a user can't
// redeem on someone else's behalf by passing a different id in the payload.
//
// action "check" is read-only: it lists this user's redemption rows with the
// function API key and returns a grant only when the row's `code` field is
// an HMAC this file produced (see grantSignature.js). A row the user created
// themselves can copy every other column and can point at a real access code,
// but it cannot carry a valid HMAC, so it does not grant access.
module.exports = async ({ req, res, error }) => {
  let payload = {};
  try {
    payload = req.body ? JSON.parse(req.body) : {};
  } catch (err) {
    return res.json({ success: false, reason: 'invalid_request', message: 'Invalid JSON payload' }, 400);
  }

  const action = payload.action === 'check' ? 'check' : 'redeem';
  const { code, jwt } = payload;
  if (!jwt || (action === 'redeem' && !code)) {
    return res.json({ success: false, reason: 'invalid_request', message: 'code and jwt are required' }, 400);
  }

  if (!isGrantPepperSet()) {
    error('GRANT_PEPPER is not set');
    return res.json(
      { success: false, serverConfirmed: false, active: false, reason: 'server_error', message: 'Function is not configured' },
      500
    );
  }

  const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT;
  const projectId = process.env.APPWRITE_FUNCTION_PROJECT_ID;
  // Appwrite Cloud enforces the function's own ephemeral, scope-limited key
  // (req.headers['x-appwrite-key']) for any outbound call back to its own
  // project — a static key set via process.env.APPWRITE_API_KEY is silently
  // NOT what's actually used on the wire, confirmed directly: reading it
  // back inside a running function showed a different, longer-lived value
  // than the header key, and using it produced "missing scopes" errors that
  // an equivalent direct call with the same key outside the function did
  // not. The function's `scopes` config (Databases/Documents/Rows read+write)
  // is what actually governs this key's permissions — set that in the
  // Appwrite Console (or via the Management API) rather than an API key
  // variable.
  const dynamicApiKey = req.headers['x-appwrite-key'];

  let user;
  try {
    const userClient = new Client().setEndpoint(endpoint).setProject(projectId).setJWT(jwt);
    user = await new Account(userClient).get();
  } catch (err) {
    return res.json({ success: false, reason: 'unauthenticated', message: 'Invalid or expired session' }, 401);
  }

  const adminClient = new Client().setEndpoint(endpoint).setProject(projectId).setKey(dynamicApiKey);
  const tablesDB = new TablesDB(adminClient);

  const databaseId = process.env.APPWRITE_DATABASE_ID;
  const accessCodesCollectionId = process.env.APPWRITE_ACCESS_CODES_COLLECTION_ID || 'access_codes';
  const redemptionsCollectionId = process.env.APPWRITE_ACCESS_CODE_REDEMPTIONS_COLLECTION_ID || 'access_code_redemptions';

  if (!databaseId) {
    error('APPWRITE_DATABASE_ID is not configured');
    return res.json({ success: false, reason: 'server_error', message: 'Function is not configured' }, 500);
  }

  if (action === 'check') {
    return checkMyAccess({ res, error, tablesDB, databaseId, redemptionsCollectionId, accessCodesCollectionId, user });
  }

  const normalizedCode = String(code).trim().toUpperCase();

  let accessCode;
  try {
    const codeRows = await tablesDB.listRows({
      databaseId,
      tableId: accessCodesCollectionId,
      queries: [Query.equal('code', normalizedCode), Query.limit(1)],
    });
    if (codeRows.rows.length === 0) {
      return res.json({ success: false, reason: 'not_found' }, 404);
    }
    accessCode = codeRows.rows[0];
  } catch (err) {
    error('Failed to look up access code: ' + err.message);
    return res.json({ success: false, reason: 'server_error', message: 'Failed to look up code' }, 500);
  }

  if (accessCode.status === 'inactive') {
    return res.json({ success: false, reason: 'inactive' }, 409);
  }
  const now = Date.now();
  if (accessCode.startDate && new Date(accessCode.startDate).getTime() > now) {
    return res.json({ success: false, reason: 'inactive' }, 409);
  }
  if (accessCode.expiresAt && new Date(accessCode.expiresAt).getTime() < now) {
    return res.json({ success: false, reason: 'expired' }, 409);
  }
  // maxRedemptions: null means unlimited — without this guard,
  // `redemptionCount >= null` coerces null to 0 and blocks every unlimited
  // code on its very first redemption (0 >= 0).
  if (accessCode.maxRedemptions != null && accessCode.redemptionCount >= accessCode.maxRedemptions) {
    return res.json({ success: false, reason: 'redemption_limit' }, 409);
  }

  // Belt-and-suspenders check ahead of the write — the unique index on
  // (userId, codeId) is the actual guarantee against a double redemption
  // racing this check.
  let existingUnsignedRow = null;
  try {
    const existing = await tablesDB.listRows({
      databaseId,
      tableId: redemptionsCollectionId,
      queries: [Query.equal('codeId', accessCode.$id), Query.equal('userId', user.$id), Query.limit(1)],
    });
    if (existing.rows.length > 0) {
      const existingRow = existing.rows[0];
      // A v1 signature means this function already recorded the redemption
      // (or someone stored a lookalike they cannot actually sign). Either
      // way it is not a fresh redeem. Unsigned rows are not grants — the
      // user may have inserted one — so fall through and replace that row
      // after a real slot is claimed.
      if (hasSignaturePrefix(existingRow)) {
        const grant = verifyRedemptionRow(existingRow, user.$id, Date.now());
        return res.json(
          { success: false, reason: 'already_redeemed', accessExpiresAt: grant ? grant.accessExpiresAt : null },
          409
        );
      }
      existingUnsignedRow = existingRow;
    }
  } catch (err) {
    error('Failed to check existing redemptions: ' + err.message);
    return res.json({ success: false, reason: 'server_error', message: 'Failed to check redemption status' }, 500);
  }

  // Atomically claim a redemption slot before writing the row, using `max`
  // as the authoritative limit check on the server side — this is what
  // actually closes the race the pre-check above can't: two different
  // people redeeming the same multi-use code at the same instant could
  // previously both pass a stale `redemptionCount` read and push the count
  // past maxRedemptions. incrementRowColumn's `max` rejects the increment
  // atomically instead, throwing column_limit_exceeded.
  if (accessCode.maxRedemptions != null) {
    try {
      await tablesDB.incrementRowColumn({
        databaseId,
        tableId: accessCodesCollectionId,
        rowId: accessCode.$id,
        column: 'redemptionCount',
        value: 1,
        max: accessCode.maxRedemptions,
      });
    } catch (err) {
      if (err.type === 'column_limit_exceeded') {
        return res.json({ success: false, reason: 'redemption_limit' }, 409);
      }
      error('Failed to claim a redemption slot: ' + err.message);
      return res.json({ success: false, reason: 'server_error', message: 'Failed to claim a redemption slot' }, 500);
    }
  } else {
    // Unlimited code — still track redemptionCount for reporting, just with no cap to enforce.
    try {
      await tablesDB.incrementRowColumn({
        databaseId,
        tableId: accessCodesCollectionId,
        rowId: accessCode.$id,
        column: 'redemptionCount',
        value: 1,
      });
    } catch (err) {
      error('Failed to increment (unlimited) redemption count: ' + err.message);
    }
  }

  const redeemedAt = new Date();
  const accessExpiresAt = accessCode.accessDurationDays > 0
    ? new Date(redeemedAt.getTime() + accessCode.accessDurationDays * 24 * 60 * 60 * 1000).toISOString()
    : undefined;

  const grantFields = {
    userId: user.$id,
    codeId: accessCode.$id,
    redeemedAt: redeemedAt.toISOString(),
    accessExpiresAt,
    status: 'active',
  };
  // `code` holds the server HMAC, not the human code. The human code stays
  // on the access_codes row (admin-writable only). 67 chars: "v1." + sha256 hex.
  const rowData = {
    codeId: grantFields.codeId,
    code: signedCodeValue(grantFields),
    userId: grantFields.userId,
    redeemedAt: grantFields.redeemedAt,
    accessExpiresAt: grantFields.accessExpiresAt,
    status: 'active',
  };

  try {
    if (existingUnsignedRow) {
      await tablesDB.updateRow({
        databaseId,
        tableId: redemptionsCollectionId,
        rowId: existingUnsignedRow.$id,
        data: rowData,
      });
    } else {
      await tablesDB.createRow({
        databaseId,
        tableId: redemptionsCollectionId,
        rowId: ID.unique(),
        data: rowData,
        // Row security is on for this collection — without this, the user
        // couldn't read their own redemption record back. Read access is not
        // what grants admin access; the HMAC above is.
        permissions: [Permission.read(Role.user(user.$id))],
      });
    }
  } catch (err) {
    // Most likely the unique (userId, codeId) index rejecting a concurrent
    // duplicate redemption from the same user that slipped past the check
    // above. The slot claimed above was real, though — release it so the
    // counter doesn't count a redemption that never actually landed.
    try {
      await tablesDB.decrementRowColumn({
        databaseId,
        tableId: accessCodesCollectionId,
        rowId: accessCode.$id,
        column: 'redemptionCount',
        value: 1,
      });
    } catch {
      // Best-effort — leaves the counter off by one in the rare case this
      // also fails, which is far less bad than double-claiming a slot.
    }
    error('Failed to create redemption row: ' + err.message);
    return res.json({ success: false, reason: 'already_redeemed' }, 409);
  }

  return res.json({ success: true, accessExpiresAt: accessExpiresAt || null });
};

// Read-only. Identity is the JWT user, never a userId in the body.
// Scans every redemption row for that user (paginated) and accepts only
// HMAC-valid active grants. Forged rows are skipped. Fail closed on errors.
const ACCESS_CHECK_ROW_CAP = 2000;

async function checkMyAccess({ res, error, tablesDB, databaseId, redemptionsCollectionId, accessCodesCollectionId, user }) {
  let scanned = 0;
  let cursor;
  try {
    while (scanned < ACCESS_CHECK_ROW_CAP) {
      const queries = [
        Query.equal('userId', user.$id),
        Query.equal('status', 'active'),
        Query.limit(100),
      ];
      if (cursor) {
        queries.push(Query.cursorAfter(cursor));
      }
      const page = await tablesDB.listRows({
        databaseId,
        tableId: redemptionsCollectionId,
        queries,
      });
      if (!page.rows.length) {
        break;
      }
      for (const row of page.rows) {
        scanned += 1;
        const grant = verifyRedemptionRow(row, user.$id, Date.now());
        if (!grant) {
          continue;
        }
        let humanCode = '';
        try {
          const accessCode = await tablesDB.getRow({
            databaseId,
            tableId: accessCodesCollectionId,
            rowId: grant.codeId,
          });
          humanCode = typeof accessCode.code === 'string' ? accessCode.code : '';
        } catch {
          humanCode = '';
        }
        return res.json({
          success: true,
          serverConfirmed: true,
          active: true,
          codeId: grant.codeId,
          code: humanCode,
          userId: grant.userId,
          redeemedAt: grant.redeemedAt,
          accessExpiresAt: grant.accessExpiresAt,
          status: 'active',
        });
      }
      cursor = page.rows[page.rows.length - 1].$id;
      if (page.rows.length < 100) {
        break;
      }
    }
    return res.json({ success: true, serverConfirmed: true, active: false });
  } catch (err) {
    error('Failed to check access grant: ' + err.message);
    return res.json({ success: false, serverConfirmed: false, active: false, reason: 'server_error' }, 500);
  }
}
