import { Pressable, View } from "react-native";
import type { WorkspaceBarAction } from "../../native/v5-workspace-context";
import type { AppBarMenu, AppBarProps } from "./AppBar.types";
import { SymbolView } from "./AppSymbol";
import { AppText } from "./AppText";
import { GlassSurface } from "./GlassSurface";
import { Menu } from "./Menu";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "./menuActionItems";

export function PanelThreadBar({
  title,
  subtitle,
  subtitleAccent,
  titleMenu,
  more,
  compose,
}: Pick<AppBarProps, "title" | "subtitle" | "subtitleAccent" | "titleMenu"> & {
  readonly more: AppBarMenu | undefined;
  readonly compose: WorkspaceBarAction;
}) {
  const items = titleMenu?.items;
  const heading = (
    <View className="min-h-[44px] justify-center">
      <View className="flex-row items-center gap-2">
        <AppText numberOfLines={1} className="shrink font-t3-bold text-lg">
          {title}
        </AppText>
        {items?.length ? (
          <View className="size-[18px] items-center justify-center rounded-full bg-subtle-strong">
            <SymbolView
              name="chevron.down"
              weight="bold"
              size={10}
              tintColorClassName="accent-icon-subtle"
            />
          </View>
        ) : null}
      </View>
      {subtitle ? (
        <AppText
          numberOfLines={1}
          className={subtitleAccent ? "text-xs text-primary" : "text-xs text-foreground-muted"}
        >
          {subtitle}
        </AppText>
      ) : null}
    </View>
  );
  return (
    <View className="flex-row items-center gap-3 px-5 pb-2 pt-4">
      <View className="min-w-0 flex-1">
        {items?.length ? (
          <Menu
            accessible
            accessibilityRole="button"
            accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
            actions={menuActionsFromAppBarItems(items)}
            onPressAction={({ nativeEvent }) =>
              findAppBarMenuItem(items, nativeEvent.event)?.onPress()
            }
          >
            {heading}
          </Menu>
        ) : (
          heading
        )}
      </View>
      <GlassSurface
        chrome="none"
        tintColor={null}
        className="shrink-0 flex-row items-center rounded-full"
      >
        {more ? (
          <Menu
            accessible
            accessibilityRole="button"
            accessibilityLabel={more.title}
            actions={menuActionsFromAppBarItems(more.items)}
            onPressAction={({ nativeEvent }) =>
              findAppBarMenuItem(more.items, nativeEvent.event)?.onPress()
            }
          >
            <View className="h-[44px] w-[48px] items-center justify-center">
              <SymbolView
                name="ellipsis"
                weight="bold"
                size={20}
                tintColorClassName="accent-icon"
              />
            </View>
          </Menu>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={compose.label}
          onPress={compose.onPress}
          className="h-[44px] w-[48px] items-center justify-center active:opacity-60"
        >
          <SymbolView name="square.and.pencil" size={21} tintColorClassName="accent-icon" />
        </Pressable>
      </GlassSurface>
    </View>
  );
}
