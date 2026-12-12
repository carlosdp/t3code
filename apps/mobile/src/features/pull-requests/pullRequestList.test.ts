import { describe, expect, it } from "vite-plus/test";

import { pullRequestLabelColor, pullRequestListReviewStatus } from "./pullRequestList";

describe("pullRequestList", () => {
  it("normalizes 6-digit hex label colors", () => {
    expect(pullRequestLabelColor("00aaee")).toBe("#00aaee");
    expect(pullRequestLabelColor("#ABCDEF")).toBe("#ABCDEF");
    expect(pullRequestLabelColor("bad")).toBeNull();
    expect(pullRequestLabelColor(null)).toBeNull();
  });

  it("maps review decision and reviewer request to badge metadata", () => {
    expect(
      pullRequestListReviewStatus({
        reviewDecision: "changes-requested",
        viewerReviewRequested: true,
      })?.label,
    ).toBe("Changes");
    expect(
      pullRequestListReviewStatus({
        reviewDecision: "approved",
        viewerReviewRequested: false,
      })?.label,
    ).toBe("Approved");
    expect(
      pullRequestListReviewStatus({
        reviewDecision: undefined,
        viewerReviewRequested: true,
      })?.label,
    ).toBe("Your review");
    expect(
      pullRequestListReviewStatus({
        reviewDecision: "review-required",
        viewerReviewRequested: false,
      })?.label,
    ).toBe("Review");
    expect(
      pullRequestListReviewStatus({
        reviewDecision: undefined,
        viewerReviewRequested: false,
      }),
    ).toBeNull();
  });
});
