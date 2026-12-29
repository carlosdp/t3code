import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { resolveMarkdownMediaPreview } from "../../lib/markdownMedia";
import { useSelectedThreadWorktree } from "../../state/use-selected-thread-worktree";
import type { WorkResult } from "./thread-work";
import { WorkAppView } from "./WorkAppView";
import { WorkFileView } from "./WorkFileView";
import { WorkMedia } from "./WorkMedia";
import { WorkRender } from "./WorkRender";
import type { WorkPageColors } from "./work-page-colors";

export function WorkResultView({
  threadRef,
  result,
  width,
  colors,
  onReady,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly result: WorkResult;
  readonly width: number;
  readonly colors: WorkPageColors;
  /** Called once there is something to look at, which can be why nothing loaded. */
  readonly onReady: () => void;
}) {
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  switch (result.kind) {
    case "render":
      return (
        <WorkRender
          key={result.id}
          environmentId={threadRef.environmentId}
          render={result.render}
          width={width}
          onReady={onReady}
        />
      );
    case "media": {
      const media = resolveMarkdownMediaPreview(result.href, {
        environmentId: threadRef.environmentId,
        threadId: threadRef.threadId,
        workspaceRoot: selectedThreadCwd,
        imageEmbed: true,
      });
      return (
        <WorkMedia
          key={result.id}
          threadRef={threadRef}
          media={media?.kind === "image" || media?.kind === "video" ? media : null}
          width={width}
          onReady={onReady}
        />
      );
    }
    case "file":
      return (
        <WorkFileView
          key={result.id}
          threadRef={threadRef}
          result={result}
          width={width}
          onReady={onReady}
        />
      );
    case "app":
      return (
        <WorkAppView
          key={result.id}
          environmentId={threadRef.environmentId}
          url={result.url}
          colors={colors}
          onReady={onReady}
        />
      );
  }
}
