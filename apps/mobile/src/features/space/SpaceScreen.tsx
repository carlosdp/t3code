import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import spaceScript from "@t3tools/mobile-space-stream";
import { leadAvatar } from "@t3tools/shared/leadAvatar";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { StatusBar, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { ThreadUndoNotice } from "../home/ThreadUndoNotice";
import { useThreadUndoNotice } from "../home/thread-undo-notice";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { recentConversation } from "./conversation";
import { parseSpaceEvent, spaceDocument, type SpaceSnapshot } from "./space-document";
import { SpaceMenu } from "./SpaceMenu";
import { useSpaceThreads, type SpaceGroup, type SpaceMember } from "./useSpaceThreads";

const backgroundColor = "#f9f9ff";
type Renderer = { status: "loading" | "ready" | "error"; attempt: number };
const initialRenderer: Renderer = { status: "loading", attempt: 0 };

function recoverRenderer(renderer: Renderer): Renderer {
  if (renderer.status === "loading" && renderer.attempt > 0) {
    return { ...renderer, status: "error" };
  }
  return { status: "loading", attempt: renderer.attempt + 1 };
}

type Selection = { lead: SpaceMember; tint: number; anchor: { x: number; y: number } };

function sceneContent(groups: readonly SpaceGroup[], untitled: string) {
  const conversations: SpaceSnapshot["conversations"][number][] = [];
  const rooms = groups.map(({ key, title, lead, members }) => {
    const agents = [lead, ...members].map(({ key, thread, state, activity }) => {
      const event = recentConversation(thread);
      if (event) conversations.push(event);
      return {
        key,
        title: thread.title.trim() || untitled,
        state,
        ...(activity ? { activity } : {}),
      };
    });
    return {
      key,
      projectKey: scopedProjectKey(lead.thread.environmentId, lead.thread.projectId),
      title: title.trim() || untitled,
      avatar: leadAvatar(lead.thread.id),
      agents,
    };
  });
  return { rooms, conversations };
}

export function SpaceScreen() {
  const navigation = useNavigation();
  const gt = useGT();
  const web = useRef<WebView<object>>(null);
  const [renderer, setRenderer] = useState(initialRenderer);
  const { status, attempt } = renderer;
  const [laidOut, setLaidOut] = useState(false);
  const [menu, setMenu] = useState<Selection | null>(null);
  const { groups, icons } = useSpaceThreads();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const foreground = useAppActive();
  const active = focused && foreground;
  const starting = status === "loading" && active && laidOut;
  const notice = useThreadUndoNotice();
  const [clearance, setClearance] = useState(0);
  const untitled = gt`Untitled thread`;
  const presenting = active && !menu && status === "ready";
  const viewport = {
    active: true,
    reduced: useReduceMotionEnabled(),
    overviewLabel: gt`Show lab overview`,
    closeupLabel: gt`Zoom in on lab`,
    guideLabels: {
      top: gt`Lab above`,
      bottom: gt`Lab below`,
      left: gt`Lab to the left`,
      right: gt`Lab to the right`,
    },
    menuLabel: gt`Thread actions`,
    emptyLabel: gt`No active threads`,
    top: useContentTopInset(),
    left: insets.left,
    right: insets.right,
    bottom: Math.max(notice ? clearance : 0, useWorkspaceTabControls()?.bottomClearance ?? 0),
  };
  const payload = presenting
    ? JSON.stringify({ ...viewport, ...sceneContent(groups, untitled) } satisfies SpaceSnapshot)
    : null;
  const [source] = useState(() => ({ html: spaceDocument(spaceScript) }));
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
    if (status !== "ready") return;
    web.current?.injectJavaScript(
      payload === null
        ? "T3SpaceStream.pause();true;"
        : "T3SpaceStream.update(" + payload + ");true;",
    );
  }, [status, payload]);
  function rendererEvent(event: "ready" | "error" | "terminated") {
    setRenderer((current) => {
      if (current.attempt !== attempt || current.status === "error" || current.status === event)
        return current;
      return event === "terminated" ? recoverRenderer(current) : { status: event, attempt };
    });
  }
  function open(params: { environmentId: string; threadId: string }) {
    setMenu(null);
    navigation.dispatch(StackActions.push("Thread", params));
  }
  function openMember({ thread }: SpaceMember) {
    open({ environmentId: thread.environmentId, threadId: thread.id });
  }
  return (
    <View
      style={{ flex: 1, backgroundColor }}
      onLayout={({ nativeEvent: { layout } }) => {
        if (layout.width > 0 && layout.height > 0) setLaidOut(true);
      }}
    >
      {focused ? <StatusBar barStyle="dark-content" /> : null}
      {status === "error" ? (
        <View style={styles.center}>
          <AppText style={{ color: "#192336" }}>{gt`Space couldn’t load`}</AppText>
          <Button label={gt`Try again`} onPress={() => setRenderer(initialRenderer)} />
        </View>
      ) : starting || status === "ready" ? (
        <WebView<object>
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
          style={{ flex: 1, backgroundColor }}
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
            if (menu || !active) return;
            if (message.type === "menu") {
              const group = groups.find((g) => g.key === message.key);
              if (group)
                setMenu({
                  lead: group.lead,
                  tint: message.tint,
                  anchor: { x: message.x, y: message.y },
                });
            } else if (message.type === "open") {
              for (const group of groups) {
                const member =
                  group.key === message.key
                    ? group.lead
                    : group.members.find((m) => m.key === message.key);
                if (member) {
                  openMember(member);
                  break;
                }
              }
            }
          }}
        />
      ) : null}
      {status === "loading" ? (
        <View pointerEvents="none" style={styles.center}>
          <AppActivityIndicator />
        </View>
      ) : null}
      {menu ? (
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
      {notice ? (
        <ThreadUndoNotice visible={active} onOpenThread={open} onClearanceChange={setClearance} />
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  center: {
    ...StyleSheet.absoluteFill,
    justifyContent: "center",
    alignItems: "center",
    gap: 14,
  },
});
