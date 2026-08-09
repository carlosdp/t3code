// @effect-diagnostics anyUnknownInErrorContext:off layerMergeAllWithDependencies:off - Alchemy provider helpers expose framework-owned any requirements.
import * as Alchemy from "alchemy";
import * as Axiom from "alchemy/Axiom";
import * as Cloudflare from "alchemy/Cloudflare";
import * as Drizzle from "alchemy/Drizzle";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as RelayDb from "./src/db.ts";
import { RelayObservability } from "./src/observability.ts";
import { ManagedEndpointZone, RelayApiZone } from "./src/zone.ts";
import ApiLive, { Api } from "./src/worker.ts";

export default Alchemy.Stack(
  "T3CodeRelay",
  {
    // The Axiom provider eagerly resolves credentials at stack setup, so register it only when
    // Axiom is configured (same gate as RelayObservability).
    providers: Layer.unwrap(
      Config.string("AXIOM_TOKEN").pipe(
        Config.option,
        Effect.orDie,
        Effect.map((token) =>
          Option.isSome(token) && token.value.trim().length > 0
            ? Layer.mergeAll(Axiom.providers(), Cloudflare.providers(), Drizzle.providers())
            : Layer.mergeAll(Cloudflare.providers(), Drizzle.providers()),
        ),
      ),
    ),
    // Fork: single-operator deploys from this machine; the Cloudflare state-store bootstrap
    // stack-overflows in alchemy 2.0.0-beta.65, and local file state avoids it entirely.
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const database = yield* RelayDb.RelayDatabase;
    const managedEndpointZone = yield* ManagedEndpointZone.pipe(Effect.orDie);
    const relayApiZone = yield* RelayApiZone.pipe(Effect.orDie);
    const observability = yield* RelayObservability;
    const api = yield* Api;

    return {
      databaseName: database.databaseName,
      workerName: api.workerName,
      url: api.url,
      relayApiZoneId: relayApiZone.zoneId,
      managedEndpointZoneId: managedEndpointZone.zoneId,
      // Tracing outputs exist only when Axiom is configured; the deploy
      // script treats their absence as "tracing disabled".
      ...(observability === undefined
        ? {}
        : {
            mobileTracingUrl: observability.traces.otelTracesEndpoint,
            mobileTracingDataset: observability.traces.name,
            mobileTracingToken: observability.mobileIngestToken.token,
            clientTracingUrl: observability.traces.otelTracesEndpoint,
            clientTracingDataset: observability.traces.name,
            clientTracingToken: observability.clientIngestToken.token,
          }),
    };
  }).pipe(Effect.provide(ApiLive)),
);
