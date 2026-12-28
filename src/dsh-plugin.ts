import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Context } from "@deepseek-ai/cordis";
import type { ToolRunContext } from "@deepseek-ai/dsh-tools";
import { z } from "zod";
import { CatalogRepository } from "./catalog.js";
import { ACTION_DESCRIPTION, describeHub } from "./description.js";
import { CapabilityHub } from "./manager.js";
import { actionInputSchema, readInputSchema } from "./schema.js";
import type { ParameterTypes, StreamChunk } from "./text-call-recovery.js";
import { HUB_TOOL, recoverTextCalls } from "./text-call-recovery.js";
import type { HubWireInput } from "./wire.js";
import { decodeWireInput } from "./wire.js";

export const name = "capability-hub";

export const inject = ["tools"];

// Nothing from @deepseek-ai/* is imported at runtime. Loaded from a checkout by path or
// through a `link:` dependency, those bare specifiers resolve against this repository's
// node_modules rather than the Harness, so the plugin would run against whatever
// dsh-tools happened to be installed here. It registers a raw ToolRuntime definition
// instead, the form dsh-mcp-client registers, and cordis validates this Config through
// the Standard Schema interface that zod implements.
export const Config = z.object({
  textRecovery: z.boolean().optional(),
  catalogPath: z.string().optional(),
  stateDir: z.string().optional(),
  pageChars: z.number().int().nonnegative().optional(),
  toolCallTimeoutMs: z.number().int().positive().optional(),
  clientId: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
});

export interface CapabilityHubPluginConfig {
  textRecovery?: boolean;
  catalogPath?: string;
  stateDir?: string;
  pageChars?: number;
  toolCallTimeoutMs?: number;
  clientId?: string;
}

// A hub call fans out into child MCP servers and skill loads, so the ceiling sits well
// above one child round trip instead of beside it.
const TOOL_TIMEOUT_MS = 300_000;

// Projected the way the MCP SDK projects it, so the stdio server and this plugin put the
// same parameters in the prompt and a model moved between the two routes sees the same tools.
// Only the SDK's `$schema` marker is left out: Harness checks tool schemas against a
// keyword subset that does not include it.
function projectParameters(inputSchema: z.ZodObject): Record<string, unknown> {
  const { $schema: _marker, ...schema } = z.toJSONSchema(inputSchema, { target: "draft-7", io: "input" });
  return schema;
}

export const toolParameters = projectParameters(readInputSchema);

const parameterTypes: ParameterTypes = Object.fromEntries(
  Object.entries((toolParameters.properties ?? {}) as Record<string, { type?: string }>).map(([key, schema]) => [
    key,
    schema.type,
  ]),
);

const outputSchema = {
  type: "object",
  properties: { text: { type: "string" } },
  required: ["text"],
  additionalProperties: false,
};

interface ToolRegistry {
  register(definition: unknown): void;
}

interface StreamRequest {
  tools?: readonly { name: string }[];
}

type StreamListener = (request: StreamRequest, next: () => AsyncIterable<StreamChunk>) => AsyncIterable<StreamChunk>;

interface EventContext {
  on(name: "llm/stream", listener: StreamListener, options: { global: boolean }): unknown;
}

function resultText(result: Awaited<ReturnType<CapabilityHub["execute"]>>): string {
  return result.content
    .map((block) => (block.type === "text" ? block.text : JSON.stringify(block)))
    .join("\n");
}

export async function apply(
  ctx: Context,
  config: CapabilityHubPluginConfig,
): Promise<() => Promise<void>> {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const packageDir = path.resolve(moduleDir, "../..");
  const repository = new CatalogRepository(
    config.catalogPath ?? path.join(packageDir, "data", "catalog.json"),
    config.stateDir ?? path.join(packageDir, "data", "state"),
    config.clientId,
  );
  await repository.load();
  const hub = new CapabilityHub(repository, config.pageChars === undefined ? {} : { pageChars: config.pageChars });
  const registry = (ctx as unknown as { tools: ToolRegistry }).tools;
  // Global, so subagents' model calls are covered too. A request that does not offer the
  // hub tool is left alone: a call recovered there would name a tool that agent lacks.
  if (config.textRecovery === true) (ctx as unknown as EventContext).on(
    "llm/stream",
    (request, next) =>
      request.tools?.some((tool) => tool.name === HUB_TOOL) ? recoverTextCalls(next(), parameterTypes) : next(),
    { global: true },
  );
  for (const [toolName, description, inputSchema] of [
    [HUB_TOOL, describeHub(repository), readInputSchema],
    ["capability_hub", ACTION_DESCRIPTION, actionInputSchema],
  ] as const) registry.register({
    name: toolName,
    description,
    parameters: projectParameters(inputSchema),
    output: {
      schema: outputSchema,
      render: (_args: unknown, value: unknown) => [{ type: "text", text: (value as { text: string }).text }],
    },
    timeoutMs: config.toolCallTimeoutMs ?? TOOL_TIMEOUT_MS,
    async execute(args: unknown, exec: ToolRunContext) {
      // The registry does not check a raw definition's arguments, and a local server
      // that does not constrain decoding passes on whatever the model wrote, so the
      // check the MCP SDK makes on the stdio route is made here.
      const parsed = inputSchema.safeParse(args ?? {});
      if (!parsed.success) throw new Error(`Invalid ${toolName} arguments:\n${z.prettifyError(parsed.error)}`);
      const outcome = await hub.execute(decodeWireInput(parsed.data as HubWireInput), exec.signal);
      const text = resultText(outcome);
      if (outcome.isError === true) {
        throw new Error(text === "" ? "capability_hub failed" : text);
      }
      return { text };
    },
    presentCall: (args: unknown) => ({
      card: "generic",
      title: "Capability hub",
      kind: "other",
      rawInput: (args as { action?: unknown } | undefined)?.action,
    }),
  });
  return async () => {
    await hub.close();
  };
}
