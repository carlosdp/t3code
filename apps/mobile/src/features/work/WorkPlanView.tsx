import { stripDisplayedPlanMarkdown, proposedPlanTitle } from "@t3tools/shared/proposedPlanText";
import { useGT } from "gt-react-native";
import { ScrollView, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import type { WorkCommand, WorkPlan } from "./thread-work";
import type { WorkPageColors } from "./work-page-colors";

const content = { padding: 24, paddingBottom: 12 } as const;

export function WorkPlanView({
  plan,
  colors,
}: {
  readonly plan: WorkPlan;
  readonly colors: WorkPageColors;
}) {
  const gt = useGT();
  const { nativeTextStyle } = useMarkdownPreviewStyles();
  if (plan.kind === "proposal") {
    return (
      <ScrollView contentInsetAdjustmentBehavior="never" contentContainerStyle={content}>
        <AppText accessibilityRole="header" className="pb-3 text-lg font-t3-bold">
          {proposedPlanTitle(plan.markdown) ?? gt`Proposed plan`}
        </AppText>
        <SelectableMarkdownText
          markdown={stripDisplayedPlanMarkdown(plan.markdown)}
          textStyle={nativeTextStyle}
          onLinkPress={(href) => void tryOpenWebLink(href, "markdown-link")}
        />
      </ScrollView>
    );
  }
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={{ ...content, gap: 18 }}
    >
      {plan.steps.map((step) => {
        const running = step.status === "running";
        const completed = step.status === "completed";
        return (
          <View
            key={step.id}
            accessible
            accessibilityLabel={
              completed
                ? gt`Done: ${{ step: step.text }}`
                : running
                  ? gt`In progress: ${{ step: step.text }}`
                  : step.text
            }
            style={{ flexDirection: "row", gap: 12 }}
          >
            <SymbolView
              name={
                completed ? "checkmark.circle.fill" : running ? "circle.inset.filled" : "circle"
              }
              size={22}
              weight="semibold"
              tintColor={completed ? colors.done : running ? colors.ink : colors.quiet}
            />
            <AppText
              className={running ? "font-t3-bold" : undefined}
              style={{
                flex: 1,
                color: completed ? colors.quiet : colors.ink,
                fontSize: 17,
                lineHeight: 23,
              }}
            >
              {step.text}
            </AppText>
          </View>
        );
      })}
    </ScrollView>
  );
}

export function WorkCommandView({
  command,
  colors,
}: {
  readonly command: WorkCommand;
  readonly colors: WorkPageColors;
}) {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={{ ...content, gap: 14 }}
    >
      {command.title ? (
        <AppText className="text-lg font-t3-bold" style={{ color: colors.ink }}>
          {command.title}
        </AppText>
      ) : null}
      <View style={{ padding: 14, borderRadius: 16, backgroundColor: colors.track }}>
        <AppText selectable className="font-mono text-sm" style={{ color: colors.ink }}>
          {command.input}
        </AppText>
      </View>
      {command.output ? (
        <AppText selectable className="font-mono text-xs" style={{ color: colors.quiet }}>
          {command.output}
        </AppText>
      ) : null}
    </ScrollView>
  );
}
