# Measuring context cost and tool selection

Use the [generated benchmark table](../README.md) for the current broker and [results.json](https://github.com/NeoXider/neoxider-mcp-hub/blob/v0.14.0/bench/results.json) for the breakdown. These measurements describe a host that includes tool definitions in context. A host that already retrieves schemas selectively may spend less.

## Reproduce the measurements

```sh
pnpm install --frozen-lockfile
pnpm bench
pnpm proof
```

The token benchmark reads [saved tool costs](https://github.com/NeoXider/neoxider-mcp-hub/tree/v0.14.0/bench/snapshots) for the four classic servers and starts the built hub over stdio. The dynamic proof starts the pinned local Playwright MCP, exercises both outer tools, checks that schemas are opt-in, navigates an isolated headless browser to `about:blank`, then disables the server. It requires a working Playwright browser installation. Neither command needs an LLM.

Each run builds a temporary catalog with a private state and trust directory. Only descriptions, names and tags come from the benchmark template. The fixture fixes the executable, Playwright CLI, browser options and allowed operation. The three other entries represent saved schemas and are never launched. Synthetic skills use a fixed Markdown file. The temporary directories are removed at the end of each run.

To refresh the published artifacts after building, run

```sh
node bench/measure.mjs --write-results --write-readme
node bench/dynamic-proof.mjs --write-results
```

The README update is confined to the benchmark markers. Startup timings are printed separately. They measure one hub spawn and initialization, then one Playwright enable through tool discovery, excluding fixture setup and browser navigation. These are individual samples, not latency percentiles.

## What the token counts include

The tokenizer is `o200k_base`. Each tool costs the tokens in its compact JSON object with `name`, `description` and `inputSchema`. The hub count includes both tools and its initialize instructions. Client-specific framing, annotations, generated calls, approval dialogs and final child answers are excluded. Discovery counts the text of each response once. A client that serializes structured data alongside text may pay more.

The four classic snapshots comprise 47 tools and 6,200 tokens. Their measured mean is 1,550 tokens per server. **Every classic count above four servers is an extrapolation** from that mean. The hub side is measured separately at each synthetic size. Its cost can drop when a long catalog switches to shorter name-only listings. Ten additional skill descriptions are measured separately with their startup instructions.

Both discovery paths include `enable`. The filtered path counts search, enable and a narrowed tools list. The full path also counts inspect and uses an unfiltered tools list. For a session with one resident schema charge and repeated complete discoveries, break-even is

```text
(classic resident − hub resident) / discovery reply tokens per path
```

For example, the historical inputs 6,200 classic, 536 resident and 132 or 773 per discovery yield 42.9 or 7.3 discoveries. The current benchmark uses the actual two-tool cost and current discovery replies. Reusing an already enabled child or calling a known tool directly changes the calculation. This ratio describes retained context, not billed tokens over multiple requests.

## Tool selection

The [185-task benchmark](accuracy.md) covers two catalog sizes. Its offline checks validate the prompts and scoring code. Model runs require separate local inference and report selection accuracy by model and repeat.

## Historical model experiments

The [accuracy run](https://github.com/NeoXider/neoxider-mcp-hub/blob/v0.14.0/bench/accuracy.json) and [Tool Search comparison](https://github.com/NeoXider/neoxider-mcp-hub/blob/v0.14.0/bench/head-to-head.json) predate today's split tools and approval policy. They evaluated tool selection on 28 tasks with one local Qwen3.8-27B configuration. They do not measure end-to-end task completion, authorization success or the accuracy of this release.

| Historical condition | Resident tokens | Correct selections | No-tool tasks correct | Mean prompt tokens |
|---|---:|---:|---:|---:|
| Classic, 47 schemas | 6,200 | 27/28 | 5/6 | 7,269 |
| Tool Search | 75 | 27/28 | 6/6 | 1,373 |
| Earlier hub, inline catalog | 533 | 27/28 | 6/6 | 1,873 |

A single task changes the overall percentage by 3.6 points. A Wilson 95% interval for 27/28 is about 82–99% under an independent-trials assumption. The no-tool gap was one example. Equal observed scores cannot establish equivalent accuracy across tasks or models.

With 98 tools the same small study reported 26/28 in each condition. Tool Search again had the lowest mean prompt cost (1,384 tokens versus 2,125 for the earlier hub and 14,701 for classic). Hosts with native Tool Search should include it in their own comparison. Reasons to use a hub also include keeping idle processes stopped, controlling approvals and loading skills on demand.
