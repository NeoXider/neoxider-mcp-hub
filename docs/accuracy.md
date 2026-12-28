# Tool selection benchmark

Run these commands after installing the locked dependencies. Without `--run`
the scripts check the stored catalogs, task coverage and two hub schemas
offline. Neither command starts an MCP server.

```sh
pnpm build
node bench/accuracy.mjs
node bench/head-to-head.mjs
node --test dist/test/benchmark.test.js
```

The current corpus has 185 prompts. It includes five phrasings for each of
31 tool intents and 30 questions answerable without tools. Each expected
tool has exactly one owner in the four-server library (47 tools) and in
the nine-server library (98 tools). The larger library omits Puppeteer to
avoid introducing a second correct browser provider.

## What is measured

A correct selection identifies the expected tool and, for the hub, the
correct server. A no-tool task requires a nonempty first response without
any call, including discovery calls. An unknown tool, multiple simultaneous
calls, invalid JSON, a wrong hub surface, unsupported management operations
or exhaustion of eight turns counts as a miss.

The model sees the hub's compiled read and action schemas. Discovery uses
local descriptions, the hub's matching function and captured `tools/list`
snapshots. Simulated enable changes only an in-memory set. No command in
a catalog runs. No model-selected child tool is invoked. The simulation
stops before permission requests or fulfillment. It does not grade child
arguments, answer quality or completion. Reports leave `endToEnd` null.
Only separately verified side effects or checked outputs establish task
completion.

`accuracy.mjs` compares static definitions, vague catalog copy, no inline
listing and the full two-tool hub. `head-to-head.mjs` compares static
definitions, semantic retrieval of the five nearest tools and the hub at
both scales. The retrieval baseline uses a separate local embedding model.
Reported resident tokens estimate the serialized initial function definitions
using o200k_base. Prompt and completion counts come from the local response
when supplied. Embedding costs are outside these counts.

## Optional local inference

Use two or three distinct, installed local chat model IDs. The default
endpoint is `http://127.0.0.1:1234/v1`. The client accepts only numeric HTTP
loopback endpoints and refuses redirects. Confirm the local server does
not relay to remote providers. The runs can take many hours.

```powershell
$env:BENCH_MODELS = "first-local-id,second-local-id"
$env:BENCH_REPEATS = "3"
$env:BENCH_EMBED_MODEL = "local-embedding-id"
node bench/accuracy.mjs --run
node bench/head-to-head.mjs --run
```

At least two repeats are required. The default is three. Each model, repeat,
scale and condition gets separate selection rates and 95% Wilson intervals,
including separate intervals for tool and no-tool tasks. Inspect the spread
between repeats and models. Related prompts and repeated measurements are
correlated. The intervals are descriptive and should not be pooled as
independent evidence of general accuracy.

Completed conditions are saved under `artifacts/selection/`. Run the same
command to resume a matching checkpoint. Archive the checkpoint before
starting a fresh experiment. The 28-task results in `bench/accuracy.json`
and `bench/head-to-head.json` describe previous versions. They are preserved
for comparison and cannot establish performance of the current code.
