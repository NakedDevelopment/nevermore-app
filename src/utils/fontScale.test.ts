import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolvedFontScale, scaleDp } from './fontScale';

describe('resolvedFontScale', () => {
  it('keeps a positive finite scale and falls back to 1', () => {
    assert.equal(resolvedFontScale(1), 1);
    assert.equal(resolvedFontScale(1.3), 1.3);
    assert.equal(resolvedFontScale(2), 2);
    assert.equal(resolvedFontScale(0), 1);
    assert.equal(resolvedFontScale(-1), 1);
    assert.equal(resolvedFontScale(Number.NaN), 1);
    assert.equal(resolvedFontScale(Number.POSITIVE_INFINITY), 1);
  });
});

describe('scaleDp', () => {
  it('multiplies dp by the live font scale so text props change when it does', () => {
    assert.equal(scaleDp(18, 1), 18);
    assert.equal(scaleDp(18, 2), 36);
    assert.equal(scaleDp(16, 1.5), 24);
    assert.notEqual(scaleDp(18, 1), scaleDp(18, 1.3));
  });

  it('does not scale when the font scale is missing', () => {
    assert.equal(scaleDp(22, 0), 22);
    assert.equal(scaleDp(22, Number.NaN), 22);
  });
});
