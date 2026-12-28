import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { CatalogRepository } from "../src/catalog.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";

// The keywords every client the hub serves accepts. DeepSeek Harness checks tools against
// this subset (plus `const` and `oneOf`, which the hub does not need) and degrades the
// rest; `$schema` is the MCP SDK's own marker at the root.
const PORTABLE_KEYWORDS = new Set(["type", "properties", "required", "additionalProperties", "items", "enum", "description"]);

function unportableKeywords(schema: unknown, at = "", root = true): string[] {
  if (schema === null || typeof schema !== "object") return [`${at || "schema"} is not an object`];
  const found: string[] = [];
  for (const [key, value] of Object.entries(schema)) {
    const where = `${at}${at ? "." : ""}${key}`;
    if (root && key === "$schema") continue;
    if (!PORTABLE_KEYWORDS.has(key)) found.push(where);
    else if (key === "additionalProperties" && typeof value !== "boolean") found.push(`${where} is not a boolean`);
    else if (key === "properties") {
      for (const [name, child] of Object.entries(value as Record<string, unknown>)) {
        found.push(...unportableKeywords(child, `${where}.${name}`, false));
      }
    } else if (key === "items") found.push(...unportableKeywords(value, where, false));
  }
  return found;
}

async function approveFixtures(catalog: string, state: string, names: string[]) {
  const trust = await mkdtemp(path.join(os.tmpdir(), "hub-trust-"));
  const repository = new CatalogRepository(catalog, state, undefined, trust);
  for (const name of names) await repository.trust(name);
  return { ...getDefaultEnvironment(), NEOXIDER_HUB_TRUST_DIR: trust };
}

test("outer MCP separates reads from actions, denies cross-routing and elicits per call", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "capability-hub-e2e-"));
  const compiledRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const serverPath = path.join(compiledRoot, "src", "server.js");
  const fixturePath = path.join(compiledRoot, "src", "fixture-echo.js");
  const catalogPath = path.join(root, "catalog.json");
  await writeFile(
    catalogPath,
    JSON.stringify({
      version: 1,
      entries: [
        {
          kind: "mcp",
          name: "wire-echo",
          description: "Wire-level echo test",
          toolPolicy: { add: "deny" },
          trusted: true,
          transport: { type: "stdio", command: process.execPath, args: [fixturePath], env: { CAPABILITY_HUB_FIXTURE_MODE: "runtime" } },
        },
      ],
    }),
    "utf8",
  );

  const env = await approveFixtures(catalogPath, path.join(root, "state"), ["wire-echo"]);
  const transport = new StdioClientTransport({
    env,
    command: process.execPath,
    args: [serverPath, "--catalog", catalogPath, "--state", path.join(root, "state")],
    stderr: "pipe",
  });
  const client = new Client({ name: "capability-hub-e2e", version: "0.1.0" }, {
    capabilities: { elicitation: { form: {} } },
  });
  const approvals: string[] = [];
  client.setRequestHandler(ElicitRequestSchema, (request) => {
    approvals.push(request.params.message);
    return { action: "accept", content: { approve: !request.params.message.includes("reject-me") } };
  });
  try {
    await client.connect(transport);
    const listed = await client.listTools();
    assert.deepEqual(listed.tools.map((tool) => tool.name), ["capability_hub_read", "capability_hub"]);
    for (const tool of listed.tools) {
      assert.equal(tool.annotations?.readOnlyHint, tool.name === "capability_hub_read");
      assert.equal(tool.annotations?.destructiveHint, tool.name === "capability_hub");
      assert.deepEqual(unportableKeywords(tool.inputSchema), []);
    }
    for (const [name, action] of [["capability_hub_read", "enable"], ["capability_hub", "status"]] as const) {
      const wrong = await client.callTool({ name, arguments: { action, name: "wire-echo" } });
      assert.equal(wrong.isError, true);
    }
    const blocked = await client.callTool({
      name: "capability_hub", arguments: { action: "call", name: "wire-echo", tool: "add", arguments: { a: 1, b: 2 } },
    });
    assert.equal(blocked.isError, true);
    assert.equal(approvals.length, 0);
    const rejected = await client.callTool({
      name: "capability_hub", arguments: { action: "call", name: "wire-echo", tool: "echo", arguments: { text: "reject-me" } },
    });
    assert.equal(rejected.isError, true);
    assert.equal(approvals.length, 1);
    const publicSchema = JSON.stringify(listed.tools[0]?.inputSchema);
    assert.doesNotMatch(publicSchema, /\"\$ref\"|\"definitions\"|\"anyOf\"|\"oneOf\"|\"pattern\"/);
    assert.deepEqual(unportableKeywords(listed.tools[0]?.inputSchema), []);

    const searched = await client.callTool({
      name: "capability_hub_read",
      arguments: { action: "search", query: "echo" },
    });
    assert.match(JSON.stringify(searched), /wire-echo/);

    const called = await client.callTool({
      name: "capability_hub",
      arguments: {
        action: "call",
        name: "wire-echo",
        tool: "echo",
        payloadJson: JSON.stringify({ text: "wire-ok" }),
      },
    });
    assert.match(JSON.stringify(called), /wire-ok/);

    // The structured object must survive the SDK's input validation unstripped.
    const structured = await client.callTool({
      name: "capability_hub",
      arguments: {
        action: "call",
        name: "wire-echo",
        tool: "echo",
        arguments: { text: "structured-ok" },
      },
    });
    assert.match(JSON.stringify(structured), /structured-ok/);
    assert.equal(approvals.length, 3);
    assert.match(approvals[2]!, /wire-echo.*echo.*structured-ok/);
    const messages: string[] = [];
    const waited = await client.callTool({
      name: "capability_hub", arguments: { action: "call", name: "wire-echo", tool: "wait", arguments: { delayMs: 30 } },
    }, undefined, { onprogress: (update) => { messages.push(update.message ?? ""); } });
    assert.notEqual(waited.isError, true);
    assert.ok(messages.includes("waiting"), JSON.stringify(messages));
    for (const [input, expected] of [
      [{ action: "prompts" }, "sample"],
      [{ action: "resources" }, "test://sample"],
      [{ action: "resource.read", tool: "test://sample" }, "resource body"],
      [{ action: "prompt.get", tool: "sample", arguments: { subject: "hello" } }, "hello"],
    ] as const) {
      const result = await client.callTool({ name: "capability_hub", arguments: { ...input, name: "wire-echo" } });
      assert.notEqual(result.isError, true, JSON.stringify(result));
      assert.ok(JSON.stringify(result.content).includes(expected));
    }
    assert.match(approvals.at(-2)!, /@resource.read.*test:\/\/sample/);
    assert.match(approvals.at(-1)!, /@prompt.get.*hello/);
    const unattended = new Client({ name: "no-elicitation", version: "1" });
    try {
      await unattended.connect(new StdioClientTransport({
        command: process.execPath, env, stderr: "pipe",
        args: [serverPath, "--catalog", catalogPath, "--state", path.join(root, "state")],
      }));
      const refused = await unattended.callTool({
        name: "capability_hub", arguments: { action: "call", name: "wire-echo", tool: "echo" },
      });
      assert.equal(refused.isError, true);
      assert.match(JSON.stringify(refused), /denied|confirmation/);
    } finally {
      await unattended.close();
    }
  } finally {
    await client.close();
  }
});

// The capability list lives inside the resident tool description because
// bench/accuracy.mjs measured it worth ~200 tokens: 92.9% -> 96.4% accuracy and
// 3.61 -> 2.18 average turns on the same 28 tasks. That makes the description a
// load-bearing surface, not cosmetic prose, so it is asserted here.
//
// It also makes the resident cost grow with the catalog, which is the thing this
// project exists to prevent. The degradation to names-only is what bounds it, and a
// regression there would be invisible until someone re-ran the benchmark.
test("resident description carries the catalog and degrades before it can bloat", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "capability-hub-describe-"));
  const compiledRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const serverPath = path.join(compiledRoot, "src", "server.js");
  const fixturePath = path.join(compiledRoot, "src", "fixture-echo.js");

  const entry = (index: number) => ({
    kind: "mcp" as const,
    name: `echo-${String(index).padStart(3, "0")}`,
    // Long enough that a few dozen entries cannot all fit the inline budget.
    description: `Echo capability number ${index}, used to verify that the resident description stops growing once the catalog is large enough to threaten the context saving.`,
    trusted: true,
    transport: { type: "stdio" as const, command: process.execPath, args: [fixturePath] },
  });

  const describe = async (count: number): Promise<string> => {
    const catalogPath = path.join(root, `catalog-${count}.json`);
    await writeFile(
      catalogPath,
      JSON.stringify({ version: 1, entries: Array.from({ length: count }, (_, index) => entry(index)) }),
      "utf8",
    );
    const transport = new StdioClientTransport({
      command: process.execPath,
      env: await approveFixtures(catalogPath, path.join(root, `state-${count}`),
        Array.from({ length: count }, (_, index) => entry(index).name)),
      args: [serverPath, "--catalog", catalogPath, "--state", path.join(root, `state-${count}`)],
      stderr: "pipe",
    });
    const client = new Client({ name: "capability-hub-describe", version: "0.1.0" });
    try {
      await client.connect(transport);
      const listed = await client.listTools();
      return listed.tools[0]?.description ?? "";
    } finally {
      await client.close();
    }
  };

  const small = await describe(3);
  assert.match(small, /Available capabilities/, "a small catalog is listed in full");
  assert.match(small, /echo-000.*echo-001.*echo-002/s, "every entry is named");
  assert.match(small, /Echo capability number 0/, "descriptions are included while they fit");

  const large = await describe(60);
  assert.match(large, /Available capabilities/, "a large catalog is still announced");
  assert.match(large, /echo-059/, "every entry is still named");
  assert.doesNotMatch(large, /Echo capability number/, "descriptions are dropped once they stop fitting");
  assert.match(large, /action "search"/, "the model is told how to recover the descriptions");

  // The whole point: a 20x larger catalog must not cost 20x the resident context.
  assert.ok(
    large.length < small.length * 4,
    `degradation must bound growth (3 entries: ${String(small.length)} chars, 60 entries: ${String(large.length)} chars)`,
  );
});

// A model that never hears about a skill never loads it. Claude Code defers MCP tool
// descriptions behind its own tool search, so the initialize instructions are the one
// place a skill list reaches the model before its first turn; they are asserted over the
// real wire rather than as a string, because the SDK option is what carries them.
test("initialize instructions list the skills, and only when there are skills", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "capability-hub-instructions-"));
  const compiledRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const serverPath = path.join(compiledRoot, "src", "server.js");
  const fixturePath = path.join(compiledRoot, "src", "fixture-echo.js");
  const echo = {
    kind: "mcp" as const,
    name: "echo-server",
    description: "Echo test server.",
    trusted: true,
    transport: { type: "stdio" as const, command: process.execPath, args: [fixturePath] },
  };
  await writeFile(path.join(root, "SKILL.md"), "A test skill");
  const skill = {
    kind: "skill" as const,
    name: "timecodes",
    description: "Make stream timecodes from a VTT transcript.",
    trusted: true,
    skill: { type: "file" as const, path: path.join(root, "SKILL.md"), allowedRoots: [root] },
  };

  const initialize = async (label: string, entries: Array<{ name: string }>, extraArgs: string[] = []) => {
    const catalogPath = path.join(root, `${label}.json`);
    await writeFile(catalogPath, JSON.stringify({ version: 1, entries }), "utf8");
    const transport = new StdioClientTransport({
      command: process.execPath,
      env: await approveFixtures(catalogPath, path.join(root, `state-${label}`), entries.map((entry) => entry.name)),
      args: [serverPath, "--catalog", catalogPath, "--state", path.join(root, `state-${label}`), ...extraArgs],
      stderr: "pipe",
    });
    const client = new Client({ name: "capability-hub-instructions", version: "0.1.0" });
    try {
      await client.connect(transport);
      const listed = await client.listTools();
      return { instructions: client.getInstructions(), description: listed.tools[0]?.description ?? "" };
    } finally {
      await client.close();
    }
  };

  const withSkill = await initialize("with-skill", [echo, skill]);
  assert.match(withSkill.instructions ?? "", /at the start of every task/);
  assert.match(withSkill.instructions ?? "", /timecodes: Make stream timecodes/);
  assert.match(withSkill.description, /Skills — before starting a task/, "the tool description carries the list too");

  const serversOnly = await initialize("servers-only", [echo]);
  assert.equal(serversOnly.instructions, undefined, "a server-only catalog pays nothing extra");

  const optedOut = await initialize("opted-out", [echo, skill], ["--no-instructions"]);
  assert.equal(optedOut.instructions, undefined);
  assert.match(optedOut.description, /timecodes: Make stream timecodes/, "opting out keeps the description list");

  const opencode = await initialize("opencode", [echo, skill], ["--client", "opencode"]);
  assert.match(opencode.instructions ?? "", /call capability_hub_capability_hub_read with/, "named as OpenCode declares it");
  const named = await initialize("named", [echo, skill], ["--tool-name", "mcp__hub__capability_hub_read"]);
  assert.match(named.instructions ?? "", /call mcp__hub__capability_hub_read with/);
});
