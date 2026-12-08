import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isMetaConfigured, metaPurchaseEventName, META_STANDARD_EVENTS } from './metaEvents';

describe('isMetaConfigured', () => {
  it('requires both the app id and the client token', () => {
    assert.equal(isMetaConfigured('123', 'token'), true);
    assert.equal(isMetaConfigured('', 'token'), false);
    assert.equal(isMetaConfigured('123', '   '), false);
    assert.equal(isMetaConfigured(undefined, undefined), false);
  });
});

describe('metaPurchaseEventName', () => {
  it('logs StartTrial only for a RevenueCat trial period', () => {
    assert.equal(metaPurchaseEventName('TRIAL'), META_STANDARD_EVENTS.startTrial);
  });

  it('logs Subscribe for paid, intro, and unknown periods', () => {
    assert.equal(metaPurchaseEventName('NORMAL'), META_STANDARD_EVENTS.subscribe);
    assert.equal(metaPurchaseEventName('INTRO'), META_STANDARD_EVENTS.subscribe);
    assert.equal(metaPurchaseEventName('PREPAID'), META_STANDARD_EVENTS.subscribe);
    assert.equal(metaPurchaseEventName(null), META_STANDARD_EVENTS.subscribe);
  });
});
