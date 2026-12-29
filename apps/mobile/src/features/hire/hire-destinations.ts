import {
  isPickableProjectMember,
  pickableProjectGroups,
} from "@t3tools/client-runtime/state/project-grouping";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { MessageResolver } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import {
  DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS,
  resolveMobileProjectGroupingSettings,
} from "../../state/project-grouping";
import { environmentProjects } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import { environmentSession } from "../../state/session";
import { environmentThreadShells } from "../../state/threads";
import { workspaceConnections } from "../../state/workspace";
import { buildHomeProjectScopes, sortHomeProjectScopes } from "../home/homeThreadList";
import { newTaskFilteredProject } from "../threads/new-task-project-selection";
import { readNewTaskDestination } from "../threads/read-new-task-destination";
import { voiceInputAvailableAtom } from "../voice-input/VoiceInputProvider";

export interface HireDestination {
  readonly key: string;
  readonly title: string;
  readonly project: EnvironmentProject;
  /** Named only where projects span several computers. */
  readonly machine: string | null;
}

/** Projects a thread may start in. An offline computer counts: its thread waits in the outbox. */
const startableProjectsAtom = Atom.make((get) => {
  const allowed = new Map<EnvironmentId, boolean>();
  return get(environmentProjects.projectsAtom).filter((project) => {
    if (!isPickableProjectMember(project)) return false;
    const { environmentId } = project;
    if (!allowed.has(environmentId))
      allowed.set(
        environmentId,
        !sessionDeniesScope(
          get(environmentSession.sessionStateAtom(environmentId)),
          AuthOrchestrationOperateScope,
        ),
      );
    return allowed.get(environmentId)!;
  });
}).pipe(Atom.withLabel("mobile:hire:projects"));

/** Whether holding New chat has anything to offer. Otherwise it stays the plain button it was. */
export const hireOfferedAtom = Atom.make(
  (get) => get(voiceInputAvailableAtom) && get(startableProjectsAtom).length > 0,
).pipe(Atom.withLabel("mobile:hire:offered"));

/**
 * The projects to choose from, New chat's own first, then as the project picker lists them.
 * Read once per hold, so nothing moves under the thumb.
 */
export function readHireDestinations(resolve: MessageResolver) {
  const read = appAtomRegistry.get.bind(appAtomRegistry);
  const projects = read(startableProjectsAtom);
  const saved = read(mobilePreferencesAtom);
  const { sidebarProjectGroupingMode: projectGroupingMode } = AsyncResult.isSuccess(saved)
    ? resolveMobileProjectGroupingSettings(saved.value)
    : DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS;
  const environments = read(workspaceConnections.environmentsAtom);
  const connected = new Set(
    environments
      .filter((environment) => environment.connectionState === "connected")
      .map((environment) => environment.environmentId),
  );
  const { draft } = readNewTaskDestination({
    projects: read(environmentProjects.projectsAtom),
    projectGroupingMode,
  });
  const usualRef = draft.projectId === undefined ? undefined : draft;
  const isUsual = (project: EnvironmentProject) =>
    project.id === usualRef?.projectId && project.environmentId === usualRef?.environmentId;

  const configs = read(environmentServerConfigsAtom);
  const isScratch = (project: EnvironmentProject) =>
    isScratchProject(project, configs.get(project.environmentId)?.scratchWorkspaceRoot);
  const scopes = pickableProjectGroups(
    sortHomeProjectScopes({
      scopes: buildHomeProjectScopes(
        { projects, environmentId: null, projectGroupingMode },
        resolve,
      ),
      threads: read(environmentThreadShells.threadShellsAtom),
      pendingTasks: [],
      projectSortOrder: "updated_at",
    }),
  ).filter((scope) => scope.projects.some(isUsual) || !scope.projects.every(isScratch));

  const several = new Set(projects.map((project) => project.environmentId)).size > 1;
  const destinations = scopes.flatMap((scope): HireDestination[] => {
    const target = newTaskFilteredProject(scope, null, connected, usualRef);
    const project = scope.projects.find(
      (candidate) =>
        candidate.id === target?.projectId && candidate.environmentId === target.environmentId,
    );
    if (!project) return [];
    const machine = environments.find((entry) => entry.environmentId === project.environmentId);
    return [
      {
        key: scope.key,
        title: scope.title,
        project,
        machine: several ? (machine?.environmentLabel ?? null) : null,
      },
    ];
  });
  const usual = destinations.findIndex(({ project }) => isUsual(project));
  return {
    destinations:
      usual > 0
        ? [destinations[usual]!, ...destinations.filter((_, index) => index !== usual)]
        : destinations,
    /** New chat has a project of its own, listed first. Without one it would ask. */
    hasUsual: usual >= 0,
  };
}
