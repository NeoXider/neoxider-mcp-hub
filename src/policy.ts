import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import type { CatalogRepository } from "./catalog.js";
import type { JsonValue, McpCapabilityEntry } from "./types.js";

export interface ExecutionContext {
  ask?: (name: string, tool: string, args: Record<string, JsonValue>) => Promise<boolean>;
  progress?: (p: { progress: number; total?: number; message?: string }) => void;
}

export function policyFor(entry: McpCapabilityEntry, key: string) {
  return entry.toolPolicy && Object.hasOwn(entry.toolPolicy, key) ? entry.toolPolicy[key] ?? "ask" : "ask";
}

// Arguments, resource URIs, prompts and tool output may contain secrets. Never log them.
// A failed audit write blocks dispatch, so an allowed call always has a decision record.
export async function authorize(
  repository: CatalogRepository, entry: McpCapabilityEntry, tool: string,
  args: Record<string, JsonValue>, context: ExecutionContext, signal: AbortSignal,
): Promise<void> {
  const policy = policyFor(entry, tool);
  let allowed = policy === "allow";
  try {
    signal.throwIfAborted();
    if (policy === "ask" && context.ask) {
      allowed = await context.ask(entry.name, tool, structuredClone(args)) === true;
    }
  } finally {
    const record = {
      at: new Date().toISOString(), client: repository.clientId ?? null, server: entry.name, tool, policy,
      decision: signal.aborted ? "cancelled" : allowed ? "allow" : "deny",
    };
    await mkdir(repository.stateDir, { recursive: true, mode: 0o700 });
    await appendFile(path.join(repository.stateDir, "calls.jsonl"), JSON.stringify(record) + "\n", { mode: 0o600 });
  }
  signal.throwIfAborted();
  if (!allowed) {
    const reason = policy === "ask" && !context.ask ? "requires confirmation (client has no elicitation)" : "denied";
    throw new Error(`Policy for "${entry.name}" / "${tool}": ${reason}`);
  }
}

// Revalidate persisted settings on every start. Editing config.json must not widen
// the signed key/value list or turn a benign argument into an arbitrary switch.
const CONFIG_ENV = new Set(["LANG", "LC_ALL", "LOG_LEVEL", "TZ", "APP_MODE"]);

export function checkConfig(entry: McpCapabilityEntry, config: Record<string, JsonValue>): void {
  if (entry.transport.type === "stdio") {
    for (const [key, template] of Object.entries(entry.transport.env ?? {})) {
      if (template.includes("${config:") && !CONFIG_ENV.has(key)) {
        throw new Error(`Environment variable "${key}" cannot use configuration interpolation`);
      }
    }
  }
  for (const [key, value] of Object.entries(config)) {
    if (!entry.configurable?.includes(key)) throw new Error(`Configuration key "${key}" is not allowed for "${entry.name}"`);
    if (/(secret|token|password|passwd|api[-_.]?key|credential|private[-_.]?key)/i.test(key)) {
      throw new Error(`Secret-like configuration key "${key}" is forbidden; use environment references`);
    }
    if (!["string", "number", "boolean"].includes(typeof value)) {
      throw new Error(`Configuration key "${key}" must be a string, number, or boolean`);
    }
    if (!entry.configValues || !Object.hasOwn(entry.configValues, key) || !entry.configValues[key]?.includes(String(value))) {
      throw new Error(`Value not allowed for configuration key "${key}"`);
    }
  }
}
