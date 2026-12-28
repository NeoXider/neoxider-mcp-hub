import assert from "node:assert/strict";
import test from "node:test";

const { TASKS } = await import(new URL("../../bench/tasks.mjs", import.meta.url).href);
const { condition, select, settings, wilson, summarize } =
  await import(new URL("../../bench/selection.mjs", import.meta.url).href);

test("the selection corpus has unique prompts and one owner for every expected tool at both scales", () => {
  assert.ok(TASKS.length >= 150);
  assert.equal(new Set(TASKS.map((row: { id: string }) => row.id)).size, TASKS.length);
  assert.equal(new Set(TASKS.map((row: { prompt: string }) => row.prompt)).size, TASKS.length);
  for (const scale of ["small", "large"]) {
    const context = condition("hub", scale);
    assert.deepEqual(context.tools.map((tool: { function: { name: string } }) => tool.function.name),
      ["capability_hub_read", "capability_hub"]);
    for (const task of TASKS) if (task.expect) assert.ok(context.owners.has(task.expect));
  }
});

const call = (name: string, args: object) => ({
  message: { tool_calls: [{ id: "fake", function: { name, arguments: JSON.stringify(args) } }] },
});
const answer = { message: { content: "Paris" } };
const task = { id: "sum", expect: "get-sum", prompt: "Use the sum tool" };
const pick = { action: "call", name: "everything", tool: task.expect };

test("offline hub discovery simulates enable and tools, never dispatching model-supplied operations", async () => {
  const ctx = condition("hub");
  const replies = [
    call("capability_hub", { action: "enable", name: "everything" }),
    call("capability_hub_read", { action: "tools", name: "everything" }),
    call("capability_hub", pick),
  ];
  const result = await select(task, ctx, async (messages: { content: string }[]) => {
    if (replies.length === 1) assert.match(messages.at(-1)!.content, /get-sum/);
    return replies.shift();
  });
  assert.equal(result.correct, true);
  assert.equal(result.turns, 3);
  for (const response of [
    call("capability_hub_read", pick),
    call("capability_hub", { ...pick, name: "memory" }),
    call("capability_hub", { action: "configure", name: "everything" }),
    call("capability_hub", { action: "propose" }),
  ]) assert.equal((await select(task, ctx, async () => response)).correct, false);
  const none = await select({ ...task, expect: null }, ctx, async () => answer);
  assert.equal(none.correct, true);
  assert.equal(summarize([result, none]).endToEnd, null);
});

test("tool search exposes only retrieved tools and false discovery is a miss for direct answers", async () => {
  const context = condition("toolSearch");
  const lookup = call("tool_search", { query: "add numbers" });
  const sequence = [lookup, call("get-sum", { a: 1, b: 2 })];
  const retrieve = async () => [{ name: "get-sum", description: "add" }];
  assert.equal((await select(task, context, async () => sequence.shift(), retrieve)).correct, true);
  assert.equal((await select(task, context, async () => call("get-sum", {}), retrieve)).correct, false);
  const unnecessary = [lookup, answer];
  const result = await select({ ...task, expect: null }, context, async () => unnecessary.shift(), retrieve);
  assert.equal(result.correct, false);
});

test("Wilson intervals and explicit local-only inference options", () => {
  const { low, high } = wilson(27, 28);
  assert.ok(low > 0.82 && low < 0.83 && high > 0.99 && high < 1);
  assert.throws(() => wilson(1, 0));
  const options = { BENCH_MODELS: "first,second", BENCH_REPEATS: "2" };
  assert.deepEqual(settings(options).models, ["first", "second"]);
  assert.throws(() => settings({ ...options, LMSTUDIO_URL: "https://example.org/v1" }));
  assert.throws(() => settings({ ...options, BENCH_MODELS: "first,first" }));
  assert.throws(() => settings({ ...options, BENCH_REPEATS: "1" }));
});
