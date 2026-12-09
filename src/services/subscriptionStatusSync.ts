/**
 * Profile subscription_status is what invitees' shared access reads.
 * Persist it only after RevenueCat returns a customer record.
 * A throw, timeout, missing configuration, or other failed check leaves the
 * stored value unchanged so a hiccup cannot revoke someone else's access.
 */

export type EntitlementProbe =
  | { kind: 'confirmed'; hasActiveEntitlement: boolean }
  | { kind: 'unconfigured' }
  | { kind: 'failed' }
  | { kind: 'timeout' };

export type PersistedSubscriptionStatus = 'active' | 'inactive';

export const DEFAULT_ENTITLEMENT_PROBE_TIMEOUT_MS = 15_000;

export type EntitlementProbeDeps = {
  ensureConfigured: () => Promise<boolean>;
  fetchCustomerInfo: () => Promise<{ hasActiveEntitlement: boolean } | null>;
  timeoutMs?: number;
};

export function subscriptionStatusToPersist(
  probe: EntitlementProbe
): PersistedSubscriptionStatus | null {
  if (probe.kind !== 'confirmed') return null;
  return probe.hasActiveEntitlement ? 'active' : 'inactive';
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
