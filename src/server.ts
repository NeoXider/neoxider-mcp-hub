#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { CatalogRepository } from "./catalog.js";
import { ACTION_DESCRIPTION, declaredToolName, describeHub, hubInstructions } from "./description.js";
import { CapabilityHub } from "./manager.js";
import { actionInputSchema, readInputSchema } from "./schema.js";
import type { HubWireInput } from "./wire.js";
import { argumentValue, decodeWireInput } from "./wire.js";

function errorResult(error: unknown): CallToolResult {
  const message = error instanceof Error ? error.message : String(error);
  return { isError: true, content: [{ type: "text", text: `Error: ${message}` }] };
}

async function main(): Promise<void> {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const packageDir = path.resolve(moduleDir, "../..");
  const catalogPath = path.resolve(argumentValue("--catalog") ?? path.join(packageDir, "data", "catalog.json"));
  const stateDir = path.resolve(argumentValue("--state") ?? path.join(packageDir, "data", "state"));

  const clientId = argumentValue("--client");
  if (clientId !== undefined && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(clientId)) {
    throw new Error(`--client must be a lowercase name like "codex", got "${clientId}"`);
  }

  // The name the client lists this tool under, which the instructions must use (see
  // hubInstructions). Known for OpenCode; any other client whose name differs passes it.
  const toolName = argumentValue("--tool-name") ?? declaredToolName(clientId);
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(toolName)) {
    throw new Error(`--tool-name must be a tool name like "capability_hub_capability_hub_read", got "${toolName}"`);
  }

  const repository = new CatalogRepository(catalogPath, stateDir, clientId);
  await repository.load();
  // --page-chars wins over CAPABILITY_HUB_PAGE_CHARS; 0 turns paging off.
  // An empty value counts as unset: Number("") is 0, which would silently turn paging off.
  const pageSetting = (argumentValue("--page-chars") ?? process.env.CAPABILITY_HUB_PAGE_CHARS)?.trim() || undefined;
  const pageChars = pageSetting === undefined ? undefined : Number(pageSetting);
  if (pageChars !== undefined && (!Number.isInteger(pageChars) || pageChars < 0)) {
    throw new Error(`--page-chars / CAPABILITY_HUB_PAGE_CHARS must be a non-negative integer, got "${pageSetting ?? ""}"`);
  }
  const hub = new CapabilityHub(repository, pageChars === undefined ? {} : { pageChars });
  const { version } = JSON.parse(await readFile(path.join(packageDir, "package.json"), "utf8")) as { version: string };
  // --no-instructions keeps the skill list out of initialize, for a host that already
  // shows the tool description up front and would otherwise carry the list twice.
  const instructions = process.argv.includes("--no-instructions") ? undefined : hubInstructions(repository, toolName);
  const server = new McpServer({ name: "neoxider-mcp-hub", version }, instructions === undefined ? {} : { instructions });
  server.server.onclose = () => void hub.close();

  server.registerTool(
    "capability_hub_read",
    {
      title: "Read the capability catalog",
      description: describeHub(repository),
      inputSchema: readInputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (input, extra) => {
      try {
        return await hub.execute(decodeWireInput(input as HubWireInput), extra.signal);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "capability_hub",
    {
      title: "Manage capabilities and call servers",
      description: ACTION_DESCRIPTION,
      inputSchema: actionInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async (input, extra) => {
      try {
        const progressToken = extra._meta?.progressToken;
        return await hub.execute(decodeWireInput(input as HubWireInput), extra.signal, {
          async ask(name, tool, args) {
            if (!server.server.getClientCapabilities()?.elicitation?.form) return false;
            const response = await server.server.elicitInput({
              mode: "form",
              message: `Allow this single operation? Review the following untrusted call data.\n${JSON.stringify({ name, tool, args })}`,
              requestedSchema: {
                type: "object",
                properties: { approve: { type: "boolean", title: "Approve once", default: false } },
                required: ["approve"],
              },
            }, { signal: extra.signal, relatedRequestId: extra.requestId });
            return response.action === "accept" && response.content?.approve === true;
          },
          progress(update) {
            if (progressToken === undefined || extra.signal.aborted) return;
            void extra.sendNotification({
              method: "notifications/progress",
              params: { ...update, progressToken },
            }).catch(() => { /* A disconnected client cannot receive progress. */ });
          },
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  // A child that hangs in initialize would otherwise hold the exit for the SDK's full
  // 60s request timeout, so shutdown races a deadline rather than waiting on it.
  const shutdown = async (): Promise<void> => {
    await Promise.race([
      (async () => {
        await hub.close();
        await server.close();
      })(),
      new Promise((resolve) => setTimeout(resolve, 5000).unref()),
    ]);
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) {
    process.once(signal, () => void shutdown().finally(() => process.exit(0)));
  }
  // StdioServerTransport never listens for end-of-input, so onclose never fires. With no
  // capability running the process happens to exit on its own, but a single live child
  // keeps the event loop alive and the hub lingers forever — one more orphan per host
  // restart. On Windows this is the only path that runs at all: SIGTERM there is
  // TerminateProcess, which no handler observes.
  process.stdin.once("end", () => void shutdown().finally(() => process.exit(0)));
  process.stdin.once("close", () => void shutdown().finally(() => process.exit(0)));

  await server.connect(new StdioServerTransport());
  process.stderr.write(`[capability-hub] ready; catalog=${catalogPath}; entries=${repository.all().length}\n`);
}

main().catch((error) => {
  process.stderr.write(`[capability-hub] fatal: ${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
