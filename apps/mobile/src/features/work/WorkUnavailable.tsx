import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { View } from "react-native";

import type { AssetUrlFailureReason } from "../../state/assets";
import { WorkspaceFilePreviewError } from "../files/WorkspaceFilePreviewError";

export function WorkUnavailable({
  environmentId,
  reason,
  onRetry,
  onReady,
}: {
  readonly environmentId: EnvironmentId;
  readonly reason: AssetUrlFailureReason;
  readonly onRetry: () => void;
  readonly onReady: () => void;
}) {
  return (
    <View style={{ flex: 1 }} onLayout={onReady}>
      <WorkspaceFilePreviewError environmentId={environmentId} reason={reason} onRetry={onRetry} />
    </View>
  );
}
