# Reviewing a catalog

A custom capability needs both `trusted: true` in the installed entry and a matching
approval. Pending proposals always start with `trusted: false`. Approval installs
a reviewed copy with the flag enabled. The packaged demo and example skill have
built-in pins, valid only at the bundled catalog path. A copied catalog needs its
own approvals.

## Set the boundary first

Run the administrator and hub from a protected installation. Keep the hub's
launch options, runtime, dependencies and approval directory outside the
agent's writable paths. The default directory is `.neoxider-mcp-hub/trust`
under the OS account's home. To relocate it, set `NEOXIDER_HUB_TRUST_DIR`
to the same absolute private directory in the operator and hub environments.
Use private Windows ACLs or owner-only POSIX access. Each catalog and state
path pair has a separate HMAC-SHA256 key and signed records. The hub needs
read access to verify approvals. Only the operator should have write access.
Keep the key inaccessible to model tools and child servers.

An agent able to execute arbitrary programs with the operator's privileges,
read the key or change the hub installation can bypass this boundary.
Use a sandbox or separate accounts and filesystem access controls. Client IDs
are self-declared visibility filters. Missing IDs hide entries with either
filter. An ID absent from all configured filters generates a warning.

## Review and approve

Use the same `--catalog` and `--state` paths as the server on every command.
The examples use the package defaults. Review the original JSON too. The
preview names environment variables and HTTP destinations but hides environment
values and URL query strings. Keep secrets out of arguments and URLs.

```sh
capability-hub-admin list
capability-hub-admin show NAME
capability-hub-admin diff PROPOSAL_ID
capability-hub-admin trust NAME --tools tools.json
capability-hub-admin trust NAME --tools tools.json --yes --expect REVIEW_DIGEST
capability-hub-admin approve PROPOSAL_ID
capability-hub-admin approve PROPOSAL_ID --yes --expect REVIEW_DIGEST
capability-hub-admin doctor
```

The first invocation prints a review and exits without granting trust. Check
the command, arguments, working directory, dependencies, file hashes, tool
policy and every secret destination. Supply the displayed digest only for the
exact review you accepted. Any change requires another review. Run
`catalog.reload` after approval. An existing name cannot be overwritten by a
proposal. To update an existing entry, review its edited JSON and run `trust`
again. Use `reject PROPOSAL_ID --yes` to remove a pending proposal and
`revoke NAME --yes` to invalidate an approval.

For an MCP entry, add `--tools tools.json` on both invocations to pin the full
reviewed `tools/list` array or a document containing `tools`. Collect all pages
through a separately trusted client. Approval never starts a proposed program.
The hub compares the snapshot on discovery and refresh, ignoring list order.
Without this option, tool schemas are unpinned. A matching schema cannot prove
the behavior of remote code.

Use `node` for the hub's own Node runtime or an absolute executable path.
Install fixed package versions in a protected directory before review.
Pins cover external executable bytes, local script arguments with recognized
extensions and the first positional entry file for Node and Python.
They do not follow arbitrary interpreter flags, imports, transitive dependencies
or downloads. Protect those separately. Skills pin the main file and regular
files under `scripts/` and `references/`. Symlinks within those trees are
refused. Protect those files against concurrent replacement, including when
reading them outside the hub.

## Import and recovery

`import config.json` previews an `mcpServers` object. Add `--yes` to enqueue
proposals individually. Supported entries use stdio command, args and cwd or
HTTP URL. Remove inline credentials, headers, URL queries and nonempty env
objects before importing. If an import stops, check `list` before retrying.
`doctor` checks the Node version, approvals, pinned paths and presence of
declared environment variables without starting children or printing secrets.

Writers serialize updates with `.write.lock` inside the state directory and
publish each JSON file via atomic rename. If a writer crashes, stop all
writers and inspect the state before removing the empty lock directory.
Interrupted approvals may leave an unsigned installed entry. Review it with
`trust` and reject the stale proposal. If the private key is lost, review
the affected entries again. Never copy a key into the workspace.
