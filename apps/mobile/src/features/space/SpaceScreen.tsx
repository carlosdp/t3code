import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import spaceScript from "@t3tools/mobile-space-stream";
import { leadAvatar } from "@t3tools/shared/leadAvatar";
import { useGT } from "gt-react-native";
import { use, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { StatusBar, StyleSheet, View } from "react-native";
import Animated, { FadeIn, FadeInDown, FadeOut, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { environmentThreadDetails } from "../../state/threads";
import { useNativeLayoutMetrics } from "../../native/native-layout-metrics";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { ThreadUndoNotice } from "../home/ThreadUndoNotice";
import { useThreadUndoNotice } from "../home/thread-undo-notice";
import { SpaceConversationContext, SpaceHireContext } from "../layout/space-conversation";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { recentConversation } from "./conversation";
import { deskRail } from "./desk-layout";
import { deskLine, deskVisitors } from "./front-desk";
import { DeskPill, DeskPrefetch, FrontDesk, useDeskEnvironments } from "./FrontDesk";
import {
  parseSpaceEvent,
  spaceDocument,
  type SpaceFocusLayout,
  type SpaceSnapshot,
} from "./space-document";
import { SpaceMenu } from "./SpaceMenu";
import { sectionSpaceGroups, spaceSpeaker } from "./space-threads";
import { useSpaceSummaries } from "./useSpaceSummaries";
import { useSpaceThreads, type SpaceGroup, type SpaceMember } from "./useSpaceThreads";

type Renderer = { status: "loading" | "ready" | "error"; attempt: number };
const initialRenderer: Renderer = { status: "loading", attempt: 0 };

function recoverRenderer(renderer: Renderer): Renderer {
  if (renderer.status === "loading" && renderer.attempt > 0) {
    return { ...renderer, status: "error" };
  }
  return { status: "loading", attempt: renderer.attempt + 1 };
}

type Selection = { lead: SpaceMember; tint: number; anchor: { x: number; y: number } };

function sceneContent(
  groups: readonly SpaceGroup[],
  copy: Readonly<Record<"untitled" | "approval" | "input", string>>,
) {
  const conversations: SpaceSnapshot["conversations"][number][] = [];
  const rooms = sectionSpaceGroups(groups).map((group) => {
    const { key, title, lead, members, projectTitle, environmentLabel, timeLabel } = group;
    const speaker = spaceSpeaker(group);
    const agents = [lead, ...members].map(({ key, thread, state, tone, activity }) => {
      const event = recentConversation(thread);
      if (event) conversations.push(event);
      return {
        key,
        title: thread.title.trim() || copy.untitled,
        state,
        tone,
        ...(activity ? { activity } : {}),
      };
    });
    return {
      key,
      projectKey: scopedProjectKey(lead.thread.environmentId, lead.thread.projectId),
      projectTitle,
      environmentLabel,
      timeLabel,
      title: title.trim() || copy.untitled,
      avatar: leadAvatar(lead.thread.id),
      section: speaker.state,
      tone: speaker.tone,
      stateLabel:
        speaker.status === "approval" || speaker.status === "input"
          ? copy[speaker.status]
          : (speaker.activity ?? ""),
      agents,
    };
  });
  return { rooms, conversations };
}

function findMember(groups: readonly SpaceGroup[], key: string) {
  for (const group of groups) {
    if (group.key === key) return group.lead;
    const member = group.members.find((m) => m.key === key);
    if (member) return member;
  }
  return null;
}

const appear = FadeInDown.duration(190).reduceMotion(ReduceMotion.System);
// In portrait the filters occupy the scientist's lane until the camera pulls back.
const restoreFilters = FadeIn.delay(495).duration(165).reduceMotion(ReduceMotion.System);
const showFilters = FadeIn.duration(240).reduceMotion(ReduceMotion.System);
const hideFilters = FadeOut.duration(140).reduceMotion(ReduceMotion.System);

function ActivityCallout({
  speaker,
  summary,
  layout,
  sideWidth,
  before,
}: {
  readonly speaker: SpaceMember;
  readonly summary: string | undefined;
  readonly layout: SpaceFocusLayout;
  readonly sideWidth: number;
  readonly before: boolean;
}) {
  const dark = useAppearancePreferences().themeAppearance === "dark";
  const paper = { backgroundColor: dark ? "#513c2e" : "#fffdf5" };
  const pending = useAtomValue(
    environmentThreadDetails.pendingRequestsAtom(
      scopeThreadRef(speaker.thread.environmentId, speaker.thread.id),
    ),
  );
  const attention = speaker.state === "attention";
  const question = attention ? pending?.userInputs[0]?.questions[0]?.question.trim() : undefined;
  const beside = sideWidth > 0;
  const caption = summary ?? (question && question.length <= 96 ? question : speaker.activity);
  return (
    <Animated.View
      pointerEvents="none"
      entering={appear}
      style={{
        position: "absolute",
        left: layout.x + (before ? -sideWidth : beside ? layout.width : 8),
        top: layout.y,
        height: beside ? layout.height : layout.height * 0.76 - layout.width * 0.82,
        width: beside ? sideWidth : layout.width - 16,
        alignItems: before ? "flex-end" : "center",
        justifyContent: beside ? "center" : "flex-end",
      }}
    >
      <View style={[styles.callout, paper]}>
        <View style={[styles.badge, paper]}>
          <SymbolView
            name={
              attention
                ? "exclamationmark.circle.fill"
                : speaker.state === "done" || speaker.state === "idle"
                  ? "checkmark.circle.fill"
                  : "ellipsis.circle"
            }
            size={22}
            tintColor={attention ? (dark ? "#ffc070" : "#c97100") : dark ? "#70e4c8" : "#098571"}
          />
        </View>
        <AppText
          style={[styles.caption, dark && { color: "#fff2de" }]}
          numberOfLines={beside ? Math.max(1, Math.floor((layout.height - 26) / 17)) : 8}
        >
          {caption}
        </AppText>
        {beside ? (
          <View style={[styles.sideTipLane, before ? { right: -5 } : { left: -5 }]}>
            <View style={[styles.sideTip, paper]} />
          </View>
        ) : null}
      </View>
      {!beside ? <View style={[styles.tip, paper]} /> : null}
    </Animated.View>
  );
}

export function SpaceScreen({
  shown: showList,
  header,
  onFailure,
}: {
  readonly shown: boolean;
  readonly header: ReactNode;
  readonly onFailure?: () => void;
}) {
  const [headerHeight, setHeaderHeight] = useState(0);
  const measuredTop = useContentTopInset();
  const { left, right } = useSafeAreaInsets();
  const dark = useAppearancePreferences().themeAppearance === "dark";
  const navigation = useNavigation();
  const gt = useGT();
  const web = useRef<WebView<object>>(null);
  const [renderer, setRenderer] = useState(initialRenderer);
  const { status, attempt } = renderer;
  const [laidOut, setLaidOut] = useState(false);
  const [menu, setMenu] = useState<Selection | null>(null);
  const { groups, icons } = useSpaceThreads();
  const focused = useIsFocused();
  const foreground = useAppActive();
  const hire = use(SpaceHireContext);
  const conversation = use(SpaceConversationContext) ?? hire;
  const top = header ? measuredTop : 0;
  const shown = showList || conversation !== null;
  if (conversation && menu) setMenu(null);
  const [desk, setDesk] = useState<"open" | "closed" | null>(null);
  const [deskArrival, setDeskArrival] = useState<{ readonly key: string } | null>(null);
  const deskOpen = desk === "open" && shown && !conversation;
  if (desk === "open" && !deskOpen) setDesk(null);
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const active = shown && (focused || conversation?.visible === true) && foreground && tabActive;
  const speaker = conversation && findMember(groups, conversation.key);
  const starting = status === "loading" && active && laidOut;
  const backdrop =
    conversation && status !== "ready"
      ? dark
        ? "#302118"
        : "#fae6b9"
      : dark
        ? "#10141d"
        : "#f2f5f9";
  const notice = useThreadUndoNotice();
  const [clearance, setClearance] = useState(0);
  const bottomClearance = useWorkspaceTabControls()?.bottomClearance ?? 0;
  const copy = {
    untitled: gt`Untitled thread`,
    approval: gt`Needs approval`,
    input: gt`Needs an answer`,
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A failed WebView must leave the native list and its thread actions reachable.
  useEffect(() => {
    if (status === "error") onFailure?.();
  }, [status, onFailure]);
  const presenting = active && !menu && status === "ready";
  const [arrived, setArrived] = useState<string | null>(null);
  const [visible, setVisible] = useState<readonly string[]>([]);
  const deskEnvironments = useDeskEnvironments();
  const visitors = header ? deskLine(deskVisitors(groups), deskEnvironments) : [];
  const deskBottom = deskRail(useNativeLayoutMetrics()) ? 22 : bottomClearance + 8;
  const summaries = useSpaceSummaries(groups, visible, conversation?.key ?? null, presenting);
  const summary = speaker ? summaries.get(speaker.key) : undefined;
  const summaryPayload = conversation ? null : JSON.stringify([...summaries]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Publish only the small set of visible captions without republishing the room geometry.
  useEffect(() => {
    if (presenting && summaryPayload !== null) {
      web.current?.injectJavaScript("T3SpaceStream.setSummaries(" + summaryPayload + ");true;");
    }
  }, [presenting, summaryPayload]);
  const viewport = {
    active: true,
    reduced: useReduceMotionEnabled(),
    menuLabel: gt`Thread actions`,
    emptyLabel: gt`No active threads`,
    sections: {
      attention: gt({ context: "chat list section, agents waiting for the user" })`Needs you`,
      done: gt({ context: "chat list section, finished work to look at" })`Ready for you`,
      working: gt({ context: "chat list section, agents at work" })`Working`,
      idle: gt({ context: "chat list section, nothing happening" })`Idle`,
    },
    top: top + headerHeight,
    left,
    right,
    bottom: Math.max(
      notice ? clearance : 0,
      bottomClearance,
      visitors.length > 0 ? deskBottom + 58 : 0,
    ),
  } satisfies Omit<SpaceSnapshot, "rooms" | "conversations">;
  // In close-up only the speaker's pose is visible. Back publishes the latest floor in one update.
  const revision = conversation ? `${conversation.key}:${speaker?.state ?? "missing"}` : groups;
  const readGroups = useEffectEvent(() => groups);
  const published = useRef<{
    rooms: typeof groups;
    viewport: typeof viewport;
    copy: typeof copy;
  } | null>(null);
  const [source] = useState(() => ({ html: spaceDocument(spaceScript, dark) }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Retheme the mounted WebView without restarting the scene or resetting scroll.
  useEffect(() => {
    if (status === "ready")
      web.current?.injectJavaScript(
        "document.documentElement.classList.toggle('dark'," + dark + ");true;",
      );
  }, [dark, status]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Replace a silent WebView once, counting only time spent starting in the foreground.
  useEffect(() => {
    if (!starting) return;
    const timeout = setTimeout(
      () => {
        setRenderer((current) => (current === renderer ? recoverRenderer(current) : current));
      },
      attempt === 0 ? 3000 : 10_000,
    );
    return () => clearTimeout(timeout);
  }, [starting, attempt, renderer]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Publish project artwork separately so status changes never resend the image bytes.
  useEffect(() => {
    if (status === "ready")
      web.current?.injectJavaScript(
        "T3SpaceStream.setIcons(" + JSON.stringify([...icons]) + ");true;",
      );
  }, [icons, status]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize the local renderer, retaining the selected team through the server's optimistic removal.
  useEffect(() => {
    if (!presenting) {
      published.current = null;
      if (status === "ready") web.current?.injectJavaScript("T3SpaceStream.pause();true;");
      return;
    }
    const rooms = typeof revision === "string" ? readGroups() : revision;
    const last = published.current;
    if (last?.rooms === rooms && last.viewport === viewport && last.copy === copy) return;
    published.current = { rooms, viewport, copy };
    const payload = JSON.stringify({
      ...viewport,
      ...sceneContent(rooms, copy),
    } satisfies SpaceSnapshot);
    web.current?.injectJavaScript("T3SpaceStream.update(" + payload + ");true;");
  }, [status, presenting, revision, viewport, copy]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the selected actor aligned with the native thread as its column resizes.
  useEffect(() => {
    if (!presenting) return;
    web.current?.injectJavaScript(
      "T3SpaceStream.focus(" +
        (conversation
          ? [
              JSON.stringify(conversation.key),
              JSON.stringify(conversation.layout),
              leadAvatar(conversation.threadId),
            ].join(",")
          : "null") +
        ");true;",
    );
  }, [presenting, conversation]);
  function rendererEvent(event: "ready" | "error" | "terminated") {
    setRenderer((current) => {
      if (current.attempt !== attempt || current.status === "error" || current.status === event)
        return current;
      return event === "terminated" ? recoverRenderer(current) : { status: event, attempt };
    });
  }
  function open(params: { environmentId: string; threadId: string }) {
    setMenu(null);
    setArrived(null);
    navigation.dispatch(StackActions.push("Thread", params));
  }
  function openMember({ thread }: SpaceMember) {
    open({ environmentId: thread.environmentId, threadId: thread.id });
  }
  return (
    <View
      style={
        shown
          ? [showList ? styles.list : StyleSheet.absoluteFill, { backgroundColor: backdrop }]
          : styles.hidden
      }
      accessibilityElementsHidden={!shown}
      pointerEvents={shown ? "auto" : "none"}
      onLayout={({ nativeEvent: { layout } }) => {
        if (layout.width > 0 && layout.height > 0) setLaidOut(true);
      }}
    >
      {shown && focused ? <StatusBar barStyle={dark ? "light-content" : "dark-content"} /> : null}
      {starting || status === "ready" ? (
        <WebView<object>
          accessibilityElementsHidden={!!conversation || deskOpen}
          pointerEvents={conversation || deskOpen ? "none" : "auto"}
          key={attempt}
          ref={web}
          source={source}
          originWhitelist={["*"]}
          onShouldStartLoadWithRequest={(request) => request.url === "about:blank"}
          textInteractionEnabled={false}
          scrollEnabled={false}
          bounces={false}
          contentInsetAdjustmentBehavior="never"
          setSupportMultipleWindows={false}
          style={{ flex: 1, backgroundColor: backdrop }}
          onLoad={() => {
            // Repeat the handshake if the inline scene's ready message was missed at launch.
            if (starting) web.current?.injectJavaScript("window.T3SpaceStream?.start();true;");
          }}
          onContentProcessDidTerminate={() => rendererEvent("terminated")}
          onError={() => rendererEvent("error")}
          onMessage={(event) => {
            const message = parseSpaceEvent(event.nativeEvent.data);
            if (!message) return;
            if (message.type === "ready" || message.type === "error") {
              rendererEvent(message.type);
              return;
            }
            if (message.type === "visible") {
              setVisible(message.keys);
              return;
            }
            if (message.type === "arrived") {
              if (message.key === conversation?.key) setArrived(message.key);
              return;
            }
            if (message.type === "desk") {
              setDeskArrival({ key: message.key });
              return;
            }
            if (menu || !active || conversation || deskOpen) return;
            if (message.type === "menu") {
              const group = groups.find((g) => g.key === message.key);
              if (group)
                setMenu({
                  lead: group.lead,
                  tint: message.tint,
                  anchor: { x: message.x, y: message.y },
                });
            } else if (message.type === "open") {
              const member = findMember(groups, message.key);
              if (member) openMember(member);
            }
          }}
        />
      ) : null}
      {shown && !conversation && !deskOpen ? (
        <Animated.View
          entering={arrived ? restoreFilters : desk === "closed" ? showFilters : undefined}
          exiting={hideFilters}
          style={{ position: "absolute", top, left: 0, right: 0, overflow: "hidden" }}
          onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}
        >
          {header}
        </Animated.View>
      ) : null}
      {conversation?.visible &&
      conversation.key === arrived &&
      speaker &&
      (summary || speaker.activity) &&
      (conversation.sideWidth > 0 ||
        conversation.layout.height * 0.76 - conversation.layout.width * 0.82 > 130) ? (
        <ActivityCallout
          key={`${conversation.calloutBefore}:${summary ?? speaker.key}`}
          summary={summary}
          sideWidth={conversation.sideWidth}
          before={conversation.calloutBefore}
          speaker={speaker}
          layout={conversation.layout}
        />
      ) : null}
      {status === "loading" && !conversation && !deskOpen ? (
        <View pointerEvents="none" style={styles.center}>
          <AppActivityIndicator />
        </View>
      ) : null}
      {shown && menu ? (
        <SpaceMenu
          thread={menu.lead.thread}
          anchor={menu.anchor}
          tint={menu.tint}
          onClose={() => setMenu(null)}
          onOpen={() => openMember(menu.lead)}
          onDeparture={() => {
            web.current?.injectJavaScript(
              "T3SpaceStream.depart(" + JSON.stringify(menu.lead.key) + ");true;",
            );
            setMenu(null);
          }}
        />
      ) : null}
      {showList && !conversation && !deskOpen && !menu && status === "ready" && visitors[0] ? (
        <>
          {active ? <DeskPrefetch key={visitors[0].key} visitor={visitors[0]} /> : null}
          <DeskPill
            count={visitors.length}
            left={left + 10}
            right={right + 10}
            bottom={notice ? Math.max(deskBottom, clearance) : deskBottom}
            onPress={() => {
              setArrived(null);
              setDesk("open");
            }}
          />
        </>
      ) : null}
      {deskOpen ? (
        <FrontDesk
          groups={groups}
          environments={deskEnvironments}
          arrival={deskArrival}
          ready={presenting}
          onScene={(next, follow) => {
            web.current?.injectJavaScript(
              `T3SpaceStream.desk(${JSON.stringify(next)},${JSON.stringify(follow ?? null)});true;`,
            );
          }}
          onOpen={openMember}
          onClose={() => setDesk("closed")}
        />
      ) : null}
      {shown && !conversation && !deskOpen && notice ? (
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { left, right }]}>
          <ThreadUndoNotice
            visible={focused && active}
            onOpenThread={open}
            onClearanceChange={setClearance}
          />
        </View>
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  list: { flex: 1 },
  hidden: { ...StyleSheet.absoluteFill, opacity: 0 },
  callout: {
    maxWidth: "100%",
    maxHeight: "100%",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 23,
    boxShadow: "0 5px 14px #8c541624",
  },
  badge: {
    position: "absolute",
    top: -9,
    left: -6,
    borderRadius: 14,
    padding: 2,
  },
  sideTipLane: { position: "absolute", top: 0, bottom: 0, justifyContent: "center" },
  sideTip: {
    width: 12,
    height: 12,
    transform: [{ rotate: "45deg" }],
    borderRadius: 2,
  },
  tip: {
    height: 14,
    width: 14,
    marginTop: -8,
    transform: [{ rotate: "45deg" }],
    borderRadius: 3,
  },
  caption: {
    textAlign: "center",
    fontSize: 14,
    lineHeight: 17,
    color: "#58351e",
    fontWeight: "600",
    flexShrink: 1,
  },
  center: {
    ...StyleSheet.absoluteFill,
    justifyContent: "center",
    alignItems: "center",
    gap: 14,
  },
});
