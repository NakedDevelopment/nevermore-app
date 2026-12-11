/**
 * Pure decisions for the invitation-access function and the invitee-read
 * backfill. No Appwrite client and no secrets live here.
 */

const SHARE_NAME_FALLBACK = 'someone who cares about you';

// Same database id scripts/migrate-shared-subscription-schema.mjs already uses
// when APPWRITE_DATABASE_ID is unset. Lets the function run with no custom
// variables inside Appwrite.
const DEFAULT_DATABASE_ID = '6912007500389741ee0f';

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function parseBody(raw) {
  if (raw == null || raw === '') {
    return { ok: true, payload: {} };
  }
  if (isRecord(raw)) {
    return { ok: true, payload: raw };
  }
  if (typeof raw !== 'string') {
    return { ok: false, payload: {} };
  }
  try {
    const payload = JSON.parse(raw);
    if (!isRecord(payload)) {
      return { ok: false, payload: {} };
    }
    return { ok: true, payload };
  } catch {
    return { ok: false, payload: {} };
  }
}

/**
 * The server key comes from the function environment. An empty env value
 * falls through to the key Appwrite injects for this execution. There is
 * no built-in key.
 */
function readServerKey(source) {
  const envKey = source && typeof source.envKey === 'string' ? source.envKey.trim() : '';
  if (envKey) return envKey;
  const headerKey = source && typeof source.headerKey === 'string' ? source.headerKey.trim() : '';
  return headerKey;
}

function permissionRead(userId) {
  return `read("user:${userId}")`;
}

function permissionUpdate(userId) {
  return `update("user:${userId}")`;
}

function permissionDelete(userId) {
  return `delete("user:${userId}")`;
}

function inviterRowPermissions(inviterId) {
  return [permissionRead(inviterId), permissionUpdate(inviterId), permissionDelete(inviterId)];
}

function ownerProfilePermissions(userId) {
  return [permissionRead(userId), permissionUpdate(userId), permissionDelete(userId)];
}

function existingPermissions(row) {
  const raw = row && (row.$permissions || row.permissions);
  if (!Array.isArray(raw)) return [];
  return raw.filter((entry) => typeof entry === 'string' && entry.length > 0);
}

/** Additive. Returns the same list instance contents, plus invitee read once. */
function addInviteeRead(existing, inviteeId) {
  const read = permissionRead(inviteeId);
  const current = Array.isArray(existing) ? existing.filter((entry) => typeof entry === 'string') : [];
  if (current.includes(read)) {
    return current.slice();
  }
  return current.concat([read]);
}

function permissionsAfterAccept(existing, inviterId, inviteeId) {
  const next = new Set(addInviteeRead(existing, inviteeId));
  if (inviterId) {
    for (const permission of inviterRowPermissions(inviterId)) {
      next.add(permission);
    }
  }
  return [...next];
}

function samePermissions(left, right) {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

/**
 * Fields a signed-out client needs to classify a link token.
 * Email, inviter id, and invitee id stay on the server.
 */
function publicInvitationView(row) {
  if (!isRecord(row)) return null;
  const view = {
    invitationToken: typeof row.invitationToken === 'string' ? row.invitationToken : '',
    status: typeof row.status === 'string' ? row.status : '',
  };
  if (typeof row.expiresAt === 'string' && row.expiresAt) {
    view.expiresAt = row.expiresAt;
  }
  return view;
}

function isExpiredInvitation(row, now) {
  if (!row || !row.expiresAt) return false;
  const expiresAt = new Date(row.expiresAt).getTime();
  return Number.isFinite(expiresAt) && expiresAt < now;
}

function acceptRejection(row, now) {
  if (!row) return 'not_found';
  if (row.status === 'revoked') return 'revoked';
  if (row.status === 'accepted' || row.status === 'upgraded') return 'accepted';
  if (row.status === 'expired' || isExpiredInvitation(row, now)) return 'expired';
  if (row.status !== 'pending') return 'invalid';
  return null;
}

function acceptedInvitationView(row, inviteeId, acceptedAt) {
  return {
    $id: row.$id,
    inviterId: typeof row.inviterId === 'string' ? row.inviterId : '',
    invitationToken: typeof row.invitationToken === 'string' ? row.invitationToken : '',
    status: 'accepted',
    inviteeId,
    acceptedAt,
  };
}

function displayName(profile) {
  const nickname = typeof profile.nickname === 'string' ? profile.nickname.trim() : '';
  const fullName = typeof profile.full_name === 'string' ? profile.full_name.trim() : '';
  return nickname || fullName || SHARE_NAME_FALLBACK;
}

/**
 * Mirrors the client grant check. status active, and no accessExpiresAt
 * or one still in the future. The instant of expiry is already over.
 * Revoked rows are not grants. The server decides from the row, not from
 * a client-written subscription_status.
 */
function accessCodeRedemptionIsActive(row, nowMs) {
  if (!isRecord(row) || row.status !== 'active') return false;
  if (row.accessExpiresAt == null || row.accessExpiresAt === '') return true;
  const expiresAt = new Date(row.accessExpiresAt).getTime();
  return Number.isFinite(expiresAt) && expiresAt > nowMs;
}

/**
 * Fail closed. A missing profile, a failed read, or an explicit inactive
 * subscription cannot share. Only a profile we actually read, whose stored
 * status is not inactive, can share.
 *
 * An active access-code redemption overrides an inactive subscription_status.
 * redemptionLookup is { readFailed, rows, nowMs }. Omit it when the caller
 * did not read access_code_redemptions. A failed redemption read does not
 * invent a grant; the subscription_status rule still applies. When rows
 * were read and none is active, a non-active subscription_status cannot
 * share — the grant has ended. subscription_status 'active' is still the
 * RevenueCat signal and keeps sharing.
 */
function decideShareAccess(profile, readFailed, redemptionLookup) {
  if (readFailed || !isRecord(profile)) {
    return { canShare: false, inviterName: null };
  }

  if (isRecord(redemptionLookup) && redemptionLookup.readFailed !== true) {
    const nowMs = typeof redemptionLookup.nowMs === 'number' ? redemptionLookup.nowMs : Date.now();
    const rows = Array.isArray(redemptionLookup.rows) ? redemptionLookup.rows : [];
    if (rows.some((row) => accessCodeRedemptionIsActive(row, nowMs))) {
      return { canShare: true, inviterName: displayName(profile) };
    }
    if (rows.length > 0 && profile.subscription_status !== 'active') {
      return { canShare: false, inviterName: null };
    }
  }

  if (profile.subscription_status === 'inactive') {
    return { canShare: false, inviterName: null };
  }
  return { canShare: true, inviterName: displayName(profile) };
}

/**
 * user_profiles has no email attribute. A coach is the Auth user for that
 * email whose profile (auth_id) has type coach. Anything else is not eligible.
 */
function isCoachAccount(account, profile) {
  if (!isRecord(account) || typeof account.$id !== 'string' || !account.$id) {
    return false;
  }
  if (!isRecord(profile) || profile.auth_id !== account.$id) {
    return false;
  }
  return profile.type === 'coach';
}

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

/**
 * Dry-run unless argv contains --apply. Rows without inviteeId are skipped.
 * Permissions already containing read(user:inviteeId) are skipped.
 */
function planInviteeReadBackfill(rows, mode) {
  const apply = mode === 'apply';
  const changes = [];
  const list = Array.isArray(rows) ? rows : [];
  for (const row of list) {
    const inviteeId = row && typeof row.inviteeId === 'string' ? row.inviteeId.trim() : '';
    if (!inviteeId || !row.$id) continue;
    const current = existingPermissions(row);
    const next = addInviteeRead(current, inviteeId);
    if (samePermissions(current, next)) continue;
    changes.push({
      rowId: row.$id,
      inviteeId,
      permissions: next,
    });
  }
  return { mode: apply ? 'apply' : 'dry-run', changes };
}

function backfillMode(argv) {
  return Array.isArray(argv) && argv.includes('--apply') ? 'apply' : 'dry-run';
}

module.exports = {
  SHARE_NAME_FALLBACK,
  DEFAULT_DATABASE_ID,
  parseBody,
  readServerKey,
  permissionRead,
  permissionUpdate,
  permissionDelete,
  inviterRowPermissions,
  ownerProfilePermissions,
  existingPermissions,
  addInviteeRead,
  permissionsAfterAccept,
  publicInvitationView,
  isExpiredInvitation,
  acceptRejection,
  acceptedInvitationView,
  accessCodeRedemptionIsActive,
  decideShareAccess,
  isCoachAccount,
  normalizeEmail,
  planInviteeReadBackfill,
  backfillMode,
};
