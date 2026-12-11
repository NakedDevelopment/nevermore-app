/**
 * Push opt-in copy sits in the top of the screen so it clears the raven.
 * In the loop the moon starts near 47% and the raven's head near 50%.
 * The deck mock ends the text at 42%. 44% is the ceiling.
 */
export const OPT_IN_COPY_BOTTOM_FRACTION = 0.44;

export const OPT_IN_TYPE = {
  headerSize: 16,
  headerLineHeight: 22,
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
  titleBodyGap: 16,
  bodySmallGap: 10,
  copyMarginTop: 12,
  horizontalPadding: 24,
} as const;

export function optInHeaderHeight(): number {
  return OPT_IN_TYPE.headerPaddingVertical * 2 + OPT_IN_TYPE.headerLineHeight;
}

/** Height available for the copy block so its bottom stays at or above 44% of the screen. */
export function optInCopyMaxHeight(windowHeight: number, topOccupied: number): number {
  if (!(windowHeight > 0)) return 0;
  return Math.max(0, windowHeight * OPT_IN_COPY_BOTTOM_FRACTION - topOccupied);
}

/** Unwrapped copy height at a given accessibility font scale. Margins do not scale. */
export function optInCopyBlockHeight(fontScale: number): number {
  const scale = fontScale > 0 ? fontScale : 1;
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
