// oxlint-disable effecttsgo/layer-merge-all-with-dependencies -- Alchemy provider helpers expose framework-owned any requirements.
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as Axiom from "@alchemy.run/axiom";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Drizzle from "@alchemy.run/drizzle";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

import { PublishClientConfig, tokenDigest } from "./src/clientConfig.ts";
import { AnnotateDeploy } from "./src/deployAnnotation.ts";
import * as RelayDb from "./src/db.ts";
import { MobileSourceMapsUploadCredentials, RelayObservability } from "./src/observability.ts";
import { isPreviewStage } from "./src/previewStages.ts";
import { PreviewTunnelSweep, PreviewTunnelSweepProvider } from "./src/previewTunnelSweep.ts";
import { ManagedEndpointZone, RelayApiZone, RelayDeploymentConfig } from "./src/zone.ts";
import * as RelayWorker from "./src/worker.ts";

export default Alchemy.Stack(
  "T3CodeRelay",
  {
    // The Axiom provider eagerly resolves credentials at stack setup, so register it only when
    // Axiom is configured (same gate as RelayObservability).
    providers: Layer.unwrap(
      Config.Redacted("AXIOM_TOKEN").pipe(
        Config.option,
        Effect.orDie,
        Effect.map((token) =>
          Option.isSome(token) && Redacted.value(token.value).trim().length > 0
            ? Layer.mergeAll(
                Axiom.providers(),
                Cloudflare.providers(),
                Drizzle.providers(),
                PreviewTunnelSweepProvider(),
              )
            : Layer.mergeAll(
                Cloudflare.providers(),
                Drizzle.providers(),
                PreviewTunnelSweepProvider(),
              ),
        ),
      ),
    ),
    // Fork: single-operator deploys from this machine; local file state avoids the Cloudflare
    // state-store bootstrap.
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const { stage } = yield* Alchemy.Stack;
    const database = yield* RelayDb.RelayDatabase;
    const managedEndpointZone = yield* ManagedEndpointZone.pipe(Effect.orDie);
    const relayApiZone = yield* RelayApiZone.pipe(Effect.orDie);
    const observability = yield* RelayObservability;
    const mobileSourceMapsUploadCredentials =
      observability === undefined ? undefined : yield* MobileSourceMapsUploadCredentials;
    const api = yield* RelayWorker.Api;
    if (isPreviewStage(stage)) {
      const { managedEndpointZoneName } = yield* RelayDeploymentConfig;
      yield* PreviewTunnelSweep("PreviewTunnelSweep", {
        stage,
        tunnelZoneName: managedEndpointZoneName,
        workerName: api.workerName,
      });
    }
    if (observability !== undefined) {
      yield* AnnotateDeploy({
        stage,
        versionId: api.versionId,
        datasets: [observability.traces.name],
      });
      yield* PublishClientConfig({
        url: api.url,
        mobileTracingUrl: observability.traces.otelTracesEndpoint,
        mobileTracingDataset: observability.traces.name,
        mobileTracingToken: observability.mobileIngestToken.token,
        clientTracingUrl: observability.traces.otelTracesEndpoint,
        clientTracingDataset: observability.traces.name,
        clientTracingToken: observability.clientIngestToken.token,
        tokenDigest: Output.map(
          Output.all(observability.mobileIngestToken.token, observability.clientIngestToken.token),
          tokenDigest,
        ),
      });
    }

    return {
      databaseName: database.databaseName,
      workerName: api.workerName,
      url: api.url,
      relayApiZoneId: relayApiZone.zoneId,
      managedEndpointZoneId: managedEndpointZone.zoneId,
      // Tracing outputs exist only when Axiom is configured.
      ...(observability === undefined
        ? {}
        : {
            mobileTracingUrl: observability.traces.otelTracesEndpoint,
            mobileTracingDataset: observability.traces.name,
            mobileTracingToken: observability.mobileIngestToken.token,
            clientTracingUrl: observability.traces.otelTracesEndpoint,
            clientTracingDataset: observability.traces.name,
            clientTracingToken: observability.clientIngestToken.token,
            mobileLogsDataset: observability.mobileLogs.name,
            mobileMetricsDataset: observability.mobileMetrics.name,
            mobileSourceMapsBucket: observability.mobileSourceMaps.bucketName,
            // The MOBILE_SOURCEMAPS_R2 secret for GitHub Actions and EAS Build.
            mobileSourceMapsUploadCredentials,
          }),
    };
  }).pipe(Effect.provide(RelayWorker.layer)),
);
