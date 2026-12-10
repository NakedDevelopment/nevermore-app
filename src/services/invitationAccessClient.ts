export const INVITER_NAME_FALLBACK = 'someone who cares about you';

export type AcceptedInvitationView = {
  $id?: string;
  inviterId: string;
  email: string;
  status: 'accepted';
  invitationToken: string;
  deepLink: string;
  inviteeId?: string;
  acceptedAt?: string;
};

export type LookupInvitationView = {
  inviterId: string;
  email: string;
  status: string;
  invitationToken: string;
  deepLink: string;
  expiresAt?: string;
};

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function parseExecutionBody(responseBody: string | undefined): JsonRecord | null {
  if (!responseBody) return null;
  try {
    const parsed: unknown = JSON.parse(responseBody);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export type InvitationLookupView = {
  invitationToken?: string;
  status?: string;
  expiresAt?: string;
};

/**
 * A missing or non-JSON body, or a 5xx, throws so invite-link retry still
 * runs. not_found is a resolved answer and returns null.
 */
export function invitationLookupFromExecution(execution: {
  responseStatusCode?: number;
  responseBody?: string;
}): InvitationLookupView | null {
  const status = execution.responseStatusCode ?? 0;
  const body = parseExecutionBody(execution.responseBody);
  const reason = body && typeof body.reason === 'string' ? body.reason : '';
  if (body && body.success === false && (status === 404 || reason === 'not_found')) {
    return null;
  }
  if (status >= 500 || !body || typeof body.success !== 'boolean') {
    const message = body && typeof body.message === 'string' ? body.message : 'Failed to look up invitation';
    throw new Error(message);
  }
  if (!body.success) {
    return null;
  }
  const invitation = body.invitation;
  if (!isRecord(invitation)) {
    return null;
  }
  const view: InvitationLookupView = {};
  if (typeof invitation.invitationToken === 'string') {
    view.invitationToken = invitation.invitationToken;
  }
  if (typeof invitation.status === 'string') {
    view.status = invitation.status;
  }
  if (typeof invitation.expiresAt === 'string' && invitation.expiresAt) {
    view.expiresAt = invitation.expiresAt;
  }
  return view;
}

export function invitationFromLookup(view: InvitationLookupView): LookupInvitationView {
  return {
    inviterId: '',
    email: '',
    status: view.status || 'pending',
    invitationToken: view.invitationToken || '',
    deepLink: '',
    expiresAt: view.expiresAt,
  };
}

export type ShareDecision =
  | { kind: 'allow'; inviterName: string }
  | { kind: 'deny' }
  | { kind: 'unknown' };

/**
 * Allow only an explicit canShare true. A failed read reported as
 * canShare false denies. Transport failures stay unknown so a refresh
 * does not treat them as a grant.
 */
export function shareDecisionFromExecution(execution: {
  responseStatusCode?: number;
  responseBody?: string;
}): ShareDecision {
  const status = execution.responseStatusCode ?? 0;
  const body = parseExecutionBody(execution.responseBody);
  if (status >= 500 || status === 0 || !body || body.success !== true || typeof body.canShare !== 'boolean') {
    return { kind: 'unknown' };
  }
  if (body.canShare !== true) {
    return { kind: 'deny' };
  }
  const inviterName = typeof body.inviterName === 'string' && body.inviterName.trim()
    ? body.inviterName.trim()
    : INVITER_NAME_FALLBACK;
  return { kind: 'allow', inviterName };
}

export function acceptedInvitationFromExecution(execution: {
  responseStatusCode?: number;
  responseBody?: string;
}): AcceptedInvitationView {
  const status = execution.responseStatusCode ?? 0;
  const body = parseExecutionBody(execution.responseBody);
  if (status >= 400 || !body || body.success !== true || !isRecord(body.invitation)) {
    const message = body && typeof body.message === 'string' ? body.message : 'Failed to accept invitation';
    throw new Error(message);
  }
  const invitation = body.invitation;
  return {
    $id: typeof invitation.$id === 'string' ? invitation.$id : undefined,
    inviterId: typeof invitation.inviterId === 'string' ? invitation.inviterId : '',
    email: '',
    status: 'accepted',
    invitationToken: typeof invitation.invitationToken === 'string' ? invitation.invitationToken : '',
    deepLink: '',
    inviteeId: typeof invitation.inviteeId === 'string' ? invitation.inviteeId : undefined,
    acceptedAt: typeof invitation.acceptedAt === 'string' ? invitation.acceptedAt : undefined,
  };
}

export type CoachEmailDecision = 'eligible' | 'ineligible' | 'skip';

/** Only an explicit eligible false blocks recovery. Anything else skips the gate. */
export function coachEligibilityFromExecution(execution: {
  responseStatusCode?: number;
  responseBody?: string;
}): CoachEmailDecision {
  const status = execution.responseStatusCode ?? 0;
  const body = parseExecutionBody(execution.responseBody);
  if (status >= 400 || !body || body.success !== true || typeof body.eligible !== 'boolean') {
    return 'skip';
  }
  return body.eligible ? 'eligible' : 'ineligible';
}
