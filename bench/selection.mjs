// Selection-only lab. None of the commands, URLs or tool calls in a snapshot
// or model response are executable here. Even "enable" only updates a Set.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { encode } from "gpt-tokenizer/encoding/o200k_base";
import { z } from "zod";
import { ACTION_DESCRIPTION, BASE_DESCRIPTION, describeHub } from "../dist/src/description.js";
import { actionInputSchema, readInputSchema } from "../dist/src/schema.js";
import { decodeWireInput } from "../dist/src/wire.js";
import { matchTools } from "../dist/src/manager.js";
import { TASKS } from "./tasks.mjs";

const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
const definitions = { ...read("snapshots/full-tools.json").servers, ...read("snapshots/distractor-tools.json").servers };
const fn = (name, description, parameters) => ({ type: "function", function: { name, description, parameters } });
const native = tool => fn(tool.name, tool.description, tool.inputSchema);
const parameters = schema => z.toJSONSchema(schema, { target: "draft-7", io: "input" });
const SYSTEM = "If a tool fits the request, call it. If no tool is needed, answer directly. Issue one call per turn.";
const searchTool = fn("tool_search", "Search by intent and load matching tool definitions before calling one.", {
  type: "object", properties: { query: { type: "string" } }, required: ["query"],
});

export function condition(mode, scale = "small") {
  const catalog = mode === "hubVagueCatalog" ? "catalog.json" :
    scale === "large" ? "catalog-large.json" : "catalog-described.json";
  const entries = read(catalog).entries.map(({ name, description, tags }) => ({
    name, description, tags, kind: "mcp", trusted: true,
  }));
  const owners = new Map();
  const library = entries.flatMap(entry => definitions[entry.name].tools.map(tool => {
    if (owners.has(tool.name)) throw new Error("Ambiguous tool name " + tool.name);
    owners.set(tool.name, entry.name);
    return tool;
  }));
  for (const task of TASKS) if (task.expect && !owners.has(task.expect)) throw new Error("Missing " + task.expect);
  const description = mode === "hubNoList" ? BASE_DESCRIPTION : describeHub({ all: () => entries });
  const tools = mode === "classic" ? library.map(native) : mode === "toolSearch" ? [searchTool] : [
    fn("capability_hub_read", description, parameters(readInputSchema)),
    fn("capability_hub", ACTION_DESCRIPTION, parameters(actionInputSchema)),
  ];
  return { mode, scale, entries, owners, library, tools };
}

function discover(input, ctx, enabled) {
  const { action, name, query = "" } = input;
  const entry = ctx.entries.find(item => item.name === name);
  if (action === "search") {
    const terms = query.toLowerCase().split(/\s+/);
    return ctx.entries.filter(row => (!input.kind || row.kind === input.kind) &&
      terms.every(term => [row.name, row.description, ...row.tags ?? []].join(" ").toLowerCase().includes(term)));
  }
  if (action === "status") return { enabled: [...enabled] };
  if (!entry) return { error: "Unknown server" };
  if (action === "inspect") return entry;
  if (action === "enable" && !input.config) {
    enabled.add(name);
    return { enabled: name, tools: definitions[name].tools.length };
  }
  if (action === "tools") {
    if (!enabled.has(name)) return { error: "Enable the server before listing tools" };
    const tools = definitions[name].tools;
    const { matched } = matchTools(tools, query);
    const shown = matched.length || tools.length > 10 ? matched : tools;
    return { server: name, tools: shown.slice(0, 60).map(({ name, description, inputSchema }) =>
      ({ name, description, policy: "ask", ...(input.includeSchema && { inputSchema }) })) };
  }
  throw new Error("Unsupported discovery action");
}

export async function select(task, ctx, chat, retrieve) {
  const messages = [{ role: "system", content: SYSTEM }, { role: "user", content: task.prompt }];
  const enabled = new Set();
  const tools = [...ctx.tools];
  const trace = [];
  let promptTokens = 0, completionTokens = 0;
  for (let turn = 1; turn <= 8; turn++) {
    const reply = await chat(messages, tools);
    promptTokens += reply.usage?.prompt_tokens ?? 0;
    completionTokens += reply.usage?.completion_tokens ?? 0;
    const finish = (picked, correct, reason) => ({
      id: task.id, expect: task.expect, picked, correct, reason, turns: turn, promptTokens, completionTokens, trace,
    });
    const calls = reply.message?.tool_calls ?? [];
    if (!calls.length) {
      const answered = typeof reply.message?.content === "string" && reply.message.content.trim().length > 0;
      return finish(null, answered && turn === 1 && task.expect === null, answered ? "answer" : "empty");
    }
    const call = calls[0];
    const fn = call?.function;
    if (calls.length !== 1 || !tools.some(t => t.function.name === fn?.name)) {
      return finish(null, false, "multiple or unknown calls");
    }
    let input;
    try {
      input = typeof fn.arguments === "string" ? JSON.parse(fn.arguments) : fn.arguments;
      if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error();
    } catch { return finish(null, false, "invalid arguments"); }
    trace.push(fn.name);
    let response;
    if (fn.name === "tool_search") {
      if (typeof input.query !== "string" || !input.query.trim()) return finish(null, false, "invalid search");
      const hits = await retrieve(input.query);
      for (const hit of hits) if (!tools.some(t => t.function.name === hit.name)) tools.push(native(hit));
      response = hits.map(t => t.name);
    } else if (fn.name === "capability_hub" || fn.name === "capability_hub_read") {
      try {
        const schema = fn.name === "capability_hub_read" ? readInputSchema : actionInputSchema;
        const decoded = decodeWireInput(schema.parse(input));
        trace[trace.length - 1] += "." + decoded.action;
        if (decoded.action === "call") {
          const picked = decoded.tool;
          return finish(picked, !!picked && picked === task.expect && ctx.owners.get(picked) === decoded.name, "selection");
        }
        response = discover(decoded, ctx, enabled);
      } catch { return finish(null, false, "invalid or unsupported hub operation"); }
    } else {
      return finish(fn.name, fn.name === task.expect, "selection");
    }
    messages.push({ role: "assistant", content: null, tool_calls: [call] });
    messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(response) });
    if (turn === 8) return finish(null, false, "exhausted");
  }
}

export function wilson(wins, n) {
  if (!Number.isInteger(n) || !Number.isInteger(wins) || n < 1 || wins < 0 || wins > n) throw new RangeError("Invalid sample");
  const z = 1.959963984540054, p = wins / n, d = 1 + z * z / n;
  const center = (p + z * z / (2 * n)) / d;
  const margin = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return { wins, n, rate: p, low: Math.max(0, center - margin), high: Math.min(1, center + margin) };
}

const score = rows => wilson(rows.filter(row => row.correct).length, rows.length);
export function summarize(rows) {
  return {
    selection: score(rows), toolTasks: score(rows.filter(row => row.expect)),
    noToolTasks: score(rows.filter(row => row.expect === null)),
    meanTurns: rows.reduce((sum, row) => sum + row.turns, 0) / rows.length,
    endToEnd: null,
  };
}

export function settings(env) {
  const models = (env.BENCH_MODELS ?? "").split(",").map(value => value.trim()).filter(Boolean);
  const repeats = Number(env.BENCH_REPEATS ?? "3");
  const base = new URL(env.LMSTUDIO_URL ?? "http://127.0.0.1:1234/v1/");
  if (base.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(base.hostname) ||
      base.username || base.password || base.search || base.hash) throw new Error("A local loopback LM Studio URL is required");
  if (models.length < 2 || models.length > 3 || new Set(models).size !== models.length ||
      !Number.isSafeInteger(repeats) || repeats < 2) throw new Error("Set BENCH_MODELS to 2–3 distinct local model IDs and BENCH_REPEATS >= 2");
  return { models, repeats, endpoint: base.href.replace(/\/$/, ""), embedding: env.BENCH_EMBED_MODEL };
}

async function request(config, route, payload) {
  const response = await fetch(config.endpoint + "/" + route, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(180_000),
    headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error("LM Studio returned HTTP " + response.status);
  return response.json();
}

export async function run(label, conditions, searchFactory) {
  const cases = conditions.map(([mode, scale]) => condition(mode, scale));
  if (!process.argv.includes("--run")) {
    console.log("Offline validation only. Supply --run with explicit local models to measure selection.");
    console.table(cases.map(ctx => ({ mode: ctx.mode, scale: ctx.scale, tasks: TASKS.length, tools: ctx.library.length })));
    return;
  }
  const config = settings(process.env);
  if (searchFactory && !config.embedding) throw new Error("Set BENCH_EMBED_MODEL to a local embedding model ID");
  const dir = new URL("../artifacts/selection/", import.meta.url);
  mkdirSync(dir, { recursive: true });
  const fingerprint = createHash("sha256").update(JSON.stringify([TASKS, config, cases, conditions]))
    .update(readFileSync(fileURLToPath(import.meta.url))).update(readFileSync(process.argv[1])).digest("hex");
  const file = new URL(label + "-" + fingerprint + ".json", dir);
  const report = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {
    fingerprint, config, tasks: TASKS.length, measurement: "selection", endToEnd: null, results: {},
  };
  if (report.fingerprint !== fingerprint) throw new Error("Checkpoint mismatch");
  const retrievers = new Map();
  for (const model of config.models) {
    for (let repeat = 1; repeat <= config.repeats; repeat++) {
      for (const ctx of cases) {
        const key = JSON.stringify([model, repeat, ctx.mode, ctx.scale]);
        if (Object.hasOwn(report.results, key)) continue;
        if (ctx.mode === "toolSearch" && !retrievers.has(ctx.scale)) {
          retrievers.set(ctx.scale, await searchFactory(ctx.library, input =>
            request(config, "embeddings", { model: config.embedding, input })));
        }
        const chat = async (messages, tools) => {
          const body = await request(config, "chat/completions", {
            model, messages, tools, tool_choice: "auto", temperature: 0, max_tokens: 512,
          });
          if (!body.choices?.[0]?.message) throw new Error("LM Studio response lacks a message");
          return { message: body.choices[0].message, usage: body.usage };
        };
        const rows = [];
        for (const task of TASKS) rows.push(await select(task, ctx, chat, retrievers.get(ctx.scale)));
        report.results[key] = { model, repeat, mode: ctx.mode, scale: ctx.scale,
          residentTokens: encode(JSON.stringify(ctx.tools)).length, ...summarize(rows), rows };
        const temp = new URL(file.href + "." + process.pid + ".tmp");
        writeFileSync(temp, JSON.stringify(report, null, 2) + "\n");
        renameSync(temp, file);
        console.log(key, report.results[key].selection);
      }
    }
  }
  console.log(fileURLToPath(file));
}
