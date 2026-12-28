import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { ToolRunContext } from "@deepseek-ai/dsh-tools";
import { apply, Config, inject, name } from "../src/dsh-plugin.js";
import type { CapabilityHubPluginConfig } from "../src/dsh-plugin.js";
import { readInputSchema } from "../src/schema.js";

interface CapturedDefinition {
  name: string;
  description: string;
  parameters: { properties?: { action?: { enum?: readonly string[] } } };
  timeoutMs?: number;
  output: { schema: unknown; render(args: unknown, value: unknown): unknown };
  execute(args: unknown, exec: ToolRunContext): Promise<unknown>;
}

const compiledRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function emptyCatalog(): Promise<{ root: string; catalogPath: string; stateDir: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "capability-hub-dsh-plugin-"));
  const catalogPath = path.join(root, "catalog.json");
  await writeFile(catalogPath, JSON.stringify({ version: 1, entries: [] }), "utf8");
  return { root, catalogPath, stateDir: path.join(root, "state") };
}

type StreamListener = (
  request: { tools?: { name: string }[] },
  next: () => AsyncIterable<Record<string, unknown>>,
) => AsyncIterable<Record<string, unknown>>;

async function applyWithEmptyCatalog(config: CapabilityHubPluginConfig = {}): Promise<{
  definition: CapturedDefinition;
  mutation: CapturedDefinition;
  streamListener: StreamListener | undefined;
  dispose: () => Promise<void>;
}> {
  const { catalogPath, stateDir } = await emptyCatalog();
  const captured: CapturedDefinition[] = [];
  let streamListener: StreamListener | undefined;
  const fakeCtx = {
    on: (event: string, listener: StreamListener, options: { global?: boolean }): (() => void) => {
      assert.equal(event, "llm/stream");
      assert.equal(options.global, true);
      streamListener = listener;
      return () => undefined;
    },
    tools: {
      register: (definition: unknown): (() => void) => {
        captured.push(definition as CapturedDefinition);
        return () => undefined;
      },
    },
  } as unknown as Parameters<typeof apply>[0];
  const dispose = await apply(fakeCtx, { catalogPath, stateDir, ...config });
  assert.deepEqual(captured.map((tool) => tool.name), ["capability_hub_read", "capability_hub"]);
  if (!config.textRecovery) assert.equal(streamListener, undefined);
  return { definition: captured[0]!, mutation: captured[1]!, streamListener, dispose };
}

async function collect(stream: AsyncIterable<Record<string, unknown>>): Promise<Record<string, unknown>[]> {
  const chunks: Record<string, unknown>[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

async function* chunks(...values: Record<string, unknown>[]): AsyncGenerator<Record<string, unknown>> {
  yield* values;
}

function signal(): AbortSignal {
  return new AbortController().signal;
}

test("dsh plugin declares its cordis identity", () => {
  assert.equal(name, "capability-hub");
  assert.deepEqual(inject, ["tools"]);
  assert.ok(Config, "a Config schema is exported for the loader");
});

test("dsh plugin Config validates through Standard Schema, the interface cordis calls", async () => {
  const accepted = await Config["~standard"].validate({ pageChars: 0, toolCallTimeoutMs: 360_000 });
  assert.equal(accepted.issues, undefined);
  const rejected = await Config["~standard"].validate({ pageChars: -1 });
  assert.ok(rejected.issues && rejected.issues.length > 0);
});

// A linked checkout resolves bare imports against this repository, not the Harness.
test("compiled dsh plugin imports nothing from @deepseek-ai at runtime", async () => {
  const source = await readFile(path.join(compiledRoot, "src", "dsh-plugin.js"), "utf8");
  assert.doesNotMatch(source, /from\s+["']@deepseek-ai\//);
  assert.doesNotMatch(source, /import\(\s*["']@deepseek-ai\//);
});

test("dsh tool action enum matches the MCP wire shape", async () => {
  const { definition, dispose } = await applyWithEmptyCatalog();
  try {
    assert.equal(definition.name, "capability_hub_read");
    assert.match(definition.description, /Search and inspect a compact catalog/);
    assert.deepEqual(
      [...(definition.parameters.properties?.action?.enum ?? [])],
      [...readInputSchema.shape.action.options],
    );
  } finally {
    await dispose();
  }
});

test("dsh tool parameters are the schema the stdio server advertises", async () => {
  const { catalogPath, stateDir } = await emptyCatalog();
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(compiledRoot, "src", "server.js"), "--catalog", catalogPath, "--state", stateDir],
    stderr: "pipe",
  });
  const client = new Client({ name: "capability-hub-dsh-parity", version: "0.1.0" });
  const { definition, dispose } = await applyWithEmptyCatalog();
  try {
    await client.connect(transport);
    const listed = await client.listTools();
    const { $schema: _marker, ...advertised } = (listed.tools[0]?.inputSchema ?? {}) as Record<string, unknown>;
    assert.deepEqual(definition.parameters, advertised);
    assert.equal("$schema" in definition.parameters, false);
  } finally {
    await client.close();
    await dispose();
  }
});

test("dsh tool timeout follows toolCallTimeoutMs", async () => {
  const fallback = await applyWithEmptyCatalog();
  const configured = await applyWithEmptyCatalog({ toolCallTimeoutMs: 360_000 });
  try {
    assert.equal(fallback.definition.timeoutMs, 300_000);
    assert.equal(configured.definition.timeoutMs, 360_000);
  } finally {
    await fallback.dispose();
    await configured.dispose();
  }
});

test("dsh tool executes search against the same hub core", async () => {
  const { definition, dispose } = await applyWithEmptyCatalog();
  try {
    const result = (await definition.execute({ action: "search" }, { signal: signal() } as ToolRunContext)) as {
      text: string;
    };
    assert.deepEqual(JSON.parse(result.text), { capabilities: [], total: 0, truncated: false });
    assert.deepEqual(definition.output.render({}, result), [{ type: "text", text: result.text }]);
  } finally {
    await dispose();
  }
});

test("dsh tool rejects an unknown action with the actions it takes", async () => {
  const { definition, dispose } = await applyWithEmptyCatalog();
  try {
    await assert.rejects(
      definition.execute({ action: "list_tools" }, { signal: signal() } as ToolRunContext),
      (error: Error) => /Invalid capability_hub_read arguments/.test(error.message) && /"tools"/.test(error.message),
    );
  } finally {
    await dispose();
  }
});

test("dsh tool keeps the length limits the schema no longer advertises", async () => {
  const { definition, dispose } = await applyWithEmptyCatalog();
  try {
    assert.doesNotMatch(JSON.stringify(definition.parameters), /maxLength/);
    await assert.rejects(
      definition.execute({ action: "inspect", name: "x".repeat(81) }, { signal: signal() } as ToolRunContext),
      /At most 80 characters/,
    );
  } finally {
    await dispose();
  }
});

test("dsh plugin recovers a written hub call only in requests that offer the hub", async () => {
  const { streamListener, dispose } = await applyWithEmptyCatalog({ textRecovery: true });
  assert.ok(streamListener);
  const written = "<tool_call>\n<function=mcp__capability_hub>\n<parameter=action>\nstatus\n</parameter>\n</function>\n</tool_call>";
  const model = (): AsyncIterable<Record<string, unknown>> =>
    chunks(
      { type: "text-delta", index: 0, text: written },
      { type: "block-end", index: 0, block: { type: "text", text: written } },
      { type: "finish", reason: { kind: "stop" } },
    );
  try {
    const withHub = await collect(streamListener({ tools: [{ name: "capability_hub_read" }] }, model));
    const [text, call] = withHub.filter((chunk) => chunk.type === "block-end").map((chunk) => chunk.block) as {
      type: string;
      [key: string]: unknown;
    }[];
    assert.deepEqual(text, { type: "text", text: "" });
    assert.equal(call?.name, "capability_hub_read");
    assert.equal(call?.arguments, '{"action":"status"}');
    const withoutHub = await collect(streamListener({ tools: [{ name: "pwsh" }] }, model));
    assert.deepEqual(withoutHub, await collect(model()));
  } finally {
    await dispose();
  }
});

test("dsh routes actions to separate tools and surfaces hub failures", async () => {
  const { definition, mutation, dispose } = await applyWithEmptyCatalog();
  try {
    await assert.rejects(
      definition.execute({ action: "disable" }, { signal: signal() } as ToolRunContext),
      /Invalid capability_hub_read arguments/,
    );
    await assert.rejects(
      mutation.execute({ action: "search" }, { signal: signal() } as ToolRunContext),
      /Invalid capability_hub arguments/,
    );
    await assert.rejects(
      mutation.execute({ action: "call" }, { signal: signal() } as ToolRunContext),
      /requires name/,
    );
  } finally {
    await dispose();
  }
});
