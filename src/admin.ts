#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { CatalogRepository } from "./catalog.js";
import { capabilityEntrySchema } from "./schema.js";
import { digest, snapshotOf } from "./trust.js";
import type { CapabilityEntry } from "./types.js";
import { argumentValue } from "./wire.js";

const usage = "Usage: capability-hub-admin list | doctor | show <name-or-id> | diff <id> | " +
  "trust <name> | approve <id> | reject <id> | revoke <name> | import <config.json> " +
  "[--catalog file] [--state dir] [--tools file] [--expect digest] [--yes]";

function positionalArguments(): string[] {
  const values = new Set(["--state", "--catalog", "--tools", "--expect"]);
  const positional: string[] = [];
  for (let index = 2; index < process.argv.length; index += 1) {
    const argument = process.argv[index]!;
    if (values.has(argument)) {
      if (!process.argv[index + 1] || process.argv[index + 1]!.startsWith("--")) throw new Error(usage);
      index++;
    } else if (argument !== "--yes") {
      if (argument.startsWith("--")) throw new Error(usage);
      positional.push(argument);
    }
  }
  return positional;
}

function print(value: unknown): void {
  process.stdout.write(JSON.stringify(value, null, 2) + "\n");
}

function review(entry: CapabilityEntry) {
  if (entry.kind === "skill") return entry;
  const transport = entry.transport;
  if (transport.type === "stdio") {
    return { ...entry, transport: { ...transport, env: Object.keys(transport.env ?? {}) } };
  }
  const url = new URL(transport.url);
  const destination = url.origin + url.pathname + (url.search ? "?[redacted]" : "");
  const headers = Object.entries(transport.headersFromEnv ?? {}).map(([header, { env }]) => ({ header, env }));
  return { ...entry, transport: { type: transport.type, destination, headers } };
}

async function toolsFromFile(): Promise<unknown[] | undefined> {
  const file = argumentValue("--tools");
  if (!file) return undefined;
  const input = JSON.parse(await readFile(file, "utf8"));
  const tools = z.array(z.looseObject({ name: z.string().min(1) })).parse(Array.isArray(input) ? input : input.tools);
  if (input.nextCursor || new Set(tools.map(tool => tool.name)).size !== tools.length) {
    throw new Error("Provide the complete, deduplicated tools/list snapshot");
  }
  return tools;
}

async function importConfig(repository: CatalogRepository, file: string, yes: boolean): Promise<void> {
  const server = z.strictObject({
    command: z.string(), args: z.array(z.string()).optional(), cwd: z.string().optional(),
    type: z.literal("stdio").optional(), env: z.strictObject({}).optional(),
  });
  const remote = z.strictObject({
    url: z.string(), type: z.enum(["http", "streamable-http"]).optional(),
  });
  const { mcpServers } = z.object({ mcpServers: z.record(z.string(), z.union([server, remote])) })
    .parse(JSON.parse(await readFile(file, "utf8")));
  const entries = Object.entries(mcpServers).map(([name, value]) => {
    if ("url" in value) {
      const url = new URL(value.url);
      if (url.username || url.password || url.search || url.hash) throw new Error("Remove credentials and query parameters before import");
    }
    const transport = { ...value, type: "url" in value ? "streamable-http" : "stdio" };
    return capabilityEntrySchema.parse({
      name, kind: "mcp", description: "Imported MCP server " + name, trusted: false, transport,
    }) as CapabilityEntry;
  });
  print({ pendingOnly: entries.map(review) });
  if (yes) for (const entry of entries) print({ name: entry.name, id: (await repository.saveProposal(entry)).id });
}

async function doctor(repository: CatalogRepository, entries: CapabilityEntry[]): Promise<void> {
  await repository.load();
  let healthy = true;
  print({ node: process.version, catalog: repository.catalogPath, state: repository.stateDir });
  for (const entry of entries) {
    const env = entry.kind === "skill" ? [] : entry.transport.type === "stdio"
      ? entry.transport.requiredEnv ?? [] : Object.values(entry.transport.headersFromEnv ?? {}).map(h => h.env);
    const missing = env.filter(name => !process.env[name]);
    const problem = repository.trustIssues.get(entry.name);
    // An unsigned path may name a network share or a special file. Do not probe
    // such a path on behalf of an unreviewed catalog.
    if (missing.length || problem) healthy = false;
    print({ name: entry.name, verified: !problem, problem, missing });
  }
  if (!healthy) process.exitCode = 1;
}

async function main(): Promise<void> {
  const [command, id, extra] = positionalArguments();
  if (extra || !command) throw new Error(usage);
  const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const stateDir = path.resolve(argumentValue("--state") ?? path.join(packageDir, "data", "state"));
  const catalogPath = path.resolve(argumentValue("--catalog") ?? path.join(packageDir, "data", "catalog.json"));
  const repository = new CatalogRepository(catalogPath, stateDir);
  const yes = process.argv.includes("--yes");
  if (command === "list") {
    await repository.load();
    return print({
      catalog: (await repository.documents()).map(({ name }) => ({ name, issue: repository.trustIssues.get(name) })),
      pending: (await repository.proposals()).map(({ id, entry }) => ({ id, name: entry.name })),
    });
  }
  if (command === "doctor") return doctor(repository, await repository.documents());
  if (!id) throw new Error(usage);
  if (command === "import") return importConfig(repository, id, yes);
  if (command === "reject" || command === "revoke") {
    if (!yes) throw new Error(command + " requires --yes");
    if (command === "reject") await repository.reject(id);
    else await repository.revoke(id);
    return print({ command, id });
  }
  if (!["trust", "approve", "show", "diff"].includes(command)) throw new Error(usage);
  const entries = await repository.documents();
  const found = entries.find(entry => entry.name === id);
  if (command === "show") return print(review(found ?? (await repository.proposal(id)).entry));
  const entry = command === "trust" ? found : { ...(await repository.proposal(id)).entry, trusted: true };
  if (!entry) throw new Error("Unknown capability: " + id);
  const existing = entries.find(item => item.name === entry.name);
  if (command === "diff") {
    return print({ existing: existing ? review(existing) : null, proposed: review(entry), conflicts: !!existing });
  }
  print(review(entry));
  if (command === "approve" && existing) throw new Error("Name conflicts with the base or approved catalog");
  const tools = await toolsFromFile();
  const snapshot = await snapshotOf(repository, entry, tools);
  const expected = digest(snapshot);
  print({ files: snapshot.files, tools: snapshot.tools ?? "unpinned", digest: expected });
  if (!yes || !argumentValue("--expect")) throw new Error("Review the original JSON (env values are hidden), all files and secret destinations before repeating with --yes --expect " + expected);
  if (argumentValue("--expect") !== expected) throw new Error("Digest changed since review");
  if (command === "trust") await repository.trust(id, tools, expected);
  else await repository.approve(id, tools, expected);
  print({ approved: entry.name, next: "catalog.reload" });
}

main().catch((error) => {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
  process.exitCode = 1;
});
