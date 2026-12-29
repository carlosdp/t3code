import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Notifications from "expo-notifications";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";

import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { setCoordinatorWidgetSnapshot } from "../../widgets/agentActivityCoordinatorState";
import { saveCoordinatorEnvironmentIdForBackground } from "../../widgets/coordinatorStorage";
import { hasCloudPublicConfig } from "../cloud/publicConfig";
import {
  canUseCoordinatorIosPush,
  refreshCoordinatorWidgetSnapshot,
  syncCoordinatorRegistration,
} from "./coordinatorRegistration";

export function CoordinatorSyncProvider() {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);

  const preferencesReady = AsyncResult.isSuccess(preferencesResult);
  const preferences = preferencesReady ? preferencesResult.value : null;
  const coordinatorEnvironmentId = preferences?.coordinatorEnvironmentId ?? null;
  const coordinatorPushEnabled = preferences?.coordinatorPushEnabled === true;
  const coordinatorLiveActivitiesEnabled = preferences?.coordinatorLiveActivitiesEnabled === true;
  const coordinatorNotifyOnApproval = preferences?.coordinatorNotifyOnApproval !== false;
  const coordinatorNotifyOnInput = preferences?.coordinatorNotifyOnInput !== false;
  const coordinatorNotifyOnCompletion = preferences?.coordinatorNotifyOnCompletion === true;
  const coordinatorNotifyOnFailure = preferences?.coordinatorNotifyOnFailure !== false;

  const coordinatorConnected =
    coordinatorEnvironmentId !== null &&
    presentations.get(coordinatorEnvironmentId)?.connection.phase === "connected";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the designated Coordinator ID into iOS keychain so headless background widget tasks can read it
  useEffect(() => {
    if (Platform.OS !== "ios" || hasCloudPublicConfig() || !preferencesReady) return;
    void saveCoordinatorEnvironmentIdForBackground(coordinatorEnvironmentId);
  }, [preferencesReady, coordinatorEnvironmentId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronizes iOS APNs device registration, Live Activity token, and widget snapshot with the designated Coordinator
  useEffect(() => {
    if (Platform.OS !== "ios" || hasCloudPublicConfig() || !preferencesReady) return;
    if (coordinatorEnvironmentId === null) {
      setCoordinatorWidgetSnapshot(null);
      if (canUseCoordinatorIosPush()) {
        void syncCoordinatorRegistration({ coordinatorEnvironmentId: null });
      }
      return;
    }
    if (!coordinatorConnected) return;
    void refreshCoordinatorWidgetSnapshot(coordinatorEnvironmentId);
    if (canUseCoordinatorIosPush()) {
      void syncCoordinatorRegistration({
        coordinatorEnvironmentId,
        preferencesOverride: {
          coordinatorPushEnabled,
          coordinatorLiveActivitiesEnabled,
          coordinatorNotifyOnApproval,
          coordinatorNotifyOnInput,
          coordinatorNotifyOnCompletion,
          coordinatorNotifyOnFailure,
        },
      });
    }
  }, [
    preferencesReady,
    coordinatorEnvironmentId,
    coordinatorConnected,
    coordinatorPushEnabled,
    coordinatorLiveActivitiesEnabled,
    coordinatorNotifyOnApproval,
    coordinatorNotifyOnInput,
    coordinatorNotifyOnCompletion,
    coordinatorNotifyOnFailure,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for APNs push token rotations and foreground transitions to keep Coordinator registration and widgets fresh
  useEffect(() => {
    if (Platform.OS !== "ios" || hasCloudPublicConfig() || !preferencesReady) return;
    if (coordinatorEnvironmentId === null) return;

    const tokenSub = canUseCoordinatorIosPush()
      ? Notifications.addPushTokenListener((token) => {
          if (
            token.type === "ios" &&
            typeof token.data === "string" &&
            token.data.trim().length > 0
          ) {
            void syncCoordinatorRegistration({
              coordinatorEnvironmentId,
              observedPushToken: token.data.trim(),
              force: true,
            });
          }
        })
      : null;

    const appStateSub = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      void refreshCoordinatorWidgetSnapshot(coordinatorEnvironmentId);
      if (canUseCoordinatorIosPush()) {
        void syncCoordinatorRegistration({ coordinatorEnvironmentId });
      }
    });

    return () => {
      tokenSub?.remove();
      appStateSub.remove();
    };
  }, [preferencesReady, coordinatorEnvironmentId]);

  return null;
}
