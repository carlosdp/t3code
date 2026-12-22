import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { workPageColors } from "./work-page-colors";

const HEIGHT = 48;
const MARGIN = { top: 8, bottom: 12 };
export const WORK_RENDER_LINK_ROW_HEIGHT = MARGIN.top + HEIGHT + MARGIN.bottom;

/** Stands in for a page in the chat while the right page can show it. */
export function WorkRenderLink({
  render,
  onPress,
}: {
  readonly render: HtmlRenderReference;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { title } = render;
  const colors = workPageColors(useAppearancePreferences().themeAppearance === "dark");
  return (
    <View
      style={{
        height: WORK_RENDER_LINK_ROW_HEIGHT,
        paddingTop: MARGIN.top,
        alignItems: "flex-start",
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Show ${{ title }}`}
        onPress={onPress}
        style={({ pressed }) => ({
          height: HEIGHT,
          maxWidth: "100%",
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 16,
          borderRadius: 18,
          borderCurve: "continuous",
          backgroundColor: colors.page,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <AppText
          numberOfLines={1}
          maxFontSizeMultiplier={1.4}
          className="font-t3-bold"
          style={{ flexShrink: 1, fontSize: 15, color: colors.ink }}
        >
          {title}
        </AppText>
        <SymbolView name="chevron.right" size={12} weight="semibold" tintColor={colors.quiet} />
      </Pressable>
    </View>
  );
}
