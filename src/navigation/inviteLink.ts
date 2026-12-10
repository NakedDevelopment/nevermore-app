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
