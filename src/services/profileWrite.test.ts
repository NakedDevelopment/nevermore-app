import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  changedProfilePatch,
  commitChangedProfileWrite,
  createProfileWriteGate,
  ProfileWriteHeld,
  subscriptionStatusPatch,
} from './profileWrite';

describe('profile writes are idempotent', () => {
  it('skips a subscription write when the status is already stored', () => {
    assert.equal(subscriptionStatusPatch('inactive', 'inactive', '2026-12-16T00:00:00.000Z'), null);
    assert.deepEqual(subscriptionStatusPatch(undefined, 'inactive', '2026-12-16T00:00:00.000Z'), {
      subscription_status: 'inactive',
      subscription_updated_at: '2026-12-16T00:00:00.000Z',
    });
  });

  it('skips a nickname or type write when the profile already has those values', () => {
    const current = { nickname: 'Ada', type: 'patient', subscription_status: 'inactive' };
    assert.equal(changedProfilePatch(current, { nickname: 'Ada', type: 'patient' }), null);
    assert.deepEqual(changedProfilePatch(current, { type: 'coach' }), { type: 'coach' });
  });

  it('writes an unchanged status once, even when each call has a new timestamp', async () => {
    let network = 0;
    const gate = createProfileWriteGate({ now: () => 0 });
    const write = (stamp: string) =>
      commitChangedProfileWrite(
        gate,
        'profile-1',
        { subscription_status: 'inactive', subscription_updated_at: stamp },
        async () => {
          network += 1;
          return { ok: true };
        },
      );

    await write('t1');
    await write('t2');
    await write('t3');
    assert.equal(network, 1);

    await commitChangedProfileWrite(
      gate,
      'profile-1',
      { subscription_status: 'active', subscription_updated_at: 't4' },
      async () => {
        network += 1;
        return { ok: true };
      },
    );
    assert.equal(network, 2);
  });

  it('does not tight-retry a 429 across a burst of identical profile writes', async () => {
    let time = 0;
    let network = 0;
    const gate = createProfileWriteGate({
      now: () => time,
      backoffMs: [1000, 2000, 4000],
      maxAttempts: 3,
      settleMs: 30_000,
    });
    const attempt = () =>
      commitChangedProfileWrite(
        gate,
        'profile-1',
        {
          subscription_status: 'inactive',
          subscription_updated_at: new Date(time).toISOString(),
        },
        async () => {
          network += 1;
          throw Object.assign(new Error('Rate limit'), { code: 429 });
        },
      );

    await assert.rejects(attempt(), /Rate limit/);
    for (let i = 0; i < 1509; i += 1) {
      await assert.rejects(attempt(), ProfileWriteHeld);
    }
    assert.equal(network, 1);

    time += 1000;
    await assert.rejects(attempt(), /Rate limit/);
    assert.equal(network, 2);
    await assert.rejects(attempt(), ProfileWriteHeld);
    assert.equal(network, 2);

    time += 2000;
    await assert.rejects(attempt(), /Rate limit/);
    assert.equal(network, 3);

    time += 4000;
    await assert.rejects(attempt(), ProfileWriteHeld);
    assert.equal(network, 3);

    time += 30_000;
    await assert.rejects(attempt(), /Rate limit/);
    assert.equal(network, 4);
  });

  it('joins overlapping identical writes into one request', async () => {
    let network = 0;
    let release: () => void = () => {};
    const gateHold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gate = createProfileWriteGate({ now: () => 0 });
    const attempt = () =>
      commitChangedProfileWrite(gate, 'profile-1', { nickname: 'Ada' }, async () => {
        network += 1;
        await gateHold;
        return { nickname: 'Ada' };
      });

    const first = attempt();
    const second = attempt();
    release();
    const [a, b] = await Promise.all([first, second]);
    assert.equal(network, 1);
    assert.deepEqual(a, { nickname: 'Ada' });
    assert.deepEqual(b, { nickname: 'Ada' });
  });
});

describe('profile write wiring', () => {
  it('uses the idempotent gate for onboarding profile updates', () => {
    const root = path.join(__dirname, '..', '..');
    const service = fs.readFileSync(path.join(root, 'src/services/userProfile.service.ts'), 'utf8');
    const nickname = fs.readFileSync(path.join(root, 'src/hooks/useNickname.tsx'), 'utf8');
    assert.match(service, /subscriptionStatusPatch\(/);
    assert.match(service, /commitChangedProfileWrite\(/);
    assert.match(service, /subscription_status: status/);
    assert.match(service, /ProfileWriteHeld/);
    assert.match(nickname, /changedProfilePatch\(/);
  });
});
