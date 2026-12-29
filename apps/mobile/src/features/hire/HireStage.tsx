import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Linking, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { isModelSelectionUnavailable } from "../../lib/modelOptions";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { saveMobilePreferences } from "../../state/preferences";
import { useProjectClone } from "../../state/projectClones";
import { readEnvironmentScope } from "../../state/session";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { environmentThreadShells } from "../../state/threads";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { NewTaskFlowProvider, useNewTaskFlow } from "../threads/new-task-flow-provider";
import { useNewTaskProjectDefaults } from "../threads/use-new-task-project-defaults";
import { useGlobalVoiceInput } from "../voice-input/VoiceInputProvider";
import { VOICE_WAVEFORM_SAMPLE_COUNT } from "../voice-input/voiceInputMetering";
import type { HireDestination } from "./hire-destinations";
import { PROJECT_ROW, type HireLayout } from "./hire-layout";
import { hireSession } from "./hire";
import type { Hire, HireNote } from "./hire-session";

/** Long enough for the nod to land before they turn and go. */
const NOD_MS = 640;
/** The bubble shows the end of a long request, so the words that scrolled out need no view each. */
const WORDS = { shown: 120, step: 30 };
/** The bubble's border and padding above and below its words. */
const WORDS_INSET = 20;
/** Fixed rows and a bubble with the thumb right under it leave larger text only so much room. */
const TEXT_SCALE = { row: 1.2, words: 1.6 };

const light = {
  paper: "#fff0ce",
  edge: "#fff9e8",
  ink: "#58351e",
  pill: "#f5d190",
  note: "#fffdf5",
  shadow: "0 4px 0 #d79b53, 0 12px 28px #90551938",
};
const dark = {
  paper: "#39291f",
  edge: "#bc8d62",
  ink: "#fff2de",
  pill: "#62432d",
  note: "#513c2e",
  shadow: "0 4px 0 #271a11, 0 12px 28px #130e0b55",
};

const grow = LinearTransition.duration(170)
  .easing(Easing.out(Easing.quad))
  .reduceMotion(ReduceMotion.System);
const appear = FadeIn.duration(150).reduceMotion(ReduceMotion.System);
// The list behind has to be mostly gone before anything is readable on top of it.
const arrive = FadeIn.delay(110).duration(170).reduceMotion(ReduceMotion.System);
const bubbleIn = FadeInDown.delay(90).duration(200).reduceMotion(ReduceMotion.System);
const vanish = FadeOut.duration(150).reduceMotion(ReduceMotion.System);
const wordIn = FadeIn.duration(170).reduceMotion(ReduceMotion.System);
const noteIn = FadeInDown.delay(120).duration(190).reduceMotion(ReduceMotion.System);

interface Thumb {
  readonly x: SharedValue<number>;
  readonly y: SharedValue<number>;
  readonly down: SharedValue<number>;
}

function usePalette() {
  return useAppearancePreferences().themeAppearance === "dark" ? dark : light;
}

/** Follows the thumb, a little wider than it, and swells with the voice. */
function Puck({ hire, layout, thumb }: { hire: Hire; layout: HireLayout; thumb: Thumb }) {
  const colors = usePalette();
  const { audioLevels } = useGlobalVoiceInput();
  const size = 76;
  const { button } = layout;
  const place = useAnimatedStyle(() => ({
    opacity: Math.min(1, thumb.down.value * 1.5),
    transform: [
      { translateX: thumb.x.value },
      { translateY: thumb.y.value },
      { scale: 0.6 + 0.4 * thumb.down.value },
    ],
  }));
  const voice = useAnimatedStyle(() => {
    const level = audioLevels.value[VOICE_WAVEFORM_SAMPLE_COUNT - 1] ?? 0;
    return { transform: [{ scale: withTiming(1 + 0.42 * level, { duration: 100 }) }] };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.puck,
        {
          left: button.x + (button.size - size) / 2,
          top: button.y + (button.size - size) / 2,
          width: size,
          height: size,
        },
        place,
      ]}
    >
      {hire.live && !hire.away ? (
        <Animated.View entering={appear} exiting={vanish} style={[StyleSheet.absoluteFill, voice]}>
          <View
            style={{ flex: 1, borderRadius: size, backgroundColor: colors.pill, opacity: 0.62 }}
          />
        </Animated.View>
      ) : null}
      <View
        style={[
          styles.puckFace,
          {
            backgroundColor: hire.away ? colors.note : colors.paper,
            borderColor: colors.edge,
            boxShadow: colors.shadow,
          },
        ]}
      >
        <SymbolView
          name={hire.away ? "xmark" : "mic"}
          size={26}
          weight="semibold"
          tintColor={colors.ink}
        />
      </View>
    </Animated.View>
  );
}

function Levels() {
  const { audioLevels } = useGlobalVoiceInput();
  return (
    <View style={styles.levels} accessibilityElementsHidden>
      {[10, 7, 4, 1, 3, 6, 9].map((back) => (
        <LevelBar key={back} audioLevels={audioLevels} back={back} />
      ))}
    </View>
  );
}

function LevelBar(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly back: number;
}) {
  const { audioLevels, back } = props;
  const colors = usePalette();
  const bar = useAnimatedStyle(() => ({
    transform: [
      {
        scaleY: withTiming(
          0.14 + 0.86 * (audioLevels.value[VOICE_WAVEFORM_SAMPLE_COUNT - back] ?? 0),
          { duration: 100 },
        ),
      },
    ],
  }));
  return <Animated.View style={[styles.level, { backgroundColor: colors.ink }, bar]} />;
}

function textSize(length: number) {
  if (length > 230) return { fontSize: 17, lineHeight: 23 };
  if (length > 120) return { fontSize: 20, lineHeight: 27 };
  return { fontSize: 25, lineHeight: 32 };
}

/** What has been said so far, as the speaker's own bubble: its tail points at the thumb. */
function Words({ hire, layout }: { hire: Hire; layout: HireLayout }) {
  const colors = usePalette();
  const reduced = useReducedMotion();
  const words = hire.words.split(/\s+/).filter(Boolean);
  const first = Math.max(0, Math.ceil((words.length - WORDS.shown) / WORDS.step) * WORDS.step);
  const size = textSize(hire.words.length);
  // Whole lines only, so a long request never shows one cut in half at the top.
  const line = size.lineHeight * Math.min(TEXT_SCALE.words, useWindowDimensions().fontScale);
  const lines = Math.max(1, Math.floor((layout.wordsMaxHeight - 2 * WORDS_INSET) / line));
  const bubble = { backgroundColor: colors.paper, borderColor: colors.edge, borderWidth: 2 };
  // They take the bubble with them: it folds away into their hands.
  const taken = () => {
    "worklet";
    const at = layout.beside - (layout.left + layout.right) / 2;
    const timing = { duration: 300, easing: Easing.in(Easing.cubic) };
    return {
      initialValues: {
        opacity: 1,
        transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
      },
      animations: {
        opacity: withTiming(0, { duration: 300, easing: Easing.in(Easing.poly(5)) }),
        transform: [
          { translateX: withTiming(at, timing) },
          { translateY: withTiming(150, timing) },
          { scale: withTiming(0.08, timing) },
        ],
      },
    };
  };
  return (
    <Animated.View
      pointerEvents="none"
      layout={grow}
      entering={bubbleIn}
      exiting={hire.phase === "taking" && !reduced ? taken : vanish}
      style={[
        styles.words,
        bubble,
        {
          boxShadow: colors.shadow,
          left: layout.left + (layout.side === 1 ? 0 : 10),
          width: layout.right - layout.left - 10,
        },
      ]}
    >
      <View
        style={[
          styles.tail,
          bubble,
          layout.side === 1 ? { right: -9 } : { left: -9 },
          { bottom: 26 },
        ]}
      />
      <View style={[styles.wordsInner, { backgroundColor: colors.paper }]}>
        {words.length === 0 ? (
          <Levels />
        ) : (
          <View style={[styles.lines, { maxHeight: lines * line }]}>
            <View style={styles.line}>
              {words.slice(first).map((word, index) => (
                // oxlint-disable-next-line react/no-array-index-key -- a word is its place in the sentence; the recognizer may still change its mind about the spelling
                <Animated.View key={first + index} entering={wordIn}>
                  <AppText
                    className="font-t3-semibold"
                    maxFontSizeMultiplier={TEXT_SCALE.words}
                    style={[size, { color: colors.ink }]}
                  >
                    {word}
                    {first + index < words.length - 1 ? " " : ""}
                  </AppText>
                </Animated.View>
              ))}
            </View>
          </View>
        )}
      </View>
    </Animated.View>
  );
}

/** Laid out along the bar, so the thumb slides down to the next one without letting go. */
function Projects({ hire, layout }: { hire: Hire; layout: HireLayout }) {
  const { destinations, index, sure } = hire;
  const { rows } = layout;
  const colors = usePalette();
  const first = Math.max(0, Math.min(index - rows + 2, destinations.length - rows));
  const mark = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: withSpring((index - first) * PROJECT_ROW, {
          damping: 26,
          stiffness: 420,
          reduceMotion: ReduceMotion.System,
        }),
      },
    ],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      entering={arrive}
      exiting={vanish}
      style={{
        position: "absolute",
        top: layout.listTop,
        width: layout.listWidth,
        left: layout.side === 1 ? layout.left : layout.right - layout.listWidth,
      }}
    >
      {/* Only outlined while it is a guess, which the composer will ask about. */}
      <Animated.View
        style={[
          styles.mark,
          { borderColor: colors.pill, backgroundColor: sure ? colors.pill : undefined },
          mark,
        ]}
      />
      {destinations.slice(first, first + rows).map((destination, row) => (
        <Animated.View key={destination.key} layout={grow}>
          <Project
            destination={destination}
            chosen={first + row === index}
            shared={destinations.some(
              ({ key, title }) => title === destination.title && key !== destination.key,
            )}
          />
        </Animated.View>
      ))}
    </Animated.View>
  );
}

function Project(props: {
  readonly destination: HireDestination;
  readonly chosen: boolean;
  /** Another project goes by the same name. */
  readonly shared: boolean;
}) {
  const { chosen, shared } = props;
  const { title, project, machine } = props.destination;
  const colors = usePalette();
  return (
    <View style={[styles.project, { opacity: chosen ? 1 : 0.5 }]}>
      <ProjectFavicon
        environmentId={project.environmentId}
        size={22}
        projectTitle={project.title}
        workspaceRoot={project.workspaceRoot}
        faviconPath={project.faviconPath}
        projectIcon={project.projectIcon}
      />
      <View style={styles.projectName}>
        <AppText
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          className="font-t3-semibold"
          maxFontSizeMultiplier={TEXT_SCALE.row}
          style={{ fontSize: 17, lineHeight: 21, color: colors.ink }}
        >
          {title}
        </AppText>
        {machine && (chosen || shared) ? (
          <AppText
            numberOfLines={1}
            maxFontSizeMultiplier={TEXT_SCALE.row}
            style={{ fontSize: 12, lineHeight: 14, color: colors.ink }}
          >
            {machine}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

function Note(props: {
  readonly text: string;
  readonly action?: { readonly label: string; readonly run: () => void } | undefined;
  readonly layout: HireLayout;
  readonly away: boolean;
}) {
  const { text, action, layout, away } = props;
  const colors = usePalette();
  const paper = { backgroundColor: colors.note };
  // Beside their head, on the side the thumb is not.
  const tipRight = away ? layout.side === -1 : layout.side === 1;
  const lane = (away ? 38 : 48) * layout.scale;
  const x = away ? layout.backedOff : layout.beside;
  return (
    <Animated.View
      entering={noteIn}
      exiting={vanish}
      pointerEvents={action ? "auto" : "none"}
      style={[
        styles.noteLane,
        { height: layout.feet - 75 * layout.scale },
        tipRight
          ? { left: layout.left, width: x - lane - layout.left, alignItems: "flex-end" }
          : { left: x + lane, width: layout.right - x - lane, alignItems: "flex-start" },
      ]}
    >
      <Pressable
        accessibilityRole={action ? "button" : "text"}
        disabled={!action}
        onPress={action?.run}
        style={[styles.note, paper]}
      >
        <View style={[styles.noteTip, paper, tipRight ? { right: -5 } : { left: -5 }]} />
        <AppText
          maxFontSizeMultiplier={TEXT_SCALE.words}
          style={[styles.noteText, { color: colors.ink }]}
        >
          {text}
        </AppText>
        {action ? (
          <AppText
            maxFontSizeMultiplier={TEXT_SCALE.words}
            style={[styles.noteText, styles.noteAction, { color: colors.ink }]}
          >
            {action.label}
          </AppText>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

/** The machine a thread waits for, or null while it is there to start one. */
function useAbsentMachine(environmentId: EnvironmentId) {
  const environment = useWorkspaceEnvironments().find(
    (candidate) => candidate.environmentId === environmentId,
  );
  return environment?.connectionState === "connected"
    ? null
    : { label: environment?.environmentLabel ?? null };
}

function Telling({ hire, layout }: { hire: Hire; layout: HireLayout }) {
  const gt = useGT();
  const machine = useAbsentMachine(hire.destinations[hire.index]!.project.environmentId)?.label;
  if (!hire.note) return null;
  const text: Record<HireNote, string> = {
    missed: gt`I didn’t catch that.`,
    ready: gt`Now I can hear you. Hold again and tell me.`,
    unheard: gt`I can’t hear right now.`,
    blocked: gt`I can’t hear you yet. Let me use the microphone.`,
    queued: machine
      ? gt`I’ll start when ${{ machine }} is back.`
      : gt`I’ll start when your computer is back.`,
  };
  return (
    <>
      <Pressable
        accessible={false}
        // Clear of the rail, where New chat and the bar's other buttons still work.
        style={[
          StyleSheet.absoluteFill,
          layout.side === 1
            ? { right: undefined, width: layout.button.x - 12 }
            : { left: layout.button.x + layout.button.size + 12 },
        ]}
        onPress={hireSession.dismiss}
      />
      <Note
        away={false}
        text={text[hire.note]}
        layout={layout}
        action={
          hire.note === "blocked"
            ? {
                label: gt`Open Settings`,
                run: () => {
                  hireSession.dismiss();
                  void Linking.openSettings();
                },
              }
            : undefined
        }
      />
    </>
  );
}

/** Starts the thread the way the composer's Send does, with every choice left at its default. */
function Desk({ hire }: { readonly hire: Hire }) {
  const flow = useNewTaskFlow();
  const { project } = hire.destinations[hire.index]!;
  const projectKey = scopedProjectKey(project.environmentId, project.id);
  const online = useAbsentMachine(project.environmentId) === null;
  const { selectedProject } = flow;
  const { serverConfig, isScratch, defaultWorkspaceModeSettled } =
    useNewTaskProjectDefaults(selectedProject);
  const clone = useProjectClone({ environmentId: project.environmentId, projectId: project.id });
  const loadedKey =
    selectedProject && scopedProjectKey(selectedProject.environmentId, selectedProject.id);

  const loadBranches = useEffectEvent(flow.loadBranches);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server for the chosen project's branches while the words are still being spoken
  useEffect(() => {
    if (loadedKey) loadBranches();
  }, [loadedKey]);

  const ready =
    hire.phase === "taking" &&
    hire.threadKey === null &&
    loadedKey === projectKey &&
    flow.draftKey === hire.draftKey &&
    flow.prompt.trim().length > 0 &&
    flow.selectedModel !== null &&
    (clone === null || (clone !== "pending" && clone.phase === "done")) &&
    (!online || (defaultWorkspaceModeSettled && flow.isGitRepoKnown)) &&
    (flow.workspaceMode !== "worktree" || !flow.isGitRepo || flow.selectedBranchName !== null);
  const start = useEffectEvent(async () => {
    if (
      online &&
      (!readEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope) ||
        !flow.selectedModel ||
        isModelSelectionUnavailable(serverConfig, flow.selectedModel, project.id))
    )
      return hireSession.keepAsDraft();
    const message = flow.buildPendingTaskMessage(
      { ...hire.metadata, createdAt: new Date().toISOString() },
      { currentCheckoutBranch: online ? flow.currentCheckoutBranchName : null },
    );
    if (!message) return hireSession.keepAsDraft();
    if (!hireSession.handOver(hire.draftKey)) return;
    try {
      await enqueueThreadOutboxMessage(message);
    } catch {
      return hireSession.keepAsDraft();
    }
    if (serverConfig && !isScratch)
      void runAtomCommand(appAtomRegistry, saveMobilePreferences, {
        lastThreadProject: { environmentId: project.environmentId, projectId: project.id },
      });
    hireSession.handedOver(scopedThreadKey(message.environmentId, message.threadId), !online);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends once the draft and its project's settings have settled, the same moment the Send button would allow it
  useEffect(() => {
    if (ready) void start();
  }, [ready]);
  return null;
}

/** Lets them go once Chats has a place for them to walk to. */
function Settle({ hire }: { readonly hire: Hire }) {
  const [enteredAt] = useState(() => performance.now());
  const { environmentId } = hire.destinations[hire.index]!.project;
  const index = useAtomValue(environmentThreadShells.environmentThreadIndexAtom(environmentId));
  const placed = index.has(ThreadId.make(hire.metadata.threadId));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits for the server to list the thread, and for the nod to finish
  useEffect(() => {
    if (!placed) return;
    const timeout = setTimeout(
      hireSession.finish,
      Math.max(60, NOD_MS - (performance.now() - enteredAt)),
    );
    return () => clearTimeout(timeout);
  }, [enteredAt, placed]);
  return null;
}

export function HireStage(props: {
  readonly hire: Hire;
  readonly layout: HireLayout;
  readonly thumb: Thumb;
}) {
  const { hire, layout, thumb } = props;
  const gt = useGT();
  const { phase, away } = hire;
  const speaking = phase === "listening" || phase === "finishing";
  const handed = hire.threadKey !== null;
  const taking = phase === "taking" && !handed;
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {speaking || taking ? (
        <>
          <NewTaskFlowProvider flowKey={`hire:${hire.draftKey}`} routeDraftId={hire.draftKey}>
            <Desk hire={hire} />
          </NewTaskFlowProvider>
          <Animated.View
            pointerEvents="none"
            style={[
              styles.wordsLane,
              {
                height: layout.wordsBottom,
                paddingTop: layout.wordsBottom - layout.wordsMaxHeight,
                opacity: away ? 0.4 : 1,
                transitionProperty: "opacity",
                transitionDuration: 160,
              },
            ]}
          >
            <Words hire={hire} layout={layout} />
          </Animated.View>
          {away ? (
            <Note away text={gt`Never mind?`} layout={layout} />
          ) : (
            <Projects hire={hire} layout={layout} />
          )}
        </>
      ) : null}
      {phase === "telling" ? <Telling hire={hire} layout={layout} /> : null}
      {phase === "taking" && handed ? <Settle hire={hire} /> : null}
      <Puck hire={hire} layout={layout} thumb={thumb} />
    </View>
  );
}

const styles = StyleSheet.create({
  puck: { position: "absolute", alignItems: "center", justifyContent: "center" },
  puckFace: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  wordsLane: { position: "absolute", top: 0, left: 0, right: 0, justifyContent: "flex-end" },
  words: { borderRadius: 26, borderCurve: "continuous", flexShrink: 1 },
  wordsInner: {
    flexShrink: 1,
    justifyContent: "flex-end",
    minHeight: 72,
    paddingHorizontal: 20,
    paddingVertical: WORDS_INSET - 2,
    borderRadius: 24,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  lines: { justifyContent: "flex-end", overflow: "hidden" },
  line: { flexDirection: "row", flexWrap: "wrap", flexShrink: 0 },
  tail: {
    position: "absolute",
    width: 24,
    height: 24,
    borderRadius: 5,
    transform: [{ rotate: "45deg" }],
  },
  levels: { flexDirection: "row", alignItems: "center", gap: 5, height: 32 },
  level: { width: 4, height: 30, borderRadius: 2 },
  mark: {
    position: "absolute",
    left: 0,
    right: 0,
    height: PROJECT_ROW,
    borderRadius: 14,
    borderWidth: 2,
  },
  project: {
    height: PROJECT_ROW,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
  },
  projectName: { flexShrink: 1 },
  noteLane: { position: "absolute", top: 0, justifyContent: "flex-end" },
  note: {
    maxWidth: "100%",
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 22,
    gap: 6,
    boxShadow: "0 5px 14px #8c541624",
  },
  noteTip: {
    position: "absolute",
    bottom: 14,
    width: 12,
    height: 12,
    borderRadius: 2,
    transform: [{ rotate: "45deg" }],
  },
  noteText: { fontSize: 15, lineHeight: 19, fontWeight: "600" },
  noteAction: { textDecorationLine: "underline" },
});
