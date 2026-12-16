import { useAtomValue } from "@effect/atom-react";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { arrayElementsEqual } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { useLocale, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";

import { environmentCatalog } from "../../connection/catalog";
import { useNowAfter } from "../../lib/clock";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { environmentProjects } from "../../state/projects";
import { environmentSession } from "../../state/session";
import { environmentThreadShells } from "../../state/threads";
import { useHomeListOptions } from "../home/home-list-options";
import { buildHomeProjectScopes, resolveHomeProjectFilterScope } from "../home/homeThreadList";
import { threadRowStatusLabel } from "../threads/thread-list-items";
import {
  isSpaceCandidate,
  reconcileSpaceGroups,
  selectSpaceGroups,
  type SpaceGroup,
} from "./space-threads";

export type { SpaceGroup, SpaceMember } from "./space-threads";

const EMPTY_ENVIRONMENT_SET: ReadonlySet<EnvironmentId> = new Set();
const EMPTY_DEADLINES: readonly number[] = [];
const NO_SCOPED_PROJECTS_ATOM = Atom.make<ReadonlySet<string> | null>(null);

const environmentsAtom = Atom.make((get) =>
  Array.from(enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom))),
).pipe(Atom.withEquality(arrayElementsEqual<EnvironmentId>));

const environmentSetAtom = Atom.make((get): ReadonlySet<EnvironmentId> => {
  const environments = get(environmentsAtom);
  return environments.length === 0 ? EMPTY_ENVIRONMENT_SET : new Set(environments);
});

// Keep cached rows through a reconnect, but drop them when the host denies read access.
const deniedEnvironmentsAtom = Atom.make((get) =>
  get(environmentsAtom).filter((id) =>
    sessionDeniesScope(get(environmentSession.sessionStateAtom(id)), AuthOrchestrationReadScope),
  ),
).pipe(Atom.withEquality(arrayElementsEqual<EnvironmentId>));

const deniedEnvironmentSetAtom = Atom.make((get): ReadonlySet<EnvironmentId> => {
  const denied = get(deniedEnvironmentsAtom);
  return denied.length === 0 ? EMPTY_ENVIRONMENT_SET : new Set(denied);
});

const snoozeDeadlinesAtom = Atom.make((get): readonly number[] => {
  const denied = get(deniedEnvironmentSetAtom);
  let deadlines: number[] | undefined;
  for (const thread of get(environmentThreadShells.quietThreadShellsAtom)) {
    if (thread.snoozedUntil === null || !isSpaceCandidate(thread, denied)) continue;
    const wakeAtMs = Date.parse(thread.snoozedUntil);
    if (!Number.isFinite(wakeAtMs)) continue;
    (deadlines ??= []).push(wakeAtMs);
  }
  if (!deadlines) return EMPTY_DEADLINES;
  deadlines.sort((left, right) => left - right);
  let unique = 1;
  for (let i = 1; i < deadlines.length; i++) {
    if (deadlines[i] !== deadlines[unique - 1]) deadlines[unique++] = deadlines[i]!;
  }
  deadlines.length = unique;
  return deadlines;
}).pipe(Atom.withEquality(arrayElementsEqual<number>));

function sameOptionalStringSet(
  left: ReadonlySet<string> | null,
  right: ReadonlySet<string> | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null || left.size !== right.size) return false;
  for (const value of left) {
    if (!right.has(value)) return false;
  }
  return true;
}

function nextDeadlineAfter(deadlines: readonly number[], afterMs: number): number | null {
  for (const wakeAtMs of deadlines) {
    if (wakeAtMs > afterMs) return wakeAtMs;
  }
  return null;
}

function useSpaceScope() {
  const environments = useAtomValue(environmentSetAtom);
  const { options } = useHomeListOptions(environments);
  const { selectedEnvironmentId: environmentId, selectedProjectKey, projectGroupingMode } = options;
  const scopedProjectKeysAtom = useMemo(
    () =>
      selectedProjectKey === null
        ? NO_SCOPED_PROJECTS_ATOM
        : Atom.make((get): ReadonlySet<string> | null => {
            const projects = get(environmentProjects.projectsAtom);
            const scope = resolveHomeProjectFilterScope(
              buildHomeProjectScopes({ projects, environmentId, projectGroupingMode }),
              projects,
              { selectedProjectKey, projectGroupingMode },
            );
            return scope
              ? new Set(
                  scope.projectRefs.map((ref) =>
                    scopedProjectKey(ref.environmentId, ref.projectId),
                  ),
                )
              : null;
          }).pipe(Atom.withEquality(sameOptionalStringSet)),
    [environmentId, selectedProjectKey, projectGroupingMode],
  );
  const scopedProjectKeys = useAtomValue(scopedProjectKeysAtom);
  return { environmentId, scopedProjectKeys };
}

function useSpaceNow(): string {
  const mountedAtMs = useNowAfter(null);
  const [latestMs, setLatestMs] = useState(mountedAtMs);
  const nextWakeMs = useAtomValue(snoozeDeadlinesAtom, (deadlines) =>
    nextDeadlineAfter(deadlines, latestMs),
  );
  const afterWakeMs = useNowAfter(nextWakeMs);
  const nowMs = Math.max(latestMs, afterWakeMs);
  if (nowMs !== latestMs) setLatestMs(nowMs);
  return new Date(nowMs).toISOString();
}

function createActivityResolver(resolve: ReturnType<typeof useMessages>, _locale: string) {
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
  const locale = useLocale();
  const { environmentId, scopedProjectKeys } = useSpaceScope();
  const now = useSpaceNow();
  const activity = useMemo(() => createActivityResolver(resolve, locale), [resolve, locale]);
  const groupsAtom = useMemo(
    () =>
      Atom.make((get): readonly SpaceGroup[] => {
        const next = selectSpaceGroups({
          environmentId,
          scopedProjectKeys,
          threads: get(environmentThreadShells.quietThreadShellsAtom),
          delegatedUnderParent: get(environmentThreadShells.delegatedUnderParentAtom),
          deniedEnvironments: get(deniedEnvironmentSetAtom),
          now,
          activity,
        });
        const previous = Option.getOrNull(get.self<readonly SpaceGroup[]>());
        return previous !== null ? reconcileSpaceGroups(previous, next) : next;
      }),
    [environmentId, scopedProjectKeys, now, activity],
  );
  return useAtomValue(groupsAtom);
}
