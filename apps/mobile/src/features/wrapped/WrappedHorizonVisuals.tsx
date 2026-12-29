import {
  T3_WORDMARK_FILL_RULE,
  T3_WORDMARK_PATH,
  WRAPPED_START as START,
} from "@t3tools/client-runtime/state/wrapped";
import { View } from "react-native";
import Svg, { Defs, G, LinearGradient, Mask, Path, Rect, Stop } from "react-native-svg";

/** The Wade Operator mark on its own reflection. */
export function T3Reflection({ width }: { readonly width: number }) {
  const mark = Math.min(200, Math.round(width * 0.52));
  const height = mark;
  const depth = Math.round(height * 0.68);
  return (
    <View>
      <View style={{ paddingHorizontal: 24, alignItems: "center" }}>
        <Svg width={mark} height={height} viewBox="4 4 92 92">
          <Path d={T3_WORDMARK_PATH} fill={START.accent} fillRule={T3_WORDMARK_FILL_RULE} />
        </Svg>
      </View>
      <View
        style={{
          borderTopWidth: 3,
          borderTopColor: START.accent,
          experimental_backgroundImage: `linear-gradient(${START.water}, ${START.bg} 85%)`,
          paddingHorizontal: 24,
          height: depth,
          overflow: "hidden",
          alignItems: "center",
        }}
      >
        <Svg width={mark} height={height} viewBox="4 4 92 92">
          <Defs>
            <LinearGradient id="depth" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#fff" stopOpacity="0.42" />
              <Stop offset="0.72" stopColor="#fff" stopOpacity="0" />
            </LinearGradient>
            <Mask id="fade">
              <Rect x="4" y="4" width="92" height="92" fill="url(#depth)" />
            </Mask>
          </Defs>
          <G mask="url(#fade)">
            <Path
              d={T3_WORDMARK_PATH}
              fill={START.accent}
              fillRule={T3_WORDMARK_FILL_RULE}
              transform="translate(0, 100) scale(1, -1)"
            />
          </G>
        </Svg>
      </View>
    </View>
  );
}
