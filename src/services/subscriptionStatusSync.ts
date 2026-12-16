/**
 * Profile subscription_status is what invitees' shared access reads for a
 * RevenueCat subscriber. Persist it only after RevenueCat returns a customer
 * record. A throw, timeout, missing configuration, or other failed check
 * leaves the stored value unchanged so a hiccup cannot revoke someone else's
 * access.
 *
 * An admin access-code grant is a separate entitlement. The rows in
 * access_code_redemptions are the source of truth (the invitation-access
 * function reads them itself). A confirmed RevenueCat miss must not write
 * 'inactive' while a grant is active, or while that read failed. The stored
 * flag is left as-is in those cases. Writing 'active' for a grant would keep
 * invitees in after the grant ended, until the inviter opened the app again.
 */

export type EntitlementProbe =
  | { kind: 'confirmed'; hasActiveEntitlement: boolean }
  | { kind: 'unconfigured' }
  | { kind: 'failed' }
  | { kind: 'timeout' };

export type PersistedSubscriptionStatus = 'active' | 'inactive';

/** Result of reading access_code_redemptions for the signed-in user. */
export type AccessCodeGrantLookup = 'active' | 'none' | 'unavailable';

export type AccessCodeRedemptionGrant = {
  status?: string | null;
  accessExpiresAt?: string | null;
};

export const DEFAULT_ENTITLEMENT_PROBE_TIMEOUT_MS = 15_000;

/**
 * Same rule the client already uses to keep the inviter in the app:
 * status active, and no accessExpiresAt or one still in the future.
 * A missing expiry is a grant that does not expire. Revoked and expired
 * rows are not grants. The instant of expiry is already over.
 */
export function accessCodeRedemptionIsActive(
  redemption: AccessCodeRedemptionGrant | null | undefined,
  nowMs: number
): boolean {
  if (!redemption || redemption.status !== 'active') return false;
  if (!redemption.accessExpiresAt) return true;
  const expiresAt = new Date(redemption.accessExpiresAt).getTime();
  return Number.isFinite(expiresAt) && expiresAt > nowMs;
}

/** null/undefined rows means the read failed. An empty list means no grant. */
export function accessCodeGrantFromRows(
  rows: readonly AccessCodeRedemptionGrant[] | null | undefined,
  nowMs: number
): AccessCodeGrantLookup {
  if (!rows) return 'unavailable';
  return rows.some((row) => accessCodeRedemptionIsActive(row, nowMs)) ? 'active' : 'none';
}

export type EntitlementProbeDeps = {
  ensureConfigured: () => Promise<boolean>;
  fetchCustomerInfo: () => Promise<{ hasActiveEntitlement: boolean } | null>;
  timeoutMs?: number;
};

/**
 * A failed RevenueCat logIn must not read the customer still cached on the
 * device. That cache can belong to the previous account.
 */
export function entitlementProbeForIdentifiedUser(
  identified: EntitlementProbe | null,
): EntitlementProbe {
  return identified ?? { kind: 'failed' };
}

export function subscriptionStatusToPersist(
  probe: EntitlementProbe,
  grant: AccessCodeGrantLookup = 'none'
): PersistedSubscriptionStatus | null {
  if (probe.kind !== 'confirmed') return null;
  if (probe.hasActiveEntitlement) return 'active';
  // Leave the stored flag alone. The redemption row is what invitees read.
  if (grant === 'active' || grant === 'unavailable') return null;
  return 'inactive';
}

/** Shared access blocks only on an explicit stored inactive flag. */
export function storedSubscriptionBlocksSharedAccess(
  status: string | null | undefined
): boolean {
  return status === 'inactive';
}

export async function probeEntitlement(deps: EntitlementProbeDeps): Promise<EntitlementProbe> {
  let configured = false;
  try {
    configured = await deps.ensureConfigured();
  } catch {
    return { kind: 'failed' };
  }
  if (!configured) return { kind: 'unconfigured' };

  const timeoutMs = deps.timeoutMs ?? DEFAULT_ENTITLEMENT_PROBE_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<EntitlementProbe>((resolve) => {
    timer = setTimeout(() => resolve({ kind: 'timeout' }), timeoutMs);
  });

  try {
    return await Promise.race([
      deps.fetchCustomerInfo()
        .then((info): EntitlementProbe => {
          if (!info) return { kind: 'failed' };
          return { kind: 'confirmed', hasActiveEntitlement: info.hasActiveEntitlement };
        })
        .catch((): EntitlementProbe => ({ kind: 'failed' })),
      timeout,
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export type SharedAccessLookupStatus = 'active' | 'none' | 'unavailable';

/**
 * An unfinished lookup (RevenueCat or the network behind a refresh) must not
 * clear shared access that was already granted. Confirmed "none" still revokes.
 */
export function sharedAccessActiveAfterRefresh(
  wasActive: boolean,
  lookup: SharedAccessLookupStatus
): boolean {
  if (lookup === 'active') return true;
  if (lookup === 'none') return false;
  return wasActive;
}

/**
 * A query that fails after an inviter was already confirmed inactive still
 * revokes. A failure before any confirmed row must not.
 */
export function sharedAccessStatusAfterLookupFailure(
  sawConfirmedBlock: boolean
): 'none' | 'unavailable' {
  return sawConfirmedBlock ? 'none' : 'unavailable';
}
