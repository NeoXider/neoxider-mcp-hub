import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { McpCapabilityEntry } from "./types.js";
import type { ExecutionContext } from "./policy.js";

// Run taskkill against the still-owned child before closing its pipes. Once the
// launcher has exited its PID can be reused, and its tree can no longer be followed.
export class ManagedStdio extends StdioClientTransport {
  #closing?: Promise<void>;
  override close(): Promise<void> {
    return this.#closing ??= this.stop();
  }

  private async stop(): Promise<void> {
    const pid = this.pid;
    if (process.platform === "win32" && pid && process.env.SystemRoot) {
      try {
        await promisify(execFile)(path.join(process.env.SystemRoot, "System32", "taskkill.exe"),
          ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 5000 });
      } catch {
        if (this.pid) process.stderr.write("[capability-hub] Windows tree stop failed, closing child via SDK\n");
      }
    }
    await super.close();
  }
}

export function requestOptions(entry: McpCapabilityEntry, signal: AbortSignal, context: ExecutionContext = {}) {
  const progress = context.progress;
  return {
    signal, timeout: entry.timeoutMs ?? 60_000,
    ...(progress ? { onprogress: (p: { progress: number; total?: number | undefined; message?: string | undefined }) =>
      progress({ progress: p.progress, ...(p.total === undefined ? {} : { total: p.total }),
        ...(p.message === undefined ? {} : { message: p.message }) }) } : {}),
  };
}

// A server can repeat a cursor forever, or send an unbounded sequence of new
// cursors. Reject incomplete inventories rather than trusting a partial snapshot.
export async function collectTools(client: Client, entry: McpCapabilityEntry, signal: AbortSignal): Promise<Tool[]> {
  const tools: Tool[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    let page;
    try {
      page = await client.listTools(cursor ? { cursor } : undefined, requestOptions(entry, signal));
    } catch (error) {
      if (!cursor && (error as { code?: number } | null)?.code === -32601) return [];
      throw error;
    }
    tools.push(...page.tools);
    cursor = page.nextCursor;
    if (cursor) {
      if (cursors.has(cursor) || cursors.size >= 999) throw new Error("Invalid or excessive tools/list pagination");
      cursors.add(cursor);
    }
  } while (cursor);
  return tools;
}

// Only publish an inventory if no newer notification arrived while listing
// or verifying it. Bursts collapse into one further pass, never overlapping.
export class ToolInventory {
  tools: Tool[] = [];
  #revision = 0;
  #verified = -1;
  #running: Promise<void> | undefined;

  invalidate(): void {
    this.#revision++;
  }

  get stale(): boolean {
    return this.#revision !== this.#verified;
  }

  refresh(fetchVerified: () => Promise<Tool[]>): Promise<void> {
    if (this.#running) return this.#running;
    this.#running = Promise.resolve().then(async () => {
      try {
        while (this.stale) {
          const revision = this.#revision;
          const tools = await fetchVerified();
          if (revision !== this.#revision) continue;
          this.tools = tools;
          this.#verified = revision;
        }
      } finally {
        this.#running = undefined;
      }
    });
    return this.#running;
  }

  async ready(): Promise<void> {
    while (this.#running) await this.#running;
    if (this.stale) throw new Error("Tool inventory has not been verified");
  }
}

export class LiveMcp {
  readonly inventory = new ToolInventory();
  get tools(): Tool[] { return this.inventory.tools; }
  disconnected = false;
  #timer: NodeJS.Timeout | undefined;
  #busy = 0;
  constructor(
    readonly entry: McpCapabilityEntry, readonly client: Client, readonly config: string,
    private readonly expire: () => void,
  ) {}

  async use<T>(work: () => Promise<T>): Promise<T> {
    this.cancelIdle();
    this.#busy++;
    try {
      return await work();
    } finally {
      this.#busy--;
      this.idle();
    }
  }

  idle(): void {
    this.cancelIdle();
    if (!this.disconnected && !this.#busy && this.entry.idleTimeoutMs) {
      this.#timer = setTimeout(this.expire, this.entry.idleTimeoutMs).unref();
    }
  }

  cancelIdle(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  async close(): Promise<void> {
    this.disconnected = true;
    this.cancelIdle();
    await this.client.close().catch(() => undefined);
  }
}
