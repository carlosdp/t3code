import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useRef, useState } from "react";
import { View } from "react-native";

import { LocalPreviewNotice } from "../browser/LocalPreviewNotice";
import { TunnelWebView, type TunnelWebViewRef } from "../browser/TunnelWebView";
import type { WorkPageColors } from "./work-page-colors";

type Failure = Parameters<Parameters<typeof TunnelWebView>[0]["onLoadError"]>[0];

/** A web app running on the thread's environment, live through its tunnel. */
export function WorkAppView({
  environmentId,
  url,
  colors,
  onReady,
}: {
  readonly environmentId: EnvironmentId;
  readonly url: string;
  readonly colors: WorkPageColors;
  readonly onReady: () => void;
}) {
  const webView = useRef<TunnelWebViewRef>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [reachable, setReachable] = useState(true);
  return (
    <View style={{ flex: 1, backgroundColor: colors.page }}>
      <TunnelWebView
        ref={webView}
        style={{ flex: 1 }}
        environmentId={environmentId}
        url={url}
        onNavigationChange={(page) => {
          if (page.loading) setFailure((current) => (current?.unsupported ? current : null));
          else if (page.url) onReady();
        }}
        onAccess={setReachable}
        onLoadError={setFailure}
      />
      <LocalPreviewNotice
        environmentId={environmentId}
        backgroundColor={colors.page}
        url={failure?.url || url}
        unsupported={failure?.unsupported ? failure.description : null}
        failed={failure !== null}
        outdated={failure?.cause === "outdated"}
        disconnected={failure?.cause ? failure.cause === "environment" : !reachable}
        debug={failure?.debug}
        onRetry={() => {
          setFailure(null);
          void webView.current?.reload();
        }}
        onLayout={onReady}
      />
    </View>
  );
}
