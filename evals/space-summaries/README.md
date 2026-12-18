# Space summaries

Captions synthetic scientist messages with the server's Space summary prompt and Codex text generation, then grades what a client would show. The bug it guards: bubbles that narrated the captioning model's own job ("I'm preparing a concise status update.", "I can't verify the outcome.") instead of the scientist's work.

## Run

```sh
cd evals
pnpm space-summaries --out runs/space
pnpm space-summaries --model <codex model> --effort low --case done-terse --samples 1 --out runs/space-smoke
```

- It uses your local Codex login, like the server does. The default model is `gpt-6-luna` with reasoning effort `none`, which is what clients request.
- By default each case runs three times. A run writes `results.json` (raw reply, shown caption, and grade per sample) and `summary.json`.
- A sample passes when the server would show a caption that names the message's subject. `omitted` (the server dropped the reply), `narration`, and `off-topic` fail. A case fails when half or more of its samples fail.
- `run.test.ts` tests the grader and runs in CI.

## Add a case

Add an entry to `cases.ts` with an `id`, a `source`, the scientist's `state` and `text`, whether the caption is `compact`, and a `mentions` pattern for the subject a good caption names. Add a control when the message is itself about bubbles, captions or summaries, so the fix does not hide real work.

## Cost

Each sample is one short Codex call. The full run is 30 calls.
