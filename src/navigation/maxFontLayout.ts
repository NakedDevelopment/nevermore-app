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
export const DAY_NUMBER_FONT_SIZE = 66;
export const DAY_NUMBER_LINE_HEIGHT = 72;
export const COMPLETION_FONT_SIZE = 14;
export const COMPLETION_LINE_HEIGHT = 18;

/**
 * Carousel slot for the 40 Day card.
 * Scale 1 stays 280. Above that, the day number and a wrapped
 * "Completed:" / "N%" line each get their own height so they sit
 * above the transport controls instead of painting over them.
 */
export function dayCardHeight(fontScale: number): number {
  const scale = resolvedFontScale(fontScale);
  if (scale <= 1) return DAY_CARD_BASE_HEIGHT;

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

export function dayCardType(fontScale: number): {
  dayNumberFontSize: number;
  dayNumberLineHeight: number;
  completionFontSize: number;
  completionLineHeight: number;
  cardHeight: number;
} {
  return {
    dayNumberFontSize: scaleDp(DAY_NUMBER_FONT_SIZE, fontScale),
    dayNumberLineHeight: scaleDp(DAY_NUMBER_LINE_HEIGHT, fontScale),
    completionFontSize: scaleDp(COMPLETION_FONT_SIZE, fontScale),
    completionLineHeight: scaleDp(COMPLETION_LINE_HEIGHT, fontScale),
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
