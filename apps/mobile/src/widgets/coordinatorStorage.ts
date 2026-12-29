import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import * as SecureStore from "expo-secure-store";

import { BACKGROUND_READABLE_KEYCHAIN_OPTIONS } from "../persistence/mobile-secure-storage";

export const COORDINATOR_ENVIRONMENT_ID_STORAGE_KEY = "t3code.coordinator-environment-id.v1";

const isEnvironmentId = Schema.is(EnvironmentId);

let lastSavedCoordinatorId: EnvironmentId | null | undefined = undefined;

export async function saveCoordinatorEnvironmentIdForBackground(
  environmentId: EnvironmentId | null,
): Promise<void> {
  if (lastSavedCoordinatorId === environmentId) return;
  lastSavedCoordinatorId = environmentId;
  try {
    if (environmentId === null) {
      await SecureStore.deleteItemAsync(COORDINATOR_ENVIRONMENT_ID_STORAGE_KEY);
    } else {
      await SecureStore.setItemAsync(
        COORDINATOR_ENVIRONMENT_ID_STORAGE_KEY,
        environmentId,
        BACKGROUND_READABLE_KEYCHAIN_OPTIONS,
      );
    }
  } catch {
    lastSavedCoordinatorId = undefined;
  }
}

export async function loadCoordinatorEnvironmentIdForBackground(): Promise<EnvironmentId | null> {
  try {
    const raw = await SecureStore.getItemAsync(COORDINATOR_ENVIRONMENT_ID_STORAGE_KEY);
    const trimmed = raw?.trim();
    return trimmed && isEnvironmentId(trimmed) ? trimmed : null;
  } catch {
    return null;
  }
}

export function __resetCoordinatorStorageForTest(): void {
  lastSavedCoordinatorId = undefined;
}
