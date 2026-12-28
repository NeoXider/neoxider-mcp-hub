import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { CatalogRepository } from "../src/catalog.js";
import { ManagedStdio, ToolInventory } from "../src/runtime.js";
import { CapabilityHub } from "../src/manager.js";
import type { McpCapabilityEntry } from "../src/types.js";

const signal = new AbortController().signal;
const name = "fixture";
const fixture = fileURLToPath(new URL("../src/fixture-echo.js", import.meta.url));

function text(result: Awaited<ReturnType<CapabilityHub["execute"]>>): string {
  const block = result.content[0];
  assert.equal(block?.type, "text");
  return block.text;
}

async function setup(t: TestContext, fields: Partial<McpCapabilityEntry> = {}, mode = "runtime") {
  const root = await mkdtemp(path.join(os.tmpdir(), "hub-runtime-"));
  const file = path.join(root, "catalog.json");
  const entry: McpCapabilityEntry = {
    name, kind: "mcp", description: "Runtime tests", trusted: true,
    transport: { type: "stdio", command: process.execPath, args: [fixture],
      env: { CAPABILITY_HUB_FIXTURE_MODE: mode } }, ...fields,
  };
  await writeFile(file, JSON.stringify({ version: 1, entries: [entry] }));
  const repo = new CatalogRepository(file, path.join(root, "state"), "codex", root + "-trust");
  const hub = new CapabilityHub(repo);
  t.after(async () => {
    await hub.close();
    for (const dir of [root, root + "-trust"]) await rm(dir, { recursive: true, force: true });
  });
  await repo.trust(name);
  await repo.load();
  return { hub, repo, file };
}

test("policy blocks before startup, asks per invocation and logs no arguments", async (t) => {
  const { hub, repo } = await setup(t, { toolPolicy: { crash: "deny" } });
  await assert.rejects(hub.tools(name, false), /enable/);
  await assert.rejects(hub.call(name, "crash", {}, signal), /denied/);
  await assert.rejects(hub.call(name, "echo", {}, signal), /requires confirmation/);
  assert.deepEqual(hub.status().structuredContent?.enabled, []);
  const args = { text: "private-payload" };
  await assert.rejects(hub.call(name, "echo", args, signal, { ask: async () => false }), /denied/);
  const result = await hub.call(name, "echo", args, signal, { ask: async (server, tool, requested) => {
    assert.deepEqual([server, tool, requested], [name, "echo", args]);
    return true;
  } });
  assert.equal(text(result), args.text);
  const log = await readFile(path.join(repo.stateDir, "calls.jsonl"), "utf8");
  assert.doesNotMatch(log, /private-payload/);
  assert.deepEqual(log.trim().split("\n").map(line => JSON.parse(line).decision), ["deny", "deny", "deny", "allow"]);
  await repo.revoke(name);
  await assert.rejects(hub.call(name, "echo", args, signal), /revoked/);
  assert.deepEqual(hub.status().structuredContent?.enabled, []);
});

test("disable during confirmation prevents a late approval from starting the server", async (t) => {
  const { hub } = await setup(t);
  await assert.rejects(hub.call(name, "echo", { text: "late" }, signal, { ask: async () => {
    await hub.disable(name);
    return true;
  } }), /disabled during authorization/);
  assert.deepEqual(hub.status().structuredContent?.enabled, []);
});

test("saved configuration must still match the approved value list", async (t) => {
  const { hub, repo } = await setup(t, { configurable: ["format"], configValues: { format: ["text"] } });
  await hub.configure(name, { format: "text" });
  await assert.rejects(hub.configure(name, { format: "unknown" }), /Value not allowed/);
  await writeFile(path.join(repo.stateDir, "config.json"), JSON.stringify({
    version: 1, capabilities: { fixture: { format: "unknown" } },
  }));
  await hub.reloadCatalog();
  await assert.rejects(hub.enable(name), /Value not allowed/);
});

test("collects every tools page, rejects cursor loops", async (t) => {
  const { hub } = await setup(t, {}, "pages");
  await hub.enable(name);
  assert.equal((await hub.tools(name, false)).structuredContent?.total, 2);
  const loop = await setup(t, {}, "loop");
  await assert.rejects(loop.hub.enable(name), /pagination/);
});

test("forwards progress, keeps a busy child alive, then expires it", async (t) => {
  const { hub } = await setup(t, { idleTimeoutMs: 300, toolPolicy: { wait: "allow" } });
  const updates: number[] = [];
  await hub.call(name, "wait", { delayMs: 500 }, signal, { progress: p => updates.push(p.progress) });
  assert.deepEqual(updates, [0]);
  assert.equal((hub.status().structuredContent?.enabled as unknown[]).length, 1);
  await delay(550);
  assert.deepEqual(hub.status().structuredContent?.enabled, []);
});

test("configured timeout, image integrity, secret isolation and lazy reconnect", async (t) => {
  process.env.HUB_PRIVATE_TEST_SECRET = "secret";
  t.after(() => { delete process.env.HUB_PRIVATE_TEST_SECRET; });
  const { hub } = await setup(t, { timeoutMs: 2500,
    toolPolicy: { wait: "allow", image: "allow", crash: "allow", environment: "allow" } });
  const env = await hub.call(name, "environment", {}, signal);
  assert.doesNotMatch(String(text(env)), /HUB_PRIVATE_TEST_SECRET/);
  assert.match(String(text(env)), /CAPABILITY_HUB_FIXTURE_MODE/);
  await assert.rejects(hub.call(name, "wait", { delayMs: 8000 }, signal), /timed out|timeout/i);
  await assert.rejects(hub.call(name, "crash", {}, signal), /disabled|stopped/);
  const image = await hub.call(name, "image", {}, signal);
  assert.deepEqual(image.content, [{ type: "image", data: "AQID", mimeType: "image/png" }]);
});

test("list resources and prompts, enforce independent policies on reads", async (t) => {
  const { hub } = await setup(t, { toolPolicy: { "@resource.read": "allow" } });
  await hub.enable(name);
  for (const action of ["resources", "prompts"] as const) {
    const list = await hub.execute({ action, name }, signal);
    assert.match(String(text(list)), /sample/);
  }
  const resource = await hub.execute({ action: "resource.read", name, tool: "test://sample" }, signal);
  assert.match(String(text(resource)), /resource body/);
  const input = { action: "prompt.get", name, tool: "sample", arguments: { subject: "hello" } } as const;
  await assert.rejects(hub.execute(input, signal), /confirmation/);
  const prompt = await hub.execute(input, signal, { ask: async () => true });
  assert.match(String(text(prompt)), /hello/);
});

test("catalog parse failure disables active servers", async (t) => {
  const { hub, file } = await setup(t);
  await hub.enable(name);
  await writeFile(file, "bad JSON");
  await assert.rejects(hub.reloadCatalog());
  assert.deepEqual(hub.status().structuredContent?.enabled, []);
});

test("disable lets the server release its own fixture worker on EOF", async (t) => {
  const { hub } = await setup(t, { toolPolicy: { grandchild: "allow" } });
  const result = await hub.call(name, "grandchild", {}, signal);
  const pid = Number(text(result));
  assert.ok(pid > 0);
  process.kill(pid, 0);
  await hub.disable(name);
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});

test("stdio close delivers EOF and leaves an independently running application alone", async (t) => {
  // A harmless, bounded Node process stands in for a browser launched by the server.
  // It can prove it survived shutdown only by responding to a *later* release file.
  const root = await mkdtemp(path.join(os.tmpdir(), "hub-stdio-"));
  const file = (name: string) => path.join(root, name);
  const marker = async (name: string) => {
    for (let attempt = 0; attempt < 250; attempt++) {
      try {
        const message = await readFile(file(name), "utf8");
        if (message) return message;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      await delay(20);
    }
    throw new Error("Missing marker: " + name);
  };
  const helper = `
    const fs = require("node:fs");
    fs.writeFileSync("ready", "started");
    const timer = setInterval(() => {
      if (!fs.existsSync("release")) return;
      clearInterval(timer);
      fs.writeFileSync("finished", "survived");
    }, 20);
    setTimeout(() => process.exit(1), 15000).unref();
  `;
  const launcher = `
    const fs = require("node:fs");
    process.stdin.once("end", () => fs.writeFileSync("eof", "graceful"));
    process.stdin.resume();
    require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(helper)}],
      { stdio: "ignore", windowsHide: true, detached: true }).unref();
  `;
  const transport = new ManagedStdio({ command: process.execPath, args: ["-e", launcher], cwd: root });
  t.after(async () => {
    await transport.close();
    await writeFile(file("release"), "stop");
    await marker("finished").catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  await transport.start();
  assert.equal(await marker("ready"), "started");
  const closed = transport.close();
  assert.equal(transport.close(), closed);
  await closed;
  assert.equal(await marker("eof"), "graceful");
  await writeFile(file("release"), "stop");
  assert.equal(await marker("finished"), "survived");
});

test("tool change bursts serialize and block readers until the latest verification", async () => {
  const inventory = new ToolInventory();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const fetch = async () => {
    const number = ++calls;
    await gate;
    return [{ name: String(number), inputSchema: { type: "object" as const } }];
  };
  const first = inventory.refresh(fetch);
  await Promise.resolve();
  inventory.invalidate();
  inventory.invalidate();
  const second = inventory.refresh(fetch);
  let dispatched = false;
  const reader = inventory.ready().then(() => { dispatched = true; });
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(dispatched, false);
  release();
  await Promise.all([first, second, reader]);
  assert.equal(calls, 2);
  assert.equal(inventory.tools[0]?.name, "2");
  inventory.invalidate();
  await assert.rejects(inventory.refresh(async () => { throw new Error("changed"); }), /changed/);
  await assert.rejects(inventory.ready(), /not been verified/);
});

test("environment templates require both a safe destination and an approved value", async (t) => {
  const fields = (key: string): Partial<McpCapabilityEntry> => ({
    configurable: ["format"], configValues: { format: ["text"] },
    transport: { type: "stdio", command: process.execPath, args: [fixture],
      env: { [key]: "${config:format}", CAPABILITY_HUB_FIXTURE_MODE: "runtime" } },
    toolPolicy: { environment: "allow" },
  });
  const denied = await setup(t, fields("UNREVIEWED_DESTINATION"));
  await assert.rejects(denied.hub.configure(name, { format: "text" }), /cannot use configuration interpolation/);
  await assert.rejects(denied.hub.enable(name), /cannot use configuration interpolation/);
  const allowed = await setup(t, fields("APP_MODE"));
  await allowed.hub.configure(name, { format: "text" });
  assert.match(text(await allowed.hub.call(name, "environment", {}, signal)), /APP_MODE/);
});
