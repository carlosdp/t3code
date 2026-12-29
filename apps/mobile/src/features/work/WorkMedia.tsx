import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { normalizeNativeMarkdownUrl } from "../../lib/markdownLinks";
import type { resolveMarkdownMediaPreview } from "../../lib/markdownMedia";
import {
  MarkdownImageAvailableWidthContext,
  ThreadMarkdownImage,
  ThreadMarkdownImageUnavailable,
  ThreadMarkdownImageView,
} from "../threads/ThreadMarkdownImage";
import { ThreadMarkdownVideo } from "../threads/ThreadMarkdownVideo";
import { WorkspaceMutationIdContext } from "../threads/workspaceMutationIdContext";

export const WORK_GUTTER = 16;

export type WorkMediaPreview = Extract<
  NonNullable<ReturnType<typeof resolveMarkdownMediaPreview>>,
  { readonly kind: "image" | "video" }
>;

function WorkImage({
  threadRef,
  source,
  title,
  onReady,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly source: FilePreviewSource;
  readonly title: string | null;
  readonly onReady: () => void;
}) {
  const [expanded, setExpanded] = useState<FilePreviewSource | null>(null);
  return (
    <>
      {"resource" in source && source.resource._tag === "media-file" ? (
        <ThreadMarkdownImage
          environmentId={threadRef.environmentId}
          resource={source.resource}
          alt={title}
          srcFragment={source.srcFragment}
          actionsSource={source.actionsSource}
          onSettled={onReady}
          onPressPreview={setExpanded}
        />
      ) : "uri" in source && source.uri ? (
        <ThreadMarkdownImageView
          uri={normalizeNativeMarkdownUrl(source.uri)}
          sourceKey={source.uri}
          unavailable={false}
          alt={title}
          actionsSource={source.actionsSource}
          onSettled={onReady}
          onPressPreview={setExpanded}
        />
      ) : (
        <View onLayout={onReady}>
          <ThreadMarkdownImageUnavailable alt={title} />
        </View>
      )}
      <FilePreviewModal source={expanded} onRequestClose={() => setExpanded(null)} />
    </>
  );
}

export function WorkMedia({
  threadRef,
  media,
  title = null,
  revision,
  width,
  onReady,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly media: WorkMediaPreview | null;
  readonly title?: string | null;
  /** Loads the file again when it changes, for a picture rewritten at the same path. */
  readonly revision?: string;
  readonly width: number;
  readonly onReady: () => void;
}) {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="never"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: "center",
        padding: WORK_GUTTER,
        paddingBottom: 0,
      }}
    >
      <MarkdownImageAvailableWidthContext value={Math.max(1, width - WORK_GUTTER * 2)}>
        <WorkspaceMutationIdContext value={revision}>
          {media === null ? (
            <View onLayout={onReady}>
              <ThreadMarkdownImageUnavailable alt={title} />
            </View>
          ) : media.kind === "video" ? (
            <View onLayout={onReady}>
              <ThreadMarkdownVideo source={media.source} thumbnailVisible />
            </View>
          ) : (
            <WorkImage
              threadRef={threadRef}
              source={media.source}
              title={title}
              onReady={onReady}
            />
          )}
        </WorkspaceMutationIdContext>
      </MarkdownImageAvailableWidthContext>
    </ScrollView>
  );
}
