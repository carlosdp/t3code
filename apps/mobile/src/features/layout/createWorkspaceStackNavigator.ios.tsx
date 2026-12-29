import { useGT } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  createNavigatorFactory,
  NavigationContext,
  NavigationRouteContext,
  StackActions,
  StackRouter,
  useNavigationBuilder,
  type NavigatorTypeBagBase,
  type ParamListBase,
  type StackActionHelpers,
  type StackNavigationState,
  type StackRouterOptions,
  type StaticConfig,
  type TypedNavigator,
} from "@react-navigation/native";
import {
  NativeStackView,
  type NativeStackNavigationEventMap,
  type NativeStackNavigationOptions,
  type NativeStackNavigatorProps,
  type NativeStackTypeBag,
} from "@react-navigation/native-stack";
import { Fragment, use, useRef, useState, type ComponentProps, type ReactNode } from "react";
import {
  currentWorkspaceSelections,
  workspaceSelectionCheck,
} from "./workspace/workspace-selection-store";
import { workspaceTabColumns, workspaceTabPage } from "./workspace/workspace-tab-navigation";
import { Platform, View, useWindowDimensions } from "react-native";
import { Stack } from "react-native-screens";
import { nativeSidebarColumnWidth } from "../../lib/layout";
import { WorkspaceTabsProvider, useWorkspaceTabs } from "./workspace/WorkspaceTabsContext";
import { WorkspaceNativeTabs } from "./workspace/WorkspaceNativeTabs.ios";
import { WorkspaceTabDock } from "./workspace/WorkspaceTabDock";
import {
  resolveWorkspaceTabOrder,
  workspaceTabOf,
  workspaceUsesColumns,
} from "./workspace/workspace-tabs-state";
import { resolveSelectedNavigationTab } from "./workspace/navigation-tab-order";
import { mobilePreferencesAtom } from "../../state/preferences";
import { useDeadlinePassed } from "../../lib/clock";
import { useWorkspaceCompose } from "./workspace/useWorkspaceCompose";
import { selectedIssueKeyOf } from "../issues/issueParams";
import { isSettingsRoute, settingsOpenIn } from "../settings/settings-navigation";
import { setNativelyPoppingWorkspaceRoute } from "./workspace/workspace-detail-selection";
import { threadSelectionDeferral } from "./deferred-navigation";
import {
  useDeviceType,
  useNativeLayoutMetrics,
  useNativeLayoutMetricsDeadline,
} from "../../native/native-layout-metrics";

import { useAdaptiveWorkspaceLayout, useWorkspacePaneState } from "./AdaptiveWorkspaceLayout";
import { DisplaceWorkspaceDrawer } from "./DisplaceWorkspaceDrawer.ios";
import { WorkspacePaneDivider } from "./workspace-pane-divider";
import { HoldToHire } from "../hire/HoldToHire";
import { SpaceConversation } from "./SpaceConversation.ios";
import { SpaceListContext } from "./space-conversation";
import { WorkspaceEmptyDetail } from "./WorkspaceEmptyDetail";
import { NativeColumnContent as ColumnContent } from "../../native/NativeColumnContent.ios";
import { modalEnvelopeOptions, V5CardStackView } from "../../native/createV5StackNavigator.ios";
import {
  useNativeWorkspaceColumnsReady,
  useNativeWorkspaceColumnsSupported,
} from "../../native/NativeWorkspaceColumns";
import { V5StackHeader } from "../../native/V5StackHeader.ios";
import { InspectorPanes } from "./inspector-host";
import { PaneContext } from "../../components/ui/Pane";
import { useWorkspaceSidebarHeaderItem } from "./useWorkspaceSidebarHeaderItem";
import type { AppNativeStackNavigationOptions } from "../../native/StackHeader";
import {
  detailScreenKey,
  nativeWorkspacePopAction,
  nextDetailScreenKeys,
  projectWorkspaceStack,
  isConversationRoute,
  projectThreadConversation,
  partitionStackPresentations,
  reconcileStackScreens,
  isPresentedRoute,
} from "../../native/workspace-stack-projection";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceInspectorContext,
  NativeWorkspaceModeContext,
  NativeWorkspaceTabActivityContext,
  WorkspaceSlotOptionsContext,
  slotScreenOptions,
} from "../../native/v5-workspace-context";

type ViewProps = ComponentProps<typeof NativeStackView>;
type Descriptor = ViewProps["descriptors"][string];
type Route = ViewProps["state"]["routes"][number];

const isPullRequestRoute = (route: Route) =>
  route.name === "PullRequest" ||
  route.name === "PullRequestFile" ||
  route.name === "PullRequestFiles";

const isIssueRoute = (route: Route) => route.name.startsWith("Issue");

function ColumnScreen(props: {
  readonly descriptor: Descriptor;
  readonly screenKey?: string;
  readonly primary?: boolean;
  readonly sidebarVisible?: boolean;
  readonly attached?: boolean;
  readonly animatesPush?: boolean;
  readonly selectedThreadKey?: string | null;
  readonly selectedPullRequestKey?: string | null;
  readonly selectedIssueKey?: string | null;
  readonly onDismiss: (routeKey: string, native: boolean) => void;
  readonly navigation: ViewProps["navigation"];
  readonly footer?: ReactNode;
}) {
  const { descriptor } = props;
  const { layout } = useAdaptiveWorkspaceLayout();
  // A collapsed split shows the primary column as the page itself, not as a sidebar.
  const sidebar = props.primary === true && layout.usesSplitView;
  // Options a screen set inside this workspace tab slot, over its route's.
  const options = slotScreenOptions(
    use(WorkspaceSlotOptionsContext),
    descriptor.route.key,
    descriptor.options,
  );
  const [presented, setPresented] = useState(false);
  const primaryColumn = props.primary
    ? {
        presented: props.sidebarVisible ?? presented,
        selectedThreadKey: props.selectedThreadKey ?? null,
        selectedPullRequestKey: props.selectedPullRequestKey ?? null,
        selectedIssueKey: props.selectedIssueKey ?? null,
      }
    : null;
  const key = descriptor.route.key;
  return (
    <Stack.Screen
      screenKey={props.screenKey ?? key}
      activityMode={props.attached === false ? "detached" : "attached"}
      animatesPush={props.animatesPush}
      onDismiss={() => props.onDismiss(key, false)}
      onNativeDismiss={() => props.onDismiss(key, true)}
      onWillAppear={() => {
        props.navigation.emit({ type: "transitionStart", target: key, data: { closing: false } });
      }}
      onDidAppear={() => {
        setPresented(true);
        props.navigation.emit({ type: "transitionEnd", target: key, data: { closing: false } });
      }}
      onWillDisappear={() => {
        setPresented(false);
        props.navigation.emit({ type: "transitionStart", target: key, data: { closing: true } });
      }}
      onDidDisappear={() => {
        props.navigation.emit({ type: "transitionEnd", target: key, data: { closing: true } });
      }}
    >
      <PaneContext value={sidebar ? "sidebar" : "content"}>
        <NavigationContext value={descriptor.navigation}>
          <NavigationRouteContext value={descriptor.route}>
            <V5StackHeader
              options={options}
              canGoBack={!props.primary}
              column={props.primary ? "primary" : "detail"}
            />
            <ColumnContent
              primary={sidebar}
              column={props.primary ? "primary" : undefined}
              insetHorizontally={
                (options as AppNativeStackNavigationOptions).nativeContentInsetHorizontally
              }
            >
              <NativePrimaryColumnContext value={primaryColumn}>
                {/* The Settings slot swaps pages here; its column keeps its measured insets. */}
                <Fragment key={key}>{descriptor.render()}</Fragment>
              </NativePrimaryColumnContext>
            </ColumnContent>
            {props.footer}
          </NavigationRouteContext>
        </NavigationContext>
      </PaneContext>
    </Stack.Screen>
  );
}

function EmptyDetailHeader() {
  const sidebarItem = useWorkspaceSidebarHeaderItem();
  return (
    <V5StackHeader
      options={{
        headerShown: true,
        title: "",
        unstable_headerLeftItems: () => (sidebarItem ? [sidebarItem] : []),
      }}
      canGoBack={false}
      column="detail"
    />
  );
}

function WorkspaceColumns(
  props: ViewProps & { readonly primary: Route; readonly detail: Route[] },
) {
  const gt = useGT();
  const {
    layout,
    setPrimarySidebarVisible,
    toggleAuxiliaryPane,
    startNewTask,
    nativeInspectorWidth,
    setNativeInspectorWidth,
  } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const deviceType = useDeviceType();
  const nativeMetrics = useNativeLayoutMetrics();
  const windowDimensions = useWindowDimensions();
  const viewportWidth = nativeMetrics?.width ?? windowDimensions.width;
  const safeAreaLeft = nativeMetrics?.safeArea.left ?? 0;
  // UIKit can reserve a blank column if a rotation hides the inspector but still gives it a width.
  const inspectorWidth = panes.supportsAuxiliaryPane ? nativeInspectorWidth : 0;
  const resizeStartWidth = useRef(inspectorWidth);
  const settingsDetailIn = (detail: readonly Route[]) =>
    layout.usesSplitView && detail[0] && isSettingsRoute(detail[0].name) ? detail[0] : undefined;
  // Split screens must remain mounted while UIKit animates a detached route away.
  const [screens, setScreens] = useState({
    routes: props.detail,
    descriptors: props.descriptors,
    observedRoutes: props.detail,
    observedDescriptors: props.descriptors,
    completed: new Set<string>(),
    screenKeys: nextDetailScreenKeys(
      { slot: undefined, byRoute: {} },
      new Set(),
      props.detail,
      settingsDetailIn(props.detail)?.key,
    ),
  });
  const settingsSlot = settingsDetailIn(props.detail);
  if (
    screens.observedRoutes !== props.detail ||
    screens.observedDescriptors !== props.descriptors ||
    screens.screenKeys.slot !== settingsSlot?.key
  ) {
    const active = new Set(props.detail.map((route) => route.key));
    const routes = reconcileStackScreens(screens.routes, props.detail, screens.completed).filter(
      // The slot's native screen stays; the pages it showed, and any above them, just go.
      (route) => !settingsSlot || active.has(route.key) || !isSettingsRoute(route.name),
    );
    const retained = new Set(routes.map((route) => route.key));
    setScreens({
      routes,
      descriptors: Object.fromEntries(
        Object.entries({ ...screens.descriptors, ...props.descriptors }).filter(([key]) =>
          retained.has(key),
        ),
      ),
      observedRoutes: props.detail,
      observedDescriptors: props.descriptors,
      completed: new Set([...screens.completed].filter((key) => active.has(key))),
      screenKeys: nextDetailScreenKeys(
        screens.screenKeys,
        new Set(screens.routes.map((route) => route.key)),
        routes,
        settingsSlot?.key,
      ),
    });
  }

  const workspaceTabs = useWorkspaceTabs();
  const selectedTab = workspaceTabs?.state.selectedTab;
  const settingsOpen = workspaceTabs?.settingsOpen ?? false;
  const openNewTask = startNewTask;
  // The cover detail rail needs room for thread tools above the fixed tabs.
  const compose = useWorkspaceCompose();
  // Animating a detail change during prewarm can leave the columns at their pre-rotation size.
  // The page a tab opens with should also appear in place on first selection.
  const tabActivity = use(NativeWorkspaceTabActivityContext);
  const headerOnly = tabActivity?.headerOnly === true;
  const [shownPages, setShownPages] = useState({ headerOnly, keys: new Set<string>() });
  if (shownPages.headerOnly !== headerOnly)
    setShownPages({
      headerOnly,
      keys: headerOnly ? new Set() : new Set(props.detail.map((route) => route.key)),
    });
  const inspector = use(NativeWorkspaceInspectorContext);
  const activeDetailKey = props.detail.at(-1)?.key;
  // Every retained tab has its own split, and a column opened in a hidden one can stay open. The
  // page that registers an inspector is on top, and its tab keeps it until another page registers:
  // that happens after a push or pop commits, and letting go in between would close the column.
  const tabActive = tabActivity?.active === true;
  const [owned, setOwned] = useState<{ tabActive: boolean; routeKey: string | undefined }>({
    tabActive,
    routeKey: undefined,
  });
  let ownedRouteKey = owned.routeKey;
  if (activeDetailKey !== undefined && activeDetailKey === inspector.routeKey)
    ownedRouteKey = activeDetailKey;
  // A tab reopens on its own page, which may not be the one it owned.
  else if (tabActive && !owned.tabActive) ownedRouteKey = undefined;
  if (owned.tabActive !== tabActive || owned.routeKey !== ownedRouteKey)
    setOwned({ tabActive, routeKey: ownedRouteKey });
  const showInspector =
    tabActive &&
    inspector.visible &&
    ownedRouteKey !== undefined &&
    ownedRouteKey === inspector.routeKey;
  const hideInspector = () => {
    if (showInspector) toggleAuxiliaryPane();
  };
  const pullRequestParams = props.detail.findLast(isPullRequestRoute)?.params;
  const selectedPullRequestKey =
    pullRequestParams &&
    "environmentId" in pullRequestParams &&
    "host" in pullRequestParams &&
    "repository" in pullRequestParams &&
    "number" in pullRequestParams &&
    typeof pullRequestParams.environmentId === "string" &&
    typeof pullRequestParams.host === "string" &&
    typeof pullRequestParams.repository === "string" &&
    typeof pullRequestParams.number === "number"
      ? `${pullRequestParams.environmentId}:${pullRequestParams.host}:${pullRequestParams.repository}:${pullRequestParams.number}`
      : null;
  const selectedIssueKey = selectedIssueKeyOf(props.detail.findLast(isIssueRoute)?.params);
  const selectedThreadKey = projectThreadConversation(props.detail)?.key ?? null;
  const handleNativeDismiss = (key: string, native: boolean) => {
    setScreens((current) => ({
      ...current,
      routes: current.routes.filter((route) => route.key !== key),
      completed: new Set([...current.completed, key]),
    }));
    if (native) {
      const state = props.navigation.getState();
      const action = nativeWorkspacePopAction(state, key);
      if (action) props.navigation.dispatch(action);
    }
  };

  const primary = props.descriptors[props.primary.key];
  if (!primary) return null;
  const primaryColumnWidth = nativeSidebarColumnWidth(layout);
  return (
    <DisplaceWorkspaceDrawer
      testID="adaptive-workspace-layout"
      open={panes.primarySidebarVisible}
      onOpenChange={setPrimarySidebarVisible}
      sidebarWidth={primaryColumnWidth}
      viewportWidth={viewportWidth}
      safeAreaLeft={safeAreaLeft}
      canSwipeOpen={props.detail.length <= 1}
      sidebar={
        <Stack.Host>
          <ColumnScreen
            descriptor={primary}
            primary
            sidebarVisible={panes.primarySidebarVisible}
            footer={deviceType === "pad" ? <WorkspaceTabDock placement="column" /> : undefined}
            selectedThreadKey={selectedThreadKey}
            selectedPullRequestKey={selectedPullRequestKey}
            selectedIssueKey={selectedIssueKey}
            onDismiss={handleNativeDismiss}
            navigation={props.navigation}
          />
        </Stack.Host>
      }
      content={
        <>
          <View className="flex-1">
            <Stack.Host>
              <Stack.Screen
                screenKey="workspace-empty"
                activityMode={layout.usesSplitView && !activeDetailKey ? "attached" : "detached"}
              >
                <PaneContext value="content">
                  <EmptyDetailHeader />
                </PaneContext>
                <ColumnContent column="empty-detail">
                  <WorkspaceEmptyDetail
                    tab={settingsOpen ? "settings" : selectedTab}
                    onStartNewTask={
                      // The Duo's sidebar carries compose; iPad also offers the empty-state action.
                      deviceType === "duo-unfolded" && compose ? undefined : openNewTask
                    }
                  />
                </ColumnContent>
              </Stack.Screen>
              {screens.routes.map((route) => {
                const descriptor = props.descriptors[route.key] ?? screens.descriptors[route.key];
                const screenKey = detailScreenKey(screens.screenKeys, route.key);
                return descriptor ? (
                  <ColumnScreen
                    key={screenKey}
                    screenKey={screenKey}
                    descriptor={descriptor}
                    attached={props.detail.some((current) => current.key === route.key)}
                    animatesPush={!headerOnly && !shownPages.keys.has(route.key)}
                    onDismiss={handleNativeDismiss}
                    navigation={props.navigation}
                  />
                ) : null;
              })}
            </Stack.Host>
          </View>
          {showInspector && inspector.content ? (
            <>
              <WorkspacePaneDivider
                accessibilityLabel={gt`Resize inspector`}
                currentWidth={inspectorWidth}
                resizeDirection={-1}
                onResizeStart={() => {
                  resizeStartWidth.current = inspectorWidth;
                }}
                onResizeBy={(delta) => setNativeInspectorWidth(resizeStartWidth.current + delta)}
              />
              <View style={{ width: inspectorWidth }} className="shrink-0 overflow-hidden">
                <InspectorPanes content={inspector.content} onClose={hideInspector} />
              </View>
            </>
          ) : null}
        </>
      }
    />
  );
}

/**
 * Native Back takes a card off UIKit's stack when the pop starts. A selection that mounts before
 * the pop ends makes react-native-screens drop Home in that card's place, leaving the selection
 * with no Back, so opening a thread or a Settings page waits until UIKit finishes or cancels the
 * pop.
 */
function followNativeCardPop(key: string | null) {
  setNativelyPoppingWorkspaceRoute(key);
  threadSelectionDeferral.hold(key !== null);
}

function WorkspaceStackView(props: ViewProps & { readonly nativeColumns: boolean }) {
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const workspace = useWorkspaceTabs()!;
  // Native dismiss commits the route pop after the transition. Restore the dock
  // when the primary screen starts appearing, including interactive back gestures.
  const [primaryVisible, setPrimaryVisible] = useState(false);
  const [labsShown, setLabsShown] = useState(false);
  const metrics = useNativeLayoutMetrics();
  const projection = projectWorkspaceStack(props.state, (route) => {
    return isPresentedRoute(props.descriptors[route.key]?.options);
  });
  // The root's willDisappear reaches JS frames into the push, so hide the dock in the commit that
  // pushes; the native events still own every later change, including back gestures.
  const topDetailKey = projection.detail.at(-1)?.key;
  const [pushedDetailKey, setPushedDetailKey] = useState(topDetailKey);
  if (pushedDetailKey !== topDetailKey) {
    setPushedDetailKey(topDetailKey);
    if (topDetailKey !== undefined && primaryVisible) setPrimaryVisible(false);
  }
  // Detail-only histories must stay single-stack: placeholder descriptors cannot own sidebar actions or setOptions.
  const primaryRoute = projection.primary;
  if (!primaryRoute) return renderPresentations(props, props.state.routes);
  const primaryDescriptor = props.descriptors[primaryRoute.key]!;
  const descriptors = props.descriptors;
  const baseRoute = { key: `${props.state.key}:workspace`, name: "Workspace" };
  const visibleRoute = projection.detail.at(-1) ?? primaryRoute;
  const workspacePage = !workspaceUsesColumns(workspace.state.selectedTab, workspace.settingsOpen);
  const conversation = projectThreadConversation(projection.detail);
  const labList = labsShown && !workspace.settingsOpen && workspace.state.selectedTab === "threads";
  const endChatsSearch = (conversationShown: boolean) => {
    if (conversationShown && workspace.state.tabs.threads.searchMode !== "resting")
      workspace.cancelSearch("threads");
  };
  const baseDescriptor: Descriptor = {
    ...primaryDescriptor,
    navigation: props.descriptors[visibleRoute.key]!.navigation,
    // Identify the real visible route under the stable envelope key, or useIsFocused closes media viewers.
    route: visibleRoute,
    // iOS takes the status bar style from this envelope screen, not from the screens inside the tabs.
    options: {
      headerShown: false,
      statusBarStyle: primaryDescriptor.options.statusBarStyle,
    },
    render: () => (
      <WorkspaceNativeTabs
        tabsInSidebarColumn={
          props.nativeColumns && layout.usesSplitView && !workspacePage && deviceType === "pad"
        }
        hidden={
          projection.detail.length > 0 &&
          (conversation !== null ||
            (!primaryVisible && (!layout.usesSplitView || workspacePage))) &&
          (metrics?.verticalBarEdge ?? "none") === "none"
        }
      >
        {(slotWorkspace, headerOnly) => {
          // A tab not shown yet renders the page opening it shows, under the key it opens with,
          // so that page is already on screen in the tab when it's selected.
          const tab = slotWorkspace.settingsOpen ? "settings" : slotWorkspace.state.selectedTab;
          const page = headerOnly
            ? (workspaceTabPage(props.state, tab, currentWorkspaceSelections(), {
                columns: workspaceTabColumns(Platform.OS, tab, layout.usesSplitView),
                check: workspaceSelectionCheck,
              }) as Route | undefined)
            : undefined;
          const detail = headerOnly ? (page ? [page] : []) : projection.detail;
          const slotDescriptors =
            page && !descriptors[page.key]
              ? { ...descriptors, [page.key]: props.describe(page, true) }
              : descriptors;
          const cards = renderCards(
            props,
            detail,
            headerOnly ? null : conversation,
            tab === "threads" && !headerOnly,
            (detail) => {
              if (
                props.nativeColumns &&
                layout.usesSplitView &&
                workspaceUsesColumns(slotWorkspace.state.selectedTab, slotWorkspace.settingsOpen)
              ) {
                return (
                  <WorkspaceColumns
                    {...props}
                    descriptors={slotDescriptors}
                    primary={primaryRoute}
                    detail={detail}
                  />
                );
              }
              return cardStack(
                { ...props, descriptors: slotDescriptors },
                [primaryRoute, ...detail],
                setPrimaryVisible,
              );
            },
            endChatsSearch,
          );
          return tab === "threads" ? (
            <SpaceListContext value={{ shown: labList, setShown: setLabsShown }}>
              {cards}
            </SpaceListContext>
          ) : (
            cards
          );
        }}
      </WorkspaceNativeTabs>
    ),
  };
  return renderPresentations(props, projection.overlays, {
    route: baseRoute,
    descriptor: baseDescriptor,
  });
}

function cardStack(
  props: ViewProps,
  routes: Route[],
  onRootVisibilityChange?: (visible: boolean) => void,
) {
  if (routes.length === 0) return null;
  return (
    <V5CardStackView
      {...props}
      {...(onRootVisibilityChange && { onRootVisibilityChange })}
      onNativePopChange={followNativeCardPop}
      state={{ ...props.state, routes, index: routes.length - 1, preloadedRoutes: [] }}
    />
  );
}

function renderCards(
  props: ViewProps,
  detail: Route[],
  agent: ReturnType<typeof projectThreadConversation>,
  chats: boolean,
  renderBackground: (routes: Route[]) => ReactNode,
  onConversationVisibilityChange?: (visible: boolean) => void,
) {
  const background = renderBackground(agent ? detail.slice(0, agent.start) : detail);
  if (!agent && !chats) return background;
  const top = props.state.routes[props.state.index];
  const panel = agent ? detail.slice(agent.start) : [];
  const screen = panel[0] && props.descriptors[panel[0].key];
  const cards = (
    <SpaceConversation
      agent={agent}
      fromChats={chats && agent?.start === 0}
      visible={!!top && isConversationRoute(top.name) && top.key === panel.at(-1)?.key}
      onBack={() => {
        if (props.navigation.canGoBack()) props.navigation.goBack();
        else props.navigation.dispatch(StackActions.replace("Home"));
      }}
      thread={cardStack(props, panel, onConversationVisibilityChange)}
      withScreen={(content) =>
        screen ? (
          <NavigationContext value={screen.navigation}>
            <NavigationRouteContext value={screen.route}>{content}</NavigationRouteContext>
          </NavigationContext>
        ) : null
      }
    >
      {background}
    </SpaceConversation>
  );
  return chats ? <HoldToHire shown={!agent}>{cards}</HoldToHire> : cards;
}

function renderPresentations(
  props: ViewProps,
  presented: Route[],
  base?: { route: Route; descriptor: Descriptor },
) {
  const overlays = partitionStackPresentations(presented, (route) => {
    return isPresentedRoute(props.descriptors[route.key]?.options);
  });
  const routes = overlays.map((group) => group[0]!);
  if (base) routes.unshift(base.route);
  return (
    <NativeStackView
      presentationEnvelope
      {...props}
      state={{ ...props.state, routes, index: routes.length - 1, preloadedRoutes: [] }}
      descriptors={{
        ...Object.fromEntries(
          overlays.map((group) => {
            const route = group[0]!;
            const descriptor = props.descriptors[route.key]!;
            const visibleRoute = group.at(-1)!;
            return [
              route.key,
              {
                ...descriptor,
                navigation: props.descriptors[visibleRoute.key]!.navigation,
                route: visibleRoute,
                options: modalEnvelopeOptions(descriptor.options),
                // Before iOS 26 the JS columns wrap this whole navigator in the content pane.
                render: () => (
                  <PaneContext value={null}>
                    {renderCards(props, group, projectThreadConversation(group), false, (routes) =>
                      cardStack(props, routes),
                    )}
                  </PaneContext>
                ),
              },
            ];
          }),
        ),
        ...(base ? { [base.route.key]: base.descriptor } : {}),
      }}
    />
  );
}

function WorkspaceStackNavigator({
  id,
  initialRouteName,
  UNSTABLE_routeNamesChangeBehavior,
  children,
  layout,
  screenListeners,
  screenOptions,
  screenLayout,
  UNSTABLE_router,
  ...rest
}: NativeStackNavigatorProps) {
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const nativeWorkspaceColumnsReady = useNativeWorkspaceColumnsReady();
  const startupTab = useAtomValue(mobilePreferencesAtom, (preferences) => {
    if (AsyncResult.isInitial(preferences)) return null;
    if (!AsyncResult.isSuccess(preferences)) return "threads";
    const saved = preferences.value;
    return (
      resolveSelectedNavigationTab(
        resolveWorkspaceTabOrder(saved.navigationTabOrder),
        saved.hiddenNavigationTabs,
        saved.startupTab ?? "threads",
      ) ?? "threads"
    );
  });
  const deadline = useNativeLayoutMetricsDeadline();
  const timedOut = useDeadlinePassed(startupTab === null ? deadline : null);
  const { state, describe, descriptors, navigation, NavigationContent } = useNavigationBuilder<
    StackNavigationState<ParamListBase>,
    StackRouterOptions,
    StackActionHelpers<ParamListBase>,
    NativeStackNavigationOptions,
    NativeStackNavigationEventMap
  >(StackRouter, {
    id,
    initialRouteName,
    UNSTABLE_routeNamesChangeBehavior,
    children,
    layout,
    screenListeners,
    screenOptions,
    screenLayout,
    UNSTABLE_router,
  });
  const destination = state.routes.find((route) => route.name !== "Home");
  // Pick the first native slot before mounting it, within the existing launch deadline.
  if (!nativeWorkspaceColumnsReady || (!destination && !startupTab && !timedOut)) return null;
  const settingsOpen = settingsOpenIn(
    state.routes.slice(0, state.index + 1).filter((route) => {
      return !isPresentedRoute(descriptors[route.key]?.options);
    }),
  );
  return (
    <NativeWorkspaceModeContext value={usesNativeWorkspaceColumns}>
      <WorkspaceTabsProvider
        settingsOpen={settingsOpen}
        initialTab={destination ? workspaceTabOf(destination.name) : (startupTab ?? "threads")}
      >
        <NavigationContent>
          <WorkspaceStackView
            nativeColumns={usesNativeWorkspaceColumns}
            {...rest}
            state={state}
            describe={describe}
            descriptors={descriptors}
            navigation={navigation}
          />
        </NavigationContent>
      </WorkspaceTabsProvider>
    </NativeWorkspaceModeContext>
  );
}

type WorkspaceTypeBag<
  ParamList extends ParamListBase,
  NavigatorID extends string | undefined,
> = Omit<NativeStackTypeBag<ParamList, NavigatorID>, "Navigator"> & {
  Navigator: typeof WorkspaceStackNavigator;
};

export function createWorkspaceStackNavigator<
  const ParamList extends ParamListBase,
  const NavigatorID extends string | undefined = string | undefined,
  const TypeBag extends NavigatorTypeBagBase = WorkspaceTypeBag<ParamList, NavigatorID>,
  const Config extends StaticConfig<TypeBag> = StaticConfig<TypeBag>,
>(config?: Config): TypedNavigator<TypeBag, Config> {
  return createNavigatorFactory(WorkspaceStackNavigator)(config);
}
