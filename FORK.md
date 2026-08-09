# Fork ledger

Private fork of `pingdotgg/t3code` (the `upstream` remote; push URL intentionally disabled).
Purpose: self-host the T3 Connect relay (`infra/relay`) as the control plane for the
[enzo](https://github.com/carlosdp/enzo) orchestrator's `gatekeeper-t3code`, which manages a
fleet of t3code environments from Cloudflare Workers.

Sync by merging (`git fetch upstream && git merge upstream/main`), never rebasing. Keep patches
confined to the files listed here; walk this list after each upstream merge.

## Planned patches (none applied yet)

| Area | Files | Change |
| --- | --- | --- |
| Relay auth: headless clients | `infra/relay/src/http/Api.ts` (~:714), `infra/relay/src/auth/RelayTokens.ts` (:63-73), `packages/contracts/src/relay.ts` (:667) | Accept Clerk OAuth access tokens (not just session template JWTs) as the `subject_token` in `POST /v1/client/dpop-token`, and add a `t3-gatekeeper` client id allowed `environment:connect` + `environment:status` scopes — so a server-side Worker holding an OAuth token can complete the DPoP exchange without a human Clerk session. |
| Agent-activity fan-out | `infra/relay/src/agentActivity/AgentActivityPublisher.ts` (:158-172) | Alongside APNs delivery, POST signed per-thread state transitions to a configurable webhook (the enzo gatekeeper's ingest endpoint) so thread events (needs-attention / finished) push to the orchestrator without polling. |
| Ops defaults | `infra/relay/src/environments/ManagedTunnelLimits.ts` (:19), `infra/relay/scripts/deploy.ts` | Raise `DEFAULT_MANAGED_TUNNEL_LIMIT` (3/user is too low for a fleet); optionally make the Axiom observability outputs non-fatal for deploys without an Axiom account. |

## Modified upstream files

| File | Reason |
| --- | --- |
| — | (none yet) |

Fork-only files: `FORK.md`.
