import {
  isAtomCommandInterrupted,
  settleAsyncResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { readPushRelayAppLink, type PushRelayLinkTarget } from "@t3tools/shared/remote";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import * as Linking from "expo-linking";
import { getMessages, msg } from "gt-react-native";
import { Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { runtime } from "../../lib/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { saveCoordinatorEnvironmentIdForBackground } from "../../widgets/coordinatorStorage";
import { hasCloudPublicConfig } from "../cloud/publicConfig";
import {
  fetchCoordinatorStateCommand,
  setCoordinatorApnsRelayCommand,
  setCoordinatorRoleCommand,
} from "./coordinatorClient";
import {
  canUseCoordinatorIosPush,
  refreshCoordinatorWidgetSnapshot,
  syncCoordinatorRegistration,
} from "./coordinatorRegistration";

interface ConnectedDirectEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

function listConnectedDirectEnvironments(): ReadonlyArray<ConnectedDirectEnvironment> {
  const presentations = appAtomRegistry.get(environmentPresentations.presentationsAtom);
  const connected: ConnectedDirectEnvironment[] = [];
  for (const [environmentId, presentation] of presentations.entries()) {
    if (
      presentation.entry.target._tag !== "RelayConnectionTarget" &&
      presentation.connection.phase === "connected"
    ) {
      connected.push({
        environmentId,
        label: presentation.entry.target.label,
      });
    }
  }
  return connected;
}

async function waitForConnectedDirectEnvironments(): Promise<
  ReadonlyArray<ConnectedDirectEnvironment>
> {
  const immediate = listConnectedDirectEnvironments();
  if (immediate.length > 0) return immediate;

  await Effect.runPromise(
    AtomRegistry.toStream(appAtomRegistry, environmentPresentations.presentationsAtom).pipe(
      Stream.filter(() => listConnectedDirectEnvironments().length > 0),
      Stream.runHead,
      Effect.timeoutOption("5 seconds"),
      Effect.asVoid,
    ),
  );
  return listConnectedDirectEnvironments();
}

function formatErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}

async function applyPushRelayLink(target: PushRelayLinkTarget): Promise<void> {
  const m = await getMessages();
  const connected = await waitForConnectedDirectEnvironments();
  if (connected.length === 0) {
    Dialog.alert(
      m(msg("No connected server")),
      m(
        msg(
          "Connect a server first, then tap the setup link again or paste it in Settings > Environments > Coordinator.",
        ),
      ),
    );
    return;
  }

  const preferencesResult = appAtomRegistry.get(mobilePreferencesAtom);
  const savedCoordinatorId = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.coordinatorEnvironmentId ?? null)
    : null;

  const states = await Promise.all(
    connected.map(async (env) => {
      const result = await settleAsyncResult(() =>
        runtime.runPromiseExit(
          fetchCoordinatorStateCommand.run(appAtomRegistry, {
            environmentId: env.environmentId,
            input: undefined,
          }),
        ),
      );
      return {
        env,
        state: result._tag === "Success" && result.value.kind === "ok" ? result.value.state : null,
      };
    }),
  );

  const chosen =
    states.find((entry) => entry.state?.role === "coordinator") ??
    (savedCoordinatorId !== null
      ? states.find((entry) => entry.env.environmentId === savedCoordinatorId)
      : undefined) ??
    states[0]!;
  const alreadyCoordinator = chosen.state?.role === "coordinator";
  const relayOrigin = new URL(target.url).origin;

  const confirmed = await new Promise<boolean>((resolve) => {
    void Dialog.confirm({
      title: m(msg("Connect push relay")),
      message: alreadyCoordinator
        ? m(
            msg`Use ${{ origin: relayOrigin }} for iOS notifications on ${{ environment: chosen.env.label }}?`,
          )
        : m(
            msg`Make ${{ environment: chosen.env.label }} your Coordinator server and connect it to ${{ origin: relayOrigin }}?`,
          ),
      confirmText: m(msg("Connect")),
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
  if (!confirmed) return;

  if (!alreadyCoordinator) {
    const roleResult = await settleAsyncResult(() =>
      runtime.runPromiseExit(
        setCoordinatorRoleCommand.run(appAtomRegistry, {
          environmentId: chosen.env.environmentId,
          input: { enabled: true },
        }),
      ),
    );
    if (roleResult._tag === "Failure") {
      if (!isAtomCommandInterrupted(roleResult)) {
        Dialog.alert(
          m(msg("Could not enable Coordinator")),
          formatErrorMessage(
            squashAtomCommandFailure(roleResult),
            m(msg("Could not enable the Coordinator role on this server.")),
          ),
        );
      }
      return;
    }
    if (roleResult.value.kind !== "ok") {
      Dialog.alert(
        m(msg("Could not enable Coordinator")),
        roleResult.value.kind === "unsupported"
          ? m(msg("Update this server to a newer version to use it as a Coordinator."))
          : m(msg("Connect to this server first to make it the Coordinator.")),
      );
      return;
    }
  }

  const relayResult = await settleAsyncResult(() =>
    runtime.runPromiseExit(
      setCoordinatorApnsRelayCommand.run(appAtomRegistry, {
        environmentId: chosen.env.environmentId,
        input: { url: target.url, token: target.token },
      }),
    ),
  );
  if (relayResult._tag === "Failure") {
    if (!isAtomCommandInterrupted(relayResult)) {
      Dialog.alert(
        m(msg("Could not connect push relay")),
        formatErrorMessage(
          squashAtomCommandFailure(relayResult),
          m(msg("Could not save the push relay configuration on the server.")),
        ),
      );
    }
    return;
  }
  if (relayResult.value.kind !== "ok") {
    Dialog.alert(
      m(msg("Could not connect push relay")),
      relayResult.value.kind === "unsupported"
        ? m(msg("Update this server to a newer version to use a push relay."))
        : m(msg("The server disconnected before the push relay could be saved.")),
    );
    return;
  }
  if (!relayResult.value.result.ok) {
    Dialog.alert(
      m(msg("Could not connect push relay")),
      relayResult.value.result.error ?? m(msg("The push relay rejected this setup link.")),
    );
    return;
  }

  await settleAsyncResult(() =>
    runtime.runPromiseExit(
      saveMobilePreferences.run(appAtomRegistry, {
        coordinatorEnvironmentId: chosen.env.environmentId,
      }),
    ),
  );
  await saveCoordinatorEnvironmentIdForBackground(chosen.env.environmentId);

  if (Platform.OS === "ios") {
    void refreshCoordinatorWidgetSnapshot(chosen.env.environmentId);
    if (canUseCoordinatorIosPush()) {
      void syncCoordinatorRegistration({
        coordinatorEnvironmentId: chosen.env.environmentId,
        force: true,
      });
    }
  }

  Dialog.alert(
    m(msg("Push relay connected")),
    m(
      msg`${{ environment: chosen.env.label }} is now using ${{ origin: relayOrigin }} for iOS notifications.`,
    ),
  );
}

/** Handles `wade://push-relay` and `t3code://push-relay` setup deep links on mobile. */
export function installPushRelayLinkHandler(): () => void {
  if (hasCloudPublicConfig()) {
    return () => {};
  }

  let handling = false;
  const handleUrl = (url: string | null | undefined) => {
    if (!url || handling) return;
    const target = readPushRelayAppLink(url);
    if (target === null) return;
    handling = true;
    void applyPushRelayLink(target).finally(() => {
      handling = false;
    });
  };

  void Linking.getInitialURL()
    .then(handleUrl)
    .catch(() => undefined);
  const subscription = Linking.addEventListener("url", ({ url }) => handleUrl(url));
  return () => subscription.remove();
}
