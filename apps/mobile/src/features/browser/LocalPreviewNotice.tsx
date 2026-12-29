import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { useEnvironmentPreviewTunnelOff } from "../../state/entities";
import { useEnvironments } from "../../state/environments";

/** Covers a tunnelled localhost page that cannot be shown, and says why. */
export function LocalPreviewNotice(props: {
  readonly environmentId: EnvironmentId;
  readonly backgroundColor: string;
  readonly url: string;
  /** Why this device's webview cannot route localhost at all. */
  readonly unsupported: string | null;
  readonly failed: boolean;
  readonly outdated: boolean;
  readonly disconnected: boolean;
  readonly debug: string | undefined;
  readonly onRetry: () => void;
  readonly onLayout?: () => void;
}) {
  const gt = useGT();
  const { environmentId, unsupported, outdated, disconnected } = props;
  const tunnelOff = useEnvironmentPreviewTunnelOff(environmentId);
  const environmentLabel =
    useEnvironments().presentationById.get(environmentId)?.entry.target.label ??
    gt({ context: "stands in for an environment name in a sentence" })`the environment`;
  if (!tunnelOff && unsupported === null && !props.failed) return null;
  return (
    // Opaque, so the webview's own error page never shows through the sheet color.
    <View
      className="absolute inset-0 items-center justify-center"
      style={{ backgroundColor: props.backgroundColor }}
      onLayout={props.onLayout}
    >
      <View className="w-full max-w-md">
        {tunnelOff ? (
          <EmptyState
            variant="plain"
            title={gt`${{ environment: environmentLabel }} doesn't share its localhost`}
            detail={gt`The preview tunnel is off there, so its local servers only open in the streamed browser.`}
          />
        ) : unsupported !== null ? (
          <EmptyState
            variant="plain"
            title={gt`This device can't open localhost pages`}
            detail={gt`${{ reason: unsupported }} You can still use the streamed browser for this tab.`}
          />
        ) : (
          <>
            <EmptyState
              variant="plain"
              title={
                outdated
                  ? gt`Update Wade on ${{ environment: environmentLabel }}`
                  : disconnected
                    ? gt`Not connected to ${{ environment: environmentLabel }}`
                    : gt`Can't reach ${{ host: hostOf(props.url) }}`
              }
              detail={
                outdated
                  ? gt`${{ environment: environmentLabel }} runs a version of Wade that can't open its localhost pages on this device. Update it there, then try again.`
                  : disconnected
                    ? gt`Pages on ${{ environment: environmentLabel }}’s localhost load through its connection. Try again once it reconnects.`
                    : gt`Nothing is listening on port ${{ port: portOf(props.url) }} on ${{ environment: environmentLabel }}. Start the server there, then try again.`
              }
              actionLabel={gt`Try again`}
              onAction={props.onRetry}
            />
            {props.debug ? (
              <AppText
                selectable
                className="px-6 text-center font-mono text-xs text-foreground-muted"
              >
                {props.debug}
              </AppText>
            ) : null}
          </>
        )}
      </View>
    </View>
  );
}

function portOf(value: string): string {
  try {
    const url = new URL(value);
    return url.port || (url.protocol === "https:" ? "443" : "80");
  } catch {
    return "?";
  }
}

function hostOf(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
}
