import { mediaFileReference } from "@t3tools/client-runtime/media-reference";
import type { AssetResource } from "@t3tools/contracts/assets";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { mediaMimeTypeFromExtension } from "@t3tools/shared/mediaPreview";
import { shownFileKind } from "@t3tools/shared/shownResult";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { PdfPreview } from "../../components/PdfPreview";
import { EmptyState } from "../../components/ui/EmptyState";
import { useImageAssetUrlState } from "../../state/assets";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useSelectedThreadWorktree } from "../../state/use-selected-thread-worktree";
import { FileMarkdownPreview } from "../files/FileMarkdownPreview";
import { basename, resolveWorkspaceRelativeFilePath } from "../files/filePath";
import { FilePreviewLoading, FilePreviewNotice } from "../files/FilePreviewFeedback";
import { WorkspaceFileWebPreview } from "../files/WorkspaceFileWebPreview";
import type { WorkResult } from "./thread-work";
import { WorkMedia, type WorkMediaPreview } from "./WorkMedia";
import { WorkUnavailable } from "./WorkUnavailable";

function WorkMarkdownFile({
  threadRef,
  cwd,
  path,
  revision,
  onReady,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string;
  readonly path: string;
  readonly revision: string;
  readonly onReady: () => void;
}) {
  const gt = useGT();
  const { environmentId, threadId } = threadRef;
  const file = useEnvironmentQuery(
    projectEnvironment.readFile({ environmentId, input: { cwd, relativePath: path } }, revision),
  );
  if (file.data === null) {
    return file.error === null ? (
      <FilePreviewLoading message={gt`Loading file...`} />
    ) : (
      <WorkUnavailable
        environmentId={environmentId}
        reason="failed"
        onRetry={file.refresh}
        onReady={onReady}
      />
    );
  }
  if (file.data.contents.trim() === "") {
    return (
      <View className="flex-1 items-center justify-center px-6" onLayout={onReady}>
        <EmptyState
          title={gt`This file is empty`}
          detail={gt`Nothing has been written to it yet.`}
          actionLabel={gt`Try again`}
          onAction={file.refresh}
        />
      </View>
    );
  }
  return (
    <View style={{ flex: 1 }} onLayout={onReady}>
      {file.data.truncated ? (
        <FilePreviewNotice title={gt`Partial file`}>
          {gt`Preview limited to the first 1 MB of a truncated file.`}
        </FilePreviewNotice>
      ) : null}
      <FileMarkdownPreview
        cwd={cwd}
        environmentId={environmentId}
        markdown={file.data.contents}
        relativePath={path}
        threadId={threadId}
        onRefresh={file.refresh}
      />
    </View>
  );
}

/** A file the agent chose, in the viewer its file route uses. */
export function WorkFileView({
  threadRef,
  result,
  width,
  onReady,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly result: Extract<WorkResult, { readonly kind: "file" }>;
  readonly width: number;
  readonly onReady: () => void;
}) {
  const gt = useGT();
  const { environmentId, threadId } = threadRef;
  const { path } = result;
  const { selectedThreadCwd: cwd } = useSelectedThreadWorktree();
  const relativePath = resolveWorkspaceRelativeFilePath(cwd, path);
  const kind = shownFileKind(path);
  const isMedia = kind === "image" || kind === "video";
  const [attempt, setAttempt] = useState(0);
  const revision = `${result.id}:${attempt}`;
  const mediaResource = { _tag: "media-file" as const, threadId, path };
  const resource: AssetResource =
    kind === "markdown"
      ? { ...mediaResource, disposition: "attachment" }
      : isMedia || relativePath === null
        ? mediaResource
        : // A page in the workspace loads the files beside it.
          { _tag: "workspace-file", threadId, path };
  const asset = useImageAssetUrlState(environmentId, resource, revision);
  // Signed URLs are renewed while the page is open. Only a changed file is worth a reload.
  const [shown, setShown] = useState<{ readonly key: string; readonly url: string } | null>(null);
  if (asset._tag === "Success") {
    const key = `${revision}:${asset.fileRevision}`;
    if (shown?.key !== key) setShown({ key, url: asset.url });
  }
  if (asset._tag === "Failure") {
    return (
      <WorkUnavailable
        environmentId={environmentId}
        reason={asset.reason}
        onRetry={() => setAttempt((value) => value + 1)}
        onReady={onReady}
      />
    );
  }
  if (shown === null || (kind === "markdown" && cwd === null))
    return <FilePreviewLoading message={gt`Loading file...`} />;
  if (kind === "markdown" && cwd !== null) {
    return (
      <WorkMarkdownFile
        threadRef={threadRef}
        cwd={cwd}
        path={relativePath ?? path}
        revision={revision}
        onReady={onReady}
      />
    );
  }
  if (isMedia) {
    const name = basename(path);
    const mimeType =
      mediaMimeTypeFromExtension(path.slice(path.lastIndexOf(".")).toLowerCase()) ??
      "application/octet-stream";
    const target = {
      name,
      environmentId,
      resource: mediaResource,
      actionsSource: {
        reference: mediaFileReference(path, cwd),
        name,
        mimeType,
        environmentId,
        threadId,
        resource: mediaResource,
      },
    };
    const media: WorkMediaPreview =
      kind === "video"
        ? { kind, source: { type: "media", mimeType, ...target } }
        : { kind, source: { kind, ...target } };
    return (
      <WorkMedia
        threadRef={threadRef}
        media={media}
        title={result.title}
        revision={revision}
        width={width}
        onReady={onReady}
      />
    );
  }
  return kind === "pdf" ? (
    <PdfPreview key={shown.key} uri={shown.url} onLoadEnd={onReady} />
  ) : (
    <WorkspaceFileWebPreview key={shown.key} uri={shown.url} onLoadEnd={onReady} />
  );
}
