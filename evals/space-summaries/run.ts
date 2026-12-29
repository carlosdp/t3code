#!/usr/bin/env node
import * as NodeUtil from "node:util";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { CodexSettings } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as ServerConfig from "../../apps/server/src/config.ts";
import { acceptCaption, captionPrompt } from "../../apps/server/src/coordinator/SpaceSummaries.ts";
import { makeCodexTextGeneration } from "../../apps/server/src/textGeneration/CodexTextGeneration.ts";
import { cases } from "./cases.ts";
import { gradeCaption } from "./grade.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string", default: "gpt-6-luna" },
    effort: { type: "string", default: "none" },
    case: { type: "string", multiple: true },
    samples: { type: "string", default: "3" },
  },
});
const { out, model, effort } = values;
const samples = Number(values.samples);
const fixtures = cases.filter(
  (fixture) => !values.case?.length || values.case.includes(fixture.id),
);
if (!out || !fixtures.length || !Number.isSafeInteger(samples) || samples < 1) {
  throw new Error(
    "Use --out <directory> [--model <codex model>] [--effort none] [--case <id>] [--samples <count>].",
  );
}
const decodeSettings = Schema.decodeEffect(CodexSettings);
const encodeRows = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

await Effect.runPromise(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-space-eval-" });
    const service = yield* makeCodexTextGeneration(yield* decodeSettings({}));
    const jobs = fixtures.flatMap((fixture) =>
      Array.from({ length: samples }, (_, index) => ({ fixture, sample: index + 1 })),
    );
    const results = yield* Effect.forEach(
      jobs,
      Effect.fnUntraced(function* ({ fixture, sample }) {
        const generated = yield* service
          .generateSpaceSummary({
            cwd,
            prompt: yield* captionPrompt(fixture),
            modelSelection: {
              instanceId: ProviderInstanceId.make("codex"),
              model,
              options: [{ id: "reasoningEffort", value: effort }],
            },
          })
          .pipe(Effect.result);
        if (Result.isFailure(generated))
          return { id: fixture.id, sample, error: generated.failure.message, passed: false };
        const raw = generated.success.summary;
        const caption = acceptCaption(raw, fixture);
        const rawGrade = gradeCaption(raw, fixture);
        const grade = gradeCaption(caption, fixture);
        yield* Effect.log(`${fixture.id} #${sample} ${grade} (raw ${rawGrade}): ${raw}`);
        return { id: fixture.id, sample, raw, rawGrade, caption, grade, passed: grade === "shown" };
      }),
      { concurrency: 4 },
    );
    const summary = fixtures.map((fixture) => {
      const rows = results.filter((row) => row.id === fixture.id);
      const passed = rows.filter((row) => row.passed).length;
      return { id: fixture.id, passed, samples: rows.length, failed: passed * 2 <= rows.length };
    });
    yield* fs.makeDirectory(out, { recursive: true });
    yield* fs.writeFileString(path.join(out, "results.json"), yield* encodeRows(results));
    yield* fs.writeFileString(path.join(out, "summary.json"), yield* encodeRows(summary));
    yield* Effect.log(
      `${summary.filter((row) => !row.failed).length}/${summary.length} cases pass; ${results.filter((row) => row.passed).length}/${results.length} samples shown and on topic.`,
    );
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-space-eval-state-" }).pipe(
        Layer.provideMerge(
          Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer),
        ),
      ),
    ),
    Effect.scoped,
  ),
);
