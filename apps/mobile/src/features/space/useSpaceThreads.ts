import { useAtomValue } from "@effect/atom-react";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { arrayElementsEqual } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isProjectFaviconFallbackUrl } from "@t3tools/shared/projectFavicon";
import { resolveProjectFaviconColorScheme } from "@t3tools/shared/projectFaviconColorScheme";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useLocale, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";

import { environmentCatalog } from "../../connection/catalog";
import { useNowAfter, useNowMinuteMs } from "../../lib/clock";
import { downscaleProjectFavicon } from "../../lib/projectFaviconDatabaseCache";
import {
  projectAutoMonogram,
  resolveProjectIconGlyph,
  resolveProjectIconSymbol,
} from "../../lib/projectIcon";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { readProjectChipImage, type TileGlyph } from "../../native/ProjectChipIconImages";
import { projectFaviconUrlAtom } from "../../state/assets";
import { environmentProjects } from "../../state/projects";
import { environmentSession } from "../../state/session";
import { environmentThreadShells, staleThreadRowEnvironmentIdsAtom } from "../../state/threads";
import { savedEnvironmentLabelsAtom } from "../../state/use-remote-environment-registry";
import { useHomeListOptions } from "../home/home-list-options";
import {
  buildHomeProjectScopes,
  homeProjectIconFallbacksByKey,
  resolveHomeProjectFilterScope,
} from "../home/homeThreadList";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { threadRowStatusLabel } from "../threads/thread-list-items";
import {
  createSpaceTimeLabel,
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

function useSpaceScope(resolve: ReturnType<typeof useMessages>) {
  const environments = useAtomValue(environmentSetAtom);
  const { options } = useHomeListOptions(environments);
  const { selectedEnvironmentId: environmentId, selectedProjectKey, projectGroupingMode } = options;
  const projectsAtom = useMemo(
    () =>
      Atom.make((get) => {
        const scopes = buildHomeProjectScopes(
          { projects: get(environmentProjects.projectsAtom), environmentId, projectGroupingMode },
          resolve,
        );
        const titles = new Map<string, string>();
        for (const scope of scopes) {
          for (const ref of scope.projectRefs) {
            titles.set(scopedProjectKey(ref.environmentId, ref.projectId), scope.title);
          }
        }
        return { scopes, titles };
      }),
    [environmentId, projectGroupingMode, resolve],
  );
  const scopedProjectKeysAtom = useMemo(
    () =>
      selectedProjectKey === null
        ? NO_SCOPED_PROJECTS_ATOM
        : Atom.make((get): ReadonlySet<string> | null => {
            const projects = get(environmentProjects.projectsAtom);
            const scope = resolveHomeProjectFilterScope(get(projectsAtom).scopes, projects, {
              selectedProjectKey,
              projectGroupingMode,
            });
            return scope
              ? new Set(
                  scope.projectRefs.map((ref) =>
                    scopedProjectKey(ref.environmentId, ref.projectId),
                  ),
                )
              : null;
          }).pipe(Atom.withEquality(sameOptionalStringSet)),
    [projectsAtom, selectedProjectKey, projectGroupingMode],
  );
  const scopedProjectKeys = useAtomValue(scopedProjectKeysAtom);
  return { environmentId, scopedProjectKeys, projectsAtom };
}

function useSpaceNow(): number {
  const mountedAtMs = useNowAfter(null);
  const [latestMs, setLatestMs] = useState(mountedAtMs);
  const nextWakeMs = useAtomValue(snoozeDeadlinesAtom, (deadlines) =>
    nextDeadlineAfter(deadlines, latestMs),
  );
  const afterWakeMs = useNowAfter(nextWakeMs);
  const nowMs = Math.max(latestMs, afterWakeMs);
  if (nowMs !== latestMs) setLatestMs(nowMs);
  return nowMs;
}

function createActivityResolver(resolve: ReturnType<typeof useMessages>, _locale: string) {
  const labels = new Map<ThreadListStatus | "goal" | "done", string | undefined>();
  return (status: ThreadListStatus, thread: EnvironmentThreadShell, unread: boolean) => {
    const goalActive = status === "working" && thread.goal?.status === "active";
    const key = unread ? "done" : goalActive ? "goal" : status;
    if (!labels.has(key)) {
      const label = threadRowStatusLabel(status, { goalActive, unread })?.label;
      labels.set(key, label == null ? undefined : resolve(label));
    }
    return labels.get(key);
  };
}

// Large favicons may stay remote in Chats. Only forward local image bytes to the scene.
const thumbnailAtom = Atom.family((url: string) =>
  Atom.make(Effect.promise((signal) => downscaleProjectFavicon({ url }, signal).catch(() => null))),
);

export function useSpaceThreads() {
  const resolve = useMessages();
  const locale = useLocale();
  const { environmentId, scopedProjectKeys, projectsAtom } = useSpaceScope(resolve);
  const { themeAppearance } = useAppearancePreferences();
  const nowMs = Math.max(useSpaceNow(), useNowMinuteMs());
  const { activity, timeLabel } = useMemo(
    () => ({
      activity: createActivityResolver(resolve, locale),
      timeLabel: createSpaceTimeLabel(resolve),
    }),
    [resolve, locale],
  );
  const groupsAtom = useMemo(
    () =>
      Atom.make((get): readonly SpaceGroup[] => {
        const next = selectSpaceGroups({
          environmentId,
          scopedProjectKeys,
          projectTitles: get(projectsAtom).titles,
          environmentLabels: get(savedEnvironmentLabelsAtom),
          timeLabel,
          threads: get(environmentThreadShells.quietThreadShellsAtom),
          delegatedUnderParent: get(environmentThreadShells.delegatedUnderParentAtom),
          deniedEnvironments: get(deniedEnvironmentSetAtom),
          syncingEnvironments: get(staleThreadRowEnvironmentIdsAtom),
          now: new Date(nowMs).toISOString(),
          activity,
        });
        const previous = Option.getOrNull(get.self<readonly SpaceGroup[]>());
        return previous !== null ? reconcileSpaceGroups(previous, next) : next;
      }),
    [environmentId, scopedProjectKeys, projectsAtom, timeLabel, nowMs, activity],
  );
  const iconsAtom = useMemo(() => {
    const keys = Atom.make(
      (get) =>
        new Set(
          get(groupsAtom).map(({ lead: { thread } }) =>
            scopedProjectKey(thread.environmentId, thread.projectId),
          ),
        ),
    ).pipe(Atom.withEquality(sameOptionalStringSet));
    return Atom.make((get) => {
      const visible = get(keys);
      const projects = get(environmentProjects.projectsAtom);
      const fallbacks = homeProjectIconFallbacksByKey(get(projectsAtom).scopes);
      const images = new Map<string, string>();
      for (const project of projects) {
        const key = scopedProjectKey(project.environmentId, project.id);
        if (!visible?.has(key)) continue;
        let glyph: TileGlyph | null = projectAutoMonogram(project.title);
        for (const source of [project, ...(fallbacks.get(key) ?? [])]) {
          const symbol = resolveProjectIconSymbol(source.projectIcon);
          if (symbol) {
            glyph = { kind: "bubble", color: symbol.color };
            break;
          }
          const override = resolveProjectIconGlyph(source.projectIcon, project.title);
          if (override) {
            glyph = override;
            break;
          }
          const url = get(
            projectFaviconUrlAtom({
              environmentId: source.environmentId,
              cwd: source.workspaceRoot,
              faviconPath: source.faviconPath,
            }),
          );
          if (!url || isProjectFaviconFallbackUrl(url)) continue;
          const image = url.startsWith("data:image/")
            ? url
            : AsyncResult.getOrElse(get(thumbnailAtom(url)), () => null);
          if (image) {
            images.set(key, resolveProjectFaviconColorScheme(image, themeAppearance));
            glyph = null;
          }
          break;
        }
        if (glyph) {
          const image = readProjectChipImage(get, glyph, themeAppearance);
          if (image) images.set(key, image);
        }
      }
      return images;
    });
  }, [groupsAtom, projectsAtom, themeAppearance]);
  return { groups: useAtomValue(groupsAtom), icons: useAtomValue(iconsAtom) };
}
