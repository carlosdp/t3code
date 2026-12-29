import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { SidebarProjectGroupingMode } from "@t3tools/contracts/settings";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { readNewThreadProject } from "../../state/new-thread-project";
import { mobilePreferencesAtom } from "../../state/preferences";
import { workspaceConnections } from "../../state/workspace";
import { buildHomeProjectScopes, resolveHomeProjectFilterScope } from "../home/homeThreadList";
import {
  newTaskDestination,
  newTaskFilteredProject,
  newTaskListEnvironmentId,
} from "./new-task-project-selection";

/** Where New chat would start right now: the open thread's project, the list's filter, or the last used. */
export function readNewTaskDestination(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly projectGroupingMode: SidebarProjectGroupingMode;
  readonly currentProject?: Parameters<typeof newTaskDestination>[0]["currentProject"];
}) {
  const { projects, projectGroupingMode } = input;
  const preferences = appAtomRegistry.get(mobilePreferencesAtom);
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  const listFilters = saved?.threadListFilters;
  const environments = appAtomRegistry.get(workspaceConnections.environmentsAtom);
  const listEnvironmentId = newTaskListEnvironmentId(listFilters?.environmentId, environments);
  const filteredScope = resolveHomeProjectFilterScope(
    buildHomeProjectScopes({ projects, environmentId: listEnvironmentId, projectGroupingMode }),
    projects,
    { selectedProjectKey: listFilters?.projectKey ?? null, projectGroupingMode },
  );
  const connectedEnvironmentIds = new Set(
    environments
      .filter((environment) => environment.connectionState === "connected")
      .map((environment) => environment.environmentId),
  );
  return newTaskDestination({
    projects,
    requestId: uuidv4(),
    useLastProject: saved?.useLastProjectForNewThreads,
    currentProject: input.currentProject,
    filteredProject: filteredScope
      ? newTaskFilteredProject(
          filteredScope,
          listEnvironmentId,
          connectedEnvironmentIds,
          saved?.lastThreadProject,
        )
      : undefined,
    lastProject: saved?.lastThreadProject,
    onReadyMachine: readNewThreadProject,
  });
}
