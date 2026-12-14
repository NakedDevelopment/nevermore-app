import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { scaleDp } from '../utils/fontScale';
import {
  AUDIO_DURATION_LINE_HEIGHT,
  COMPLETION_LINE_HEIGHT,
  DAY_CARD_BASE_HEIGHT,
  DAY_CARD_FIXED_MAX_SCALE,
  DAY_NUMBER_LINE_HEIGHT,
  TAB_LABEL_FIT_WIDTH,
  TAB_LABEL_FONT_SIZE,
  centeredWrappingRow,
  dayCardContentHeight,
  dayCardHeight,
  dayCardType,
  spaceBetweenWrappingRow,
  tabLabelFontSize,
  temptationsLabelWidth,
  wrappingItem,
} from './maxFontLayout';

/** Height #41 returned above scale 1. The card must not exceed this. */
function heightAddedBy41(scale: number): number {
  const height =
    22 +
    68 +
    scaleDp(DAY_NUMBER_LINE_HEIGHT, scale) +
    2 * scaleDp(COMPLETION_LINE_HEIGHT, scale) +
    84 +
    scaleDp(22, scale) +
    16;
  return Math.max(DAY_CARD_BASE_HEIGHT, Math.ceil(height));
}

const read = (rel: string) => fs.readFileSync(path.join(__dirname, rel), 'utf8');

describe('max font row styles', () => {
  it('wraps a row without changing a single line at the default scale', () => {
    assert.equal(spaceBetweenWrappingRow.flexWrap, 'wrap');
    assert.equal(spaceBetweenWrappingRow.justifyContent, 'space-between');
    assert.equal(spaceBetweenWrappingRow.columnGap, undefined);
    assert.equal(centeredWrappingRow.flexWrap, 'wrap');
    assert.equal(centeredWrappingRow.justifyContent, 'center');
    assert.equal(wrappingItem.flexShrink, 1);
    assert.equal(wrappingItem.maxWidth, '100%');
    assert.equal(wrappingItem.minWidth, 0);
  });
});

describe('day card height', () => {
  it('stays 280 from scale 1 through 1.3 and grows only above that', () => {
    for (const scale of [1, 1.1, 1.15, 1.2, 1.3]) {
      assert.equal(dayCardHeight(scale), DAY_CARD_BASE_HEIGHT);
      assert.ok(dayCardContentHeight(scale) <= DAY_CARD_BASE_HEIGHT);
    }
    assert.equal(dayCardHeight(0.85), DAY_CARD_BASE_HEIGHT);
    assert.equal(dayCardHeight(0), DAY_CARD_BASE_HEIGHT);
    assert.equal(dayCardHeight(Number.NaN), DAY_CARD_BASE_HEIGHT);
    assert.equal(DAY_CARD_FIXED_MAX_SCALE, 1.3);

    const justAbove = dayCardHeight(1.31);
    const atOneAndAHalf = dayCardHeight(1.5);
    const atLarge = dayCardHeight(2);
    assert.ok(justAbove > DAY_CARD_BASE_HEIGHT);
    assert.ok(atOneAndAHalf > justAbove);
    assert.ok(atLarge > atOneAndAHalf);
    assert.equal(atLarge, Math.ceil(dayCardContentHeight(2)));

    for (const scale of [1.31, 1.5, 2, 3]) {
      assert.ok(dayCardHeight(scale) > DAY_CARD_BASE_HEIGHT);
      assert.ok(dayCardHeight(scale) <= heightAddedBy41(scale));
      assert.ok(dayCardContentHeight(scale) <= dayCardHeight(scale));
    }

    const typeAtDefault = dayCardType(1);
    assert.equal(typeAtDefault.dayNumberFontSize, 66);
    assert.equal(typeAtDefault.dayNumberLineHeight, 72);
    assert.equal(typeAtDefault.completionFontSize, 14);
    assert.equal(typeAtDefault.completionLineHeight, 18);
    assert.equal(typeAtDefault.durationFontSize, 13);
    assert.equal(typeAtDefault.cardHeight, DAY_CARD_BASE_HEIGHT);

    const typeAtModerate = dayCardType(1.3);
    assert.equal(typeAtModerate.dayNumberFontSize, 66);
    assert.equal(typeAtModerate.dayNumberLineHeight, 72);
    assert.equal(typeAtModerate.completionFontSize, 14);
    assert.equal(typeAtModerate.completionLineHeight, 18);
    assert.equal(typeAtModerate.durationFontSize, 13);
    assert.equal(typeAtModerate.cardHeight, DAY_CARD_BASE_HEIGHT);

    const typeAtLarge = dayCardType(2);
    assert.equal(typeAtLarge.dayNumberFontSize, 132);
    assert.equal(typeAtLarge.completionFontSize, 28);
    assert.equal(typeAtLarge.durationFontSize, 26);
    assert.equal(typeAtLarge.durationLineHeight, AUDIO_DURATION_LINE_HEIGHT * 2);
    assert.equal(typeAtLarge.cardHeight, atLarge);
  });
});

describe('tab label size', () => {
  it('keeps 12 at the default scale and fits Temptations inside one tab above that', () => {
    assert.equal(tabLabelFontSize(1), TAB_LABEL_FONT_SIZE);
    assert.equal(tabLabelFontSize(0.85), TAB_LABEL_FONT_SIZE);
    assert.equal(temptationsLabelWidth(tabLabelFontSize(1)), 68.1);

    const atLarge = tabLabelFontSize(2);
    assert.ok(atLarge > TAB_LABEL_FONT_SIZE);
    assert.ok(atLarge < TAB_LABEL_FONT_SIZE * 2);
    assert.ok(temptationsLabelWidth(atLarge) <= TAB_LABEL_FIT_WIDTH + 0.05);

    const atMax = tabLabelFontSize(3);
    assert.ok(temptationsLabelWidth(atMax) <= TAB_LABEL_FIT_WIDTH + 0.05);
    assert.ok(atMax >= 14);
  });
});

describe('max font screen wiring', () => {
  it('wraps the Sign In option row and scales its labels', () => {
    const screen = read('screens/SignIn.tsx');
    assert.match(screen, /spaceBetweenWrappingRow/);
    assert.match(screen, /wrappingItem/);
    assert.match(screen, /useWindowDimensions\(\)/);
    assert.match(screen, /allowFontScaling=\{false\}/);
    assert.match(screen, /Remember me/);
    assert.match(screen, /Forgot Password\?/);
    const remember = screen.slice(
      screen.indexOf('rememberMeContainer:'),
      screen.indexOf('checkbox:')
    );
    assert.match(remember, /flexShrink: 1/);
    assert.equal(screen.includes('numberOfLines'), false);
  });

  it('wraps the invitation-code footer without clipping Sign In', () => {
    const screen = read('screens/RedeemInviteCode.tsx');
    assert.match(screen, /centeredWrappingRow/);
    assert.match(screen, /wrappingItem/);
    assert.match(screen, /Already have an account\?/);
    assert.match(screen, /redeem-invite-code-sign-in-link/);
    assert.match(screen, /allowFontScaling=\{false\}/);
    assert.equal(screen.includes('numberOfLines'), false);
  });

  it('gives the 40 Day completion line its own wrapping row above the controls', () => {
    const screen = read('screens/FortyDay.tsx');
    assert.match(screen, /dayCardType\(fontScale\)/);
    assert.match(screen, /completionRow/);
    assert.match(screen, /flexWrap: 'wrap'/);
    assert.match(screen, /flexShrink: 0/);
    const completion = screen.slice(
      screen.indexOf('styles.completionRow'),
      screen.indexOf('styles.mediaControls')
    );
    assert.match(completion, /Completed:/);
    assert.match(completion, /completionPercentage/);
    assert.equal(completion.includes('numberOfLines'), false);
  });

  it('renders tab labels through the capped label instead of the one-line stock Label', () => {
    const nav = read('index.tsx');
    const label = read('HomeTabLabel.tsx');
    assert.match(nav, /HomeTabLabel/);
    assert.match(nav, /minWidth: 0/);
    assert.match(label, /tabLabelFontSize\(fontScale\)/);
    assert.match(label, /allowFontScaling=\{false\}/);
    assert.match(label, /adjustsFontSizeToFit/);
    assert.match(label, /minimumFontScale=\{TAB_LABEL_MIN_FONT_SCALE\}/);
    assert.match(label, /alignSelf: 'stretch'/);
    assert.equal(label.includes('ellipsizeMode'), false);
  });

  it('leaves the default-font screens and the Temptations category titles alone', () => {
    const welcome = read('screens/Welcome.tsx');
    const home = read('screens/Home.tsx');
    const forgot = read('screens/ForgotPassword.tsx');
    assert.equal(welcome.includes('maxFontLayout'), false);
    assert.equal(welcome.includes('flexWrap'), false);
    assert.equal(forgot.includes('maxFontLayout'), false);
    assert.match(home, /categoryText/);
    assert.match(home, /numberOfLines=\{2\}/);
    assert.equal(home.includes('maxFontLayout'), false);
  });
});
