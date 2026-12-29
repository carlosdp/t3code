import {
  isPendingUserInputOptionSelected,
  resolvePendingUserInputAnswer,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import {
  PROJECT_APPROVAL_LABEL,
  type ThreadPendingApproval,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
} from "@t3tools/contracts/providerPolicy";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useEnvironmentScope } from "../../state/session";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ComposerDictationButton } from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";

const light = {
  paper: "#fffdf5",
  card: "#fff0ce",
  rim: "#fff9e8",
  edge: "#ecd2a0",
  ink: "#58351e",
  soft: "#8a6547",
  attention: "#ed9223",
  done: "#098571",
  shadow: "0 4px 0 #d79b53, 0 12px 28px #90551938",
  lift: "0 5px 14px #8c541624",
} as const;
const night = {
  paper: "#513c2e",
  card: "#39291f",
  rim: "#bc8d62",
  edge: "#6b4f3b",
  ink: "#fff2de",
  soft: "#d3b698",
  attention: "#ed9223",
  done: "#70e4c8",
  shadow: "0 4px 0 #271a11, 0 12px 28px #130e0b55",
  lift: "0 5px 14px #130e0b44",
} as const;

export function useDeskColors() {
  return useAppearancePreferences().themeAppearance === "dark" ? night : light;
}

export function ApprovalAnswers({
  approval,
  environmentId,
  chosen,
  busy,
  disabled,
  onDecide,
}: {
  readonly approval: ThreadPendingApproval;
  readonly environmentId: EnvironmentId;
  readonly chosen: string | undefined;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onDecide: (decision: ProviderApprovalDecision) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const canRemember = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const options: readonly ProviderApprovalOption[] = approval.options ?? [
    { decision: "accept", label: gt`Allow once` },
    { decision: "acceptForSession", label: gt`Allow session` },
    {
      decision: "decline",
      label: gt({ context: "verb, rejects the approval request" })`Decline`,
    },
  ];
  const [first, ...others] = options.filter(({ scope }) => scope !== "project" || canRemember);
  const choice = (option: ProviderApprovalOption, big: boolean) => (
    <Answer
      key={option.decision}
      label={option.scope === "project" ? m(PROJECT_APPROVAL_LABEL) : option.label}
      primary={big && option.decision === "accept"}
      busy={busy && chosen === option.decision}
      faded={chosen === undefined ? disabled : chosen !== option.decision}
      disabled={disabled}
      grow={!big}
      onPress={() => onDecide(option.decision)}
    />
  );
  return (
    <>
      {first ? choice(first, true) : null}
      <View style={styles.pair}>{others.map((option) => choice(option, false))}</View>
    </>
  );
}

export function QuestionAnswers({
  question,
  draft,
  chosen,
  busy,
  disabled,
  onChoose,
  onReply,
}: {
  readonly question: ThreadUserInputQuestion;
  readonly draft: PendingUserInputDraftAnswer | undefined;
  readonly chosen: string | undefined;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onChoose: (value: string, label: string) => void;
  readonly onReply: () => void;
}) {
  const written = question.allowCustomAnswer === false ? "" : (draft?.customAnswer?.trim() ?? "");
  return (
    <>
      {question.options.map((option) => {
        const value = option.value ?? option.label.trim();
        const selected =
          chosen === value || isPendingUserInputOptionSelected(question, draft, value);
        return (
          <Answer
            key={value}
            label={option.label}
            detail={option.description === option.label ? undefined : option.description}
            checked={question.multiSelect ? selected : undefined}
            selected={selected}
            busy={busy && chosen === value}
            faded={chosen === undefined ? disabled : !selected}
            disabled={disabled}
            onPress={() => onChoose(value, option.label)}
          />
        );
      })}
      {written ? <Answer label={written} selected disabled={disabled} onPress={onReply} /> : null}
    </>
  );
}

/** Goes on where a tap on an option does not. It stays in reach while the options scroll. */
export function QuestionNext({
  question,
  draft,
  last,
  busy,
  disabled,
  onPress,
}: {
  readonly question: ThreadUserInputQuestion;
  readonly draft: PendingUserInputDraftAnswer | undefined;
  readonly last: boolean;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const answered = resolvePendingUserInputAnswer(question, draft) !== null;
  const skippable = question.required === false && !draft?.attachmentsBlocked;
  if (!question.multiSelect && !answered && !skippable) return null;
  const blocked = disabled || !(answered || skippable);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: blocked, busy }}
      disabled={blocked}
      onPress={onPress}
      className="bg-primary"
      style={({ pressed }) => [
        styles.next,
        blocked && !busy && styles.faded,
        pressed && styles.pressed,
      ]}
    >
      {busy ? (
        <AppActivityIndicator size="small" colorClassName="accent-primary-foreground" />
      ) : (
        <AppText className="font-t3-bold text-base text-primary-foreground">
          {!answered && skippable
            ? gt({ context: "verb, leaves an optional question unanswered" })`Skip`
            : last
              ? gt`Send`
              : gt`Next`}
        </AppText>
      )}
    </Pressable>
  );
}

export function ReplyField({
  ownerKey,
  title,
  placeholder,
  initial,
  note,
  optional,
  last,
  busy,
  disabled,
  fill,
  actions,
  onChange,
  onSend,
}: {
  readonly ownerKey: string;
  readonly title: string;
  readonly placeholder: string;
  readonly initial: string;
  readonly note: ReactNode;
  readonly optional: boolean;
  readonly last: boolean;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly fill: boolean;
  readonly actions: ReactNode;
  readonly onChange: (text: string) => void;
  readonly onSend: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useDeskColors();
  const [text, setText] = useState(initial);
  const [selection, setSelection] = useState<ComposerEditorSelection>({
    start: initial.length,
    end: initial.length,
  });
  const change = (next: string) => {
    setText(next);
    onChange(next);
  };
  const voice = useVoiceInputController({
    ownerKey,
    label: title,
    selection,
    readDraftMessage: () => text,
    onChangeSelection: setSelection,
    onChangeDraftMessage: change,
    disabled,
  });
  const { discard } = voice;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the shared recorder must release this draft when the field closes
  useEffect(() => discard, [discard]);
  const status = resolveVoiceComposerPresentation(voice.state, m).statusLabel;
  const blocked = (text.trim().length === 0 && !optional) || voice.isBusy || disabled;
  return (
    <View style={[styles.reply, fill && styles.fill]}>
      <TextInput
        autoFocus
        accessibilityLabel={placeholder}
        multiline
        value={text}
        onChangeText={change}
        selection={selection}
        onSelectionChange={({ nativeEvent }) => setSelection(nativeEvent.selection)}
        readOnly={disabled || voice.freezesEditor}
        placeholder={status ?? placeholder}
        placeholderTextColor={colors.soft}
        textAlignVertical="top"
        className="font-sans text-base"
        style={[
          styles.field,
          fill ? styles.fill : styles.freeField,
          { color: colors.ink, backgroundColor: colors.paper },
        ]}
      />
      {note}
      <View style={styles.replyBar}>
        <View style={styles.replyActions}>{actions}</View>
        <ComposerDictationButton
          size="large"
          state={voice.state}
          statusLabel={status}
          isAvailable={voice.isAvailable}
          disabled={disabled}
          onStart={voice.start}
          onStop={voice.stop}
          onCancel={voice.cancel}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={last ? gt`Send` : gt`Next`}
          accessibilityState={{ disabled: blocked, busy }}
          disabled={blocked}
          onPress={onSend}
          className="bg-primary"
          style={({ pressed }) => [
            styles.send,
            blocked && !busy && styles.faded,
            pressed && styles.pressed,
          ]}
        >
          {busy ? (
            <AppActivityIndicator size="small" colorClassName="accent-primary-foreground" />
          ) : (
            <SymbolView
              name={last ? "arrow.up" : "arrow.right"}
              weight="bold"
              size={19}
              tintColorClassName="accent-primary-foreground"
            />
          )}
        </Pressable>
      </View>
    </View>
  );
}

export function Answer({
  label,
  detail,
  primary = false,
  checked,
  selected,
  busy,
  faded,
  disabled,
  grow,
  onPress,
}: {
  readonly label: string;
  readonly detail?: string | undefined;
  readonly primary?: boolean;
  /** Set where several can be chosen. */
  readonly checked?: boolean | undefined;
  readonly selected?: boolean;
  readonly busy?: boolean;
  readonly faded?: boolean;
  readonly disabled?: boolean;
  readonly grow?: boolean;
  readonly onPress: () => void;
}) {
  const colors = useDeskColors();
  return (
    <Pressable
      accessibilityRole={checked === undefined ? "button" : "checkbox"}
      accessibilityState={{
        disabled: disabled === true,
        ...(busy ? { busy } : {}),
        ...(checked === undefined ? (selected ? { selected } : {}) : { checked }),
      }}
      disabled={disabled}
      onPress={onPress}
      className={primary ? "bg-primary" : undefined}
      style={({ pressed }) => [
        styles.answer,
        primary ? styles.primary : { backgroundColor: colors.paper, borderColor: colors.edge },
        grow && styles.grow,
        checked !== undefined && styles.checkable,
        faded && styles.faded,
        pressed && styles.pressed,
      ]}
    >
      {busy ? (
        <AppActivityIndicator
          size="small"
          colorClassName={primary ? "accent-primary-foreground" : "accent-foreground-muted"}
        />
      ) : selected || checked !== undefined ? (
        <SymbolView
          name={selected ? "checkmark.circle.fill" : "circle"}
          size={22}
          tintColor={selected ? colors.done : colors.soft}
        />
      ) : null}
      <View style={styles.answerText}>
        <AppText
          className={cn(
            "font-t3-bold text-base",
            checked === undefined && "text-center",
            primary && "text-primary-foreground",
          )}
          style={primary ? undefined : { color: colors.ink }}
        >
          {label}
        </AppText>
        {detail ? (
          <AppText
            className={cn("text-xs", checked === undefined && "text-center")}
            style={{ color: colors.soft }}
          >
            {detail}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

export function Quiet({
  label,
  hint,
  onPress,
}: {
  readonly label: string;
  /** Says it in full where the button has no room to. */
  readonly hint?: string;
  readonly onPress: () => void;
}) {
  const colors = useDeskColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={hint ?? label}
      onPress={onPress}
      style={({ pressed }) => [styles.quiet, pressed && styles.pressed]}
    >
      <AppText className="font-t3-medium text-sm" style={{ color: colors.soft }} numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

/** Scrolls what does not fit, and says so to the card, which can then offer more room. */
export function DeskScroll({
  children,
  onOverflow,
  style,
  contentStyle,
}: {
  readonly children: ReactNode;
  readonly onOverflow: (overflow: boolean) => void;
  readonly style?: object;
  readonly contentStyle?: object;
}) {
  // Both sizes can arrive in one batch, before a render.
  const size = useRef({ box: 0, content: 0 });
  const measure = (change: { box: number } | { content: number }) => {
    const { box, content } = (size.current = { ...size.current, ...change });
    if (box > 0 && content > 0) onOverflow(content > box + 6);
  };
  return (
    <ScrollView
      alwaysBounceVertical={false}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      style={[styles.scroll, style]}
      contentContainerStyle={contentStyle}
      onLayout={({ nativeEvent }) => measure({ box: nativeEvent.layout.height })}
      onContentSizeChange={(_width, height) => measure({ content: height })}
    >
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  faded: { opacity: 0.42 },
  fill: { flex: 1 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  pair: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  answer: {
    minHeight: 50,
    borderRadius: 25,
    borderCurve: "continuous",
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  primary: { minHeight: 56, borderRadius: 28, borderWidth: 0 },
  checkable: { justifyContent: "flex-start" },
  answerText: { flexShrink: 1, gap: 1 },
  grow: { flexGrow: 1, flexBasis: "40%" },
  quiet: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  next: {
    minHeight: 44,
    minWidth: 82,
    borderRadius: 22,
    paddingHorizontal: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  reply: { flexShrink: 1, padding: 12, gap: 6 },
  field: {
    borderRadius: 16,
    borderCurve: "continuous",
    paddingHorizontal: 14,
    paddingTop: 11,
    paddingBottom: 11,
  },
  freeField: { minHeight: 92, maxHeight: 220, flexShrink: 1 },
  replyBar: { flexDirection: "row", alignItems: "center", gap: 8 },
  replyActions: { flex: 1, flexDirection: "row", flexWrap: "wrap" },
  send: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
});
