# Practical capability evaluation

This suite runs 100 real tasks through Pilo's HTTP queue, orchestrator, configured
model and tools. It does not stub provider responses. It creates separate local
state and a coding workspace, uses public search and local browser fixtures,
and requests drafts for social marketing. Approval requests are denied. It does
not measure the user's private accounts, posting outcomes, campaigns or rankings.

Build the runtime, then set the evaluation limits in the environment:

```sh
npm run build:production
PILO_EVAL_MAX_STEPS=10 PILO_EVAL_MAX_SECONDS=150 PILO_EVAL_CONCURRENCY=3 \
  node scripts/evaluateCapabilities.cjs
```

The configured default language model is used unless `PILO_EVAL_MODEL` is set.
No model version or credential is embedded in the harness. Live model and search
calls can incur the configured provider's normal charges. This is a finite run,
not a recurring job.

`PILO_EVAL_LIMIT=1` runs a pilot. `PILO_EVAL_IDS=coding-01,browser-01` selects
specific tasks. `PILO_EVAL_OUTPUT=/absolute/path` chooses an output folder. Existing
case records are reused for resuming the same suite. For a new model or changed
tasks, use a new output folder; retain prior attempts when comparing fixes.

The default output is the parent repository's ignored `output/pilo-capabilities`
folder. It contains full task outputs, tool events, executable coding answers,
redacted server logs, timing, and reports. These files are local evaluation
artifacts, not production app data. The runner never changes saved provider
settings, connects to MongoDB, or enables autonomous self-fixing.

The ten categories are coding, reasoning, numerical analysis, public live search,
source-based research, Instagram drafting, Reddit drafting, SEO article writing,
pending improvement proposals, and interactive browser work. Coding answers run
in a restricted, time-limited JavaScript context; browser tasks run on a local
fixture server. Search checks require a successful real `web_search` tool event.

Mechanical checks measure explicit output contracts. They can flag a useful
answer for a missing field, word-count miss, or rounding choice. Prose requires
separate qualitative review for originality, relevance, supported claims and
practical value. A successful model call is not automatically a passing task.

For a native desktop browser trial, set `PILO_EVAL_DESKTOP=1`, select the ten
`browser-XX` ids, and choose a separate output folder. This launches a hidden,
isolated Electron app with its own profile and the real model; it leaves the
installed Pilo app untouched. To audit saved results without model calls, run
`node scripts/reviewCapabilities.cjs` after both the main and native runs.
The reviewer preserves original records and reports grading corrections explicitly.
