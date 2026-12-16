/**
 * Onboarding and checkAuth can ask to write the same profile fields many
 * times. Identical fields produce one network write. A failed write, including
 * an Appwrite 429, is not tried again until a backoff has elapsed, and a burst
 * stops after a few attempts.
 */

export class ProfileWriteHeld extends Error {
  constructor() {
    super('Please wait a moment and try again.');
    this.name = 'ProfileWriteHeld';
  }
}

export function changedProfilePatch<T extends object>(
  current: T,
  patch: Partial<T>,
): Partial<T> | null {
  const currentRecord = current as Record<string, unknown>;
  const next: Partial<T> = {};
  let changed = false;
  for (const key of Object.keys(patch) as (keyof T)[]) {
    if (!Object.is(currentRecord[key as string], patch[key])) {
      next[key] = patch[key];
      changed = true;
    }
  }
  return changed ? next : null;
}

export function subscriptionStatusPatch(
  currentStatus: string | null | undefined,
  status: 'active' | 'inactive',
  updatedAt: string,
): { subscription_status: 'active' | 'inactive'; subscription_updated_at: string } | null {
  if (currentStatus === status) return null;
  return {
    subscription_status: status,
    subscription_updated_at: updatedAt,
  };
}

/** Timestamp-only updates are not a new profile write. */
export function profileWriteFingerprint(data: object): string {
  const entries = Object.entries(data as Record<string, unknown>)
    .filter(([key]) => key !== 'subscription_updated_at')
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return JSON.stringify(entries);
}

type Slot = {
  failures: number;
  blockedUntil: number;
  inflight: Promise<unknown> | null;
  lastSuccessFingerprint: string | null;
  lastResult: unknown;
};

export type ProfileWriteGate = {
  commit: <T>(
    profileId: string,
    fingerprint: string,
    write: () => Promise<T>,
  ) => Promise<{ wrote: boolean; result: T }>;
};

export function createProfileWriteGate(options?: {
  now?: () => number;
  backoffMs?: number[];
  maxAttempts?: number;
  settleMs?: number;
}): ProfileWriteGate {
  const now = options?.now ?? (() => Date.now());
  const backoffMs = options?.backoffMs ?? [1000, 2000, 4000];
  const maxAttempts = options?.maxAttempts ?? 3;
  const settleMs = options?.settleMs ?? 30_000;
  const slots = new Map<string, Slot>();

  const slotFor = (profileId: string): Slot => {
    let slot = slots.get(profileId);
    if (!slot) {
      slot = {
        failures: 0,
        blockedUntil: 0,
        inflight: null,
        lastSuccessFingerprint: null,
        lastResult: undefined,
      };
      slots.set(profileId, slot);
    }
    return slot;
  };

  return {
    async commit<T>(profileId: string, fingerprint: string, write: () => Promise<T>) {
      const slot = slotFor(profileId);
      if (
        !slot.inflight &&
        slot.lastSuccessFingerprint === fingerprint &&
        slot.lastResult !== undefined
      ) {
        return { wrote: false, result: slot.lastResult as T };
      }

      if (slot.inflight) {
        await slot.inflight.catch(() => undefined);
        if (slot.lastSuccessFingerprint === fingerprint && slot.lastResult !== undefined) {
          return { wrote: false, result: slot.lastResult as T };
        }
        if (now() < slot.blockedUntil) throw new ProfileWriteHeld();
      }

      if (slot.failures >= maxAttempts && slot.blockedUntil > 0 && now() >= slot.blockedUntil) {
        slot.failures = 0;
        slot.blockedUntil = 0;
      }
      if (now() < slot.blockedUntil) throw new ProfileWriteHeld();

      let resolvePending: (value: T) => void = () => {};
      let rejectPending: (error: unknown) => void = () => {};
      const task = new Promise<T>((resolve, reject) => {
        resolvePending = resolve;
        rejectPending = reject;
      });
      // The owner awaits `write()` and rethrows. This marks the shared task
      // handled when no second caller is waiting on it.
      void task.catch(() => undefined);
      slot.inflight = task;

      try {
        const result = await write();
        slot.lastSuccessFingerprint = fingerprint;
        slot.lastResult = result;
        slot.failures = 0;
        slot.blockedUntil = 0;
        resolvePending(result);
        return { wrote: true, result };
      } catch (error) {
        slot.failures += 1;
        const delay =
          slot.failures >= maxAttempts
            ? settleMs
            : backoffMs[Math.min(slot.failures - 1, Math.max(backoffMs.length - 1, 0))] ?? 1000;
        slot.blockedUntil = now() + delay;
        rejectPending(error);
        throw error;
      } finally {
        if (slot.inflight === task) slot.inflight = null;
      }
    },
  };
}

export async function commitChangedProfileWrite<T>(
  gate: ProfileWriteGate,
  profileId: string,
  data: object,
  write: () => Promise<T>,
): Promise<T> {
  const outcome = await gate.commit(profileId, profileWriteFingerprint(data), write);
  return outcome.result;
}
