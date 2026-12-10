import { ScreenNames } from '../constants/ScreenNames';
import { deepLinkPathRoot } from '../utils/contentRouteGate';

/**
 * NM- plus the invitation alphabet (no 0/O/1/I/L). Anything else in the
 * token query is not the code itself and has to be looked up.
 */
const INVITATION_CODE_PATTERN = /^NM-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/i;

export type InviteLinkDecision =
  | { screen: 'unrelated' }
  | { screen: 'inviter' }
  | { screen: 'redeem'; token: string };

export type InviteCodeClassification =
  | { ok: true; kind: 'invitation' | 'access_code'; code: string }
  | { ok: false; kind: 'invitation' | 'access_code' | null; reason: string };

export type InvitationLookupRow = {
  invitationToken?: string;
  status?: string;
  expiresAt?: string;
};

export type InviteTokenResolution =
  | { status: 'prefill'; code: string }
  | { status: 'error'; kind: 'invitation' | 'access_code' | null; reason: string };

export type InviteTokenFieldState = {
  code: string;
  errorKind: 'invitation' | 'access_code' | null;
  errorReason: string | null;
};

export function isInvitationCodeToken(token: string): boolean {
  return INVITATION_CODE_PATTERN.test(token.trim());
}

function readQueryParam(urlOrPath: string, key: string): string {
  const queryStart = urlOrPath.indexOf('?');
  if (queryStart < 0) return '';
  const query = urlOrPath.slice(queryStart + 1).split('#')[0] ?? '';
  return (new URLSearchParams(query).get(key) ?? '').trim();
}

/**
 * /invite with a token opens Enter Invitation Code. /invite with no token
 * stays on the inviter screen. Other paths are left alone.
 */
export function decideInviteLink(urlOrPath: string): InviteLinkDecision {
  if (deepLinkPathRoot(urlOrPath) !== 'invite') {
    return { screen: 'unrelated' };
  }
  const token = readQueryParam(urlOrPath, 'token');
  if (!token) {
    return { screen: 'inviter' };
  }
  return { screen: 'redeem', token };
}

/** Read-only mirror of invitationService.validateInvitationCode. Does not write. */
export function invitationStatusReason(
  invitation: InvitationLookupRow,
  now: number
): 'revoked' | 'accepted' | 'expired' | null {
  if (invitation.status === 'revoked') return 'revoked';
  if (invitation.status === 'accepted' || invitation.status === 'upgraded') return 'accepted';
  const expiresAt = invitation.expiresAt ? new Date(invitation.expiresAt).getTime() : NaN;
  if (invitation.status === 'expired' || (Number.isFinite(expiresAt) && expiresAt < now)) {
    return 'expired';
  }
  return null;
}

export async function resolveInviteToken(
  token: string,
  deps: {
    classifyCode: (code: string) => Promise<InviteCodeClassification>;
    getInvitationByToken: (token: string) => Promise<InvitationLookupRow | null>;
    now?: number;
  }
): Promise<InviteTokenResolution> {
  const trimmed = token.trim();
  if (!trimmed) {
    return { status: 'error', kind: null, reason: 'invalid' };
  }

  if (isInvitationCodeToken(trimmed)) {
    const result = await deps.classifyCode(trimmed);
    if (result.ok) {
      return { status: 'prefill', code: result.code };
    }
    return { status: 'error', kind: result.kind, reason: result.reason };
  }

  const invitation = await deps.getInvitationByToken(trimmed);
  if (!invitation) {
    return { status: 'error', kind: 'invitation', reason: 'not_found' };
  }
  const reason = invitationStatusReason(invitation, deps.now ?? Date.now());
  if (reason) {
    return { status: 'error', kind: 'invitation', reason };
  }
  const code = invitation.invitationToken?.trim() ?? '';
  if (!code) {
    return { status: 'error', kind: 'invitation', reason: 'not_found' };
  }
  return { status: 'prefill', code };
}

/** Invalid, expired, and used tokens leave the field empty. A good token prefills its code. */
export function inviteTokenFieldState(resolution: InviteTokenResolution): InviteTokenFieldState {
  if (resolution.status === 'prefill') {
    return { code: resolution.code, errorKind: null, errorReason: null };
  }
  return { code: '', errorKind: resolution.kind, errorReason: resolution.reason };
}

/** Immediate try plus two short waits. Real answers are not retried. */
export const INVITE_CHECK_MAX_ATTEMPTS = 3;
export const INVITE_CHECK_RETRY_DELAYS_MS = [400, 1200] as const;

export const INVITE_CHECK_FAILED_MESSAGE =
  'Something went wrong checking that code. Please try again.';

export type InviteTokenCheckOutcome =
  | { status: 'resolved'; resolution: InviteTokenResolution }
  | { status: 'thrown'; attempts: number; error: unknown }
  | { status: 'aborted'; attempts: number };

export type InviteCheckPresentation = {
  code: string;
  errorKind: 'invitation' | 'access_code' | null;
  errorReason: string | null;
  /** null clears the stored link token. */
  incomingToken: string | null;
  checkFailed: boolean;
};

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Retries only when classify/lookup throws. A resolved answer — including
 * not_found, expired, accepted, and revoked — returns on the first try.
 */
export async function resolveInviteTokenWithRetry(
  token: string,
  deps: {
    classifyCode: (code: string) => Promise<InviteCodeClassification>;
    getInvitationByToken: (token: string) => Promise<InvitationLookupRow | null>;
    now?: number;
    delay?: (ms: number) => Promise<void>;
    maxAttempts?: number;
    retryDelaysMs?: readonly number[];
    shouldAbort?: () => boolean;
  }
): Promise<InviteTokenCheckOutcome> {
  const maxAttempts = Math.max(1, deps.maxAttempts ?? INVITE_CHECK_MAX_ATTEMPTS);
  const delays = deps.retryDelaysMs ?? INVITE_CHECK_RETRY_DELAYS_MS;
  const delay = deps.delay ?? delayMs;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (deps.shouldAbort?.()) {
      return { status: 'aborted', attempts: attempt - 1 };
    }
    if (attempt > 1) {
      const wait = delays[attempt - 2] ?? delays[delays.length - 1] ?? 0;
      if (wait > 0) {
        await delay(wait);
      }
      if (deps.shouldAbort?.()) {
        return { status: 'aborted', attempts: attempt - 1 };
      }
    }
    try {
      const resolution = await resolveInviteToken(token, deps);
      if (deps.shouldAbort?.()) {
        return { status: 'aborted', attempts: attempt };
      }
      return { status: 'resolved', resolution };
    } catch (error) {
      lastError = error;
    }
  }

  return { status: 'thrown', attempts: maxAttempts, error: lastError };
}

/** NM-shaped tokens display uppercased. Anything else stays as entered. */
export function keptTokenForCheckFailure(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return '';
  return isInvitationCodeToken(trimmed) ? trimmed.toUpperCase() : trimmed;
}

/**
 * A thrown check keeps the token in the field and in incomingToken.
 * A real answer uses the same empty-field mapping as inviteTokenFieldState.
 */
export function presentInviteCheck(
  token: string,
  outcome: Exclude<InviteTokenCheckOutcome, { status: 'aborted' }>
): InviteCheckPresentation {
  if (outcome.status === 'thrown') {
    const trimmed = token.trim();
    return {
      code: keptTokenForCheckFailure(trimmed),
      errorKind: null,
      errorReason: null,
      incomingToken: trimmed || null,
      checkFailed: true,
    };
  }

  const field = inviteTokenFieldState(outcome.resolution);
  if (field.errorReason) {
    return {
      code: '',
      errorKind: field.errorKind,
      errorReason: field.errorReason,
      incomingToken: null,
      checkFailed: false,
    };
  }
  const trimmed = token.trim();
  return {
    code: field.code,
    errorKind: null,
    errorReason: null,
    incomingToken: trimmed || null,
    checkFailed: false,
  };
}

/**
 * Continue re-runs the check after a thrown failure when the field is empty
 * or still shows that token. A different typed code is left for the normal path.
 */
export function continueShouldRecheck(
  checkFailed: boolean,
  incomingToken: string | null,
  fieldCode = ''
): boolean {
  if (!checkFailed || !incomingToken?.trim()) return false;
  const trimmedField = fieldCode.trim();
  if (!trimmedField) return true;
  return trimmedField === keptTokenForCheckFailure(incomingToken);
}

/**
 * While this screen is showing, a return to active re-runs a check that
 * previously threw. Real answers and a clean prefill do not.
 */
export function shouldRerunInviteCheck(input: {
  appState: string;
  checkFailed: boolean;
  token: string | null;
  isFocused?: boolean;
}): boolean {
  if (input.isFocused === false) return false;
  return input.appState === 'active' && input.checkFailed && !!input.token?.trim();
}

let inviteLinkAttemptSeq = 0;

/** A new attempt id makes the same token route a fresh check. */
export function withInviteLinkAttempt(
  token: string,
  now: number = Date.now()
): { token: string; attempt: string } {
  inviteLinkAttemptSeq += 1;
  return { token, attempt: `${now}-${inviteLinkAttemptSeq}` };
}

/** Effect identity: the token plus the link attempt, so an unchanged token still re-runs. */
export function inviteCheckEffectKey(token: string | undefined, attempt: string | undefined): string {
  return `${(token ?? '').trim()}\0${attempt ?? ''}`;
}

/**
 * After sign-up/sign-in, a stored link token returns the invitee to
 * Enter Invitation Code. It does not redeem.
 */
export function routeAfterAuthenticatedInvite(input: {
  isAuthenticated: boolean;
  incomingToken: string | null;
  currentRoute: string | null | undefined;
}): 'redeem' | 'leave' {
  if (!input.isAuthenticated || !input.incomingToken) return 'leave';
  if (input.currentRoute === ScreenNames.REDEEM_INVITE_CODE) return 'leave';
  return 'redeem';
}

/** Keep the paywall from pulling the invitee off the confirm screen. */
export function shouldHoldPaywallForInviteConfirm(
  currentRoute: string | null | undefined,
  incomingToken: string | null
): boolean {
  return currentRoute === ScreenNames.REDEEM_INVITE_CODE && !!incomingToken;
}
