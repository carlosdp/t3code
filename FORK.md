# Fork ledger

Private fork of `pingdotgg/t3code` (the `upstream` remote; push URL intentionally disabled).
Purpose: self-host the T3 Connect relay (`infra/relay`) as the control plane for the
[enzo](https://github.com/carlosdp/enzo) orchestrator's `gatekeeper-t3code`, which manages a
fleet of t3code environments from Cloudflare Workers.

Sync by merging (`git fetch upstream && git merge upstream/main`), never rebasing. Keep patches
confined to the files listed here; walk this list after each upstream merge.

## Planned patches (none applied yet)

Decided 2026-08-08: **no Clerk, no PlanetScale/Hyperdrive, no Axiom** — the self-hosted relay
runs on nothing but the owner's Cloudflare account (Worker + D1 + Queues + one zone).

| Area | Files | Change |
| --- | --- | --- |
| Relay auth: static service tokens replace Clerk | `infra/relay/src/http/Api.ts` (verify fns ~:1167-1227 and dpop-token exchange ~:714), `infra/relay/src/auth/RelayTokens.ts` (:63-73), `packages/contracts/src/relay.ts` (:667), `infra/relay/src/worker.ts` (Clerk config) | Replace `verifyClerkBearerToken`/`verifyClerkOAuthBearerToken` with constant-time comparison against operator-configured API keys (Worker secrets), each mapped to a fixed user id; accept the key as `subject_token` in `POST /v1/client/dpop-token`; add a `t3-gatekeeper` client id allowed `environment:connect` + `environment:status`. Everything downstream (cloud-mint EdDSA keys, link proofs, credential hashes, DPoP binding) is relay-own crypto and unchanged. |
| CLI: token login | `apps/server/src/cli/connect.ts` (`authorizeCli`) | Accept a relay token from `T3CODE_RELAY_TOKEN` (or a `--token` flag) in place of the Clerk OAuth PKCE browser flow, so `t3 connect login`/`link` work headlessly against the self-hosted relay. |
| DB: Postgres → D1 | `infra/relay/src/db.ts`, `infra/relay/src/persistence/schema.ts`, `migrations/`, repository modules' effect-sql wiring, `alchemy.run.ts`/`src/worker.ts` (Hyperdrive → D1 binding) | Swap drizzle `pg-core`/`effect-postgres` for `sqlite-core`/D1: `jsonb` → `text` + (de)serialization, rewrite the 8 tables' migrations, replace the single `withTransaction` usage (`revokeEnvironmentLinkRecord`), drop the PlanetScale + Hyperdrive resources. SQL surface (`onConflictDoUpdate`/`returning`) ports as-is. |
| Agent-activity fan-out | `infra/relay/src/agentActivity/AgentActivityPublisher.ts` (:158-172) | Alongside APNs delivery, POST signed per-thread state transitions to a configurable webhook (the enzo gatekeeper's ingest endpoint) so thread events (needs-attention / finished) push to the orchestrator without polling. |
| Ops defaults | `infra/relay/src/environments/ManagedTunnelLimits.ts` (:19), `infra/relay/scripts/deploy.ts`, `alchemy.run.ts` | Raise `DEFAULT_MANAGED_TUNNEL_LIMIT`; make the Axiom observability outputs optional (Workers observability suffices); APNs vars take dummy values (signing is lazy — never invoked with no registered iOS devices). |

## Modified upstream files

| File | Reason |
| --- | --- |
| — | (none yet) |

Fork-only files: `FORK.md`.
