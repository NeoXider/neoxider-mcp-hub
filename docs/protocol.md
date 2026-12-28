# MCP protocol and plugin settings

The hub validates each tool against a separate, strict input schema. Sending an
action through the wrong tool fails before dispatch. Clients may prefix the
names below with the server name.

## Discovery

Use `capability_hub_read` for these operations. It advertises
`readOnlyHint: true` and `destructiveHint: false`.

| Action | Fields and behavior |
| --- | --- |
| `search` | Optional `query` and `kind` (`mcp` or `skill`). Results may include unapproved metadata. |
| `inspect` | `name` returns the entry's metadata, trust status and setup information. |
| `status` | List live servers and tool counts in this hub process. |
| `tools` | `name` identifies an enabled server. Filter with `query` and request schemas with `includeSchema: true`. This operation cannot start a server. |
| `skill.load` | `name` selects a verified skill. The response includes its directory and Markdown. |
| `proposals` | List pending proposal summaries. Review original files before approval. |
| `page` | Copy the `cursor` from the last line of a paged result. Use the same hub process. |

The read tool can expose private data. A host should grant access only to
clients allowed to read the catalog, skills and cached results. Skill and
page bodies normally travel in text content. The OpenCode profile also puts
them in structured output for compatibility.

## Actions

Use `capability_hub` for these operations. It advertises
`readOnlyHint: false` and `destructiveHint: true`.

| Action | Fields and behavior |
| --- | --- |
| `enable` | Start `name`. Optional `payloadJson` applies configuration first. |
| `disable` | Stop `name` in this hub process. |
| `configure` | Stop the server first. Supply `name` and a JSON object encoded in `payloadJson`. |
| `call` | Supply server `name`, child `tool` and an `arguments` object. An authorized call can start the server. |
| `propose` | Encode a complete catalog entry in `payloadJson`. The hub stores an untrusted proposal. |
| `catalog.reload` | Reload entries, approvals and settings. Restart the client to refresh cached tool descriptions and startup instructions. |
| `resources`, `prompts` | List resources or prompts of enabled server `name`. Pass the child's `nextCursor` as `cursor` to continue. |
| `resource.read` | Supply enabled server `name` and the resource URI in `tool`. |
| `prompt.get` | Supply enabled server `name`, prompt name in `tool` and string values in `arguments`. |

For `call` and `prompt.get`, `payloadJson` may replace `arguments`. Sending both
is an error. For example, after enabling an appropriate server, use the
following arguments to retrieve a prompt.

```json
{"action":"prompt.get","name":"reviewer","tool":"review","arguments":{"subject":"release"}}
```

## Policy and configuration

The [catalog schema](catalog.schema.json) describes the file format. Runtime
checks additionally enforce transport, path, trust and configuration rules.
The following fields belong to an MCP entry.

```json
{
  "toolPolicy": {
    "list_items": "allow",
    "update_item": "ask",
    "delete_item": "deny",
    "@resource.read": "ask",
    "@prompt.get": "allow"
  },
  "configurable": ["mode"],
  "configValues": { "mode": ["preview", "report"] },
  "timeoutMs": 90000,
  "idleTimeoutMs": 300000
}
```

Each policy key names an exact child tool. The reserved keys apply to all
resource reads or all prompt retrievals on that entry. Unlisted calls use
`ask`. The stdio server sends a form with the operation and its arguments.
Only an accepted form with an explicit positive answer authorizes that call.
The CLI and native Harness plugin cannot answer these forms and refuse
`ask` calls. The client must separately control access to `enable`, settings,
listing resources and prompts, and other administrative actions.

To set the example mode, send
`{"action":"configure","name":"reviewer","payloadJson":"{\"mode\":\"preview\"}"}`.
Values must be scalar, and their string representation must appear in the
key's list. Reference a setting as `${config:mode}` in a supported argument
or environment value. Never put secrets in these settings.

See [runtime limits and progress](runtime.md) and [approval commands](trust.md).

## CLI and client integration

`capability-hub-client` launches a fresh local server for each request and
automatically selects the correct tool. Use an MCP session for operations
that depend on a previous call, including `enable` followed by `tools`.

```sh
capability-hub-client --client codex --timeout-ms 120000 --action search --query demo
capability-hub-client --client codex --input request.json
```

The CLI forwards `--catalog`, `--state`, `--client` and an explicitly set
`NEOXIDER_HUB_TRUST_DIR`. The SDK supplies a basic process environment.
`--timeout-ms` sets the outer call deadline in milliseconds (1 to 2147483647).
A child server can still reach its own `timeoutMs` first.

Set `--tool-name` on the **server** to override the read tool name used in
startup instructions when the client prefixes tools differently. Use
`--no-instructions` to omit the startup skill list.

## Text recovery

Recovery is disabled by default. In the native Harness plugin set
`textRecovery: true` to recover trailing written calls when the request offers
`capability_hub_read`. Harness turns matching text into read tool calls.
In OpenCode, load `dist/src/opencode-plugin.js` from your checkout and set
`CAPABILITY_HUB_TEXT_RECOVERY=1` to request a follow-up when a reply ends in a
written read call. The model decides what to do next. Neither path recovers
a batch containing a mutating action. Quoted or copied text can resemble a
request, so keep recovery off when handling untrusted content.
