import type { TextStyle, ViewStyle } from 'react-native';
import { resolvedFontScale, scaleDp } from '../utils/fontScale';

/**
 * Shared layout for the max-font rows QA clipped on vc20 (F-122-1..3).
 * At font scale 1 the metrics match the current screens. Above 1, text
 * grows with scaleDp (allowFontScaling off) so a scale change reflows,
 * and rows wrap instead of drawing past the screen.
 */

export const wrappingItem: ViewStyle = {
  flexShrink: 1,
  maxWidth: '100%',
  minWidth: 0,
};

/** Space-between row. rowGap only applies once a child wraps, so scale 1 stays put. */
export const spaceBetweenWrappingRow: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  justifyContent: 'space-between',
  alignItems: 'center',
  maxWidth: '100%',
  rowGap: 12,
};

/** Centered row. The inline space in the copy is the only gap at scale 1. */
export const centeredWrappingRow: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  justifyContent: 'center',
  alignItems: 'center',
  maxWidth: '100%',
  rowGap: 4,
};

export function scaledFont(baseFontSize: number, fontScale: number): TextStyle {
  return { fontSize: scaleDp(baseFontSize, fontScale) };
}

export const DAY_CARD_BASE_HEIGHT = 280;
/**
 * Largest font scale that still uses the 280pt card.
 * RN 0.81.5 reports 1.353 for iOS xxxLarge, the biggest non-accessibility
 * Larger Text step (Android 130% is 1.3 and sits inside this). Above this
 * the card grows with the text.
 */
export const DAY_CARD_FIXED_MAX_SCALE = 1.353;
/**
 * Accessibility size where the day-card type catches the live font scale.
 * The ramp starts at 1 on the xxxLarge cutoff and reaches the live scale
 * here, so the card does not step when text first leaves the 280pt slot.
 */
export const DAY_CARD_TEXT_CATCHUP_SCALE = 3;
export const DAY_NUMBER_FONT_SIZE = 66;
export const DAY_NUMBER_LINE_HEIGHT = 72;
export const COMPLETION_FONT_SIZE = 14;
export const COMPLETION_LINE_HEIGHT = 18;
export const AUDIO_DURATION_FONT_SIZE = 13;
/** Line box applied to the duration label once the card is allowed to grow. */
export const AUDIO_DURATION_LINE_HEIGHT = 16;

// Vertical pieces of the card, from FortyDay styles. The title block is a
// fixed 68pt slot; the flag is absolutely positioned and not in this stack.
const CARD_CONTENT_PADDING_TOP = 22;
const DAY_TITLE_BLOCK = 68;
const CARD_CONTENT_PADDING_BOTTOM = 2;
const COMPLETION_ROW_GAP = 2;
const MEDIA_CONTROLS_MIN_HEIGHT = 72;
const MEDIA_BUTTON_ROW = 44;
const DURATION_MARGIN_TOP = 6;
const MEDIA_PADDING_BOTTOM = 12;

/**
 * How fast type grows after xxxLarge. Chosen so textScale is 1 at the cutoff
 * and equals the live font scale at DAY_CARD_TEXT_CATCHUP_SCALE.
 */
function dayCardTextRamp(scale: number): number {
  const span = DAY_CARD_TEXT_CATCHUP_SCALE - DAY_CARD_FIXED_MAX_SCALE;
  const gain = (DAY_CARD_TEXT_CATCHUP_SCALE - 1) / span;
  return 1 + (scale - DAY_CARD_FIXED_MAX_SCALE) * gain;
}

/**
 * Scale passed to scaleDp for the day number, completion line, and duration.
 * From 1 through xxxLarge (1.353) the type stays at the scale-1 sizes so the
 * 280pt card still holds it. Above that it ramps from 1 and meets the live
 * font scale at DAY_CARD_TEXT_CATCHUP_SCALE, then follows it. Below 1 it
 * follows the live scale, so a smaller system size stays smaller.
 */
export function dayCardTextScale(fontScale: number): number {
  const scale = resolvedFontScale(fontScale);
  if (scale <= 1) return scale;
  if (scale <= DAY_CARD_FIXED_MAX_SCALE) return 1;
  return Math.min(scale, dayCardTextRamp(scale));
}

function completionBlockHeight(textScale: number): number {
  const line = scaleDp(COMPLETION_LINE_HEIGHT, textScale);
  // Design size fits "Completed: 100%" on one line inside a 320dp card.
  // Once the type grows past that, reserve a wrapped second line.
  if (textScale <= 1) return line;
  return line * 2 + COMPLETION_ROW_GAP;
}

function mediaControlsHeight(textScale: number): number {
  const body =
    MEDIA_BUTTON_ROW +
    DURATION_MARGIN_TOP +
    scaleDp(AUDIO_DURATION_LINE_HEIGHT, textScale) +
    MEDIA_PADDING_BOTTOM;
  return Math.max(MEDIA_CONTROLS_MIN_HEIGHT, body);
}

/**
 * Height of the day number, completion line, and audio controls stacked
 * inside the card. This is the content budget, not the carousel slot.
 */
export function dayCardContentHeight(fontScale: number): number {
  const textScale = dayCardTextScale(fontScale);
  return (
    CARD_CONTENT_PADDING_TOP +
    DAY_TITLE_BLOCK +
    scaleDp(DAY_NUMBER_LINE_HEIGHT, textScale) +
    completionBlockHeight(textScale) +
    CARD_CONTENT_PADDING_BOTTOM +
    mediaControlsHeight(textScale)
  );
}

/**
 * Height #41 assigned above scale 1. Kept as a ceiling so a later scale
 * never makes the card taller than that build did at the same scale.
 */
function legacyDayCardHeight(scale: number): number {
  const height =
    CARD_CONTENT_PADDING_TOP +
    DAY_TITLE_BLOCK +
    scaleDp(DAY_NUMBER_LINE_HEIGHT, scale) +
    2 * scaleDp(COMPLETION_LINE_HEIGHT, scale) +
    84 +
    scaleDp(22, scale) +
    16;

  return Math.max(DAY_CARD_BASE_HEIGHT, Math.ceil(height));
}

/**
 * Carousel slot for the 40 Day card.
 * Scales 1 through iOS xxxLarge (1.353) stay 280. Above that the slot grows
 * with the ramped content stack, and never past the #41 height at that scale.
 */
export function dayCardHeight(fontScale: number): number {
  const scale = resolvedFontScale(fontScale);
  if (scale <= DAY_CARD_FIXED_MAX_SCALE) return DAY_CARD_BASE_HEIGHT;

  const needed = Math.max(DAY_CARD_BASE_HEIGHT, Math.ceil(dayCardContentHeight(scale)));
  return Math.min(needed, legacyDayCardHeight(scale));
}

export function dayCardType(fontScale: number): {
  dayNumberFontSize: number;
  dayNumberLineHeight: number;
  completionFontSize: number;
  completionLineHeight: number;
  durationFontSize: number;
  durationLineHeight: number;
  cardHeight: number;
} {
  const textScale = dayCardTextScale(fontScale);
  return {
    dayNumberFontSize: scaleDp(DAY_NUMBER_FONT_SIZE, textScale),
    dayNumberLineHeight: scaleDp(DAY_NUMBER_LINE_HEIGHT, textScale),
    completionFontSize: scaleDp(COMPLETION_FONT_SIZE, textScale),
    completionLineHeight: scaleDp(COMPLETION_LINE_HEIGHT, textScale),
    durationFontSize: scaleDp(AUDIO_DURATION_FONT_SIZE, textScale),
    durationLineHeight: scaleDp(AUDIO_DURATION_LINE_HEIGHT, textScale),
    cardHeight: dayCardHeight(fontScale),
  };
}

export const TAB_LABEL_FONT_SIZE = 12;
/** Roboto Medium advance width of "Temptations" at 12px. */
export const TEMPTATIONS_LABEL_WIDTH_AT_12 = 68.1;
/**
 * Inner width of one tab on a 320dp phone: 320/3, minus the tab's
 * horizontal padding and a few points of slack.
 */
export const TAB_LABEL_FIT_WIDTH = 88;
/** Floor passed to adjustsFontSizeToFit so a long word shrinks instead of ellipsizing. */
export const TAB_LABEL_MIN_FONT_SCALE = 0.7;

/**
 * Label size for the home tabs. Scale 1 stays 12. Above that the size
 * grows until "Temptations" would exceed TAB_LABEL_FIT_WIDTH, then holds
 * so the full word stays visible.
 */
export function tabLabelFontSize(fontScale: number): number {
  const scale = resolvedFontScale(fontScale);
  if (scale <= 1) return TAB_LABEL_FONT_SIZE;

  const scaled = scaleDp(TAB_LABEL_FONT_SIZE, scale);
  const cap = TAB_LABEL_FONT_SIZE * (TAB_LABEL_FIT_WIDTH / TEMPTATIONS_LABEL_WIDTH_AT_12);
  return Math.min(scaled, cap);
}

export function temptationsLabelWidth(fontSize: number): number {
  return TEMPTATIONS_LABEL_WIDTH_AT_12 * (fontSize / TAB_LABEL_FONT_SIZE);
}
