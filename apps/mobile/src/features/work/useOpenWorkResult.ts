import { useNavigation } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { useSelectedThreadWorktree } from "../../state/use-selected-thread-worktree";
import { useOpenLocalPreview } from "../browser/useOpenLocalPreview";
import { fileRoutePathSegments, resolveWorkspaceRelativeFilePath } from "../files/filePath";
import { useOpenHtmlRender } from "../threads/HtmlRenderWebView";
import type { WorkResult } from "./thread-work";

/** Null for a picture found in a message, which opens from its own tap. */
export function workResultTitle(result: WorkResult) {
  switch (result.kind) {
    case "render":
      return result.render.title;
    case "file":
    case "app":
      return result.title;
    case "media":
      return null;
  }
}

/** Opens a result on a screen of its own. */
export function useOpenWorkResult(threadRef: ScopedThreadRef) {
  const navigation = useNavigation();
  const openRender = useOpenHtmlRender(threadRef);
  const openLocalPreview = useOpenLocalPreview();
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  return (result: WorkResult) => {
    switch (result.kind) {
      case "render":
        return openRender(result.render);
      case "app":
        return openLocalPreview(threadRef, result.url);
      case "file":
        return navigation.navigate("ThreadFile", {
          environmentId: String(threadRef.environmentId),
          threadId: String(threadRef.threadId),
          path: fileRoutePathSegments(
            resolveWorkspaceRelativeFilePath(selectedThreadCwd, result.path) ?? result.path,
          ),
        });
      case "media":
        return;
    }
  };
}
