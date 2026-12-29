import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { htmlRenderFrameHeight, type HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { useState, type ComponentProps } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  FadeIn,
  ReduceMotion,
  useAnimatedStyle,
  withTiming,
} from "react-native-reanimated";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { HtmlRenderWebView, useHtmlRenderPage } from "../threads/HtmlRenderWebView";
import { WORK_GUTTER } from "./WorkMedia";
import { WorkUnavailable } from "./WorkUnavailable";

const slow = FadeIn.delay(900).duration(200).reduceMotion(ReduceMotion.System);

function SlowProgress() {
  return (
    <Animated.View entering={slow} pointerEvents="none" style={styles.progress}>
      <AppActivityIndicator />
    </Animated.View>
  );
}

/** Fades the page in once it has loaded, and shows progress only when that takes a while. */
function QuietWebView(props: ComponentProps<typeof HtmlRenderWebView>) {
  const [loaded, setLoaded] = useState(false);
  const reveal = useAnimatedStyle(() => ({
    opacity: withTiming(loaded ? 1 : 0, { duration: 260, reduceMotion: ReduceMotion.System }),
  }));
  return (
    <>
      <Animated.View style={[{ flex: 1 }, reveal]}>
        <HtmlRenderWebView
          {...props}
          onLoad={() => {
            setLoaded(true);
            props.onLoad?.();
          }}
        />
      </Animated.View>
      {loaded ? null : <SlowProgress />}
    </>
  );
}

export function WorkRender({
  environmentId,
  render,
  width,
  onReady,
}: {
  readonly environmentId: EnvironmentId;
  readonly render: HtmlRenderReference;
  readonly width: number;
  readonly onReady: () => void;
}) {
  const { page, failure, handleLoadError, retry } = useHtmlRenderPage(environmentId, render);
  if (failure) {
    return (
      <WorkUnavailable
        environmentId={environmentId}
        reason={failure}
        onRetry={retry}
        onReady={onReady}
      />
    );
  }
  const height = htmlRenderFrameHeight(render, Math.max(1, width - WORK_GUTTER * 2));
  return (
    <View style={styles.frame}>
      <View style={{ height, maxHeight: "100%" }}>
        {page ? (
          <QuietWebView
            key={page.key}
            uri={page.uri}
            title={render.title}
            nested
            onLoad={onReady}
            onLoadError={handleLoadError}
          />
        ) : (
          <SlowProgress />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, justifyContent: "center", padding: WORK_GUTTER, paddingBottom: 0 },
  progress: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
});
