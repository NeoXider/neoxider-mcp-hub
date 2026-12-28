# NeoXider MCP Hub

[![CI](https://github.com/NeoXider/neoxider-mcp-hub/actions/workflows/ci.yml/badge.svg)](https://github.com/NeoXider/neoxider-mcp-hub/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-0.14.0-8b79ff)](CHANGELOG.md)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Give an agent one catalog of MCP servers and skills. The hub starts a child
server when needed, lists its tools on request and loads individual skill
files. You review what can run and decide which child calls need confirmation.

| MCP tool | Purpose | Example |
| --- | --- | --- |
| `capability_hub_read` | Discover capabilities and inspect running servers | `{"action":"search","query":"demo"}` |
| `capability_hub` | Start or stop servers, call tools and manage settings | `{"action":"call","name":"demo-echo","tool":"add","arguments":{"a":2,"b":3}}` |

## Quick start

Use Node.js 22.19 or newer. Install the pinned [0.14.0 release bundle](https://github.com/NeoXider/neoxider-mcp-hub/releases/download/v0.14.0/neoxider-mcp-hub-0.14.0.tgz).

```sh
npm install -g https://github.com/NeoXider/neoxider-mcp-hub/releases/download/v0.14.0/neoxider-mcp-hub-0.14.0.tgz
capability-hub-admin doctor
capability-hub-client --action search --query demo
```

The packaged catalog includes a local echo server and an ML review skill.
The two requests above the installation steps work in an MCP client. The
second should return `5` and starts only the bundled demo server.

To build from source, use the same release tag and the repository lockfile.

```sh
git clone --branch v0.14.0 https://github.com/NeoXider/neoxider-mcp-hub.git
cd neoxider-mcp-hub
pnpm install --frozen-lockfile
pnpm build
node dist/src/client.js --action search --query demo
```

## Connect a client

For clients using `mcpServers`, merge the following entry into your config.
Use a distinct `--client` value for each host, such as `claude-desktop`,
`cursor` or `codex`. For a source checkout, use `node` as the command and
prepend the absolute path to `dist/src/server.js` to the arguments.

```json
{
  "mcpServers": {
    "capability_hub": {
      "command": "neoxider-mcp-hub",
      "args": ["--client", "claude-desktop"]
    }
  }
}
```

For OpenCode, use a local MCP entry.

```json
{
  "mcp": {
    "capability_hub": {
      "type": "local",
      "command": ["neoxider-mcp-hub", "--client", "opencode"]
    }
  }
}
```

For Claude Code, register the stdio command.

```sh
claude mcp add --transport stdio capability_hub -- neoxider-mcp-hub --client claude-code
```

For DeepSeek Harness, install the native bundle and restart the profile.

```sh
dsh plugin --profile web add https://github.com/NeoXider/neoxider-mcp-hub/releases/download/v0.14.0/neoxider-mcp-hub-0.14.0.tgz
```

The native bundle sets `clientId: dsh`. Alternatively, adapt the
[stdio example](examples/dsh/cordis.patch.yml) to a built checkout.
See the [Harness smoke test](docs/harness-smoke.md) for a model-driven check.

## Migrating to 0.14.0

- Replace the old `mcp-hub` executable with `neoxider-mcp-hub`. Refresh the
  client’s tool list and assign permissions separately to the two tools.
  Run `enable` before `tools`. A permitted `call` can still start a server.
- Review and sign custom entries using the [admin guide](docs/trust.md).
  A `trusted: true` flag alone cannot authorize an entry. Use absolute
  executable paths or `node` and pin local dependencies.
- Define `toolPolicy` for unattended calls. The default `ask` requires MCP
  form confirmation and otherwise refuses the call. List configurable keys
  and their permitted values in `configurable` and `configValues`.
- Supply an explicit client ID for filtered entries. Visibility filters help
  organize a catalog. They cannot authenticate a client.
- Text recovery is off by default. Both plugins restrict recovery to read
  actions. Review the [protocol and plugin settings](docs/protocol.md).

## Use your own catalog

Keep your [catalog](docs/catalog.schema.json) and state outside the installed
package so upgrades preserve them. Pass the same absolute `--catalog` and
`--state` paths to the server and admin CLI. The native plugin uses
`catalogPath` and `stateDir`. Keep the separate approval store protected from
agent writes. Review [security boundaries](SECURITY.md) before connecting
private services or loading third-party skills.

See [examples](examples/catalog), [runtime and diagnostics](docs/runtime.md)
and the [changelog](CHANGELOG.md).

## Context cost

The cost depends on the number and length of catalog descriptions, the
client’s prompt format and the calls needed for each task.

<!-- benchmark:start -->
Four classic servers exposed 47 tools costing 6200 tokens in the saved snapshots. The hub exposes two tools.

| Discovery path | Tokens including resident cost | Saved |
|---|---:|---:|
| resident schema only | 491 | 92.1% |
| search + enable + tools(query) | 653 | 89.5% |
| search + inspect + enable + full tools | 1382 | 77.7% |

Break-even is about 35.2 filtered or 6.4 full discoveries per session, including enable on both paths.

For synthetic catalogs of 4–60 servers, the measured resident range is 491–895 tokens. Four servers plus ten skills use 1054 tokens, including 310 for startup instructions.

These are discovery reply and schema costs using o200k_base. [Method and limitations](docs/context-economy.md).
<!-- benchmark:end -->
