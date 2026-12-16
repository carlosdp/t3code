import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { createListedThreadGroupsCache } from "@t3tools/client-runtime/state/thread-groups";
import { threadSelectionKey } from "@t3tools/client-runtime/state/thread-selection";
import { useState, type ReactNode } from "react";

import { Menu } from "../../components/ui/Menu";
import { uuidv4 } from "../../lib/uuid";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { usePendingThreadOrder } from "../../state/thread-order";
import type { ThreadRowPermissions } from "../../state/thread-row-permissions";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { useQueuedThreadKeys } from "../../state/use-thread-outbox";
import type { useThreadListActions } from "../home/useThreadListActions";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { useThreadRowMenu } from "../threads/thread-list-items";
import { getThreadListOrderedSection } from "../threads/threadList";
import { computeThreadMoveAvailability } from "../threads/threadOrder";
import { useThreadListShelfPreferences } from "../threads/use-thread-list-shelf-preferences";

export function SpaceMoreMenu(props: {
  readonly thread: EnvironmentThreadShell;
  readonly permissions: ThreadRowPermissions;
  readonly actions: ReturnType<typeof useThreadListActions>;
  readonly now: string;
  readonly label: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const { thread, actions } = props;
  const id = thread.environmentId;
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  const workspace = useWorkspaceTabControls();
  const environments = useAtomValue(threadListEnvironmentsAtom);
  const threads = useAtomValue(steadyNavigationThreadShellsAtom);
  const [listedGroups] = useState(createListedThreadGroupsCache);
  const { workingShelfEnabled, boringSidebarEnabled } = useThreadListShelfPreferences();
  const pendingOrder = usePendingThreadOrder();
  const queuedThreadKeys = useQueuedThreadKeys();
  const pinned = thread.pinnedAt != null;
  const section = pinned ? "pinned" : "active";
  const reorderableEnvironmentIds = pinned
    ? environments.pinReorderEnvironmentIds
    : environments.activeReorderEnvironmentIds;
  const reorderSupported =
    (pinned || (!workingShelfEnabled && !boringSidebarEnabled)) &&
    reorderableEnvironmentIds.has(id);
  const move =
    reorderSupported && !pendingOrder
      ? computeThreadMoveAvailability({
          allThreads: threads,
          section,
          pendingOrder,
          reorderableEnvironmentIds,
          ordered: getThreadListOrderedSection({
            threads,
            section,
            now: props.now,
            queuedThreadKeys,
            settlementEnvironmentIds: environments.settlementEnvironmentIds,
            snoozeEnvironmentIds: environments.snoozeEnvironmentIds,
          }),
        }).get(threadSelectionKey(thread))
      : undefined;
  const { menuActions, handleMenuAction } = useThreadRowMenu({
    thread,
    variant: thread.settledOverride === "settled" ? "slim" : "card",
    ...props.permissions,
    threadGroups: listedGroups(threads),
    settlementSupported: environments.settlementEnvironmentIds.has(id),
    snoozeSupported: false,
    snoozePresets: undefined,
    resolvedSnoozePresets: undefined,
    snoozePresetMinute: undefined,
    titleRegenerationSupported: environments.titleRegenerationEnvironmentIds.has(id),
    autoSettleOptOutSupported: environments.autoSettleOptOutEnvironmentIds.has(id),
    pinningSupported: environments.pinningEnvironmentIds.has(id),
    reorderSupported,
    canMoveUp: move?.canMoveUp === true,
    canMoveDown: move?.canMoveDown === true,
    onMoveThread: actions.moveThread,
    onPinThread: actions.pinThread,
    onUnpinThread: actions.unpinThread,
    onSetThreadAutoSettle: actions.setThreadAutoSettle,
    onArchiveThread: actions.archiveThread,
    onDeleteThread: actions.confirmDeleteThread,
    onRenameThread: actions.renameThread,
    onRegenerateThreadTitle: actions.regenerateThreadTitle,
    onSettleThread: actions.settleThread,
    onUnsettleThread: actions.unsettleThread,
    onSnoozeThread: actions.snoozeThread,
    onUnsnoozeThread: actions.unsnoozeThread,
    onStartMultiSelect: (selected) => {
      workspace?.cancelSearch("threads");
      selectTab("threads");
      workspace?.dispatch({ type: "selectThread", key: threadSelectionKey(selected) });
    },
    onNewThreadOnBranch: (source) => {
      navigation.dispatch(
        StackActions.push("Thread", {
          draft: {
            requestId: uuidv4(),
            environmentId: source.environmentId,
            projectId: source.projectId,
            branch: source.branch,
            worktreePath: source.worktreePath,
          },
        }),
      );
    },
  });

  // Space already displays triage actions and supplies the outer More button.
  const items = menuActions.flatMap((action) =>
    action.id === "more"
      ? (action.subactions ?? [])
      : action.id === "settle" || action.id === "snooze"
        ? []
        : [action],
  );
  return (
    <Menu
      accessibilityLabel={props.label}
      actions={items}
      onPressAction={(event) => {
        props.onClose();
        handleMenuAction(event);
      }}
    >
      {props.children}
    </Menu>
  );
}
