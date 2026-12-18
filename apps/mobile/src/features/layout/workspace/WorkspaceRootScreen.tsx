import { WorkspaceNoTabs } from "./WorkspaceNoTabs";
import { AppText } from "../../../components/ui/AppText";
import { WORKSPACE_TAB_LABELS, useEnabledNavigationTabs } from "./navigation-tabs";
import { WorkspaceExtraTab } from "./WorkspaceExtraTab";
import { WorkspaceSettingsList } from "../../settings/SettingsRouteScreen";
import { WorkspaceSectionToolbar, useSectionHeaderCompose } from "./WorkspaceSectionToolbar";
import { Toolbar } from "../../../components/ui/Toolbar";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { use } from "react";
import { View, useWindowDimensions } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { ScopedVariables } from "uniwind";

import { CompactBrandTitle } from "../../../components/CompactBrandTitle";
import { HeaderItemsWidthContext } from "../../../native/header-items-width";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../../../native/v5-workspace-context";
import { isDuoDevice } from "../../../lib/device-type";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";
import {
  useDeviceType,
  useNativeColumnLayoutMetrics,
  useNativeLayoutMetrics,
} from "../../../native/native-layout-metrics";
import { SpaceConversationContext, SpaceListContext } from "../space-conversation";
import { HomeRouteScreen } from "../../home/HomeRouteScreen";
import { WorkspaceConnectionTitle } from "../../home/WorkspaceConnectionTitle";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { useAdaptiveWorkspaceLayout } from "../AdaptiveWorkspaceLayout";
import { IssuesScreen } from "../../issues/IssuesScreen";
import {
  WorkspaceTabsContext,
  WorkspaceTabsProvider,
  useWorkspaceTabControls,
  useWorkspaceTabs,
} from "./WorkspaceTabsContext";
import { WorkspaceToolbar } from "./WorkspaceToolbar";
import {
  WORKSPACE_DOCK,
  workspaceDockBottomClearance,
  workspaceUsesColumns,
} from "./workspace-tabs-state";
import { WorkspaceTabDock } from "./WorkspaceTabDock";
import {
  useCompactWorkspaceTabs,
  useSidebarWorkspaceTabs,
  useSystemWorkspaceTabBar,
} from "./useSystemWorkspaceTabBar";
import { openSettings } from "../../settings/settings-navigation";
import { holdLaunchSplashForHomeRows } from "../../home/home-launch-splash";

const TAB_TITLES = WORKSPACE_TAB_LABELS;
// The iOS splash shows art and fades out, so it waits until Home has drawn something to fade into.
const releaseLaunchSplash = holdLaunchSplashForHomeRows();

function WorkspaceRootTitle(props: {
  readonly columnWidth: number;
  readonly onOpenEnvironments: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { state, settingsOpen } = useWorkspaceTabs()!;
  const maxWidth = Math.max(0, props.columnWidth - (use(HeaderItemsWidthContext) ?? 160));
  const enabled = useEnabledNavigationTabs();
  const tabTitle = settingsOpen
    ? gt`Settings`
    : enabled.length
      ? m(TAB_TITLES[state.selectedTab])
      : gt({ context: "screen title when every navigation tab is hidden" })`Navigation`;
  return (
    <View style={{ width: maxWidth, minHeight: 32, justifyContent: "center" }}>
      <WorkspaceConnectionTitle
        brand={
          !settingsOpen && state.selectedTab === "issues" ? (
            <AppText className="font-t3-bold text-xl text-foreground" numberOfLines={1}>
              {tabTitle}
            </AppText>
          ) : (
            <CompactBrandTitle
              accessibilityLabel={gt`${{ product: "Wade" }}, ${{ title: tabTitle }}`}
              fit
            />
          )
        }
        maxWidth={maxWidth}
        onPress={props.onOpenEnvironments}
      />
    </View>
  );
}

function WorkspaceRootContent() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { width: windowWidth } = useWindowDimensions();
  const { layout, startNewTask } = useAdaptiveWorkspaceLayout();
  const primaryColumn = use(NativePrimaryColumnContext);
  const columnMetrics = useNativeColumnLayoutMetrics();
  const nativeMetrics = useNativeLayoutMetrics();
  const deviceType = useDeviceType();
  const systemTabBar = useSystemWorkspaceTabBar();
  const compactTabs = useCompactWorkspaceTabs();
  const enabled = useEnabledNavigationTabs();
  const sidebarTabs = useSidebarWorkspaceTabs();
  const sidebarPicker = sidebarTabs === "picker" || (deviceType === "pad" && layout.usesSplitView);
  const sidebarNavigation =
    primaryColumn !== null &&
    (layout.usesSplitView ||
      deviceType === "pad" ||
      (nativeMetrics !== null && nativeMetrics.verticalBarEdge !== "none"));
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardState((keyboard) => keyboard.height);
  const workspace = useWorkspaceTabs()!;
  const controls = useWorkspaceTabControls()!;
  const { state } = workspace;
  // Settings is a workspace tab too; its list takes the place of the selected tab's.
  const settingsOpen = workspace.settingsOpen;
  const conversation = use(SpaceConversationContext) !== null;
  const activity = use(NativeWorkspaceTabActivityContext);
  const labList = use(SpaceListContext)?.shown && activity?.active;
  const safeArea = columnMetrics?.safeArea ?? insets;
  const width =
    (columnMetrics?.width ?? windowWidth) - (labList ? safeArea.left + safeArea.right : 0);
  const { themeVariablesByAppearance } = useAppearancePreferences();
  const headerOnly = activity?.headerOnly === true;
  const renderHeaderTitle = () => {
    const title = (
      <WorkspaceRootTitle
        columnWidth={width}
        onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
      />
    );
    return labList && NATIVE_LIQUID_GLASS_SUPPORTED ? (
      <ScopedVariables variables={themeVariablesByAppearance.light}>{title}</ScopedVariables>
    ) : (
      title
    );
  };
  const tab = state.tabs[settingsOpen ? "settings" : state.selectedTab];
  const bottomClearance =
    layout.variant === "medium" && !workspaceUsesColumns(state.selectedTab)
      ? workspaceDockBottomClearance({ bottomInset: insets.bottom, keyboardHeight })
      : isDuoDevice(deviceType)
        ? // The column's safe area holds the Duo's search toolbar, but not the sidebar's own tab bar.
          Math.max(insets.bottom + (sidebarPicker ? 64 : 0), keyboardHeight) + 16
        : compactTabs || deviceType === "pad"
          ? workspaceDockBottomClearance({ bottomInset: insets.bottom, keyboardHeight })
          : Math.max(insets.bottom, keyboardHeight) +
            (systemTabBar || sidebarTabs || tab.searchMode !== "resting"
              ? sidebarPicker
                ? 80
                : 16
              : WORKSPACE_DOCK.height + WORKSPACE_DOCK.bottomGap + 16);
  const sectionCompose = useSectionHeaderCompose();
  const usageComposeButton =
    sectionCompose !== null ? (
      <Toolbar.Button
        identifier="workspace-compose"
        accessibilityLabel={sectionCompose.label}
        icon="square.and.pencil"
        onPress={sectionCompose.onPress}
        separateBackground
      />
    ) : undefined;
  const context = { ...controls, bottomClearance };

  return (
    <WorkspaceTabsContext value={context}>
      <View
        className={sidebarPicker ? "flex-1 bg-drawer" : "flex-1 bg-screen"}
        onLayout={releaseLaunchSplash}
      >
        <NativeStackScreenOptions
          optionsVersion={[
            settingsOpen,
            state.selectedTab,
            width,
            sidebarNavigation,
            enabled.length,
            conversation,
            labList,
          ]}
          options={{
            title: conversation
              ? ""
              : settingsOpen
                ? gt`Settings`
                : enabled.length
                  ? m(TAB_TITLES[state.selectedTab])
                  : gt({ context: "screen title when every navigation tab is hidden" })`Navigation`,
            headerShown: !conversation,
            // The lab WebView insets its rows and keeps one full-width canvas through the walk.
            nativeContentInsetHorizontally: !conversation && !labList,
            headerTransparent: NATIVE_LIQUID_GLASS_SUPPORTED,
            headerStyle: NATIVE_LIQUID_GLASS_SUPPORTED
              ? { backgroundColor: "transparent" }
              : undefined,
            contentStyle: undefined,
            ...(conversation ? { headerSearchBarOptions: undefined } : {}),
            ...(enabled.length === 0
              ? { headerSearchBarOptions: undefined, unstable_headerRightItems: () => [] }
              : {}),
            unstable_headerLeftItems: () => [],
            // Beside a detail column the tab bar names the tab and the detail header the page,
            // so the sidebar keeps the brand.
            headerTitle:
              !conversation &&
              (sidebarNavigation ||
                (!settingsOpen &&
                  (state.selectedTab === "threads" || workspaceUsesColumns(state.selectedTab))))
                ? renderHeaderTitle
                : undefined,
          }}
        />
        <SafeAreaInsetsContext value={compactTabs ? { ...insets, bottom: 0 } : insets}>
          {/* Usage draws its own header, and skips its body itself. */}
          {headerOnly && (settingsOpen || state.selectedTab !== "usage") ? null : settingsOpen ? (
            <WorkspaceSettingsList />
          ) : enabled.length === 0 ? (
            <WorkspaceNoTabs />
          ) : state.selectedTab === "threads" ? (
            <HomeRouteScreen />
          ) : state.selectedTab === "issues" ? (
            <IssuesScreen />
          ) : (
            <WorkspaceExtraTab
              tab={state.selectedTab}
              headerTrailing={state.selectedTab === "usage" ? usageComposeButton : undefined}
            />
          )}
        </SafeAreaInsetsContext>
        {deviceType !== "pad" && deviceType !== "phone" && sidebarPicker ? (
          <WorkspaceTabDock placement="column" />
        ) : null}
        {conversation || (enabled.length === 0 && !settingsOpen) ? null : settingsOpen ||
          state.selectedTab === "threads" ||
          workspaceUsesColumns(state.selectedTab) ? (
          <WorkspaceToolbar sidebar={sidebarNavigation} onNewTask={startNewTask} />
        ) : (
          <WorkspaceSectionToolbar showCompose={state.selectedTab !== "usage"} />
        )}
      </View>
    </WorkspaceTabsContext>
  );
}

export function WorkspaceRootScreen() {
  const workspace = useWorkspaceTabControls();
  return workspace ? (
    <WorkspaceRootContent />
  ) : (
    <WorkspaceTabsProvider>
      <WorkspaceRootContent />
    </WorkspaceTabsProvider>
  );
}
