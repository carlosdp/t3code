import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { scopedThreadKey } from "../../lib/scopedEntities";

export function recentConversation(
  thread: EnvironmentThreadShell,
): { readonly from: string; readonly to: string; readonly at: string } | undefined {
  const send = thread.source.latestThreadSend;
  if (!send) return undefined;
  const from = scopedThreadKey(send.environmentId ?? thread.environmentId, send.threadId);
  const to = scopedThreadKey(thread.environmentId, thread.id);
  return from === to ? undefined : { from, to, at: send.at };
}
