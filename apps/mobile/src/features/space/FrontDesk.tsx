import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { arrayElementsEqual } from "@t3tools/client-runtime/state/entities";
import { resolvePendingUserInputAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import {
  atomCommandFailureMessage,
  isAtomCommandOutcomeUnknown,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import {
  PUSH_HOOKS_APPROVAL_QUESTION,
  type PendingThreadRequests,
  type ThreadPendingApproval,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import { leadAvatar } from "@t3tools/shared/leadAvatar";
import * as Atom from "effect/reactivity/Atom";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { use, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type HostInstance,
} from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutDown,
  ReduceMotion,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { useNativeLayoutMetrics } from "../../native/native-layout-metrics";
import { useQuietThreadShell } from "../../state/entities";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import {
  environmentSession,
  useEnvironmentScope,
  useEnvironmentScopeDenied,
} from "../../state/session";
import { environmentThreadDetails } from "../../state/threads";
import {
  useApprovalFeedbackDraft,
  useThreadRequests,
} from "../../state/use-selected-thread-requests";
import { SpaceRailBackContext } from "../layout/space-conversation";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { WORKSPACE_TAB_LABELS } from "../layout/workspace/navigation-tabs";
import {
  Answer,
  ApprovalAnswers,
  DeskScroll,
  QuestionAnswers,
  QuestionNext,
  Quiet,
  ReplyField,
  useDeskColors,
} from "./DeskAnswers";
import { Evidence } from "./DeskEvidence";
import { deskLayout, deskRail, type DeskLayout } from "./desk-layout";
import { deskLine, deskRequest, deskVisitors, openRequests, type DeskVisitor } from "./front-desk";
import type { SpaceDesk } from "./space-document";
import { isSpaceCandidate, type SpaceGroup } from "./space-threads";

type VisibleItems = OrchestrationV2ThreadProjection["visibleTurnItems"];
type Mood = "yes" | "no";
/** How answering a request went. A request without one has not been answered. */
type Turn =
  | { readonly step: "sending"; readonly chosen: string }
  | {
      readonly step: "done";
      readonly chosen: string | null;
      readonly mood: Mood;
      readonly line: string;
    }
  | { readonly step: "failed"; readonly message: string };

const noRequests = Atom.make<PendingThreadRequests | null>(null);
const noItems = Atom.make<VisibleItems>([]);
const noStatus = Atom.make("empty");
const noEnvironments: ReadonlySet<EnvironmentId> = new Set();
/** Long enough to read the reply and see the thumb before they go. */
const REACTION_MS = 950;
/** They leave without having been answered here, which takes longer to follow. */
const RESOLVED_MS = 1700;
/** The walk is over by then, whatever the scene says. */
const ARRIVAL_MS = 1700;
/** The chosen value while a typed answer or a set of options goes out. */
const WRITTEN = "\0";

const rise = FadeInDown.duration(220).reduceMotion(ReduceMotion.System);
/** Waits until the last person has walked clear of the counter. */
const riseAfter = FadeInDown.duration(260).delay(420).reduceMotion(ReduceMotion.System);
const sink = FadeOutDown.duration(160).reduceMotion(ReduceMotion.System);
const show = FadeIn.duration(180).reduceMotion(ReduceMotion.System);
const hide = FadeOut.duration(120).reduceMotion(ReduceMotion.System);

// A cached request from a computer that is away cannot be answered, so it does not wait here.
const deskEnvironmentsAtom = Atom.make((get) =>
  get(connectedEnvironmentIdsAtom).filter(
    (id) =>
      !sessionDeniesScope(
        get(environmentSession.sessionStateAtom(id)),
        AuthOrchestrationOperateScope,
      ),
  ),
).pipe(Atom.withEquality(arrayElementsEqual<EnvironmentId>));
const deskEnvironmentSetAtom = Atom.make((get) => {
  const environments = get(deskEnvironmentsAtom);
  return environments.length === 0 ? noEnvironments : new Set(environments);
});

/** The environments whose requests this device can answer now. */
export function useDeskEnvironments() {
  return useAtomValue(deskEnvironmentSetAtom);
}

function plainText(markdown: string) {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|`|^#+\s/gm, "")
    .trim();
}

function lastSaid(items: VisibleItems) {
  const last = items.findLast(
    ({ item }) => item.type === "assistant_message" && item.text.trim().length > 0,
  )?.item;
  if (last?.type !== "assistant_message") return "";
  const text = plainText(last.text);
  return text.slice(text.lastIndexOf("\n\n") + 1).trim();
}

/** Moves VoiceOver to what is said now. It would otherwise stay where the last answer was. */
function useSpokenFocus() {
  const target = useRef<HostInstance>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- VoiceOver focus lives in UIKit, and a view that is still entering cannot take it.
  useEffect(() => {
    const timeout = setTimeout(() => {
      if (target.current) AccessibilityInfo.sendAccessibilityEvent(target.current, "focus");
    }, 320);
    return () => clearTimeout(timeout);
  }, []);
  return target;
}

export function DeskPill({
  count,
  left,
  right,
  bottom,
  onPress,
}: {
  readonly count: number;
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const colors = useDeskColors();
  return (
    <Animated.View
      entering={rise}
      exiting={hide}
      pointerEvents="box-none"
      style={{ position: "absolute", left, right, bottom, alignItems: "flex-end" }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`${{ count }} waiting for you`}
        onPress={() => {
          void Haptics.selectionAsync();
          onPress();
        }}
        style={({ pressed }) => [
          styles.pill,
          { backgroundColor: colors.paper },
          pressed && styles.pressed,
        ]}
      >
        <View style={[styles.count, { backgroundColor: colors.attention }]}>
          <AppText className="font-t3-bold text-base" style={styles.countText}>
            {count}
          </AppText>
        </View>
        <AppText
          className="shrink font-t3-bold text-base"
          style={{ color: colors.ink }}
          numberOfLines={2}
        >
          {gt({ context: "after the number of agents that ask something" })`waiting for you`}
        </AppText>
      </Pressable>
    </Animated.View>
  );
}

/** Loads what the next person will ask while they walk over. */
export function DeskPrefetch({ visitor }: { readonly visitor: DeskVisitor }) {
  useAtomValue(
    environmentThreadDetails.pendingRequestsAtom(
      scopeThreadRef(visitor.thread.environmentId, visitor.thread.id),
    ),
  );
  return null;
}

/** The person at the counter. Each request starts over, except for what is typed or chosen. */
interface Visit {
  readonly visitor: DeskVisitor;
  readonly requestId: RuntimeRequestId;
  /** What the card shows, kept while the answer is on its way out of the thread. */
  readonly asked: ThreadPendingApproval | ThreadPendingUserInput | null;
  /** Null until the user picks, so an answer typed in the conversation opens as text. */
  readonly replying: boolean | null;
  readonly reading: boolean;
  readonly overflow: boolean;
  readonly arrived: boolean;
}

function begin(visitor: DeskVisitor, requestId = visitor.requestId, arrived = false): Visit {
  return {
    visitor,
    requestId,
    asked: null,
    replying: null,
    reading: false,
    overflow: false,
    arrived,
  };
}

export function FrontDesk({
  groups,
  environments,
  arrival,
  ready,
  onScene,
  onOpen,
  onClose,
}: {
  readonly groups: readonly SpaceGroup[];
  readonly environments: ReturnType<typeof useDeskEnvironments>;
  readonly arrival: { readonly key: string } | null;
  readonly ready: boolean;
  readonly onScene: (desk: SpaceDesk | null, follow?: string) => void;
  readonly onOpen: (visitor: DeskVisitor) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useDeskColors();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const metrics = useNativeLayoutMetrics();
  const keyboard = useKeyboardState((state) => state.height);
  const bottomClearance = useWorkspaceTabControls()?.bottomClearance ?? 0;
  const [size, setSize] = useState<{ width: number; height: number }>(window);

  const [turns, setTurns] = useState<Readonly<Record<string, Turn>>>({});
  const [later, setLater] = useState<readonly RuntimeRequestId[]>([]);
  const [parts, setParts] = useState<Readonly<Record<string, number>>>({});
  const answered = (id: RuntimeRequestId) => turns[id]?.step === "done";
  const line = deskLine(deskVisitors(groups), environments, answered, later);
  const [visit, setVisit] = useState<Visit | null>(() => (line[0] ? begin(line[0]) : null));
  const [seenArrival, setSeenArrival] = useState(arrival);
  const update = (change: Partial<Visit>) =>
    setVisit((current) => current && { ...current, ...change });
  const visitor = visit?.visitor ?? null;
  const behind = line.filter(({ key }) => key !== visitor?.key);
  if (!visit && behind[0]) setVisit(begin(behind[0]));
  if (arrival !== seenArrival) {
    setSeenArrival(arrival);
    if (arrival && arrival.key === visitor?.key) update({ arrived: true });
  }

  const environmentId = visitor?.thread.environmentId ?? null;
  const ref = visitor && scopeThreadRef(visitor.thread.environmentId, visitor.thread.id);
  const requestId = visit?.requestId ?? null;
  const shell = useQuietThreadShell(ref);
  const pending = useAtomValue(
    ref ? environmentThreadDetails.pendingRequestsAtom(ref) : noRequests,
  );
  const status = useAtomValue(ref ? environmentThreadDetails.statusAtom(ref) : noStatus);
  const said = useAtomValue(
    ref ? environmentThreadDetails.visibleTurnItemsAtom(ref) : noItems,
    lastSaid,
  );
  const turn = requestId === null ? undefined : turns[requestId];
  const busy = turn?.step === "sending";
  const done = turn?.step === "done" ? turn : null;
  const userOnly = visitor?.userOnly === true && requestId === visitor.requestId;
  const closed = status === "deleted" || shell === null || !isSpaceCandidate(shell, noEnvironments);

  const settle = (id: RuntimeRequestId, next: Turn) =>
    setTurns((current) => ({ ...current, [id]: next }));
  if (visit && requestId !== null && !busy && !done) {
    const now = deskRequest({
      requestId,
      userOnly,
      shown: visit.asked !== null,
      closed,
      listedRequestId: shell?.source.pendingRuntimeRequest?.id ?? null,
      pending,
      live: status === "live",
      answered,
    });
    if (now === "resolved" || now === "closed") {
      settle(requestId, {
        step: "done",
        chosen: null,
        mood: "no",
        line:
          now === "closed"
            ? gt`Never mind, this chat is no longer in your list.`
            : gt`Never mind, that's sorted.`,
      });
    } else if (now !== "loading" && now !== requestId) update({ requestId: now });
  }
  const liveApproval = pending?.approvals.find((request) => request.requestId === requestId);
  const liveInput = pending?.userInputs.find((request) => request.requestId === requestId);
  const live = liveApproval ?? liveInput ?? null;
  if (visit && live && visit.asked !== live) update({ asked: live });
  const asked = visit?.asked ?? null;
  const input = asked && "questions" in asked ? asked : null;
  const approval = asked && !("questions" in asked) ? asked : null;
  const part = (requestId === null ? undefined : parts[requestId]) ?? 0;
  const question = input?.questions[part];
  const lastPart = input === null || part >= input.questions.length - 1;

  const requests = useThreadRequests(shell, pending, requestId);
  const drafts = requests.activePendingUserInputDrafts;
  const draft = question && drafts[question.id];
  const feedback = useApprovalFeedbackDraft(ref, requestId);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const denied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const offline = environmentId !== null && !denied && !environments.has(environmentId);
  const resumable = approval
    ? approval.responseCapability === "live"
    : input !== null && input.responseCapability !== "not_resumable";
  const answers = resumable && !denied;
  const onlyChat = userOnly || (asked !== null && !answers);
  const locked = busy || done !== null || offline || !canOperate || live === null;
  const canReply =
    answers &&
    (approval
      ? approval.supportsFeedback === true
      : question !== undefined &&
        question.allowCustomAnswer !== false &&
        question.options.length > 0 &&
        // Text cannot stand in for a required number of options.
        !(question.multiSelect && question.required && question.minSelections !== undefined));
  const writing =
    answers &&
    ((question !== undefined && question.options.length === 0) ||
      (canReply &&
        (visit?.replying ?? (question !== undefined && Boolean(draft?.customAnswer?.trim())))));

  function leave() {
    // The list can name their next request before the conversation has it.
    const again = line.find(({ key }) => key === visitor?.key);
    const next = closed ? undefined : (openRequests(pending, answered)[0] ?? again?.requestId);
    // One thread can have a second question. They are already standing here.
    if (next && visitor) setVisit(begin(again ?? visitor, next, true));
    else setVisit(behind[0] ? begin(behind[0]) : null);
  }
  const leaveNow = useEffectEvent(leave);
  const leavingId = done ? requestId : null;
  const staysFor = done?.chosen === null ? RESOLVED_MS : REACTION_MS;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- They stay until their reply can be read, then the next person steps up.
  useEffect(() => {
    if (leavingId === null) return;
    const timeout = setTimeout(() => leaveNow(), staysFor);
    return () => clearTimeout(timeout);
  }, [leavingId, staysFor]);

  const frontKey = visitor?.key;
  const arrive = useEffectEvent(() => update({ arrived: true }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The scene reports arrivals; a paused or replaced WebView must not leave the request unanswerable.
  useEffect(() => {
    if (frontKey === undefined) return;
    const timeout = setTimeout(() => arrive(), ARRIVAL_MS);
    return () => clearTimeout(timeout);
  }, [frontKey]);

  const finished = visit === null;
  const close = useEffectEvent(onClose);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The empty desk goes back to Chats by itself.
  useEffect(() => {
    if (!finished) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const timeout = setTimeout(() => close(), 1650);
    return () => clearTimeout(timeout);
  }, [finished]);

  // Hold the desk still while someone reacts and leaves, though the keyboard goes away meanwhile.
  const lift = writing ? keyboard : 0;
  const reading = visit?.reading === true && !writing;
  const [stood, setStood] = useState({ writing, lift, reading });
  if (
    visit &&
    !done &&
    (stood.writing !== writing || stood.lift !== lift || stood.reading !== reading)
  )
    setStood({ writing, lift, reading });
  const layout = deskLayout({
    ...size,
    insets,
    metrics,
    bottomClearance,
    keyboard: stood.lift,
    fontScale: window.fontScale,
    replying: stood.writing,
    reading: stood.reading,
  });
  const scene = JSON.stringify({
    ...layout.scene,
    people: (visitor ? [visitor, ...behind] : []).map(({ key, thread }) => ({
      key,
      avatar: leadAvatar(thread.id),
    })),
    mood: done?.mood ?? "ask",
  } satisfies SpaceDesk);
  const publish = useEffectEvent(onScene);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The scientists are drawn by the WebView scene.
  useEffect(() => {
    if (ready) publish(JSON.parse(scene) as SpaceDesk);
  }, [ready, scene]);
  const follow = useRef<string | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Give the scene back to the list or conversation on the way out.
  useEffect(() => () => publish(null, follow.current), []);

  const backLabel = m(WORKSPACE_TAB_LABELS.threads);
  const setRailBack = use(SpaceRailBackContext)?.setBack;
  const rail = deskRail(metrics) && setRailBack !== undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Back is a native item in the rail, which the column around this screen owns.
  useLayoutEffect(() => {
    if (!rail || !setRailBack) return;
    setRailBack({ label: backLabel, onPress: () => close() });
    return () => setRailBack(null);
  }, [rail, setRailBack, backLabel]);

  const inFlight = useRef(new Set<RuntimeRequestId>());
  async function respond(
    send: () => Promise<AtomCommandResult<unknown, unknown> | undefined>,
    chosen: string,
    reply: { readonly mood: Mood; readonly line: string },
  ) {
    if (requestId === null || locked || inFlight.current.has(requestId)) return;
    inFlight.current.add(requestId);
    // The draft goes with the answer, and must not turn the card over on its way.
    update({ replying: writing });
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    settle(requestId, { step: "sending", chosen });
    const result = await send();
    inFlight.current.delete(requestId);
    if (result?._tag === "Success") {
      settle(requestId, { step: "done", chosen, ...reply });
      return;
    }
    const message =
      result === undefined
        ? gt`That didn't go through. Try again.`
        : isAtomCommandOutcomeUnknown(result)
          ? gt`Connection lost. Your answer may not have arrived.`
          : atomCommandFailureMessage(result, m);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    AccessibilityInfo.announceForAccessibility(message);
    settle(requestId, { step: "failed", message });
  }

  function decide(decision: ProviderApprovalDecision, reason?: string) {
    if (!approval) return;
    void respond(
      () => requests.onRespondToApproval(approval.requestId, decision, reason),
      reason ? WRITTEN : decision,
      decision !== "decline" && decision !== "cancel"
        ? { mood: "yes", line: gt`Thanks, on it.` }
        : { mood: "no", line: reason ? gt`Got it, I'll do that instead.` : gt`OK, I won't.` },
    );
  }

  function goTo(next: number) {
    if (requestId === null) return;
    void Haptics.selectionAsync();
    setParts({ ...parts, [requestId]: next });
    update({ replying: null, reading: false, overflow: false });
  }

  function advance(chosen: string, spoken = "") {
    if (!input) return;
    if (!lastPart) {
      goTo(part + 1);
      return;
    }
    const missing = input.questions.findIndex(
      (other, index) =>
        index !== part &&
        resolvePendingUserInputAnswer(other, drafts[other.id]) === null &&
        (other.required !== false || drafts[other.id]?.attachmentsBlocked === true),
    );
    if (missing >= 0) {
      goTo(missing);
      return;
    }
    void respond(requests.onSubmitUserInput, chosen, {
      mood: "yes",
      line: spoken ? gt`${{ answer: spoken }}. Got it.` : gt`Got it, thanks.`,
    });
  }

  function choose(value: string, label: string) {
    if (!question || requestId === null || locked) return;
    if (!requests.onSelectUserInputOption(requestId, question, value)) return;
    update({ replying: false });
    if (question.multiSelect) void Haptics.selectionAsync();
    else advance(value, input?.questions.length === 1 ? label : "");
  }

  function postpone() {
    if (!visit) return;
    void Haptics.selectionAsync();
    if (!behind[0]) {
      onClose();
      return;
    }
    setLater([...later.filter((id) => id !== visit.requestId), visit.requestId]);
    setVisit(begin(behind[0]));
  }

  function openChat() {
    if (!visitor) return;
    // A reason that is on its way, or has arrived, is not a draft any more.
    if (!done && !(requestId && inFlight.current.has(requestId))) feedback.moveToComposer();
    follow.current = visitor.key;
    onOpen(visitor);
  }

  const ask = userOnly
    ? gt`I need you in our chat for this one.`
    : approval
      ? approval.pushHooks
        ? m(PUSH_HOOKS_APPROVAL_QUESTION)
        : approval.appName
          ? gt`Can I use ${{ app: approval.appName }}?`
          : approval.requestKind === "command"
            ? gt`Can I run this?`
            : approval.requestKind === "file-change"
              ? gt`Can I make this change?`
              : approval.requestKind === "file-read"
                ? gt`Can I read this file?`
                : gt`Can I go ahead?`
      : question
        ? plainText(question.question)
        : gt`I need you for a moment.`;
  const context = done || part > 0 || ask.includes(said) ? "" : said;
  const error = turn?.step === "failed" ? turn.message : null;
  const note = done
    ? null
    : denied
      ? gt`This connection can't answer for you.`
      : offline
        ? gt`${{ environment: visitor?.environmentLabel ?? "" }} is offline. You can answer when it's back.`
        : asked && !resumable
          ? gt`This can't be answered any more. Open the chat to carry on.`
          : draft?.attachmentsBlocked
            ? gt`The files with this answer aren't ready. Open the chat to check them.`
            : question?.options.some(({ preview }) => preview)
              ? gt`These options have previews. Open the chat to see them.`
              : null;
  const notes =
    error || note ? (
      <View style={styles.notes}>
        {error ? (
          <AppText
            accessibilityRole="alert"
            className="text-sm text-danger-foreground"
            numberOfLines={4}
          >
            {error}
          </AppText>
        ) : null}
        {note ? (
          <AppText className="text-sm" style={{ color: colors.soft }}>
            {note}
          </AppText>
        ) : null}
      </View>
    ) : null;

  const typedOver = writing && (approval !== null || (question?.options.length ?? 0) > 0);
  const actions = typedOver ? (
    <Quiet label={gt`Back`} onPress={() => update({ replying: false })} />
  ) : (
    <>
      {onlyChat ? null : <Quiet label={gt`Open chat`} onPress={openChat} />}
      {part > 0 && !busy ? <Quiet label={gt`Back`} onPress={() => goTo(part - 1)} /> : null}
      {canReply && !locked ? (
        <Quiet label={gt`Reply`} onPress={() => update({ replying: true })} />
      ) : null}
      {input?.dismissible && !locked ? (
        <Quiet
          label={gt({ context: "verb, closes a question unanswered" })`Dismiss`}
          hint={gt`Dismiss without answering`}
          onPress={() =>
            void respond(requests.onDismissUserInput, WRITTEN, {
              mood: "no",
              line: gt`OK, never mind.`,
            })
          }
        />
      ) : null}
      <Quiet label={gt`Later`} onPress={postpone} />
    </>
  );
  const minimum = question?.multiSelect ? (question.minSelections ?? 0) : 0;
  const hints = [
    input && input.questions.length > 1
      ? gt`Question ${{ number: part + 1 }} of ${{ count: input.questions.length }}`
      : "",
    question && question.header.trim() !== question.question.trim() ? question.header.trim() : "",
    question?.multiSelect
      ? minimum > 1
        ? gt`Select at least ${{ count: minimum }}`
        : gt`Select all that apply`
      : "",
  ].filter(Boolean);
  const chosen = turn && "chosen" in turn ? (turn.chosen ?? undefined) : undefined;
  const { card } = layout;
  const onOverflow = (overflow: boolean) => {
    if (overflow !== visit?.overflow) update({ overflow });
  };

  const evidence = visitor && visit && (
    <>
      <View style={styles.heading}>
        <View style={{ flex: 1 }}>
          <AppText className="font-t3-bold text-base" style={{ color: colors.ink }}>
            {visitor.thread.title}
          </AppText>
          <AppText className="text-xs" style={{ color: colors.soft }}>
            {[visitor.projectTitle, visitor.environmentLabel].filter(Boolean).join("  ·  ")}
          </AppText>
        </View>
        {card.fill && (visit.overflow || visit.reading) ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={visit.reading ? gt`Show less` : gt`Show more`}
            hitSlop={6}
            onPress={() => update({ reading: !visit.reading })}
            style={({ pressed }) => [styles.more, pressed && styles.pressed]}
          >
            <SymbolView
              name={
                visit.reading
                  ? "arrow.down.right.and.arrow.up.left"
                  : "arrow.up.left.and.arrow.down.right"
              }
              size={16}
              weight="semibold"
              tintColor={colors.soft}
            />
          </Pressable>
        ) : null}
      </View>
      {hints.length > 0 ? (
        <AppText className="text-sm" style={{ color: colors.soft }}>
          {hints.join("  ·  ")}
        </AppText>
      ) : null}
      {approval && ref ? (
        <Evidence threadRef={ref} approval={approval} onOverflow={onOverflow} />
      ) : null}
      {notes}
    </>
  );

  return (
    <View
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}
      style={StyleSheet.absoluteFill}
      onLayout={({ nativeEvent: { layout: next } }) => {
        if (next.width > 0 && (next.width !== size.width || next.height !== size.height))
          setSize({ width: next.width, height: next.height });
      }}
    >
      {finished ? <Finished layout={layout} onClose={onClose} /> : null}
      {visit?.arrived ? (
        <Speech
          key={`${visit.requestId}:${part}:${done?.line ?? ""}`}
          layout={layout}
          context={context}
          text={done?.line ?? ask}
        />
      ) : null}
      {visitor && visit?.arrived && done?.chosen !== null ? (
        <View
          pointerEvents="box-none"
          style={[
            styles.stand,
            { left: card.left, right: card.right, top: card.top, bottom: card.bottom },
          ]}
        >
          <Animated.View
            key={visit.requestId}
            entering={rise}
            exiting={sink}
            style={[
              styles.card,
              {
                backgroundColor: colors.card,
                borderColor: colors.rim,
                boxShadow: colors.shadow,
              },
              card.fill && styles.fill,
            ]}
          >
            {writing ? (
              <ReplyField
                key={question?.id ?? "approval"}
                ownerKey={`desk:${visitor.key}:${visit.requestId}`}
                title={visitor.thread.title}
                placeholder={approval ? gt`What should they do instead?` : gt`Your answer`}
                initial={approval ? feedback.text : (draft?.customAnswer ?? "")}
                note={notes}
                optional={question?.required === false && question.options.length === 0}
                last={lastPart}
                busy={busy}
                disabled={locked}
                fill={card.fill}
                actions={actions}
                onChange={(text) => {
                  if (approval) feedback.setText(text);
                  else if (question)
                    requests.onChangeUserInputCustomAnswer(visit.requestId, question.id, text);
                }}
                onSend={() => {
                  if (approval) decide("decline", feedback.text.trim());
                  else advance(WRITTEN);
                }}
              />
            ) : (
              <View
                style={[
                  styles.body,
                  card.fill && styles.fill,
                  card.columns && { flexDirection: "row", gap: 18 },
                ]}
              >
                {card.columns ? <View style={styles.column}>{evidence}</View> : evidence}
                <View
                  style={[
                    styles.answers,
                    card.columns ? { width: "47%" } : card.fill && { flexGrow: 1 },
                  ]}
                >
                  {onlyChat ? (
                    <Answer label={gt`Open chat`} primary onPress={openChat} />
                  ) : !asked ? (
                    offline || denied ? null : (
                      <View style={styles.loading}>
                        <AppActivityIndicator />
                      </View>
                    )
                  ) : (
                    <DeskScroll
                      onOverflow={question ? onOverflow : ignore}
                      contentStyle={styles.options}
                    >
                      {approval ? (
                        <ApprovalAnswers
                          approval={approval}
                          environmentId={visitor.thread.environmentId}
                          chosen={chosen}
                          busy={busy}
                          disabled={locked}
                          onDecide={decide}
                        />
                      ) : question ? (
                        <QuestionAnswers
                          key={question.id}
                          question={question}
                          draft={draft}
                          chosen={chosen}
                          busy={busy}
                          disabled={locked}
                          onChoose={choose}
                          onReply={() => update({ replying: true })}
                        />
                      ) : null}
                    </DeskScroll>
                  )}
                  <View style={styles.bar}>
                    <View style={styles.actions}>{actions}</View>
                    {question && answers ? (
                      <QuestionNext
                        question={question}
                        draft={draft}
                        last={lastPart}
                        busy={busy && chosen === WRITTEN}
                        disabled={locked}
                        onPress={() => advance(WRITTEN)}
                      />
                    ) : null}
                  </View>
                </View>
              </View>
            )}
          </Animated.View>
        </View>
      ) : null}

      {behind[0] ? <DeskPrefetch key={behind[0].key} visitor={behind[0]} /> : null}

      {rail ? null : (
        <Animated.View
          entering={show}
          style={{ position: "absolute", left: insets.left + 12, top: insets.top + 8 }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={backLabel}
            hitSlop={6}
            onPress={onClose}
            style={({ pressed }) => [
              styles.back,
              { backgroundColor: colors.paper, boxShadow: colors.lift },
              pressed && styles.pressed,
            ]}
          >
            <SymbolView name="chevron.left" weight="semibold" tintColor={colors.ink} size={15} />
            {layout.shortBack ? null : (
              <AppText className="font-t3-bold text-base" style={{ color: colors.ink }}>
                {backLabel}
              </AppText>
            )}
          </Pressable>
        </Animated.View>
      )}
    </View>
  );
}

function ignore() {}

function Finished({
  layout: { scene },
  onClose,
}: {
  readonly layout: DeskLayout;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const colors = useDeskColors();
  const target = useSpokenFocus();
  return (
    <>
      <Pressable
        ref={target}
        accessibilityRole="button"
        accessibilityLabel={gt`That's everyone.`}
        onPress={onClose}
        style={StyleSheet.absoluteFill}
      />
      <Animated.View
        entering={riseAfter}
        accessibilityElementsHidden
        pointerEvents="none"
        style={[styles.finished, { left: scene.x - 150, top: scene.y - 74 * scene.scale }]}
      >
        <SymbolView name="checkmark.circle.fill" size={38} tintColor={colors.done} />
        <AppText className="text-center font-t3-bold text-xl" style={{ color: colors.ink }}>
          {gt`That's everyone.`}
        </AppText>
      </Animated.View>
    </>
  );
}

function Speech({
  layout: { speech, scene },
  context,
  text,
}: {
  readonly layout: DeskLayout;
  readonly context: string;
  readonly text: string;
}) {
  const colors = useDeskColors();
  const target = useSpokenFocus();
  // The question matters more than what led to it.
  const [crowded, setCrowded] = useState(false);
  const width = Math.min(speech.width, 400);
  const left = Math.max(
    speech.left,
    Math.min(speech.left + speech.width - width, scene.x - width / 2),
  );
  const room = speech.height - 9;
  return (
    <Animated.View
      pointerEvents="box-none"
      entering={rise}
      exiting={hide}
      style={[styles.speech, { left, width, top: speech.top, height: speech.height }]}
    >
      <View
        style={[
          styles.bubble,
          { backgroundColor: colors.paper, boxShadow: colors.lift, maxHeight: room },
        ]}
      >
        <ScrollView
          alwaysBounceVertical={false}
          style={styles.words}
          onContentSizeChange={(_width, height) => {
            if (height + 24 > room + 1) setCrowded(true);
          }}
        >
          <View ref={target} accessible accessibilityLabel={[context, text].join(" ").trim()}>
            {context && !crowded ? (
              <AppText className="mb-1 text-sm" style={{ color: colors.soft }} numberOfLines={4}>
                {context}
              </AppText>
            ) : null}
            <AppText
              className={crowded ? "font-t3-bold text-base" : "font-t3-bold text-lg"}
              style={{ color: colors.ink }}
            >
              {text}
            </AppText>
          </View>
        </ScrollView>
      </View>
      <View
        pointerEvents="none"
        style={[styles.tail, { left: scene.x - left - 9, backgroundColor: colors.paper }]}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  fill: { flex: 1 },
  pill: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
    paddingLeft: 11,
    paddingRight: 20,
    borderRadius: 26,
    boxShadow: "0 5px 16px #1b233429",
  },
  count: {
    minWidth: 30,
    minHeight: 30,
    borderRadius: 15,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  countText: { color: "white" },
  speech: {
    position: "absolute",
    justifyContent: "flex-end",
    alignItems: "center",
    paddingBottom: 9,
  },
  bubble: {
    minWidth: 150,
    maxWidth: "100%",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 23,
    borderCurve: "continuous",
  },
  words: { flexGrow: 0, flexShrink: 1 },
  tail: {
    position: "absolute",
    bottom: 3,
    width: 18,
    height: 18,
    borderRadius: 4,
    transform: [{ rotate: "45deg" }],
  },
  finished: { position: "absolute", width: 300, alignItems: "center", gap: 8 },
  stand: { position: "absolute", justifyContent: "center" },
  card: {
    maxHeight: "100%",
    borderWidth: 2,
    borderRadius: 28,
    borderCurve: "continuous",
  },
  body: { flexShrink: 1, padding: 14, paddingBottom: 6, gap: 10 },
  column: { flex: 1, gap: 10 },
  heading: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  more: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  notes: { gap: 4 },
  answers: { flexShrink: 1, gap: 6, justifyContent: "flex-end" },
  options: { gap: 8 },
  loading: { minHeight: 110, alignItems: "center", justifyContent: "center" },
  bar: { flexDirection: "row", alignItems: "center", gap: 8 },
  actions: { flex: 1, flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" },
  back: {
    minHeight: 44,
    minWidth: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: 24,
  },
});
