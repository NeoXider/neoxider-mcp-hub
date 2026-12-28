# Changelog

All notable changes to NeoXider MCP Hub are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.14.1] - 2026-12-28

### Fixed

- On Windows, disabling a server could also close a browser the server had
  launched for the user. Shutdown now closes the server's stdin first and
  limits forced termination to the direct child. Servers remain responsible
  for releasing their own workers.

## [0.14.0] - 2026-12-28

### Migration

- Use `neoxider-mcp-hub` in place of `mcp-hub`. Route discovery through `capability_hub_read` and changes through `capability_hub`. Enable a server before listing its tools.
- Review and sign custom entries with the admin CLI. Existing `trusted: true` flags alone no longer grant execution. Use absolute executables or the current Node runtime.
- Set an explicit `toolPolicy` for unattended workflows. Unlisted calls require interactive confirmation and are refused when it is unavailable. Define permitted configuration values with `configValues`.
- Text recovery is off by default and limited to read operations. Supply a client ID to see filtered entries.

### Changes

- Added approval checks for entry contents, local files and optional tool inventories, serialized state writes, strict catalog validation and a local decision log.
- Added timeout and idle controls, progress forwarding, resources and prompts. Updated the Web Search Neo proposal and pinned installation instructions.

## [0.13.1] - 2026-11-16

### Fixed

- **A long OpenCode chat drifted back to the bare name.** After 0.13.0 a local model
  (Qwen3.8 Flash behind Strata) called `capability_hub_capability_hub` correctly five
  times, then wrote `<function=capability_hub>` twice in a chat whose older messages
  held written calls, and each reply stayed text. The initialize instructions of a client
  with its own tool name now add a rule: call it by exactly that name through the
  tool-calling interface, never as `<tool_call>` text, never shortened, even when earlier
  messages did. The default name is unchanged.

### Added

- **An OpenCode plugin that answers a written hub call.** OpenCode has no hook that
  turns text into a tool call, so `dist/src/opencode-plugin.js` adds one short message to
  a stopped session whose last reply ends in a written hub call: it names the tool as
  OpenCode lists it and repeats the arguments the model meant, and the next turn makes the
  real call. It answers a given reply once, a session at most twice in a row, skips
  aborted turns and subagents, and is switched off
  with `CAPABILITY_HUB_TEXT_RECOVERY=0`. Load it with
  `"plugin": ["file:///<checkout>/dist/src/opencode-plugin.js"]` in the opencode config.

## [0.13.0] - 2026-11-15

### Fixed

- **A model wrote its hub call into the chat as text, and it never ran.** An open-weight
  model writes every call as `<tool_call><function=NAME>…`, and the model server turns
  that into a tool call only when NAME is a tool the client declared. The initialize
  instructions told the model to "call capability_hub", but OpenCode declares the tool
  as `capability_hub_capability_hub`, so the model wrote the name it was told: in OpenCode
  runs on `nemotron-3.5-lightning-free` the first call of 3 runs out of 3 went to an
  "unavailable tool `capability_hub`", and a server that only converts declared names
  left the same call in the chat as text. The instructions now name the tool as the
  client lists it: `--client opencode` gives `capability_hub_capability_hub`,
  `--client claude-code` gives `mcp__capability_hub__capability_hub`, and `--tool-name`
  sets it for any other client or server key. Re-run after the fix, none of the calls
  went to the bare name.
- **OpenCode's own `skill` tool was asked for hub skills first.** The instructions now
  say that only the hub tool loads them.
- **A `tools` query that matched nothing on a small server was a dead end.** Every model
  asked web-search-neo (two tools) for "chrome", got an empty list and spent a second call
  listing everything. A server with ten tools or fewer now answers a miss with all of
  them, `matched: 0` and a note saying so; a larger one still asks for a call without
  the query.
- Calling a skill with an MCP action, or a server with `skill.load`, now says which
  action to use instead.

### Added

- **`excludeClients` on a catalog entry** hides it from the client ids it names, so a
  capability can be switched off for one harness (`["claude-code"]`) without listing
  every other one in `clients`. A process with no id is not excluded, and an exclusion
  wins over `clients`.

## [0.12.0] - 2026-11-13

### Added

- **An entry can name the clients it belongs to.** Not every capability suits every
  client, and until now one catalog meant one view of it. A catalog entry may carry a
  `clients` list of client ids, and each process declares its own id at startup:
  `--client <id>` on the stdio server, `clientId` in the Config of the Harness plugin.
  An entry that names clients is visible only to those ids — in the tool description, in
  the initialize instructions, in `search` and `inspect`, and at call time, where any
  other client gets the same answer as for a name that does not exist. A process without
  an id serves only the unrestricted entries, so a client you never pass `--client` sees
  the same catalog, byte for byte, as before: existing clients pay nothing.
- The first entry using it: **`choirboy-prompt`**, a skill scoped to OpenCode and Codex.
  It is [howdeploy/choirboy-prompt](https://github.com/howdeploy/choirboy-prompt) @
  `70232c4`, MIT, its whole pack as-is including the persona and lore sections —
  the hub reads it from the checkout named in its catalog entry — and added on the
  operator's instruction on 2026-11-13.

## [0.11.0] - 2026-11-13

### Added

- **The model learns the skill list at session start.** A skill helps only if the model
  remembers to load it, and nothing told it to look. A catalog with skills now returns
  MCP `instructions` at initialize: check the skills at the start of every task, load
  each one that fits with `skill.load` before beginning, then the list with one-line
  descriptions. Hosts such as Claude Code put these in the system prompt, and with tool
  search on they are the only hub text a model sees before its first turn. A catalog
  without skills sends none and pays nothing. `--no-instructions` turns them off for a
  host that already shows the tool description up front.
- **Skills have their own section in the tool description,** `Skills — before starting
  a task, load each skill below that fits it…`, with its own 1,500-character budget and
  each description cut to one line of at most 120 characters. Sharing the server budget
  meant one verbose server, or one skill too many, dropped every entry to a bare name.
  The section degrades on its own: names, then a count with a pointer to `search`. A
  catalog without skills describes itself byte for byte as before.
- **`skill.load` names the skill's directory** (`Base directory for this skill: …`, and
  `directory` in `structuredContent`), so a model that can read files opens the skill's
  `references/` and `scripts/` instead of guessing where they are.
- `bench/measure.mjs` counts initialize instructions as resident tokens and measures the
  four benchmark servers plus ten skills: 785 tool tokens and 296 instruction tokens.

### Fixed

- **The published resident cost was stale.** The 0.10.x description (the `call`
  shortcut, paging) had grown the hub from 422 to 536 resident tokens on the benchmark
  catalog, while the README and docs/context-economy.md still showed 422. Both now show
  the current measurement: 91.4% smaller than the four classic servers, 11.6x. The
  four-server row of the scaling table now uses the benchmark's own entry names and so
  equals the idle figure (536, was 544 with suffixed names).

## [0.10.3] - 2026-10-28

### Fixed

- **A hub call written as text now runs in DeepSeek Harness.** A local server such as
  Strata or llama-server turns `<tool_call>` text into a tool call only when the name
  matches a declared tool, and a model that had seen the hub as
  `mcp__capability_hub__capability_hub` kept writing variants of it
  (`mcp__capability_hub`, `mcp__capability-hub__…`) after the native tool became
  `capability_hub`. Each such call came back as message text and the turn ended. The
  Harness plugin now watches the model stream (`llm/stream`) of every request that
  offers the hub. When a reply has no structured tool call and its text ends in written
  calls to the hub, under any of those spellings, they become real `capability_hub`
  calls, and the text keeps only what came before them. Qwen's XML format and the JSON
  form are read, with values typed by the tool schema. Text that only quotes a call (in
  a code fence, or followed by more prose), a call cut off mid-way, a truncated reply,
  and calls to other tools are left as they are. No alias tool is registered, so the
  prompt does not grow.

## [0.10.2] - 2026-10-28

### Fixed

- **The tool schema uses only keywords every client accepts.** It advertised
  `maxLength` on five strings, and `propertyNames` with an empty-schema
  `additionalProperties` on `arguments`. DeepSeek Harness checks tool schemas against
  a smaller subset, so its `run_code` signatures typed the whole hub input as
  `unknown`; strict validators and constrained decoders trip on the same keywords.
  The limits are now checked on input instead of advertised, `arguments` is a bare
  object with `additionalProperties: true`, and the schema is 27 tokens shorter. An
  e2e test holds the advertised schema to that subset.
- **The Harness plugin loads from a checkout.** It imported `@deepseek-ai/dsh-tools`
  and `@deepseek-ai/schemastery` at runtime, and from a linked or path-loaded checkout
  those resolve against the repository's own `node_modules`, not the Harness, so the
  plugin ran against whatever old dsh-tools was installed there. It now registers a
  raw tool definition, the form the in-box MCP client registers, and its Config is a
  zod schema, which cordis validates through Standard Schema. Both Harness packages are
  gone from the peer dependencies.
- **The native tool's parameters are the stdio server's.** The plugin had its own
  hand-written copy of the schema; it now projects `hubInputShape` the way the MCP SDK
  does, so the two routes put the same tool in the prompt, and a test holds them equal.
- **Bad arguments to the native tool get a readable error.** Nothing checked them, so
  an unknown action reached the hub and failed with a TypeError. They are now
  validated as on the stdio route, and the error lists what was expected.

### Added

- **`toolCallTimeoutMs` Config for the native tool**, defaulting to the previous
  300,000 ms, so a setup that raised the MCP client's timeout keeps it after switching.

### Documentation

- README: loading a built checkout by path, and why a local model is better off with
  the native `capability_hub` than with `mcp__capability_hub__capability_hub`.
- README: every client example names the server `capability_hub`. The Claude Code and
  `mcpServers` examples said `capability-hub`, so the same tool appeared under two
  spellings across clients.

## [0.10.1] - 2026-10-27

### Added

- **The package is on npm as `@neoxider/mcp-hub`.** `npx -y @neoxider/mcp-hub --catalog …
  --state …` starts the server with nothing to clone or build. The package has four
  executables, so `npx` could not tell which to run; `mcp-hub` (the package's own name)
  now points at the server.

### Changed

- **The Harness peer dependencies are optional.** `@deepseek-ai/dsh-tools` and
  `@deepseek-ai/schemastery` are needed only by the Harness plugin entry, which Harness
  itself supplies; npm 7+ installs peers by default, so everyone running the plain
  server was pulling them in.
- `publishConfig.access` is `public`, which a scoped package needs.

### Documentation

- README: client setup uses `npx`, with the persistent-catalog advice that goes with it
  (under `npx` the package's own `data/` is in a clearable cache), and approval through
  `npx -p @neoxider/mcp-hub capability-hub-admin`.

## [0.10.0] - 2026-10-27

### Fixed

- **Skills and long results reached OpenCode as a stub.** OpenCode renders a tool
  result's `structuredContent` and ignores its text, while DeepSeek Harness does the
  opposite. `skill.load` returned the body only as text, so OpenCode showed
  `{"name":…,"source":…}` and nothing else; a paged `call` result and every `page`
  showed only `{"paged":true,"cursor":…}`. The body now travels in both fields:
  `instructions` for `skill.load`, `text` for page 1 and for `page`. Harness reads the
  text and is unchanged.
- **`disable` no longer fails when the child dies while closing.** The capability was
  already off the live map, so the error told the model to retry something that had
  worked.
- **A failed `tools/list_changed` refresh no longer escapes.** The previous tool list is
  kept and the failure is logged to stderr.
- **Pages and truncated results no longer cut an emoji in half.** A cut between the two
  halves of a surrogate pair left a replacement character on each side.
- **The client's own quick-start command failed in Windows PowerShell 5.1.** It strips
  the double quotes from `--json '{"action":"search"}'`, so node received
  `{action:search}`. The client now takes `--action`, `--query`, `--kind`, `--name`,
  `--tool` and `--cursor` as plain flags, and a request that is not valid JSON says to
  use `--input request.json` or those flags instead of printing a stack trace.
- **`capability-hub-admin approve` defaulted to the working directory.** Run from any
  other folder it looked for `data/` there, not where the server reads, so an approval
  could not land in the server's state. Its defaults are now the server's: the package's
  `data/catalog.json` and `data/state`.
- **A flag followed by another flag took it as its value.** `--catalog --state dir` read
  `--state` as a catalog path.
- **A bad `--page-chars` or `CAPABILITY_HUB_PAGE_CHARS` says what is wrong.** It used to
  exit with a stack trace from the constructor. An empty value is ignored instead of
  silently turning paging off.

### Security

- `zod` 4.1.12 -> 4.6.7 (memory exhaustion on oversized constrained collections, fixed
  in 4.6.6) and the transitive `body-parser` 2.3.0 -> 2.4.0 (denial of service through
  trailing bytes after a compressed request body, fixed in 2.4.0; it comes with the MCP
  SDK's HTTP server, which this hub does not run). `pnpm audit --prod` had started to
  fail CI again; it is clean.

### Changed

- **`tools` with a `query` matches words, not the whole phrase.** `"browser click"` now
  finds `browser_click`. Every word must appear; when no tool holds them all, the tools
  that hold some come back best first with a note saying so, instead of an empty list.
  `search` over the catalog already worked this way.

### Documentation

- README rewritten around what the project is for: a cover and four illustrations,
  setup for OpenCode, Claude Code, Claude Desktop and Cursor besides DeepSeek Harness,
  how to share one catalog between clients, troubleshooting, and a comparison with the
  neighbouring projects built from their own READMEs. The measurements are unchanged.
- The tool-selection accuracy table rendered broken: its header had seven columns and
  its separator six.
- The model-in-the-loop smoke documentation moved to `docs/harness-smoke.md`.
- The product is called NeoXider MCP Hub; the tool stays `capability_hub`.

### Repository

- Pushing a `v*` tag now runs the tests, builds the Harness bundle and attaches it to a
  GitHub release. Releases 0.8.0 to 0.9.1 had no bundle attached.
- Two committed build artifacts (`*.tgz`) were removed and `*.tgz` is ignored.

## [0.9.1] - 2026-10-24

### Security

- `@modelcontextprotocol/sdk` 1.30.0 -> 1.32.2 (GHSA for its OAuth client, fixed in 1.31.0),
  and its transitive `proxy-addr`, `fast-uri`, `hono`, `ip-address` and `qs` moved to
  their patched releases. `pnpm audit --prod` is clean again; it had failed CI since 0.8.0.

## [0.9.0] - 2026-10-24

### Added

- **Paged call results, for local prompt caches.** A child result longer than
  7,500 characters is returned as page 1 with a footer naming the cursor of the
  next page, and the rest is read with the new action `page` and the new `cursor`
  field. DeepSeek Harness's tool-result pruner rewrites results above 8,192
  characters in place once the window fills, and every token after a rewritten
  message misses the prompt cache of a local server (Strata, llama.cpp), so the
  whole tail was read again. Pages stay below that threshold, split at line ends,
  deterministically. `--page-chars` / `CAPABILITY_HUB_PAGE_CHARS` / `pageChars`
  set the size; `0` restores the single result. The last 32 paged results are kept.
- **Near-miss suggestions for a wrong tool name.** `call` with a tool the server
  does not have now answers `did you mean ...?` with up to eight close names
  (containment first, then a shared word), or the first names on the server.

### Changed

- **Tool description.** It now states the shortest path (`call` starts the server
  itself; `tools` only when the name is unknown) and how to continue a paged
  result, and documents that it carries no runtime state, so it never changes
  within a session.
- The MCP server reports the package version instead of a fixed `0.1.0`.

### Fixed

- The README changelog badge, which still named 0.7.0 and failed the package test.

## [0.8.0] - 2026-09-15

### Added

- **Structured call arguments.** `action: "call"` now also accepts the child
tool's arguments as a structured object under `arguments` (advertised in
`hubInputShape` and the native plugin parameters), instead of only the
JSON-encoded `payloadJson` string. The MCP SDK strips unknown keys against
the advertised shape before the handler runs, so models sending structured
objects previously arrived with empty arguments and failed child validation;
declaring the field makes it survive both the stdio and native paths.
Passing both `arguments` and `payloadJson` is an error, as is using
`arguments` with any action other than `call`. New wire unit tests plus an
end-to-end leg proving the object survives SDK input validation.

## [0.7.0] - 2026-09-14

### Added

- **A native DeepSeek Harness bundle** (`src/dsh-plugin.ts`, `cordis.patch.yml`,
  `dsh.bundle` in `package.json`). The hub now registers as one native
  model-facing tool, `capability_hub`, running inside the host process — no
  child process to spawn and no absolute paths to edit, so the same package
  installs on Windows, macOS and Linux. Install from the release tarball with
  `dsh plugin --profile web add`, restart Harness, and start with
  `{"action":"search","query":"..."}`. The catalog and state default to the
  installed package's `data/` directory and stay overridable through the row's
  `catalogPath` / `stateDir` Config. The previous stdio-child setup via the
  in-box MCP client remains available through `examples/dsh/cordis.patch.yml`
  for manual installs.

### Changed

- The MCP wire helpers (`HubWireInput`, `decodeWireInput`, `argumentValue`) moved
  from `server.ts` to `src/wire.ts`, and the resident-description builder
  (`describeHub`) to `src/description.ts`, so the stdio server and the native
  plugin share one implementation. No behavior change: the full suite passes
  unmodified, and a new `test/dsh-plugin.test.ts` pins the native tool's action
  enum against the MCP wire shape so the two surfaces cannot drift.

## [0.6.0] - 2026-08-28

### Added

- **A head-to-head benchmark against Tool Search** (`pnpm bench:head-to-head`). Every
  previous measurement compared this broker to a static configuration, which cannot
  support a claim of being better than the other lazy approaches — none of them were in
  the room. Now they are: a `tool_search` condition built the way Anthropic's Tool Search
  Tool and Claude Code's MCP Tool Search work, with semantic retrieval over the full
  library, at two catalog sizes (47 and 98 tools) where size is the only variable.

  **The result does not favour this project, and is published as measured.** Accuracy is a
  three-way tie — 96.4% at 47 tools, 92.9% at 98 — and Tool Search is the more compact
  design: 75 resident tokens against this broker's 709, flat as the catalog grows, and
  1,384 average prompt tokens against 2,125. What both lazy approaches beat is the static
  list: a fifth of the prompt tokens, and 100% against 83.3% on the tasks where calling no
  tool is correct.

  Two findings came out of the failures. At scale, "compress report.txt with gzip" pulled
  classic and Tool Search into filesystem distractors while the broker got it right; and
  the broker called `go_back` on the first turn without listing anything, guessing a tool
  name because the inlined capability list told it a browser existed. That is the first
  measured cost of inlining the list.

- `bench/capture-distractors.mjs` and a committed distractor snapshot, so the large scale
  is reproducible offline. Puppeteer is captured but excluded from the distractor set: it
  duplicates Playwright and would be a second correct answer rather than a distraction.

### Fixed

- Retrieval in the Tool Search condition is semantic rather than lexical. The first
  version ranked `add_observations` above `get-sum` for "add two numbers", which would
  have handicapped the competing approach and made any win here an artifact of a
  deliberately weak baseline. Recall@5 of the semantic index is 12/12 on a probe set.
- The benchmark harness retries on HTTP status rather than on message text — a 500 from
  LM Studio arrives as an HTML error page, so matching the body missed it and killed a run
  an hour in — and checkpoints each condition as it completes, so a late failure no longer
  discards every earlier one.

## [0.5.0] - 2026-08-28

Compactness and reliability, both driven by looking at where the cost and the failures
actually were rather than where they were assumed to be.

### Changed

- **BREAKING: `argumentsJson`, `configJson` and `entryJson` are replaced by one
  `payloadJson`.** Decomposing the 466-token resident cost put **288 of it in the input
  schema** — more than the catalog listing and the description combined — and three of
  those fields were mutually exclusive: no action ever read more than one, yet every host
  paid for all three in every prompt. Resident cost is now **422 tokens, 93.2% below a
  four-server classic setup**.

  There is no compatibility shim, and one was attempted and removed: the MCP SDK validates
  the incoming object against the advertised shape and **strips unknown keys before the
  handler runs**, so a shim could never fire. A caller pinned to the old names gets an
  empty payload and a confusing error from the child, not a deprecation warning. The
  bundled CLI still accepts the old spellings, because nothing strips them there.

### Fixed

- **An empty tool list was a dead end.** A capability whose backing application is not
  running starts cleanly and publishes nothing, so `tools` returned `total: 0` with no
  cause and no next step — found against the Unity MCP with the editor closed. The reply
  now names which of the two possible causes happened: a server that published nothing
  (with the likely reason and a retry) or a query that matched nothing (with the count it
  could have seen instead). A populated list still carries no note, so it costs nothing.
- **A child with no `tools/list` handler crashed `enable` with a raw `-32601`.** A server
  exposing only prompts or resources is legitimately like that; it now enables with zero
  tools and explains itself through the same note, instead of surfacing JSON-RPC
  internals to the model.

### Internal

- The accuracy benchmark retries `bad allocation` and `out of memory` alongside the
  eviction errors it already handled. A 27B model at a 100k context sits at ~22.6 GB of
  24 GB, and an allocation occasionally loses; a run died two thirds of the way through
  before this.

## [0.4.0] - 2026-08-28

Two measurements changed the product, and one of them corrected a claim this project had
been publishing about itself.

### Added

- **Tool-selection accuracy is now measured, not assumed** (`pnpm bench:accuracy`). 28
  tasks against a real local model, of which 6 need no tool and calling one is scored as a
  failure. The result: **96.4% for the hub against 96.4% for 47 resident schemas**, on a
  tenth of the resident context and *fewer* total prompt tokens (2,262 vs 7,269 per task,
  summed across every turn of the multi-turn protocol). The classic setup's only failure
  was a false tool call — asked whether 97 is prime, it reached for `sequentialthinking`.
  Every hub condition with a usable catalog scored 100% on the no-tool tasks.
- **The capability list now ships inside the resident tool description**, degrading to
  names only and then to a bare count as the catalog grows past a character budget. This
  is the ablation that justified it: with the list stripped, the model had to spend a
  `search` to learn what existed, and on tasks that did not *read* like a search query it
  never searched at all. Inlining costs ~200 resident tokens and returned 92.9% → 96.4%
  accuracy with average turns 3.61 → 2.18.
- `bench/capture-schemas.mjs` and a committed `bench/snapshots/full-tools.json`, so the
  accuracy run is reproducible offline; `bench/catalog-described.json` as the catalog-prose
  ablation.
- A test asserting the resident description carries the catalog *and* degrades, since that
  description is now load-bearing rather than cosmetic.

### Changed

- **The published "82% per task" figure was wrong.** It charged every task `search` +
  `inspect` + `enable` + the unnarrowed tool list — the most expensive path the protocol
  allows — and presented it as typical. But `tools` starts a stopped capability by itself,
  so `enable` is not on the critical path, and `tools` accepts a query. The benchmark was
  measuring the documentation instead of the code. Reported as three scenarios now:
  **92.5% idle, 90.4% direct, 80.0% cautious**, and break-even moved from ~8 discovery
  round trips per session to **~47** on the direct path.
- The scaling table is measured rather than projected. The hub's resident cost is no longer
  a constant now that the catalog is inlined, and assuming one would have overstated every
  row.
- `docs/context-economy.md` gained a prior-art section. Lazy tool loading is not new, it
  ships natively in Claude Code, and on multi-tool tasks code execution beats a broker.
  Publishing a savings number without saying that reads as not knowing the field.

### Fixed

- Catalog descriptions in the benchmark fixtures now say what each server can *do*. The
  ablation showed this is the broker's dominant failure mode: identical code, identical
  servers, identical protocol, ~11 accuracy points of difference. A capability whose
  description does not name what it does is one the model never finds.

## [0.3.1] - 2026-08-27

### Fixed

- **Nothing capped the size of a model-facing reply.** Row limits were in place but field
  limits were not, and the schema permits a 2,000-character description with 100 tags of
  500 characters each — 50 search rows measured 2.6 MB. A `call` result went through
  untouched; one measured 8.4 MB, roughly two million tokens, returned by the very tool
  whose purpose is a small context. Descriptions and tags are now truncated, tool
  descriptions with them, and a call result is capped with a `truncated` flag rather than
  silently cut.
- **A streamable-http entry could name any scheme and follow any redirect.** `z.url()`
  accepts `file://` and plain http to an internal host, and the transport followed
  redirects, so a compromised endpoint could bounce a request — along with any
  non-Authorization header from `headersFromEnv` — into a service on the host's private
  network. Encrypted transport is now required except on loopback, redirects are refused,
  and a resolved URL whose origin no longer matches the catalog entry is rejected.

## [0.3.0] - 2026-08-27

An audit pass. Two of these were incomplete fixes from the previous release, not new
defects — the earlier work closed one door and left the adjacent one open.

### Fixed

- **A catalog entry could load arbitrary code into a child process.** The previous
  release blocked `${config:...}` in `transport.command` but left `transport.env`
  untouched, and the guard's own error message told operators to "put configurable values
  in args or env". A model-supplied value reaching `NODE_OPTIONS`, `LD_PRELOAD`,
  `PYTHONSTARTUP` and similar runs before the server's entry point. Those names are now
  refused outright, `cwd` no longer interpolates configuration, and the error text no
  longer points at the hole.
- **Any failed call tore down a healthy child.** The previous release turned every
  rejection into "the server stopped responding", closed the client and killed the
  process — including a cancelled call and a local serialisation error the child never
  saw. Cancellation, a rejected request and a genuinely broken pipe are now told apart,
  and only the last one restarts anything.
- **The hub and its children never exited when the host closed stdin.** The stdio
  transport does not listen for end-of-input, so shutdown never ran. With no capability
  running the process happened to exit anyway; with one live child it lingered forever,
  leaving another orphan on every host restart. On Windows this was the only reachable
  exit path at all, because SIGTERM there terminates without running a handler. Shutdown
  now also races a five-second deadline so a child hung in `initialize` cannot hold it.
- **The approval queue had no quota.** Nothing capped the pending directory or rejected a
  repeated name: 200 proposals wrote 163 MiB in two seconds, and `proposals` then returned
  all of them in full — a 170 MB reply to a model whose entire purpose is a small context.
  The queue is capped, duplicate names are refused, and `proposals` returns a bounded
  summary with `total` and `truncated`.
- **Revoking a capability did nothing while it was running.** Deleting its catalog entry
  or clearing `trusted` left the live child serving calls, because the live map held its
  own reference to the old entry. `catalog.reload` now stops anything that was removed,
  untrusted or whose transport changed, and reports what it stopped.
- **The skill size limit was checked after the file was read.** A 768 MB file pushed
  memory past 600 MB and failed with V8's "Invalid string length" rather than the limit
  message. The size is checked before reading.
- **`disable` during a start in flight reported nothing to stop**, then let the child
  start and stay running. It now waits for the pending start and stops it.
- `catalog.reload` swapped entries before parsing the config, so a corrupt `config.json`
  left new entries paired with stale configuration. Both swap together or neither does.

## [0.2.4] - 2026-08-26

### Added

- **An end-to-end proof that the broker is actually dynamic** (`pnpm proof`). The token
  benchmark shows what the model does not have to carry; this shows the other half. A
  capability that nothing loaded at startup is found by intent, inspected for
  permissions, started as a real child process, listed without schemas, narrowed by
  query, asked for one schema deliberately, used for a real `browser_navigate` call
  against the published `@playwright/mcp`, and stopped again — while the host still sees
  exactly one tool.
- Every step is asserted rather than printed: the run fails if more than one tool is
  exposed, if a capability reports itself running before `enable`, if a child schema
  leaks into the default listing, if `includeSchema` is ignored, if the query does not
  narrow the list, or if the capability is still marked running after `disable`. The
  receipt is committed as `bench/dynamic-proof.json`.
- An optional strict Harness smoke (`pnpm smoke:harness:external`) makes the selected
  LM Studio model drive the pinned local Playwright MCP through the single hub tool,
  then proves the child is absent after disable. The standard bundled smoke is unchanged.

### Fixed

- The published package now excludes runtime approvals, pending proposals, smoke
  receipts, compiled tests, and Playwright's generated page snapshots.
- The context benchmark now counts the `enable` response in the discovery total.

## [0.2.3] - 2026-08-26

### Changed

- **A call interrupted by `disable`, or by a child that died, now explains the next
  action.** Both cases surfaced as the raw transport error `MCP error -32000:
  Connection closed`, which tells a small model nothing it can act on. The hub now
  reports which capability stopped and that `enable` is the next call, and it drops a
  dead child from the live map so the retry actually restarts it. Verified that the hub
  stays usable after an interrupted call.

## [0.2.2] - 2026-08-26

Security and lifecycle hardening, each finding reproduced before it was fixed.

### Fixed

- **Concurrent `enable` leaked child processes.** `tools` and `call` both enable a
  capability on demand, so two model calls arriving together on a cold capability
  passed the liveness check at the same time and spawned a child process each. Only
  the last was tracked; the rest were invisible to `status` and survived `close()`.
  Measured with a PID-recording wrapper: three parallel enables spawned three
  processes where one was expected. Concurrent callers now share a single start,
  and `close()` settles in-flight starts before reaping.
- **A transport command could be chosen by model-supplied configuration.**
  `transport.command` was expanded with `${config:...}`, so an operator who
  allowlisted the wrong key would let the model pick which executable runs. Directory
  tokens still expand; `${config:...}` in a command is now rejected outright. Child
  processes were already spawned without a shell, so no argument injection was possible.
- **`approve` accepted any string as a proposal id**, which becomes a filename. It is
  now constrained to the UUID shape `saveProposal` generates.

### Added

- Regression tests for both lifecycle and executable-selection findings, including the
  spawn-counting fixture that makes a leaked process observable.

## [0.2.1] - 2026-08-26

### Added

- A strict seven-action Harness smoke that proves lazy discovery, inspection, tool
  listing and invocation, skill loading, status, and disable through the one outer hub
  tool. The receipt also verifies the exact final assistant token and approved metadata
  visibility for the Web Search Neo and Unity CLI examples.

### Changed

- With no explicit model override, the smoke deterministically selects the smallest
  installed LM Studio LLM marked for tool use. It never downloads a model and unloads
  only a model that the smoke loaded itself.

## [0.2.0] - 2026-08-26

This release measures the project's central claim instead of asserting it, and fixes
the two places where the implementation was working against its own goal.

### Added

- **A reproducible context benchmark** (`pnpm bench`). It starts four real, published
  MCP servers over stdio, reads their actual `tools/list`, and counts the tokens a host
  injects per tool. The hub is measured the same way. Per-tool measurements are
  committed under `bench/snapshots/` so the published table can be re-derived offline.
- **Measured result:** 47 tools across four servers cost 6,200 resident tokens; the hub
  costs 350 — a 94.4% reduction, 17.7x smaller. Including one runtime discovery round
  trip against the heaviest server, a single-capability task costs 1,100 tokens versus
  6,200, or 82.3% less. Break-even is about eight discovery round trips per session.
- **`tools` accepts a query**, filtering a server's tools by name and description. On
  Playwright this is 42 tokens instead of 558 when the agent already knows what it wants.
- **`tools` reports `total`, `matched` and `truncated`** and caps its output, so a server
  with hundreds of tools can no longer dump all of them into the model context.

### Changed

- **`enable` no longer returns the full tool list.** The documented workflow is
  `enable` then `tools`, so returning the list from both made the agent pay for the same
  payload twice — 1,567 tokens where 780 were needed. `enable` now returns the tool
  count and the next action to call.
- **Model-facing JSON is serialized compactly.** Indentation carries no information and
  measured 31% more tokens on the same payload. Programmatic clients are unaffected:
  they still receive the parsed object through `structuredContent`.

## [0.1.0] - 2026-08-25

- First release: a lazy MCP and skill capability broker exposing one `capability_hub`
  tool with `search`, `inspect`, `configure`, `enable`, `disable`, `tools`, `call`,
  `skill.load`, `propose`, `proposals` and `catalog.reload`.
- Human-gated approval queue: model-created proposals cannot execute until approved
  from a separate operator command.
- `stdio` and `streamable-http` child transports, environment-only secrets, and skills
  restricted to reviewed roots.

[0.3.1]: https://github.com/NeoXider/neoxider-mcp-hub/releases/tag/v0.3.1
[0.3.0]: https://github.com/NeoXider/neoxider-mcp-hub/releases/tag/v0.3.0
[0.2.4]: https://github.com/NeoXider/neoxider-mcp-hub/releases/tag/v0.2.4
[0.2.3]: https://github.com/NeoXider/neoxider-mcp-hub/releases/tag/v0.2.3
[0.2.2]: https://github.com/NeoXider/neoxider-mcp-hub/releases/tag/v0.2.2
[0.2.0]: https://github.com/NeoXider/neoxider-mcp-hub/releases/tag/v0.2.0
[0.2.1]: https://github.com/NeoXider/neoxider-mcp-hub/releases/tag/v0.2.1
[0.1.0]: https://github.com/NeoXider/neoxider-mcp-hub/releases/tag/v0.1.0
