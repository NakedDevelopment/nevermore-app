import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { HELP_SUPPORT_MAX_CHARACTERS, sendHelpSupportMessage } from './helpSupportSubmit';
import { supportMessageWithinCap } from '../../services/supportLimits';

const root = path.join(import.meta.dirname, '../../..');

describe('sendHelpSupportMessage', () => {
  it('shows thank-you only after createSupportTicket resolves', async () => {
    let resolveTicket: (value: unknown) => void = () => {};
    const pending = new Promise((resolve) => {
      resolveTicket = resolve;
    });
    let calls = 0;
    const resultPromise = sendHelpSupportMessage({
      selectedReason: 'Feedback',
      message: '  The player paused itself.  ',
      userProfileId: 'profile-1',
      createSupportTicket: async (params) => {
        calls += 1;
        assert.deepEqual(params, {
          message: 'The player paused itself.',
          reason: 'feedback',
          userProfileId: 'profile-1',
        });
        return pending;
      },
    });

    let settled = false;
    void resultPromise.then(() => {
      settled = true;
    });
    await Promise.resolve();
    assert.equal(settled, false);
    assert.equal(calls, 1);

    resolveTicket({ $id: 'ticket-1' });
    const result = await resultPromise;
    assert.equal(result.alert.title, 'Thank You');
    assert.equal(result.alert.goBack, true);
    assert.match(result.alert.message, /3-5 business days/);
    assert.equal(result.message, '  The player paused itself.  ');
  });

  it('shows an error and keeps the typed text when saving fails', async () => {
    const draft = 'Still here after the error.';
    const result = await sendHelpSupportMessage({
      selectedReason: 'Technical Issue/Bug',
      message: draft,
      userProfileId: 'profile-1',
      createSupportTicket: async () => {
        throw new Error('Failed to create support ticket');
      },
    });

    assert.equal(result.alert.title, 'Error');
    assert.equal(result.alert.message, 'Failed to create support ticket');
    assert.equal(result.alert.goBack, undefined);
    assert.equal(result.message, draft);
  });

  it('rejects a message over 2,000 characters without saving', async () => {
    assert.equal(HELP_SUPPORT_MAX_CHARACTERS, 2000);
    const draft = 'x'.repeat(2001);
    let called = false;
    const result = await sendHelpSupportMessage({
      selectedReason: 'Other',
      message: draft,
      createSupportTicket: async () => {
        called = true;
        return {};
      },
    });

    assert.equal(called, false);
    assert.equal(result.alert.title, 'Error');
    assert.match(result.alert.message, /2,000/);
    assert.equal(result.message, draft);
    assert.equal(supportMessageWithinCap(draft), false);
    assert.equal(supportMessageWithinCap('x'.repeat(2000)), true);
  });
});

describe('HelpSupport screen wiring', () => {
  it('uses the send flow, a 2,000 character counter, and does not clear the draft', () => {
    const screen = fs.readFileSync(path.join(import.meta.dirname, 'HelpSupport.tsx'), 'utf8');
    const flow = fs.readFileSync(path.join(import.meta.dirname, 'helpSupportSubmit.ts'), 'utf8');
    const service = fs.readFileSync(path.join(root, 'src/services/support.service.ts'), 'utf8');

    assert.match(screen, /sendHelpSupportMessage/);
    assert.match(screen, /HELP_SUPPORT_MAX_CHARACTERS/);
    assert.match(screen, /\{message\.length\}\/\{maxCharacters\}/);
    assert.match(screen, /text\.slice\(0, maxCharacters\)/);
    assert.equal(screen.includes('Thank You'), false);
    assert.equal(screen.includes("setMessage('')"), false);

    const awaited = flow.indexOf('await options.createSupportTicket');
    const thanks = flow.indexOf("title: 'Thank You'");
    assert.ok(awaited > 0 && thanks > awaited);

    const capCheck = service.indexOf('supportMessageWithinCap');
    const createRow = service.indexOf('tablesDB.createRow');
    assert.ok(capCheck > 0 && createRow > capCheck);
    assert.match(service, /userProfile: userProfileId \|\| null/);
    assert.equal(service.includes('platform'), false);
    assert.equal(service.includes('appVersion'), false);
  });
});
