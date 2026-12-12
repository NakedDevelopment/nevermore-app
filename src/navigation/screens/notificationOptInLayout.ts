import { resolvedFontScale, scaleDp } from '../../utils/fontScale';

/**
 * Push opt-in copy sits in the top of the screen so it clears the raven.
 * In the loop the moon starts near 47% and the raven's head near 50%.
 * The deck mock ends the text at 42%. 44% is the ceiling.
 */

export const OPT_IN_COPY_BOTTOM_FRACTION = 0.44;

export const OPT_IN_TYPE = {
  headerSize: 16,
  headerLineHeight: 22,
  headerLetterSpacing: 3.5,
  headerPaddingVertical: 12,
  titleSize: 32,
  titleLineHeight: 40,
  titleLines: 2,
  bodySize: 18,
  bodyLineHeight: 26,
  bodyLines: 3,
  smallSize: 14,
  smallLineHeight: 20,
  smallLines: 1,
  notNowSize: 16,
  notNowLineHeight: 20,
  titleBodyGap: 16,
  bodySmallGap: 10,
  copyMarginTop: 12,
  horizontalPadding: 24,
} as const;

export function optInHeaderHeight(fontScale: number = 1): number {
  const scale = resolvedFontScale(fontScale);
  // Vertical padding stays in dp. Only the line box tracks font scale.
  return OPT_IN_TYPE.headerPaddingVertical * 2 + OPT_IN_TYPE.headerLineHeight * scale;
}

/**
 * Type metrics already multiplied by fontScale. Pass them to Text with
 * allowFontScaling={false} so a scale change rewrites the text props.
 * Padding and gaps stay unscaled.
 */
export function optInScaledType(fontScale: number) {
  const type = OPT_IN_TYPE;
  return {
    scale: resolvedFontScale(fontScale),
    headerSize: scaleDp(type.headerSize, fontScale),
    headerLineHeight: scaleDp(type.headerLineHeight, fontScale),
    headerLetterSpacing: scaleDp(type.headerLetterSpacing, fontScale),
    titleSize: scaleDp(type.titleSize, fontScale),
    titleLineHeight: scaleDp(type.titleLineHeight, fontScale),
    bodySize: scaleDp(type.bodySize, fontScale),
    bodyLineHeight: scaleDp(type.bodyLineHeight, fontScale),
    smallSize: scaleDp(type.smallSize, fontScale),
    smallLineHeight: scaleDp(type.smallLineHeight, fontScale),
    notNowSize: scaleDp(type.notNowSize, fontScale),
    notNowLineHeight: scaleDp(type.notNowLineHeight, fontScale),
  };
}

/** Height available for the copy block so its bottom stays at or above 44% of the screen. */
export function optInCopyMaxHeight(windowHeight: number, topOccupied: number): number {
  if (!(windowHeight > 0)) return 0;
  return Math.max(0, windowHeight * OPT_IN_COPY_BOTTOM_FRACTION - topOccupied);
}

/** Unwrapped copy height at a given accessibility font scale. Margins do not scale. */
export function optInCopyBlockHeight(fontScale: number): number {
  const scale = resolvedFontScale(fontScale);
  const type = OPT_IN_TYPE;
  return (
    type.copyMarginTop +
    type.titleLineHeight * type.titleLines * scale +
    type.titleBodyGap +
    type.bodyLineHeight * type.bodyLines * scale +
    type.bodySmallGap +
    type.smallLineHeight * type.smallLines * scale
  );
}
