import { useAtomValue } from "@effect/atom-react";
import {
  approvalTextParts,
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  pushHooksApprovalRows,
  type ApprovalTextPart,
  type ThreadPendingApproval,
} from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { cn } from "../../lib/cn";
import { useTurnItemDetail } from "../../state/queries";
import { environmentThreadDetails } from "../../state/threads";
import type { ReviewRenderableFile } from "../review/reviewModel";
import { changedFiles, requestedChange } from "./desk-change";
import { DeskScroll, useDeskColors } from "./DeskAnswers";

/** What an approval would do, word for word. */
export function Evidence({
  threadRef,
  approval,
  onOverflow,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly approval: ThreadPendingApproval;
  readonly onOverflow: (overflow: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const colors = useDeskColors();
  const [explaining, setExplaining] = useState(false);
  const { pushHooks, reason, fullAccessOverride } = approval;
  const parts = !pushHooks && approval.detail ? approvalTextParts(approval.detail) : null;
  const warning = approval.options?.find((option) => option.warning)?.warning;
  const files = approval.requestKind === "file-change";
  if (!parts && !pushHooks && !reason && !warning && !fullAccessOverride && !files) return null;
  return (
    <DeskScroll
      onOverflow={onOverflow}
      style={[styles.paper, { backgroundColor: colors.paper }]}
      contentStyle={styles.content}
    >
      {pushHooks
        ? pushHooksApprovalRows(pushHooks, m).map((row, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- rows never reorder and two hooks may read alike
            <View key={index}>
              <AppText className="text-xs" style={{ color: colors.soft }}>
                {row.name ? `${row.label}  ${row.name}` : row.label}
              </AppText>
              <AppText selectable className="font-mono text-sm" style={{ color: colors.ink }}>
                {row.code}
              </AppText>
            </View>
          ))
        : null}
      {parts ? <Prompt parts={parts.parts} /> : null}
      {parts && parts.hiddenLength > 0 ? (
        <>
          <AppText className="text-xs text-warning-foreground">
            {gt`${plural(
              { count: parts.hiddenLength },
              {
                one: part`… ${{ hidden: parts.hiddenLength.toLocaleString(locale) }} character in the middle is not shown.`,
                other: part`… ${{ hidden: parts.hiddenLength.toLocaleString(locale) }} characters in the middle are not shown.`,
              },
            )} The text ends with:`}
          </AppText>
          <Prompt parts={parts.tail} />
        </>
      ) : null}
      {files ? <Changes threadRef={threadRef} approval={approval} /> : null}
      {[reason, warning].map((text) =>
        text ? (
          <AppText key={text} className="text-xs text-warning-foreground">
            {text}
          </AppText>
        ) : null,
      )}
      {fullAccessOverride ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: explaining }}
          onPress={() => setExplaining(!explaining)}
        >
          <AppText className="font-t3-bold text-xs underline" style={{ color: colors.soft }}>
            {m(FULL_ACCESS_OVERRIDE_QUESTION)}
          </AppText>
          {explaining ? (
            <AppText className="text-xs" style={{ color: colors.soft }}>
              {fullAccessOverrideExplanation(fullAccessOverride, m)}
            </AppText>
          ) : null}
        </Pressable>
      ) : null}
    </DeskScroll>
  );
}

function Prompt({ parts }: { readonly parts: readonly ApprovalTextPart[] }) {
  const colors = useDeskColors();
  return (
    <AppText selectable className="font-mono text-sm" style={{ color: colors.ink }}>
      {parts.map((piece, index) =>
        piece.named ? (
          // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
          <AppText key={index} className="font-mono text-sm text-warning-foreground">
            {piece.text}
          </AppText>
        ) : (
          piece.text
        ),
      )}
    </AppText>
  );
}

function Changes({
  threadRef,
  approval,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly approval: ThreadPendingApproval;
}) {
  const gt = useGT();
  const m = useMessages();
  const colors = useDeskColors();
  const row = useAtomValue(environmentThreadDetails.visibleTurnItemsAtom(threadRef), (items) =>
    requestedChange(items, approval.requestId),
  );
  // The conversation's own stream leaves the diff out.
  const detail = useTurnItemDetail(
    row === null ? null : { environmentId: threadRef.environmentId, row },
  );
  const item = detail.data?.item ?? row?.item;
  const change = item?.type === "file_change" ? item : null;
  const diff = change && changedFiles(change, m);
  if (diff) {
    return (
      <>
        {diff.files.map(({ file, rows }) => (
          <ChangedFile key={file.id} file={file} rows={rows} />
        ))}
        {diff.truncated ? (
          <AppText className="text-xs text-warning-foreground">
            {gt`This change is too long to show in full.`}
          </AppText>
        ) : null}
      </>
    );
  }
  const paths = (change ? (change.changes ?? [{ path: change.fileName }]) : [])
    .map(({ path }) => path)
    .filter((path) => !approval.detail?.includes(path));
  return (
    <>
      {paths.length > 0 ? (
        <AppText selectable className="font-mono text-sm" style={{ color: colors.ink }}>
          {paths.join("\n")}
        </AppText>
      ) : null}
      <AppText className="text-xs" style={{ color: colors.soft }}>
        {row !== null && detail.data === null && detail.error === null
          ? gt`Loading the change…`
          : detail.error !== null
            ? gt`Couldn't load the change: ${{ error: detail.error }}`
            : gt`This agent hasn't sent the change itself, only what it is about.`}
      </AppText>
    </>
  );
}

function ChangedFile({
  file,
  rows,
}: {
  readonly file: ReviewRenderableFile;
  readonly rows: ReviewRenderableFile["rows"];
}) {
  const colors = useDeskColors();
  return (
    <View style={styles.file}>
      <AppText selectable className="font-mono text-xs" style={{ color: colors.ink }}>
        {file.previousPath && file.previousPath !== file.path
          ? `${file.previousPath} → ${file.path}`
          : file.path}
        {file.additions > 0 ? (
          <AppText className="font-mono text-xs text-success-foreground">
            {`  +${file.additions}`}
          </AppText>
        ) : null}
        {file.deletions > 0 ? (
          <AppText className="font-mono text-xs text-danger-foreground">
            {`  −${file.deletions}`}
          </AppText>
        ) : null}
      </AppText>
      {rows.length > 0 ? (
        <AppText selectable className="font-mono text-xs" style={{ color: colors.soft }}>
          {rows.map((row, index) => (
            <AppText
              key={row.id}
              className={cn(
                "font-mono text-xs",
                row.kind === "line" && row.change === "add" && "text-success-foreground",
                row.kind === "line" && row.change === "delete" && "text-danger-foreground",
              )}
              style={
                row.kind === "line" && row.change !== "context" ? undefined : { color: colors.soft }
              }
            >
              {(index > 0 ? "\n" : "") +
                (row.kind === "hunk"
                  ? "⋯"
                  : (row.change === "add" ? "+ " : row.change === "delete" ? "− " : "  ") +
                    row.content)}
            </AppText>
          ))}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // It gives way first. Its text scrolls, and the answers have to stay in reach.
  paper: { flexShrink: 1000, minHeight: 44, borderRadius: 14, borderCurve: "continuous" },
  content: { paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  file: { gap: 4 },
});
