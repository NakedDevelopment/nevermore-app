import React from 'react';
import { Text, useWindowDimensions } from 'react-native';
import { resolvedFontScale } from '../utils/fontScale';
import { TAB_LABEL_MIN_FONT_SCALE, tabLabelFontSize } from './maxFontLayout';

type Props = {
  color: string;
  children: string;
};

/**
 * Bottom-tab label. The stock Label forces numberOfLines={1}, which
 * ellipsizes "Temptations" once the word is wider than the tab.
 * The size is capped so the whole word fits, and adjustsFontSizeToFit
 * covers a narrower window than the cap assumes.
 */
export function HomeTabLabel({ color, children }: Props) {
  const { fontScale } = useWindowDimensions();
  const fontSize = tabLabelFontSize(fontScale);
  const fitToTab = resolvedFontScale(fontScale) > 1;

  return (
    <Text
      allowFontScaling={false}
      adjustsFontSizeToFit={fitToTab}
      minimumFontScale={TAB_LABEL_MIN_FONT_SCALE}
      numberOfLines={fitToTab ? 1 : undefined}
      style={{
        color,
        fontSize,
        fontWeight: '500',
        marginTop: 4,
        fontFamily: 'Roboto',
        textAlign: 'center',
        alignSelf: 'stretch',
        flexShrink: 1,
        minWidth: 0,
      }}
    >
      {children}
    </Text>
  );
}
