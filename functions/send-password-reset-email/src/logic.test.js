const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const logic = require('./logic');

const MOBILE_LINK = 'https://app.nevermoreapp.com/reset-password';
const APEX_MOBILE_LINK = 'https://nevermoreapp.com/reset-password';
const ADMIN_APP_LINK = 'https://app.nevermoreapp.com/create-new-password';
const ADMIN_APEX_LINK = 'https://nevermoreapp.com/create-new-password';

test('allowlist is the four client origin+path pairs and nothing else', () => {
  assert.deepEqual([...logic.ALLOWED_RESET_DEEP_LINKS], [
    MOBILE_LINK,
    APEX_MOBILE_LINK,
    ADMIN_APP_LINK,
    ADMIN_APEX_LINK,
  ]);
  for (const link of logic.ALLOWED_RESET_DEEP_LINKS) {
    assert.equal(logic.isAllowedDeepLink(link), true);
  }
});

test('allowlist rejects other origins, paths, queries, and the custom scheme', () => {
  const rejected = [
    'https://evil.example/reset-password',
    'https://app.nevermoreapp.com.evil.example/reset-password',
    'https://nevermore-admin-app.vercel.app/create-new-password',
    'https://nevermore-admin-app-seven.vercel.app/create-new-password',
    'https://preview-nevermore.vercel.app/create-new-password',
    'https://app.nevermoreapp.com/reset-password?next=https://evil.example',
    'https://app.nevermoreapp.com/reset-password#userId=1&secret=2',
    'https://app.nevermoreapp.com/reset-password/',
    'https://app.nevermoreapp.com/reset-password/extra',
    'http://app.nevermoreapp.com/reset-password',
    'https://user:pass@app.nevermoreapp.com/reset-password',
    'https://app.nevermoreapp.com/invite',
    'nevermoreapp://reset-password',
    'nevermoreapp:///reset-password',
    'https://app.nevermoreapp.com/reset-password ',
    'HTTPS://app.nevermoreapp.com/reset-password',
    '',
    null,
    undefined,
    15,
  ];
  for (const link of rejected) {
    assert.equal(logic.isAllowedDeepLink(link), false, `expected reject: ${link}`);
  }
});

test('normalizeEmail trims and lowercases before lookup', () => {
  assert.equal(logic.normalizeEmail('  Jason@NevermoreApp.com  '), 'jason@nevermoreapp.com');
  assert.equal(logic.normalizeEmail('COACH@NEVERMOREAPP.COM'), 'coach@nevermoreapp.com');
  assert.equal(logic.normalizeEmail(''), '');
  assert.equal(logic.normalizeEmail(null), '');
  assert.equal(logic.normalizeEmail(12), '');
});

test('validateResetInput accepts a normalized email and keeps a bad deep link for the generic path', () => {
  const ok = logic.validateResetInput({
    email: '  Jason@NevermoreApp.com ',
    deepLink: 'https://evil.example/phish',
  });
  assert.deepEqual(ok, {
    ok: true,
    email: 'jason@nevermoreapp.com',
    deepLink: 'https://evil.example/phish',
  });
  assert.equal(logic.isAllowedDeepLink(ok.deepLink), false);
});

test('validateResetInput rejects missing fields and a non-email before any send decision', () => {
  assert.equal(logic.validateResetInput(null).reason, 'invalid_json');
  assert.equal(logic.validateResetInput([]).reason, 'invalid_json');
  assert.equal(logic.validateResetInput({ email: '   ', deepLink: MOBILE_LINK }).reason, 'invalid_input');
  assert.equal(logic.validateResetInput({ email: 'jason@nevermoreapp.com' }).reason, 'invalid_input');
  assert.equal(logic.validateResetInput({ deepLink: MOBILE_LINK }).reason, 'invalid_input');
  assert.equal(logic.validateResetInput({ email: 'not-an-email', deepLink: MOBILE_LINK }).reason, 'invalid_input');
  assert.equal(
    logic.validateResetInput({ email: 'jason@nevermoreapp.com', deepLink: '' }).reason,
    'invalid_input'
  );
});

test('cooldown allows the first send, blocks 60s, and caps a rolling hour at 5', () => {
  const now = 1_700_000_000_000;
  const first = logic.decideCooldown([], now);
  assert.equal(first.send, true);
  assert.deepEqual(first.timestamps, [now]);

  const tooSoon = logic.decideCooldown([now], now + logic.RESET_COOLDOWN_MS - 1);
  assert.equal(tooSoon.send, false);
  assert.equal(tooSoon.reason, 'cooldown');

  const exactly60 = logic.decideCooldown([now], now + logic.RESET_COOLDOWN_MS);
  assert.equal(exactly60.send, true);
  assert.equal(exactly60.reason, 'ok');

  const hour = logic.RESET_WINDOW_MS;
  const stamps = [0, 1, 2, 3, 4].map((i) => now - (60 * 1000) - i * 1000);
  const capped = logic.decideCooldown(stamps, now);
  assert.equal(capped.send, false);
  assert.equal(capped.reason, 'hourly_cap');

  const four = stamps.slice(0, 4);
  const fifth = logic.decideCooldown(four, now);
  assert.equal(fifth.send, true);
  assert.equal(fifth.timestamps.length, 5);
  assert.equal(fifth.timestamps[fifth.timestamps.length - 1], now);

  const expired = logic.decideCooldown([now - hour], now);
  assert.equal(expired.send, true);
  assert.deepEqual(expired.timestamps, [now]);

  const dirty = logic.decideCooldown(['nope', Number.NaN, now - 10_000, now + 5_000], now);
  assert.equal(dirty.send, false);
  assert.equal(dirty.reason, 'cooldown');
});

test('mergeResetPrefs keeps unrelated keys and replaces only the history', () => {
  const existing = {
    theme: 'dark',
    coach: true,
    [logic.PASSWORD_RESET_PREF_KEY]: [1],
  };
  const next = logic.mergeResetPrefs(existing, [10, 20]);
  assert.deepEqual(next, {
    theme: 'dark',
    coach: true,
    passwordResetSentAt: [10, 20],
  });
  assert.deepEqual(existing[logic.PASSWORD_RESET_PREF_KEY], [1]);
  assert.deepEqual(logic.timestampsFromPrefs(next), [10, 20]);
  assert.deepEqual(logic.mergeResetPrefs(null, [5]), { passwordResetSentAt: [5] });
  assert.deepEqual(logic.timestampsFromPrefs({ passwordResetSentAt: '170' }), []);
});

test('every post-validation outcome shares one response with no debug fields', () => {
  const generic = logic.genericSuccessResponse();
  assert.deepEqual(generic, { status: 200, body: { success: true } });
  assert.deepEqual(logic.publicResponse('deep_link'), generic);
  assert.deepEqual(logic.publicResponse('cooldown'), generic);
  assert.deepEqual(logic.publicResponse('hourly_cap'), generic);
  assert.deepEqual(logic.publicResponse('unknown_user'), generic);
  assert.deepEqual(logic.publicResponse('ok'), generic);
  assert.deepEqual(logic.publicResponse('send_failed'), generic);
  assert.deepEqual(Object.keys(generic.body), ['success']);
  assert.equal(JSON.stringify(generic.body).includes('debug'), false);
  assert.equal(JSON.stringify(generic.body).includes('message'), false);

  const invalid = logic.publicResponse('invalid_input');
  assert.equal(invalid.status, 400);
  assert.equal(Object.hasOwn(invalid.body, 'debug'), false);
});

test('padDelayMs holds the reply to the minimum and does not add time after that', () => {
  assert.equal(logic.MIN_RESPONSE_MS, 1500);
  assert.equal(logic.padDelayMs(0, 100), 1400);
  assert.equal(logic.padDelayMs(0, 1500), 0);
  assert.equal(logic.padDelayMs(0, 4000), 0);
  assert.equal(logic.padDelayMs(1000, 1200, 1500), 1300);
});

test('maskEmail keeps a first letter and the public suffix', () => {
  assert.equal(logic.maskEmail('Jason@Domain.com'), 'j***@d***.com');
  assert.equal(logic.maskEmail('  A@B.CO.UK '), 'a***@b***.uk');
  assert.equal(logic.maskEmail('not-an-email'), '***');
  assert.equal(logic.redactSecrets('lookup failed for Jason@Domain.com', 'Jason@Domain.com'), 'lookup failed for j***@d***.com');
});

test('token length and expiry match the stronger createToken arguments', () => {
  assert.equal(logic.RESET_TOKEN_LENGTH, 64);
  assert.equal(logic.RESET_TOKEN_EXPIRE_SECONDS, 900);
  assert.ok(logic.RESET_TOKEN_LENGTH >= 4 && logic.RESET_TOKEN_LENGTH <= 128);
  assert.ok(logic.RESET_TOKEN_EXPIRE_SECONDS >= 60);
});

test('coach audience sends only for an eligible coach; mobile still sends for any known user', () => {
  const coach = { $id: 'auth-1', email: 'coach@nevermoreapp.com' };
  const coachProfile = { auth_id: 'auth-1', type: 'coach' };
  const patientProfile = { auth_id: 'auth-1', type: 'patient' };
  const otherCoachProfile = { auth_id: 'someone-else', type: 'coach' };

  assert.equal(
    logic.resetAudience({ email: 'coach@nevermoreapp.com', deepLink: ADMIN_APP_LINK, audience: 'coach' }),
    'coach'
  );
  assert.equal(logic.resetAudience({ source: 'admin' }), 'coach');
  assert.equal(logic.resetAudience({ email: 'coach@nevermoreapp.com', deepLink: MOBILE_LINK }), 'any');
  assert.equal(logic.resetAudience({ audience: 'mobile' }), 'any');
  assert.equal(logic.resetAudience(null), 'any');

  assert.equal(logic.isCoachAccount(coach, coachProfile), true);
  assert.equal(logic.isCoachAccount(coach, patientProfile), false);
  assert.equal(logic.isCoachAccount(coach, otherCoachProfile), false);
  assert.equal(logic.isCoachAccount(coach, null), false);

  assert.equal(
    logic.shouldSendReset({ audience: 'coach', account: coach, profile: coachProfile }),
    true
  );
  assert.equal(
    logic.shouldSendReset({ audience: 'coach', account: coach, profile: patientProfile }),
    false
  );
  assert.equal(
    logic.shouldSendReset({ audience: 'coach', account: null, profile: null }),
    false
  );
  assert.equal(
    logic.shouldSendReset({ audience: 'any', account: coach, profile: patientProfile }),
    true
  );
  assert.equal(
    logic.shouldSendReset({ audience: 'any', account: coach, profile: null }),
    true
  );
  assert.equal(
    logic.shouldSendReset({ audience: 'any', account: null, profile: coachProfile }),
    false
  );

  const sent = logic.genericSuccessResponse();
  assert.deepEqual(logic.publicResponse('not_coach'), sent);
  assert.deepEqual(logic.publicResponse('unknown_user'), sent);
  assert.deepEqual(logic.publicResponse('ok'), sent);
  assert.deepEqual(sent.body, { success: true });
  assert.equal(logic.RESET_COOLDOWN_MS, 60 * 1000);
  assert.equal(logic.RESET_TOKEN_EXPIRE_SECONDS, 900);
});

test('parseBody and template id stay strict', () => {
  assert.equal(logic.parseBody('{').ok, false);
  assert.equal(logic.parseBody('[]').ok, false);
  assert.equal(logic.parseBody('').ok, false);
  assert.deepEqual(logic.parseBody('{"email":"a@b.co"}'), {
    ok: true,
    payload: { email: 'a@b.co' },
  });

  const source = { email: 'a@b.co', action: 'confirm' };
  const asObject = logic.parseBody(source);
  assert.equal(asObject.ok, true);
  assert.equal(asObject.payload, source);
  assert.equal(logic.parseBody([]).ok, false);
  assert.equal(logic.parseBody('null').ok, false);
  assert.equal(logic.parseBody(null).ok, false);
  assert.equal(logic.parseBody(undefined).ok, false);
  assert.equal(logic.parseBody('not-json').ok, false);
  assert.equal(logic.parseBody(42).ok, false);
  assert.equal(logic.parseBody(new Date()).ok, false);
  assert.deepEqual(logic.parseBody('{}'), { ok: true, payload: {} });

  assert.equal(logic.parseTemplateId('12'), 12);
  assert.equal(logic.parseTemplateId('1.5'), null);
  assert.equal(logic.parseTemplateId(''), null);
  assert.equal(logic.parseTemplateId('0'), null);
  assert.equal(logic.parseTemplateId(undefined), null);
});

test('body object and bodyText string both reach the confirm path', () => {
  const confirm = {
    action: 'confirm',
    userId: 'user-1',
    secret: 'secret-1',
    password: 'N3w-password',
  };

  function reachesConfirm(req) {
    const parsed = logic.parseBody(logic.readExecutionBody(req));
    return (
      parsed.ok === true &&
      logic.isConfirmRequest(parsed.payload) &&
      logic.validateConfirmInput(parsed.payload).ok === true
    );
  }

  assert.equal(reachesConfirm({ body: confirm }), true);
  assert.equal(reachesConfirm({ bodyText: JSON.stringify(confirm) }), true);
  assert.equal(reachesConfirm({ bodyText: JSON.stringify(confirm), body: confirm }), true);
  assert.equal(
    reachesConfirm({
      bodyText: JSON.stringify(confirm),
      body: { email: 'a@b.co', deepLink: MOBILE_LINK },
    }),
    true
  );
  assert.equal(reachesConfirm({ bodyText: '', body: confirm }), true);
  assert.equal(reachesConfirm({ bodyText: '{', body: confirm }), false);
  assert.equal(reachesConfirm({ body: [confirm] }), false);
  assert.equal(reachesConfirm({ body: '' }), false);
  assert.equal(reachesConfirm({ body: null }), false);

  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
  const handlerAt = main.indexOf('module.exports');
  const readAt = main.indexOf('logic.parseBody(logic.readExecutionBody(req))');
  const routeAt = main.indexOf('logic.isConfirmRequest(parsed.payload)', readAt);
  assert.ok(readAt > handlerAt);
  assert.ok(routeAt > readAt);
});

test('handler reaches confirm for an object body and a bodyText string', async () => {
  const Module = require('module');
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'node-appwrite') {
      return {
        Client: class Client {
          setEndpoint() {
            return this;
          }
          setProject() {
            return this;
          }
          setKey() {
            return this;
          }
        },
        Account: class Account {},
        Users: class Users {},
        TablesDB: class TablesDB {},
        Query: {},
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    const handler = require('./main');
    async function respond(req) {
      let captured;
      await handler({
        req: { headers: {}, ...req },
        res: {
          json(body, status) {
            captured = { body, status };
            return captured;
          },
        },
        log() {},
        error() {},
      });
      return captured;
    }

    const fromObject = await respond({ body: { action: 'confirm' } });
    assert.equal(fromObject.status, 400);
    assert.equal(fromObject.body.reason, 'invalid_confirm');

    const fromText = await respond({
      bodyText: JSON.stringify({ action: 'confirm' }),
      body: { email: 'a@b.co', deepLink: MOBILE_LINK },
    });
    assert.equal(fromText.status, 400);
    assert.equal(fromText.body.reason, 'invalid_confirm');

    const fromBoth = await respond({
      bodyText: JSON.stringify({ action: 'confirm' }),
      body: { action: 'confirm' },
    });
    assert.equal(fromBoth.body.reason, 'invalid_confirm');

    const rejected = await respond({ body: { action: 'confirm' }, bodyText: '[]' });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.body.message, 'Invalid JSON payload');
    assert.equal(Object.hasOwn(rejected.body, 'reason'), false);
  } finally {
    Module._load = originalLoad;
  }
});

test('unknown and ineligible coach both finish through the padded generic response', () => {
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
  const unknown = main.indexOf('Password reset requested for unknown email');
  const ineligible = main.indexOf('not an eligible coach');
  assert.ok(unknown > 0 && ineligible > unknown);
  const unknownReturn = main.indexOf('return finishGeneric', unknown);
  const ineligibleReturn = main.indexOf('return finishGeneric', ineligible);
  assert.ok(unknownReturn > unknown && unknownReturn - unknown < 180);
  assert.ok(ineligibleReturn > ineligible && ineligibleReturn - ineligible < 180);
  assert.equal(main.includes('eligible: false'), false);
  assert.equal(main.includes('No admin account'), false);

  const mobile = fs.readFileSync(
    path.join(__dirname, '../../../src/services/auth.service.ts'),
    'utf8'
  );
  const start = mobile.indexOf('export const createPasswordRecovery');
  const end = mobile.indexOf('export const updatePasswordRecovery');
  const recovery = mobile.slice(start, end);
  assert.match(recovery, /JSON\.stringify\(\{ email, deepLink \}\)/);
  assert.equal(recovery.includes('audience'), false);
});

test('confirm accepts a matching unused secret inside 15 minutes and rejects the other three', () => {
  const now = 1_700_000_000_000;
  const expireAt = now + logic.RESET_TOKEN_EXPIRE_SECONDS * 1000;
  assert.equal(
    logic.tokenLifetimeState({ secretMatches: true, used: false, expireAt, now }),
    'valid'
  );
  assert.equal(
    logic.tokenLifetimeState({ secretMatches: true, used: false, expireAt, now: expireAt - 1 }),
    'valid'
  );
  assert.equal(
    logic.tokenLifetimeState({ secretMatches: true, used: true, expireAt, now }),
    'used'
  );
  assert.equal(
    logic.tokenLifetimeState({ secretMatches: true, used: false, expireAt, now: expireAt }),
    'expired'
  );
  assert.equal(
    logic.tokenLifetimeState({ secretMatches: false, used: false, expireAt, now }),
    'wrong_secret'
  );

  const valid = logic.decideConfirm({ sessionId: 'sess-1', error: null });
  assert.deepEqual(valid, { outcome: 'valid', updatePassword: true, deleteSession: true });
  assert.equal(logic.decideConfirm({ sessionId: '', error: null }).deleteSession, false);

  const used = logic.decideConfirm({
    sessionId: '',
    error: { type: 'user_invalid_token', code: 401, message: 'Token already used' },
  });
  assert.equal(used.outcome, 'used');
  assert.equal(used.updatePassword, false);
  assert.equal(used.deleteSession, false);

  const expired = logic.decideConfirm({
    sessionId: '',
    error: { type: 'user_invalid_token', code: 401, message: 'Token has expired' },
  });
  assert.equal(expired.outcome, 'expired');
  assert.equal(expired.updatePassword, false);

  const wrong = logic.decideConfirm({
    sessionId: '',
    error: { type: 'user_invalid_token', code: 401, message: 'Invalid token passed in the request.' },
  });
  assert.equal(wrong.outcome, 'wrong_secret');
  assert.equal(wrong.updatePassword, false);

  const credentials = logic.decideConfirm({
    sessionId: '',
    error: {
      type: 'user_invalid_credentials',
      code: 401,
      message: 'Invalid credentials. Please check the email and password.',
    },
  });
  assert.equal(credentials.outcome, 'wrong_secret');
  assert.equal(credentials.updatePassword, false);

  for (const outcome of ['used', 'expired', 'wrong_secret']) {
    const response = logic.confirmExchangeResponse(outcome);
    assert.equal(response.status, 401);
    assert.equal(response.body.success, false);
    assert.equal(response.body.reason, outcome);
    assert.equal(response.body.message, 'This reset link has expired or was already used. Request a new one.');
    assert.equal(JSON.stringify(response.body).includes('Invalid credentials'), false);
  }

  assert.deepEqual(logic.confirmWriteResponse({ updated: true }), {
    status: 200,
    body: { success: true },
  });
  const failedWrite = logic.confirmWriteResponse({ updated: false });
  assert.equal(failedWrite.body.message, logic.CONFIRM_FAILED_MESSAGE);
  assert.equal(JSON.stringify(failedWrite.body).includes('Invalid credentials'), false);
});

test('confirm input stays off the email send path and logs do not keep the secret', () => {
  assert.equal(logic.isConfirmRequest({ email: 'a@b.co', deepLink: MOBILE_LINK }), false);
  assert.equal(logic.isConfirmRequest({ action: 'confirm' }), true);
  const ok = logic.validateConfirmInput({
    action: 'confirm',
    userId: ' user-1 ',
    secret: ' abc ',
    password: 'N3w-password',
  });
  assert.deepEqual(ok, { ok: true, userId: 'user-1', secret: 'abc', password: 'N3w-password' });
  assert.equal(logic.validateConfirmInput({ action: 'confirm', userId: 'user-1' }).reason, 'invalid_confirm');
  assert.equal(
    logic.redactConfirmText('failed secret=abc password=N3w-password', 'abc', 'N3w-password'),
    'failed secret=[redacted] password=[redacted]'
  );

  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
  const confirmAt = main.indexOf('async function confirmPasswordReset');
  const handlerAt = main.indexOf('module.exports');
  const confirmFn = main.slice(confirmAt, handlerAt);
  assert.ok(confirmAt > 0 && confirmAt < handlerAt);
  assert.match(confirmFn, /new Account\(guest\)\.createSession\(\{/);
  assert.match(confirmFn, /users\.updatePassword\(\{/);
  assert.match(confirmFn, /users\.deleteSession\(\{/);
  assert.equal(confirmFn.includes('oldPassword'), false);
  assert.equal(confirmFn.includes('finishGeneric'), false);
  assert.equal(confirmFn.includes('.updatePassword(password)'), false);
  const guestStart = confirmFn.indexOf('const guest = new Client()');
  const sessionAt = confirmFn.indexOf('createSession');
  assert.equal(confirmFn.slice(guestStart, sessionAt).includes('setKey'), false);
  assert.match(confirmFn, /Password reset confirm rejected: ' \+ decision\.outcome/);

  const routeAt = main.indexOf('isConfirmRequest');
  const sendAt = main.indexOf('validateResetInput');
  assert.ok(routeAt > handlerAt && routeAt < sendAt);

  const config = fs.readFileSync(path.join(__dirname, '../../../appwrite.config.json'), 'utf8');
  const parsed = JSON.parse(config);
  const fn = parsed.functions.find((entry) => entry.name === 'send-password-reset-email');
  assert.deepEqual(fn.variables.map((entry) => entry.key), [
    'BREVO_API_KEY',
    'BREVO_PASSWORD_RESET_TEMPLATE_ID',
    'APPWRITE_API_KEY',
    'APPWRITE_FUNCTION_API_ENDPOINT',
    'APPWRITE_FUNCTION_PROJECT_ID',
  ]);
});
