const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const logic = require('./logic');

const NOW = Date.parse('2026-12-15T11:17:00.000Z');
const MESSAGE = 'The audio stops on day 3.';
const USER_EMAIL = 'ada@example.com';
const SECRET = 'xkeysib-not-a-real-key';

function supportRow(overrides = {}) {
  return {
    $id: 'ticket-1',
    $databaseId: '6912007500389741ee0f',
    $tableId: 'support',
    $createdAt: '2026-12-15T11:17:00.000Z',
    status: 'new',
    message: MESSAGE,
    reason: 'bug-issue',
    userProfile: 'profile-1',
    ...overrides,
  };
}

function baseInput(overrides = {}) {
  return {
    parsedEvent: logic.parseCreateEvent(
      'tablesdb.6912007500389741ee0f.tables.support.rows.ticket-1.create'
    ),
    row: supportRow(),
    configuredTableId: 'support',
    eventUserId: 'user-1',
    profile: { $id: 'profile-1', auth_id: 'user-1', full_name: 'Ada Lovelace' },
    realUserIds: ['user-1'],
    user: { $id: 'user-1', email: USER_EMAIL, name: 'Ada Lovelace' },
    recentRows: [supportRow()],
    nowMs: NOW,
    rateLimitAvailable: true,
    inbox: undefined,
    ...overrides,
  };
}

test('default recipient is the interim inbox and a set variable wins', () => {
  assert.equal(logic.inboxRecipient(undefined), 'nevermoreapp@gmail.com');
  assert.equal(logic.inboxRecipient(''), 'nevermoreapp@gmail.com');
  assert.equal(logic.inboxRecipient('   '), 'nevermoreapp@gmail.com');
  assert.equal(logic.inboxRecipient(' support@nevermoreapp.com '), 'support@nevermoreapp.com');
  assert.equal(logic.DEFAULT_INBOX_EMAIL, 'nevermoreapp@gmail.com');
});

test('reply-to is the user email and the sender is the existing Brevo sender', () => {
  const plan = logic.planSupportEmail(baseInput());
  assert.equal(plan.action, 'send');
  assert.equal(plan.brevoBody.replyTo.email, USER_EMAIL);
  assert.equal(plan.brevoBody.sender.email, logic.DEFAULT_SENDER_EMAIL);
  assert.equal(plan.brevoBody.sender.email, 'louis@nevermoreapp.com');
  assert.equal(plan.brevoBody.to[0].email, 'nevermoreapp@gmail.com');
  assert.equal(plan.email.replyTo, USER_EMAIL);
  assert.match(plan.email.text, /Email: ada@example\.com/);
  assert.equal(JSON.stringify(plan.brevoBody).includes(SECRET), false);
});

test('custom inbox is the only recipient and does not replace reply-to', () => {
  const plan = logic.planSupportEmail(baseInput({ inbox: 'louis@nevermoreapp.com' }));
  assert.equal(plan.brevoBody.to[0].email, 'louis@nevermoreapp.com');
  assert.equal(plan.brevoBody.replyTo.email, USER_EMAIL);
});

test('signed-in check accepts the event user or a real profile user, and rejects a mismatch', () => {
  assert.deepEqual(
    logic.resolveSignedInUser({ eventUserId: 'user-1', profileAuthId: '', realUserIds: ['user-1'] }),
    { ok: true, reason: 'event_user', userId: 'user-1' }
  );
  assert.deepEqual(
    logic.resolveSignedInUser({ eventUserId: '', profileAuthId: 'user-1', realUserIds: ['user-1'] }),
    { ok: true, reason: 'profile_user', userId: 'user-1' }
  );
  assert.equal(
    logic.resolveSignedInUser({ eventUserId: '', profileAuthId: '', realUserIds: [] }).reason,
    'not_signed_in'
  );
  assert.equal(
    logic.resolveSignedInUser({ eventUserId: 'guest', profileAuthId: 'missing', realUserIds: [] }).reason,
    'user_mismatch'
  );
  assert.equal(
    logic.resolveSignedInUser({ eventUserId: 'ghost', profileAuthId: '', realUserIds: ['other'] }).reason,
    'not_signed_in'
  );

  const guest = logic.planSupportEmail(baseInput({
    eventUserId: '',
    profile: null,
    realUserIds: [],
    user: null,
  }));
  assert.equal(guest.action, 'skip');
  assert.equal(guest.deleteRow, false);
  assert.match(guest.log, /reason=not_signed_in/);
  assert.equal(guest.log.includes(MESSAGE), false);
  assert.equal(guest.log.includes(USER_EMAIL), false);

  const profileOnly = logic.planSupportEmail(baseInput({
    eventUserId: '',
    realUserIds: ['user-1'],
  }));
  assert.equal(profileOnly.action, 'send');

  const mismatch = logic.planSupportEmail(baseInput({
    eventUserId: 'user-1',
    profile: { $id: 'profile-1', auth_id: 'user-2', full_name: 'Ada' },
    realUserIds: ['user-1', 'user-2'],
  }));
  assert.equal(mismatch.action, 'skip');
  assert.match(mismatch.log, /reason=user_mismatch/);
  assert.equal(mismatch.deleteRow, false);
});

test('message cap truncates at 2000 and still sends', () => {
  assert.equal(logic.MESSAGE_MAX_CHARACTERS, 2000);
  const exact = logic.capMessage('a'.repeat(2000));
  assert.equal(exact.truncated, false);
  assert.equal(exact.text.length, 2000);

  const over = logic.capMessage(`${'a'.repeat(2000)}Z`);
  assert.equal(over.truncated, true);
  assert.equal(over.text.length, 2000);
  assert.equal(over.text.includes('Z'), false);

  const plan = logic.planSupportEmail(baseInput({
    row: supportRow({ message: `${'b'.repeat(2000)}TAIL` }),
  }));
  assert.equal(plan.action, 'send');
  assert.equal(plan.truncated, true);
  assert.match(plan.email.text, /Message: b{2000}/);
  assert.equal(plan.email.text.includes('TAIL'), false);
});

test('hourly cap counts support rows in the last hour, including this one', () => {
  const stamps = [0, 1, 2, 3, 4].map((minutes) => NOW - minutes * 60 * 1000);
  const five = stamps.map((stamp, index) => supportRow({
    $id: index === 0 ? 'ticket-1' : `older-${index}`,
    $createdAt: new Date(stamp).toISOString(),
  }));
  assert.equal(logic.countRecentTickets(five, NOW, 'ticket-1'), 5);
  assert.equal(logic.withinHourlyCap(5), true);
  assert.equal(logic.planSupportEmail(baseInput({ recentRows: five })).action, 'send');

  const six = five.concat([supportRow({
    $id: 'older-5',
    $createdAt: new Date(NOW - 10 * 60 * 1000).toISOString(),
  })]);
  assert.equal(logic.countRecentTickets(six, NOW, 'ticket-1'), 6);
  assert.equal(logic.withinHourlyCap(6), false);
  const capped = logic.planSupportEmail(baseInput({ recentRows: six }));
  assert.equal(capped.action, 'skip');
  assert.match(capped.log, /reason=hourly_cap/);
  assert.equal(capped.deleteRow, false);
  assert.equal(capped.blockRow, false);
  assert.equal(capped.log.includes(MESSAGE), false);

  const expired = supportRow({
    $id: 'old',
    $createdAt: new Date(NOW - logic.HOUR_MS - 1000).toISOString(),
  });
  const fourPlusCurrentMissing = five.slice(1);
  assert.equal(logic.countRecentTickets([expired, ...fourPlusCurrentMissing], NOW, 'ticket-1'), 5);
  assert.equal(
    logic.planSupportEmail(baseInput({
      recentRows: [expired, ...fourPlusCurrentMissing],
    })).action,
    'send'
  );
});

test('a send failure keeps the row and the log has no message, email, or secret', () => {
  const kept = logic.afterSendFailure();
  assert.deepEqual(kept, { deleteRow: false, blockRow: false, status: 200, emailed: false });

  const line = logic.failureLog({ ticketId: 'ticket-1', statusCode: 502 });
  assert.equal(line, 'support email send failed ticket=ticket-1 status=502');
  assert.equal(line.includes(MESSAGE), false);
  assert.equal(line.includes(USER_EMAIL), false);
  assert.equal(line.includes('@'), false);
  assert.equal(line.includes(SECRET), false);
  assert.equal(logic.failureLog({ ticketId: USER_EMAIL, statusCode: 500 }).includes('@'), false);

  const unavailable = logic.planSupportEmail(baseInput({ rateLimitAvailable: false }));
  assert.equal(unavailable.action, 'skip');
  assert.equal(unavailable.deleteRow, false);
  assert.match(unavailable.log, /reason=rate_limit_unavailable/);
});

test('email includes the support fields and says when platform or version was not stored', () => {
  const plan = logic.planSupportEmail(baseInput());
  const text = plan.email.text;
  assert.match(text, /Reason: bug-issue/);
  assert.match(text, new RegExp(`Message: ${MESSAGE}`));
  assert.match(text, /Name: Ada Lovelace/);
  assert.match(text, /Platform: not recorded/);
  assert.match(text, /App version: not recorded/);
  assert.match(text, /Ticket id: ticket-1/);
  assert.match(text, /Date\/time \(PT\): Dec 15, 2026, 3:17 AM PST/);

  const withDevice = logic.planSupportEmail(baseInput({
    row: supportRow({ platform: 'ios', appVersion: '1.0.4' }),
  }));
  assert.match(withDevice.email.text, /Platform: ios/);
  assert.match(withDevice.email.text, /App version: 1\.0\.4/);

  const summer = logic.formatPacificDateTime('2026-07-15T10:17:00.000Z');
  assert.equal(summer, 'Jul 15, 2026, 3:17 AM PDT');
});

test('only a support-row create event is eligible', () => {
  assert.equal(logic.planSupportEmail(baseInput({
    parsedEvent: logic.parseCreateEvent('tablesdb.db.tables.content.rows.row-9.create'),
  })).action, 'ignore');
  assert.equal(logic.planSupportEmail(baseInput({ parsedEvent: null })).action, 'ignore');
  assert.equal(
    logic.parseCreateEvent('databases.db.collections.support.documents.ticket-1.create').tableId,
    'support'
  );
  const legacy = logic.planSupportEmail(baseInput({
    parsedEvent: logic.parseCreateEvent('databases.db.tables.support.rows.ticket-1.create'),
  }));
  assert.equal(legacy.action, 'send');
});

test('parseEventRow accepts a JSON string or an object and rejects the rest', () => {
  const row = supportRow();
  assert.equal(logic.parseEventRow(row), row);
  const fromString = logic.parseEventRow(JSON.stringify(row));
  assert.equal(fromString.$id, row.$id);
  assert.equal(fromString.message, MESSAGE);
  assert.equal(logic.parseEventRow('[]'), null);
  assert.equal(logic.parseEventRow([]), null);
  assert.equal(logic.parseEventRow(''), null);
  assert.equal(logic.parseEventRow('   '), null);
  assert.equal(logic.parseEventRow(null), null);
  assert.equal(logic.parseEventRow(undefined), null);
  assert.equal(logic.parseEventRow('{'), null);
  assert.equal(logic.parseEventRow('null'), null);

  const fromText = logic.parseEventRow(
    logic.readExecutionBody({ bodyText: JSON.stringify(row), body: { $id: 'other' } })
  );
  assert.equal(fromText.$id, 'ticket-1');
  assert.equal(logic.parseEventRow(logic.readExecutionBody({ body: row })), row);
  assert.equal(logic.parseEventRow(logic.readExecutionBody({ bodyText: '', body: row })), row);
  assert.equal(
    logic.parseEventRow(logic.readExecutionBody({ bodyText: '[]', body: row })),
    null
  );

  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
  assert.match(main, /logic\.parseEventRow\(logic\.readExecutionBody\(req\)\)/);
});

test('subject is the reason, capped and header-safe, and the body is unchanged', () => {
  const plan = logic.planSupportEmail(baseInput({
    row: supportRow({ $id: 'abc123', reason: '  Feedback  ' }),
  }));
  assert.equal(plan.action, 'send');
  assert.equal(plan.email.subject, 'Nevermore support: Feedback (abc123)');
  assert.equal(plan.brevoBody.subject, 'Nevermore support: Feedback (abc123)');
  assert.match(plan.email.text, /Reason: Feedback/);
  assert.match(plan.email.text, new RegExp(`Message: ${MESSAGE.replace('.', '\\.')}`));

  const empty = logic.planSupportEmail(baseInput({
    row: supportRow({ reason: ' \r\n\t ' }),
  }));
  assert.equal(empty.email.subject, 'Nevermore support: Help and Support (ticket-1)');
  assert.match(empty.email.text, /Reason: not recorded/);

  const injected = `Feedback\r\nBcc: ${USER_EMAIL}\n\u0000`;
  const stripped = logic.planSupportEmail(baseInput({
    row: supportRow({ reason: injected }),
  }));
  assert.equal(stripped.email.subject.includes('\r'), false);
  assert.equal(stripped.email.subject.includes('\n'), false);
  assert.equal(stripped.email.subject.includes('\u0000'), false);
  assert.equal(
    stripped.email.subject,
    `Nevermore support: Feedback Bcc: ${USER_EMAIL} (ticket-1)`
  );
  assert.equal(stripped.email.text.split('\n')[0], 'Reason: Feedback\r');

  const longReason = `Feedback ${'y'.repeat(80)}`;
  const longPlan = logic.planSupportEmail(baseInput({
    row: supportRow({ reason: longReason }),
  }));
  assert.equal(
    longPlan.email.subject,
    `Nevermore support: ${longReason.slice(0, 40)} (ticket-1)`
  );
  assert.equal(longPlan.email.text.split('\n')[0], `Reason: ${longReason.slice(0, 80)}`);
});

test('skip logs name the skip in plain English and never include an email address', () => {
  const stamps = [0, 1, 2, 3, 4, 5].map((minutes) => NOW - minutes * 60 * 1000);
  const six = stamps.map((stamp, index) => supportRow({
    $id: index === 0 ? 'ticket-1' : `older-${index}`,
    $createdAt: new Date(stamp).toISOString(),
    reason: 'Feedback',
  }));
  const capped = logic.planSupportEmail(baseInput({
    row: supportRow({ reason: 'Feedback' }),
    recentRows: six,
  }));
  assert.equal(
    capped.log,
    'support email skipped ticket=ticket-1 reason=hourly_cap (same account already sent 5+ in the last hour) label=Feedback'
  );

  const missingProfile = logic.planSupportEmail(baseInput({
    row: supportRow({ userProfile: '   ', reason: 'Feedback' }),
  }));
  assert.equal(
    missingProfile.log,
    'support email skipped ticket=ticket-1 reason=missing_user_profile (support row has no user profile) label=Feedback'
  );

  const missingEmail = logic.planSupportEmail(baseInput({
    user: { $id: 'user-1', email: '   ', name: 'Ada Lovelace' },
    row: supportRow({ reason: 'Feedback' }),
  }));
  assert.equal(
    missingEmail.log,
    'support email skipped ticket=ticket-1 reason=missing_user_email (signed-in account has no email address) label=Feedback'
  );

  const explanations = [
    ['hourly_cap', 'same account already sent 5+ in the last hour'],
    ['missing_user_profile', 'support row has no user profile'],
    ['missing_user_email', 'signed-in account has no email address'],
    ['not_signed_in', 'no signed-in account for this event'],
    ['user_mismatch', 'event user does not match the profile account'],
    ['empty_message', 'support message is empty'],
    ['rate_limit_unavailable', 'hourly send cap could not be checked'],
    ['not_configured', 'Appwrite endpoint, project, or key is missing'],
    ['email_not_configured', 'email provider key is not set'],
  ];
  for (const [code, plain] of explanations) {
    const line = logic.skipLog({
      ticketId: 'ticket-1',
      reason: code,
      label: `Feedback\r\n${USER_EMAIL}`,
    });
    assert.equal(
      line,
      `support email skipped ticket=ticket-1 reason=${code} (${plain}) label=Feedback`
    );
    assert.equal(line.includes(USER_EMAIL), false);
    assert.equal(line.includes('@'), false);
    assert.equal(line.includes(MESSAGE), false);
    assert.equal(line.includes('Ada Lovelace'), false);
    assert.equal(line.includes('\n'), false);
    assert.equal(line.includes('\r'), false);
  }

  for (const plan of [capped, missingProfile, missingEmail]) {
    assert.equal(plan.log.includes(USER_EMAIL), false);
    assert.equal(plan.log.includes('@'), false);
    assert.equal(plan.log.includes(MESSAGE), false);
    assert.equal(plan.log.includes('Ada Lovelace'), false);
  }

  const emailLabel = logic.skipLog({
    ticketId: USER_EMAIL,
    reason: 'not_signed_in',
    label: USER_EMAIL,
  });
  assert.equal(emailLabel.includes('@'), false);
  assert.equal(emailLabel.includes(USER_EMAIL), false);
  assert.match(emailLabel, /label=none/);
});

test('main never deletes the row and logs failures without the Brevo body', () => {
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
  assert.equal(main.includes('deleteRow'), false);
  assert.equal(main.includes('deleteDocument'), false);
  assert.equal(main.includes('updateRow'), false);
  assert.equal(main.includes('emailResponse.text'), false);
  assert.equal(main.includes('err.message'), false);
  assert.match(main, /BREVO_API_KEY/);
  assert.match(main, /SUPPORT_INBOX_EMAIL/);
  assert.match(main, /afterSendFailure/);
  assert.match(main, /failureLog/);
  assert.match(main, /https:\/\/api\.brevo\.com\/v3\/smtp\/email/);

  const config = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../appwrite.config.json'), 'utf8'));
  const fn = config.functions.find((entry) => entry.$id === 'send-support-email');
  assert.equal(fn.name, 'send-support-email');
  assert.equal(fn.runtime, 'node-22');
  assert.deepEqual(fn.execute, []);
  assert.deepEqual(fn.events, ['tablesdb.*.tables.support.rows.*.create']);
  assert.deepEqual(fn.scopes, ['rows.read', 'users.read']);
  assert.deepEqual(fn.variables.map((variable) => variable.key), ['BREVO_API_KEY', 'SUPPORT_INBOX_EMAIL']);
  for (const variable of fn.variables) {
    assert.equal(Object.hasOwn(variable, 'value'), false);
  }
  assert.equal(JSON.stringify(fn).includes(SECRET), false);
  assert.equal(JSON.stringify(fn).includes('xkeysib'), false);
});
