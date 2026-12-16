export const REGISTRATION_METHODS = {
  email: 'email',
  invitation: 'invitation',
  magicLink: 'magic_link',
} as const;

export type RegistrationMethod = (typeof REGISTRATION_METHODS)[keyof typeof REGISTRATION_METHODS];

export type RegistrationKind = 'password_sign_up' | 'magic_session';

export type RegistrationSignals = {
  userId: string;
  /** True when a user profile already existed before this session. */
  profileExisted: boolean;
  /** This device already sent CompletedRegistration for this user. */
  alreadyLogged: boolean;
};

export type RegistrationDecision =
  | { log: true; method: RegistrationMethod }
  | { log: false };

/**
 * Email-and-password sign-up with no invitation stays "email".
 * A pending /invite link or an invitation code typed by hand means this
 * authentication is that invitation's first sign-in, so the one event is
 * "invitation". A magic session with neither is "magic_link".
 */
export function registrationMethodFor(input: {
  kind: RegistrationKind;
  invitationLinkPending: boolean;
  /** True when the account is being created with an invitation code typed by hand. */
  typedInvitationPending?: boolean;
}): RegistrationMethod {
  if (input.invitationLinkPending || input.typedInvitationPending) {
    return REGISTRATION_METHODS.invitation;
  }
  if (input.kind === 'magic_session') return REGISTRATION_METHODS.magicLink;
  return REGISTRATION_METHODS.email;
}

/**
 * New-account rule:
 * - Never log without a user id, and never log a user this device already counted.
 * - Email/password sign-up is the account creation, so it logs once even though
 *   that call also writes the profile row.
 * - Invitation and magic-link accounts are created on the server before the
 *   first session. No profile yet means this is that first session. An existing
 *   profile means they already signed in, or they registered with email/password.
 */
export function decideRegistrationEvent(
  method: RegistrationMethod,
  signals: RegistrationSignals
): RegistrationDecision {
  if (!signals.userId || signals.alreadyLogged) {
    return { log: false };
  }
  if (method === REGISTRATION_METHODS.email) {
    return { log: true, method: REGISTRATION_METHODS.email };
  }
  if (signals.profileExisted) {
    return { log: false };
  }
  return { log: true, method };
}
