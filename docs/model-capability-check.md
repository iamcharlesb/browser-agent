# Checking a model before relying on it

Transport compatibility and task competence are separate. A model can return valid tool calls and correct arithmetic while misreading a signed-in page. Do not treat a normal terminal response or a model's own review as independent proof of task success.

The shared runtime enforces tool requirements, evidence inspection, bounded recovery, cancellation and action permissions across engines and modes. Historical assistant claims are reference data, not system instructions. These controls improve recovery and make failures inspectable; they cannot make every model equally capable.

After building and starting Pilo, explicitly run the live check with a registered model. Independently inspect the page first and supply the expected session-profile destination and main relationship-control label. Expected values are comparison data for the harness and are not sent to the model.

```sh
node scripts/benchmarkInstructionFollowing.cjs \
  --model "$TASK_MODEL_ID" \
  --engine cheap \
  --reasoning "$TASK_REASONING_LEVEL" \
  --url "$TASK_TARGET_URL" \
  --expected-session-url "$TASK_OWNER_PROFILE_URL" \
  --expected-control "$TASK_EXPECTED_CONTROL" \
  --output "$TASK_REPORT_PATH"
```

The first check requires a calculator receipt and a correct randomly generated multiplication result. The browser check requests only observed facts, separates the session account from the viewed record, and requires exact control text and inspected source URLs. The harness records tool events, rejected completions and final results, then compares them with the independent expectations. Invalid JSON, missing evidence, incorrect fields or an unsuccessful run fail the check. Repeat with `--engine openai-sdk` to check the alternative engine.

The browser check uses Browse mode and denies approval requests; it does not perform account changes. Running the command invokes the selected provider, with its configured inference costs and operational limits. It never schedules future work. Bounds are configurable with `BROWSER_AGENT_BENCHMARK_MAX_SECONDS` and `BROWSER_AGENT_BENCHMARK_MAX_STEPS`.

Keep the complete report, including failed attempts. A passing check certifies this bounded case, not all research, autonomous outreach, visual understanding or future model versions. Test representative holdout tasks before extending the scope.
