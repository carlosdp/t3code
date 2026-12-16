import { useAtomValue } from "@effect/atom-react";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { arrayElementsEqual } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";

import { environmentCatalog } from "../../connection/catalog";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { useProjects } from "../../state/entities";
import { environmentSession } from "../../state/session";
import { environmentThreadShells } from "../../state/threads";
import { useHomeListOptions } from "../home/home-list-options";
import { buildHomeProjectScopes, resolveHomeProjectFilterScope } from "../home/homeThreadList";
import { threadRowStatusLabel } from "../threads/thread-list-items";
import { threadListLayoutTime } from "../threads/threadList";
import { useThreadListNow } from "../threads/use-thread-list-now";
import { selectSpaceGroups, type SpaceGroup } from "./space-threads";

export type { SpaceGroup, SpaceMember } from "./space-threads";

const environmentsAtom = Atom.make((get) =>
  Array.from(enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom))),
).pipe(Atom.withEquality(arrayElementsEqual<EnvironmentId>));

// Keep cached rows through a reconnect, but drop them when the host denies read access.
const deniedEnvironmentsAtom = Atom.make((get) =>
  get(environmentsAtom).filter((id) =>
    sessionDeniesScope(get(environmentSession.sessionStateAtom(id)), AuthOrchestrationReadScope),
  ),
).pipe(Atom.withEquality(arrayElementsEqual<EnvironmentId>));

function useSpaceScope() {
  const resolve = useMessages();
  const environments = useAtomValue(environmentsAtom);
  const { options } = useHomeListOptions(new Set(environments));
  const projects = useProjects();
  const { selectedEnvironmentId: environmentId, selectedProjectKey, projectGroupingMode } = options;
  const scope =
    selectedProjectKey === null
      ? null
      : resolveHomeProjectFilterScope(
          buildHomeProjectScopes({ projects, environmentId, projectGroupingMode }, resolve),
          projects,
          { selectedProjectKey, projectGroupingMode },
        );
  return {
    environmentId,
    scopedProjectKeys:
      scope &&
      new Set(scope.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId))),
  };
}

function useSpaceLayoutTime(threads: readonly EnvironmentThreadShell[]) {
  const now = useThreadListNow(threads);
  return threadListLayoutTime({ threads, now, searchQuery: "" });
}

function createActivityResolver(resolve: ReturnType<typeof useMessages>) {
  const labels = new Map<ThreadListStatus | "goal", string | undefined>();
  return (status: ThreadListStatus, thread: EnvironmentThreadShell) => {
    const goalActive = status === "working" && thread.goal?.status === "active";
    const key = goalActive ? "goal" : status;
    if (!labels.has(key)) {
      const label = threadRowStatusLabel(status, { goalActive, unread: false })?.label;
      labels.set(key, label == null ? undefined : resolve(label));
    }
    return labels.get(key);
  };
}

export function useSpaceThreads(): readonly SpaceGroup[] {
  const resolve = useMessages();
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const delegatedUnderParent = useAtomValue(environmentThreadShells.delegatedUnderParentAtom);
  const denied = useAtomValue(deniedEnvironmentsAtom);
  const scope = useSpaceScope();
  const now = useSpaceLayoutTime(threads);
  return selectSpaceGroups({
    ...scope,
    threads,
    delegatedUnderParent,
    deniedEnvironments: new Set(denied),
    now,
    activity: createActivityResolver(resolve),
  });
}
