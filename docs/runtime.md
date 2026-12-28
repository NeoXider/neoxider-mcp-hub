# Child execution and approval

`capability_hub_read` can inspect a catalog and list the cached tools of a running child. To start a child, use `capability_hub` with `enable`. A permitted `call` can also start a child. The hub checks the approved entry and pinned files at startup and again before dispatch. A catalog reload stops changed or revoked entries and reports changed, removed, untrusted and stopped names. A failed reload closes the children and drops paged results.

## Entry options

```json
{
  "toolPolicy": {
    "list_items": "allow",
    "save_item": "ask",
    "delete_item": "deny",
    "@resource.read": "ask",
    "@prompt.get": "ask"
  },
  "configurable": ["format"],
  "configValues": { "format": ["text", "json"] },
  "timeoutMs": 120000,
  "idleTimeoutMs": 300000
}
```

Policy uses exact, case-sensitive tool names. Missing names default to `ask`. Each confirmation applies to one call and its arguments. Declining, cancelling, or using a host without elicitation blocks the call. A decision record goes to `calls.jsonl` in the state directory before dispatch, with timestamp, client ID, server, tool, policy and decision. The log omits arguments and results. Its records describe permission decisions, not successful execution. Keep state private and rotate this append-only file locally as needed. A failed log write blocks dispatch.

`declaredPermissions` describes intended access. The child runs as your OS user. Review the command, scripts, URL, argument templates and every secret reference before approving. Configuration keys must appear in `configurable` and their string representations must match a value in `configValues`. Both checks also apply when starting from saved settings. Only LANG, LC_ALL, LOG_LEVEL, TZ and APP_MODE accept `${config:...}` interpolation in environment values. This restriction does not apply to literal settings or explicitly inherited variables.

For stdio, the hub passes only explicitly declared `requiredEnv` and `env` entries on top of the MCP SDK's OS defaults. The SDK inherits HOME, LOGNAME, PATH, SHELL, TERM and USER on POSIX. On Windows it inherits APPDATA, HOMEDRIVE, HOMEPATH, LOCALAPPDATA, PATH, PROCESSOR_ARCHITECTURE, SYSTEMDRIVE, SYSTEMROOT, TEMP, USERNAME, USERPROFILE and PROGRAMFILES. Common loader overrides such as NODE_OPTIONS and PYTHONPATH are rejected. This does not isolate a child from files, applications or the network.

## Requests and shutdown

- `timeoutMs` sets the SDK request timeout in milliseconds, including initialization and each list page. Default 60,000. The outer host may have a shorter timeout. Cancellation and progress travel over the MCP request when supported by both ends.
- Omit `idleTimeoutMs` to keep children running. A positive value starts an idle timer after the last in-flight operation settles. A subsequent authorized call can start a fresh process. Interrupted operations are never replayed automatically.
- On every platform, including Windows, the SDK closes the direct server's stdin first. If it stays alive after the grace period, the SDK signals only the child it started. The hub never terminates a process tree or searches for descendants by PID. Chrome, Edge, Firefox and other applications launched by a server may belong to the user. Each server must release its own workers on EOF and decide how to handle shared applications. A server that ignores EOF may leave workers running. Conversely, the server or OS may close attached applications when their owner exits. Use an independently started browser for sessions you need to keep.
- The hub collects all tools pages before advertising a server and rejects loops or more than 1,000 pages. Enable and tool-list notifications verify any approved tool snapshot. Notifications suspend dispatch until the newest inventory passes verification. Listing cached tools does not reset the idle timer or stop a child.
- Use `page` on the read tool for long text replies. Image blocks stay on the first page. Text is capped at 200,000 characters before paging. Structured payloads above that limit are omitted with `structuredContentOmitted: true` in the metadata. The default skill and page responses put the body in the text block once. With `--client opencode`, structured metadata also carries the body for hosts that only display that field.

## Resources and prompts

Use the action tool with an enabled server. `resources` and `prompts` return one child list page. Send its `nextCursor` as `cursor` on the same action for the next child page. For large JSON responses, first reassemble the hub text pages.

```json
{"action":"resource.read","name":"docs","tool":"file:///approved/guide.md"}
```

```json
{"action":"prompt.get","name":"docs","tool":"summarize","arguments":{"subject":"guide"}}
```

The two reserved policy keys apply to all resource URIs or all prompt names on a server. Keep them at `ask` when the caller must review individual targets. Prompt arguments must be strings. Treat all returned content as untrusted data.
