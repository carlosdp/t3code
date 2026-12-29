import { thrownErrorMessage } from "@t3tools/client-runtime/errors";

import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { promptLinkAppPath } from "@t3tools/shared/promptLinks";
import {
  readPairingAppLink,
  readPushRelayAppLink,
  resolveRemotePairingTarget,
  type PushRelayLinkTarget,
} from "@t3tools/shared/remote";
import { useRouter } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import { useMessages, useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { openFileInPreview, openUrlInPreview } from "../../browser/openFileInPreview";
import { isPreviewAvailableFor } from "../../browser/previewRuntime";
import { requestConfirmDialog } from "../../confirmDialog";
import { connectPairing } from "../../connection/onboarding";
import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useScratchProject } from "../../hooks/useScratchProject";
import { useClientSettings } from "../../hooks/useSettings";
import { useOpenChangeRequestLink } from "../../lib/openPullRequestLink";
import { selectActiveRightPanelSurface, useRightPanelStore } from "../../rightPanelStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { resolveThreadRouteTarget } from "../../threadRoutes";
import { assetEnvironment } from "../../state/assets";
import {
  fetchCoordinatorStateCommand,
  setCoordinatorApnsRelayCommand,
  setCoordinatorRoleCommand,
} from "../../state/coordinator";
import { useEnvironmentHttpBaseUrl, usePrimaryEnvironment } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { previewEnvironment } from "../../state/preview";
import { allReachableShellsLiveAtom } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { stackedThreadToast, toastManager } from "../ui/toast";

/** A link handed over by the OS is a plain click: nothing about it asks for the browser. */
const externalClick = {
  preventDefault() {},
  stopPropagation() {},
  metaKey: false,
  ctrlKey: false,
};

/** Resolves once every reachable environment has reported its projects or settled offline. */
const projectsSettled = (): Promise<void> =>
  Effect.runPromise(
    AtomRegistry.toStream(appAtomRegistry, allReachableShellsLiveAtom).pipe(
      Stream.filter((settled) => settled),
      Stream.runHead,
      Effect.asVoid,
    ),
  );

function routeThreadRef(routeParams: Record<string, string | undefined>): ScopedThreadRef | null {
  const target = resolveThreadRouteTarget(routeParams);
  if (target === null) return null;
  if (target.kind === "server") return target.threadRef;
  const session = useComposerDraftStore.getState().getDraftSession(target.draftId);
  if (!session || session.promotedTo) return null;
  return scopeThreadRef(session.environmentId, session.threadId);
}

/**
 * HTML files are served by this machine's environment, so only its threads can
 * take them.
 */
function threadShowingBrowser(
  threadRef: ScopedThreadRef | null,
  fileEnvironmentId: EnvironmentId | null,
): ScopedThreadRef | null {
  if (threadRef === null || !isPreviewAvailableFor(threadRef.environmentId)) return null;
  if (fileEnvironmentId !== null && threadRef.environmentId !== fileEnvironmentId) return null;
  const surface = selectActiveRightPanelSurface(
    useRightPanelStore.getState().byThreadKey,
    threadRef,
  );
  return surface?.kind === "preview" ? threadRef : null;
}

export function DesktopWebLinkCoordinator() {
  const m = useMessages();
  const router = useRouter();
  const gt = useGT();
  const primaryEnvironment = usePrimaryEnvironment();
  const openPullRequestsInApp = useClientSettings((settings) => settings.pullRequestLinksOpenInApp);
  const openChangeRequest = useOpenChangeRequestLink();
  const { scratchEnvironmentId, scratchWorkspaceRootFor, openScratchProject } = useScratchProject();
  const openThread = useNewThreadHandler();
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const connectPairingEnvironment = useAtomCommand(connectPairing, { reportFailure: false });
  const fetchCoordinatorState = useAtomCommand(fetchCoordinatorStateCommand, {
    reportFailure: false,
  });
  const setCoordinatorRole = useAtomCommand(setCoordinatorRoleCommand, { reportFailure: false });
  const setCoordinatorApnsRelay = useAtomCommand(setCoordinatorApnsRelayCommand, {
    reportFailure: false,
    reportDefect: false,
  });
  const httpBaseUrl = useEnvironmentHttpBaseUrl(primaryEnvironment?.environmentId ?? null);
  const queueRef = useRef(Promise.resolve());
  const pairedUrlsRef = useRef(new Set<string>());
  const webLinks = window.desktopBridge?.webLinks;
  // A sync IPC read; the setting only changes across a relaunch.
  const [localEnvironmentDisabled] = useState(isLocalEnvironmentDisabled);
  // With Local environment disabled there is no primary to wait for, so links run against the
  // saved remote environments instead of waiting forever.
  const ready =
    webLinks !== undefined &&
    (localEnvironmentDisabled ||
      (primaryEnvironment?.connection.phase === "connected" &&
        primaryEnvironment.serverConfig !== null));

  const reportFailure = (url: string, description = url) =>
    toastManager.add(
      stackedThreadToast({ type: "error", title: gt`Could not open the link`, description }),
    );

  const reportPairingFailure = (error: unknown) =>
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not add backend`,
        description: thrownErrorMessage(error, m) ?? gt`Failed to add backend.`,
      }),
    );

  // Any page can open a pairing link, so the user confirms the host before its one-time token is spent.
  const pairFromLink = async (pairingUrl: string) => {
    // A repeated click would only ask again and then fail on the spent one-time token.
    if (pairedUrlsRef.current.has(pairingUrl)) return;
    // The origin keeps the scheme visible, so a plain HTTP backend is not mistaken for HTTPS.
    let origin: string;
    try {
      origin = new URL(resolveRemotePairingTarget({ pairingUrl }).httpBaseUrl).origin;
    } catch (error) {
      reportPairingFailure(error);
      return;
    }
    const confirmed = (await requestConfirmDialog(gt`Add the backend at ${{ origin }}?`)) ?? false;
    if (!confirmed) return;
    const result = await connectPairingEnvironment({ pairingUrl });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) reportPairingFailure(squashAtomCommandFailure(result));
      return;
    }
    pairedUrlsRef.current.add(pairingUrl);
    toastManager.add({
      type: "success",
      title: gt`Backend added`,
      description: gt`The environment is saved and will reconnect on app startup.`,
    });
  };

  const configurePushRelayFromLink = async (target: PushRelayLinkTarget) => {
    const connected = [...appAtomRegistry.get(environmentPresentations.presentationsAtom).entries()]
      .filter(([, presentation]) => presentation.connection.phase === "connected")
      .map(([environmentId, presentation]) => ({
        environmentId,
        label: presentation.entry.target.label,
      }));
    if (connected.length === 0) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not connect push relay`,
          description: gt`Connect a server first, then open the setup link again.`,
        }),
      );
      return;
    }

    const states = await Promise.all(
      connected.map(async (env) => {
        const result = await fetchCoordinatorState({
          environmentId: env.environmentId,
          input: undefined,
        });
        return {
          env,
          state:
            result._tag === "Success" && result.value.kind === "ok" ? result.value.state : null,
        };
      }),
    );

    const activeCoordinator = states.find((entry) => entry.state?.role === "coordinator");
    const chosen =
      activeCoordinator ??
      states.find((entry) => entry.env.environmentId === primaryEnvironment?.environmentId) ??
      states[0]!;
    const alreadyCoordinator = chosen.state?.role === "coordinator";
    const relayOrigin = new URL(target.url).origin;

    const confirmed =
      (await requestConfirmDialog(
        alreadyCoordinator
          ? gt`Connect ${{ environment: chosen.env.label }} to push relay ${{ origin: relayOrigin }}?`
          : gt`Enable Coordinator on ${{ environment: chosen.env.label }} and connect push relay ${{ origin: relayOrigin }}?`,
      )) ?? false;
    if (!confirmed) return;

    if (!alreadyCoordinator) {
      const roleResult = await setCoordinatorRole({
        environmentId: chosen.env.environmentId,
        input: { enabled: true },
      });
      if (roleResult._tag === "Failure") {
        if (!isAtomCommandInterrupted(roleResult)) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: gt`Could not enable Coordinator`,
              description:
                thrownErrorMessage(squashAtomCommandFailure(roleResult), m) ??
                gt`Failed to enable Coordinator mode.`,
            }),
          );
        }
        return;
      }
      if (roleResult.value.kind !== "ok") {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not enable Coordinator`,
            description:
              roleResult.value.kind === "unsupported"
                ? gt`${{ environment: chosen.env.label }} needs a server update first.`
                : gt`${{ environment: chosen.env.label }} disconnected.`,
          }),
        );
        return;
      }
    }

    const relayResult = await setCoordinatorApnsRelay({
      environmentId: chosen.env.environmentId,
      input: { url: target.url, token: target.token },
    });
    if (relayResult._tag === "Failure") {
      if (!isAtomCommandInterrupted(relayResult)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not connect push relay`,
            description:
              thrownErrorMessage(squashAtomCommandFailure(relayResult), m) ??
              gt`Failed to save push relay.`,
          }),
        );
      }
      return;
    }
    if (relayResult.value.kind !== "ok") {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not connect push relay`,
          description:
            relayResult.value.kind === "unsupported"
              ? gt`${{ environment: chosen.env.label }} needs a server update to use a push relay.`
              : gt`${{ environment: chosen.env.label }} disconnected.`,
        }),
      );
      return;
    }
    if (!relayResult.value.result.ok) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not connect push relay`,
          description:
            relayResult.value.result.error ?? gt`The push relay rejected the setup link.`,
        }),
      );
      return;
    }

    toastManager.add({
      type: "success",
      title: gt`Push relay connected`,
      description: gt`${{ environment: chosen.env.label }} is now using ${{ origin: relayOrigin }} for iOS notifications.`,
    });
    router.history.push("/settings/connections");
  };

  const startThread = async (
    url: string,
    activeEnvironmentId: EnvironmentId | null,
  ): Promise<ScopedThreadRef | null> => {
    const environmentId =
      activeEnvironmentId !== null && scratchWorkspaceRootFor(activeEnvironmentId) !== null
        ? activeEnvironmentId
        : scratchEnvironmentId(primaryEnvironment?.environmentId ?? null);
    if (environmentId === null) {
      reportFailure(url);
      return null;
    }
    const project = await openScratchProject(environmentId, gt`Could not open the link`);
    if (!project) return null;
    const opened = await openThread(scopeProjectRef(project.environmentId, project.id));
    if (!opened) {
      reportFailure(url);
      return null;
    }
    const threadRef = scopeThreadRef(project.environmentId, opened.threadId);
    useRightPanelStore.getState().requestMaximize(threadRef);
    return threadRef;
  };

  const openInBrowser = useEffectEvent(async (url: string) => {
    const routeParams = router.state.matches.at(-1)?.params ?? {};
    const isFile = url.startsWith("file:");
    // Only this machine's environment serves files, so fail before starting a thread.
    if (isFile && httpBaseUrl === null) {
      reportFailure(url);
      return;
    }
    const primaryEnvironmentId = primaryEnvironment?.environmentId ?? null;
    const activeThreadRef = routeThreadRef(routeParams);
    const threadRef =
      threadShowingBrowser(activeThreadRef, isFile ? primaryEnvironmentId : null) ??
      (await startThread(
        url,
        // Files need this machine's environment; a webpage follows the thread on screen.
        isFile ? primaryEnvironmentId : (activeThreadRef?.environmentId ?? null),
      ));
    if (threadRef === null) return;
    const result = isFile
      ? httpBaseUrl === null
        ? null
        : await openFileInPreview({
            threadRef,
            filePath: decodeURIComponent(new URL(url).pathname),
            workspaceRoot: undefined,
            httpBaseUrl,
            createAssetUrl,
            openPreview,
          })
      : await openUrlInPreview({ threadRef, url, openPreview });
    if (result === null) {
      reportFailure(url);
      return;
    }
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      reportFailure(url, thrownErrorMessage(error, m) ?? url);
    }
  });

  const openLink = useEffectEvent(async (url: string) => {
    const pairingUrl = readPairingAppLink(url);
    if (pairingUrl !== null) {
      await pairFromLink(pairingUrl);
      return;
    }
    const pushRelay = readPushRelayAppLink(url);
    if (pushRelay !== null) {
      await configurePushRelayFromLink(pushRelay);
      return;
    }
    const appPath = promptLinkAppPath(url);
    if (appPath !== null) {
      // router.navigate would reserialize the prompt query before history keeps it.
      router.history.push(appPath);
      return;
    }
    const routeParams = router.state.matches.at(-1)?.params ?? {};
    const routeTarget = resolveThreadRouteTarget(routeParams);
    const activeThreadRef = routeTarget?.kind === "server" ? routeTarget.threadRef : undefined;
    // A commit the thread's workspace lacks continues here, after its lookup.
    const openUnavailableCommit = () => {
      queueRef.current = queueRef.current.then(() => openInBrowser(url)).catch(() => undefined);
    };
    if (openChangeRequest(externalClick, url, activeThreadRef, undefined, openUnavailableCommit))
      return;
    await openInBrowser(url);
  });

  const receiveLink = useEffectEvent((url: string) => {
    // A connected server publishes its config before its project snapshot, so a source control
    // link delivered at launch would miss its project and fall through to the browser. Hold
    // those links until discovery settles; an ordinary link never waits for it.
    const hold =
      openPullRequestsInApp &&
      (sourceControlClients.parseChangeRequestUrl(url) !== null ||
        sourceControlClients.parseCommitUrl(url) !== null)
        ? projectsSettled()
        : Promise.resolve();
    void hold.then(() => {
      queueRef.current = queueRef.current.then(() => openLink(url)).catch(() => undefined);
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to desktop web link opens over the bridge and marks the renderer ready
  useEffect(() => {
    if (!ready || webLinks === undefined) return;
    let subscribed = true;
    const unsubscribe = webLinks.onOpen(receiveLink);
    queueMicrotask(() => {
      if (subscribed) void webLinks.setReady(true).catch(() => undefined);
    });
    return () => {
      subscribed = false;
      void webLinks.setReady(false).catch(() => undefined);
      unsubscribe();
    };
  }, [ready, webLinks]);

  return null;
}
