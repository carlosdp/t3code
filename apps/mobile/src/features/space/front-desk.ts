import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";

import type { SpaceGroup, SpaceMember } from "./space-threads";

// The other request kinds have no card in a conversation either.
const answerable: ReadonlySet<string> = new Set([
  "user_input",
  "command",
  "file-read",
  "file-change",
  "mcp-elicitation",
  "permission",
]);

export interface DeskVisitor extends SpaceMember {
  readonly requestId: RuntimeRequestId;
  /** A secret or link card. Only the conversation can show it. */
  readonly userOnly: boolean;
  readonly projectTitle: string;
  readonly environmentLabel: string;
  readonly since: number;
}

/** Everyone in the list with something to ask, whoever has waited longest first. */
export function deskVisitors(groups: readonly SpaceGroup[]): readonly DeskVisitor[] {
  const visitors: DeskVisitor[] = [];
  for (const { lead, members, projectTitle, environmentLabel } of groups) {
    for (const member of [lead, ...members]) {
      const request = member.thread.source.pendingRuntimeRequest;
      if (!request || !answerable.has(request.kind)) continue;
      visitors.push({
        ...member,
        requestId: request.id,
        userOnly: request.userOnly === true,
        projectTitle,
        environmentLabel,
        since: DateTime.toEpochMillis(request.createdAt),
      });
    }
  }
  return visitors.sort(
    (left, right) => left.since - right.since || (left.key < right.key ? -1 : 1),
  );
}

/** Who can be answered from here now. People sent to the back come after everyone else. */
export function deskLine(
  visitors: readonly DeskVisitor[],
  environments: ReadonlySet<EnvironmentId>,
  answered: (requestId: RuntimeRequestId) => boolean = () => false,
  later: readonly RuntimeRequestId[] = [],
): readonly DeskVisitor[] {
  return visitors
    .filter(
      ({ requestId, thread }) => environments.has(thread.environmentId) && !answered(requestId),
    )
    .sort((left, right) => later.indexOf(left.requestId) - later.indexOf(right.requestId));
}

/**
 * What the person in front is there about. The list and the conversation sync separately, and the
 * list names only one request per thread, so a request ends only when the conversation, up to
 * date, no longer has one that was on the card.
 */
export function deskRequest(input: {
  readonly requestId: RuntimeRequestId;
  readonly userOnly: boolean;
  readonly shown: boolean;
  readonly closed: boolean;
  readonly listedRequestId: RuntimeRequestId | null;
  readonly pending: PendingThreadRequests | null;
  readonly live: boolean;
  readonly answered: (requestId: RuntimeRequestId) => boolean;
}): RuntimeRequestId | "loading" | "resolved" | "closed" {
  const { requestId, listedRequestId, pending } = input;
  if (input.closed) return "closed";
  const open = openRequests(pending, input.answered);
  if (open.includes(requestId)) return requestId;
  if (input.userOnly) return listedRequestId === requestId ? requestId : "resolved";
  if (input.shown) return pending !== null && input.live ? "resolved" : requestId;
  return open[0] ?? (listedRequestId === null ? "resolved" : "loading");
}

export function openRequests(
  pending: PendingThreadRequests | null,
  answered: (requestId: RuntimeRequestId) => boolean,
): readonly RuntimeRequestId[] {
  return [...(pending?.approvals ?? []), ...(pending?.userInputs ?? [])]
    .map(({ requestId }) => requestId)
    .filter((requestId) => !answered(requestId));
}
