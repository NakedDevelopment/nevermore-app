/**
 * React Native 0.81 leaves enableFontScaleChangesUpdatingLayout off.
 * Text measurement is cached by the logical font size and is not invalidated
 * when the system font scale changes, so glyphs keep the old layout until
 * the process is killed. Multiply dp text metrics by the live font scale
 * and render with allowFontScaling={false}: a scale change then updates the
 * text props, misses that cache, and measures in dp on iOS and Android.
 */
export function resolvedFontScale(fontScale: number): number {
  return typeof fontScale === 'number' && Number.isFinite(fontScale) && fontScale > 0
    ? fontScale
    : 1;
}

export function scaleDp(dp: number, fontScale: number): number {
  return dp * resolvedFontScale(fontScale);
}
