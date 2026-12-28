import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { actionInputSchema, catalogDocumentSchema, readInputSchema } from "../src/schema.js";
import { decodeWireInput } from "../src/wire.js";

test("decodeWireInput accepts structured arguments for call", () => {
  assert.deepEqual(
    decodeWireInput({ action: "call", name: "x", tool: "y", arguments: { url: "https://example.com", n: 2 } }),
    { action: "call", name: "x", tool: "y", arguments: { url: "https://example.com", n: 2 } },
  );
});

test("decodeWireInput keeps the payloadJson path for call", () => {
  assert.deepEqual(
    decodeWireInput({ action: "call", name: "x", tool: "y", payloadJson: '{"a":1}' }),
    { action: "call", name: "x", tool: "y", arguments: { a: 1 } },
  );
});

test("decodeWireInput rejects arguments combined with payloadJson", () => {
  assert.throws(
    () => decodeWireInput({ action: "call", name: "x", tool: "y", arguments: { a: 1 }, payloadJson: '{"a":1}' }),
    /either as "arguments" or as "payloadJson", not both/,
  );
});

test("decodeWireInput rejects structured arguments on other actions", () => {
  assert.throws(
    () => decodeWireInput({ action: "search", arguments: { a: 1 } }),
    /takes no arguments; it is for action "call"/,
  );
});

test("decodeWireInput rejects non-object structured arguments", () => {
  assert.throws(
    () => decodeWireInput({ action: "call", name: "x", tool: "y", arguments: [1] as unknown as Record<string, unknown> }),
    /arguments must contain a JSON object/,
  );
});

test("decodeWireInput rejects non-JSON values in structured arguments", () => {
  for (const bad of [undefined, () => undefined, Symbol("s"), Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => decodeWireInput({ action: "call", name: "x", tool: "y", arguments: { a: bad as unknown } }),
      /must contain JSON-serializable values/,
    );
  }
});

test("decodeWireInput leaves other payload actions untouched", () => {
  assert.deepEqual(decodeWireInput({ action: "configure", name: "x", payloadJson: '{"k":"v"}' }), {
    action: "configure",
    name: "x",
    config: { k: "v" },
  });
});

test("read and action schemas stay disjoint and accept resource and prompt pagination", () => {
  for (const action of actionInputSchema.shape.action.options) {
    assert.equal(readInputSchema.safeParse({ action }).success, false);
  }
  for (const action of ["resources", "prompts"] as const) {
    const input = { action, name: "demo", cursor: "child-page-2" };
    assert.deepEqual(actionInputSchema.parse(input), input);
    assert.deepEqual(decodeWireInput(input), input);
  }
  assert.deepEqual(decodeWireInput({ action: "prompt.get", tool: "test", payloadJson: '{"arg":"hi"}' }),
    { action: "prompt.get", tool: "test", arguments: { arg: "hi" } });
  assert.equal(actionInputSchema.safeParse({ action: "call", argumants: {} }).success, false);
});

test("strict catalog rejects typos and invalid policy or config fields and matches the published schema", async () => {
  const valid = { kind: "mcp", name: "demo", trusted: false, description: "Test", transport: { type: "stdio", command: "node" } };
  const catalog = (item: unknown) => ({ version: 1, entries: [item] });
  assert.ok(catalogDocumentSchema.safeParse(catalog({ ...valid, permissions: ["legacy"] })).success);
  for (const patch of [
    { excludeClient: ["test"] }, { toolPolicy: { echo: "approved" } }, { configValues: { mode: [true] } },
    { timeoutMs: 0 }, { idleTimeoutMs: 2 ** 31 }, { transport: { ...valid.transport, requiredEnvs: ["A"] } },
  ]) assert.equal(catalogDocumentSchema.safeParse(catalog({ ...valid, ...patch })).success, false);
  const schema = await readFile(new URL("../../docs/catalog.schema.json", import.meta.url), "utf8");
  assert.deepEqual(JSON.parse(schema), z.toJSONSchema(catalogDocumentSchema, { io: "input" }));
});
