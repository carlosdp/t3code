import type { PullRequestListEntry } from "@t3tools/contracts/pullRequest";
import { mSource, msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export function pullRequestListReviewStatus(
  entry: Pick<PullRequestListEntry, "reviewDecision" | "viewerReviewRequested">,
  resolve: MessageResolver = mSource,
) {
  if (entry.reviewDecision === "changes-requested")
    return {
      label: resolve(msg({ context: "review status badge: changes requested" })`Changes`),
      accessibleLabel: resolve(msg("Changes requested")),
      icon: "person.fill.xmark",
      tint: "accent-danger-foreground",
    } as const;
  if (entry.reviewDecision === "approved")
    return {
      label: resolve(msg({ context: "review status badge" })`Approved`),
      accessibleLabel: resolve(msg("Reviews approved")),
      icon: "person.fill.checkmark",
      tint: "accent-adaptive-emerald-600-400",
    } as const;
  if (entry.viewerReviewRequested)
    return {
      label: resolve(msg("Your review")),
      accessibleLabel: resolve(msg("Your review requested")),
      icon: "person.badge.clock",
      tint: "accent-warning-foreground",
    } as const;
  if (entry.reviewDecision === "review-required")
    return {
      label: resolve(msg({ context: "review status badge: review required" })`Review`),
      accessibleLabel: resolve(msg("Review required")),
      icon: "person.badge.clock",
      tint: "accent-icon-muted",
    } as const;
  return null;
}

export function pullRequestLabelColor(color: string | null) {
  const hex = color?.replace(/^#/, "");
  return hex && /^[\da-f]{6}$/i.test(hex) ? `#${hex}` : null;
}
