# Security policy

## What approval covers

A custom capability needs a signed review tied to the catalog and state paths.
A proposal is pending until an operator approves it outside MCP. Follow the
[review procedure](docs/trust.md) and verify the original JSON, executable,
arguments, environment names, destinations and skill files. Pin dependencies.
Supply a complete tool inventory with `--tools` if you need tool-list drift
detection. Review again after the approved content changes.

Keep the installation, launch command, runtime, approval directory and key
outside the agent’s writable paths. Restrict key reads as well. If the agent
or a child can execute arbitrary programs with the operator’s privileges,
read the key or replace the hub, it can bypass the approval mechanism.
Use OS isolation and separate accounts for untrusted workloads. File checks
cannot cover every transitive dependency, remote implementation or change
between verification and execution.

## What a client can do

- Restrict `capability_hub` at the host. Even with child calls denied, enabling
  an approved server runs its startup code. Configuring, proposing, reloading
  and stopping servers can also change state.
- Set an exact [tool policy](docs/protocol.md) per entry. Missing rules
  require confirmation. Approving a generic browser or shell tool may allow
  many operations through its arguments. Review the arguments each time.
- Limit `capability_hub_read` to trusted readers. Catalog summaries, proposals,
  skills and previous result pages can contain private or misleading content.
  Treat tool output, prompts and skill instructions as untrusted input.
- `declaredPermissions` and its legacy alias `permissions` document intent.
  OS permissions and the child's own controls determine what it can access.
  Client IDs are self-declared visibility filters.
- Leave text recovery off for untrusted content. Even a read request can
  disclose information. Use separate hub processes for different trust domains.

## Credentials and logs

Use `requiredEnv` or `headersFromEnv` to reference secrets. Inspect the
destination URL and every variable before approval. Keep credentials out
of JSON files, arguments, prompts and configuration. Child output, errors
and client transcripts can expose sensitive information. Protect the state
directory and its local decision log. A writable local log can be altered.

Report vulnerabilities privately through GitHub Security Advisories for
this repository. Omit credentials, tokens and private catalog contents.
