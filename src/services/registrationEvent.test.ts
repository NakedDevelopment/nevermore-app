import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  decideRegistrationEvent,
  registrationMethodFor,
  REGISTRATION_METHODS,
} from './registrationEvent';
import { createRegistrationLog, type KeyValueStore } from './registrationLog';

function memoryStore(): KeyValueStore & { snapshot: () => string | null } {
  let value: string | null = null;
  return {
    getItem: async () => value,
    setItem: async (_key, next) => {
      value = next;
    },
    snapshot: () => value,
  };
}

describe('registration method', () => {
  it('keeps email-and-password sign-up as email when no invitation link is pending', () => {
    assert.equal(
      registrationMethodFor({ kind: 'password_sign_up', invitationLinkPending: false }),
      REGISTRATION_METHODS.email
    );
  });

  it('uses invitation when an invitation link is pending, including password sign-up', () => {
    assert.equal(
      registrationMethodFor({ kind: 'password_sign_up', invitationLinkPending: true }),
      REGISTRATION_METHODS.invitation
    );
    assert.equal(
      registrationMethodFor({ kind: 'magic_session', invitationLinkPending: true }),
      REGISTRATION_METHODS.invitation
    );
  });

  it('uses magic_link for a magic session that is not an invitation', () => {
    assert.equal(
      registrationMethodFor({ kind: 'magic_session', invitationLinkPending: false }),
      REGISTRATION_METHODS.magicLink
    );
  });
});

describe('new-account registration decision', () => {
  const userId = 'user-1';

  it('logs a new invitation user once', () => {
    const first = decideRegistrationEvent(REGISTRATION_METHODS.invitation, {
      userId,
      profileExisted: false,
      alreadyLogged: false,
    });
    assert.deepEqual(first, { log: true, method: 'invitation' });

    const second = decideRegistrationEvent(REGISTRATION_METHODS.invitation, {
      userId,
      profileExisted: false,
      alreadyLogged: true,
    });
    assert.deepEqual(second, { log: false });
  });

  it('logs a new magic-link user once', () => {
    const first = decideRegistrationEvent(REGISTRATION_METHODS.magicLink, {
      userId,
      profileExisted: false,
      alreadyLogged: false,
    });
    assert.deepEqual(first, { log: true, method: 'magic_link' });

    const second = decideRegistrationEvent(REGISTRATION_METHODS.magicLink, {
      userId,
      profileExisted: true,
      alreadyLogged: true,
    });
    assert.deepEqual(second, { log: false });
  });

  it('does not log an existing user signing in by invitation or magic link', () => {
    assert.deepEqual(
      decideRegistrationEvent(REGISTRATION_METHODS.invitation, {
        userId,
        profileExisted: true,
        alreadyLogged: false,
      }),
      { log: false }
    );
    assert.deepEqual(
      decideRegistrationEvent(REGISTRATION_METHODS.magicLink, {
        userId,
        profileExisted: true,
        alreadyLogged: false,
      }),
      { log: false }
    );
  });

  it('does not log the same account on a second launch', async () => {
    const store = memoryStore();
    const log = createRegistrationLog(store);
    const first = decideRegistrationEvent(REGISTRATION_METHODS.invitation, {
      userId,
      profileExisted: false,
      alreadyLogged: await log.has(userId),
    });
    assert.deepEqual(first, { log: true, method: 'invitation' });
    await log.add(userId);

    const relaunch = decideRegistrationEvent(REGISTRATION_METHODS.invitation, {
      userId,
      profileExisted: false,
      alreadyLogged: await log.has(userId),
    });
    assert.deepEqual(relaunch, { log: false });

    const magicRelaunch = decideRegistrationEvent(REGISTRATION_METHODS.magicLink, {
      userId,
      profileExisted: false,
      alreadyLogged: await log.has(userId),
    });
    assert.deepEqual(magicRelaunch, { log: false });
  });

  it('logs email-and-password sign-up once and not again for that account', async () => {
    const store = memoryStore();
    const log = createRegistrationLog(store);
    const method = registrationMethodFor({
      kind: 'password_sign_up',
      invitationLinkPending: false,
    });
    const first = decideRegistrationEvent(method, {
      userId,
      profileExisted: true,
      alreadyLogged: await log.has(userId),
    });
    assert.deepEqual(first, { log: true, method: 'email' });
    await log.add(userId);

    const again = decideRegistrationEvent(method, {
      userId,
      profileExisted: true,
      alreadyLogged: await log.has(userId),
    });
    assert.deepEqual(again, { log: false });
  });

  it('does not also log email when the password sign-up is the invitation first sign-in', () => {
    const method = registrationMethodFor({
      kind: 'password_sign_up',
      invitationLinkPending: true,
    });
    assert.deepEqual(
      decideRegistrationEvent(method, {
        userId,
        profileExisted: false,
        alreadyLogged: false,
      }),
      { log: true, method: 'invitation' }
    );
  });

  it('logs a typed invitation code as invitation exactly once', () => {
    const method = registrationMethodFor({
      kind: 'password_sign_up',
      invitationLinkPending: false,
      typedInvitationPending: true,
    });
    assert.equal(method, REGISTRATION_METHODS.invitation);
    const first = decideRegistrationEvent(method, {
      userId,
      profileExisted: false,
      alreadyLogged: false,
    });
    assert.deepEqual(first, { log: true, method: 'invitation' });
    const second = decideRegistrationEvent(method, {
      userId,
      profileExisted: false,
      alreadyLogged: true,
    });
    assert.deepEqual(second, { log: false });
  });

  it('keeps a typed access code on email, and does not emit a second event when a link is also pending', () => {
    assert.equal(
      registrationMethodFor({
        kind: 'password_sign_up',
        invitationLinkPending: false,
        typedInvitationPending: false,
      }),
      REGISTRATION_METHODS.email
    );
    assert.deepEqual(
      decideRegistrationEvent(
        registrationMethodFor({
          kind: 'password_sign_up',
          invitationLinkPending: true,
          typedInvitationPending: true,
        }),
        { userId, profileExisted: false, alreadyLogged: false }
      ),
      { log: true, method: 'invitation' }
    );
  });

  it('does not log without a user id', () => {
    assert.deepEqual(
      decideRegistrationEvent(REGISTRATION_METHODS.magicLink, {
        userId: '',
        profileExisted: false,
        alreadyLogged: false,
      }),
      { log: false }
    );
  });
});
