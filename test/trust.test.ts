import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { promisify } from "node:util";
import { CatalogRepository } from "../src/catalog.js";
import type { CapabilityEntry, McpCapabilityEntry } from "../src/types.js";

const remote: McpCapabilityEntry = {
  kind: "mcp", name: "remote", description: "Test", trusted: true,
  transport: { type: "streamable-http", url: "https://example.test/mcp",
    headersFromEnv: { Authorization: { env: "TEST_TOKEN", prefix: "Bearer " } } },
};

async function fixture(entries: CapabilityEntry[] = []) {
  const root = await mkdtemp(path.join(os.tmpdir(), "hub-trust-"));
  const catalog = path.join(root, "workspace", "catalog.json");
  const state = path.join(root, "state");
  const trust = path.join(root, "trust");
  await mkdir(path.dirname(catalog));
  await writeFile(catalog, JSON.stringify({ version: 1, entries }));
  const repo = new CatalogRepository(catalog, state, undefined, trust);
  const admin = (...args: string[]) => promisify(execFile)(process.execPath, [
    fileURLToPath(new URL("../src/admin.js", import.meta.url)), "--catalog", catalog, "--state", state, ...args,
  ], { env: { ...process.env, NEOXIDER_HUB_TRUST_DIR: trust, TEST_TOKEN: "private-test-value" } });
  return { root, repo, catalog, state, trust, admin };
}

test("a trusted flag alone grants nothing, approval is scoped and revocation is immediate", async () => {
  const { repo, catalog, state, trust } = await fixture([remote]);
  await repo.load();
  assert.equal(repo.get(remote.name)?.trusted, false);
  await repo.trust(remote.name, [{ name: "a" }, { name: "b" }]);
  await repo.load();
  await repo.verifyTools(remote, [{ name: "b" }, { name: "a" }]);
  await assert.rejects(repo.verifyTools(remote, [{ name: "a" }]), /snapshot/);
  const other = new CatalogRepository(catalog, state + "-other", undefined, trust);
  await other.load();
  assert.equal(other.get(remote.name)?.trusted, false);
  await repo.revoke(remote.name);
  await assert.rejects(repo.verifyTrust(remote), /revoked/);
  await repo.load();
  assert.equal(repo.get(remote.name)?.trusted, false);
});

test("edits to approved.json and to signed records disable the entry", async () => {
  const { repo, state, trust } = await fixture();
  const proposal = await repo.saveProposal(remote);
  await repo.approve(proposal.id);
  await repo.load();
  await repo.verifyTrust(remote);
  const file = path.join(state, "approved.json");
  const original = await readFile(file, "utf8");
  await writeFile(file, original.replace("example.test", "other.test"));
  await assert.rejects(repo.verifyTrust(remote), /Catalog changed/);
  await repo.load();
  assert.equal(repo.get(remote.name)?.trusted, false);
  await writeFile(file, original);
  const dir = path.join(trust, (await readdir(trust))[0]!);
  const signed = path.join(dir, (await readdir(dir)).find(name => name.endsWith(".json"))!);
  const record = JSON.parse(await readFile(signed, "utf8"));
  record.mac = "0".repeat(64);
  await writeFile(signed, JSON.stringify(record));
  await repo.load();
  assert.match(repo.trustIssues.get(remote.name)!, /signature/);
});

test("all skill files and the bytes returned to the model must still match", async () => {
  const { repo } = await fixture();
  const dir = repo.catalogDir;
  const file = path.join(dir, "SKILL.md");
  for (const folder of ["scripts", "references"]) await mkdir(path.join(dir, folder));
  await writeFile(file, "original");
  const entry = { kind: "skill", name: "skill", description: "Test", trusted: true,
    skill: { path: file, type: "file" } } as const;
  await writeFile(repo.catalogPath, JSON.stringify({ version: 1, entries: [entry] }));
  for (const part of ["scripts/run.js", "references/data.md", "SKILL.md"]) {
    await repo.trust(entry.name);
    await repo.load();
    await repo.verifyTrust(entry);
    await assert.rejects(repo.verifySkillContent(entry, Buffer.from("wrong")), /contents changed/);
    await writeFile(path.join(dir, part), "modified");
    await assert.rejects(repo.verifyTrust(entry), /changed/);
  }
});

test("stdio executable and script are pinned, the packaged demo remains usable", async () => {
  const { repo, state, trust } = await fixture();
  const command = path.join(repo.catalogDir, "local");
  const script = path.join(repo.catalogDir, "app.js");
  const server = { ...remote, transport: { type: "stdio" as const, command, args: [script] } };
  await writeFile(repo.catalogPath, JSON.stringify({ version: 1, entries: [server] }));
  await writeFile(command, "binary");
  await writeFile(script, "script");
  for (const file of [command, script]) {
    await repo.trust(server.name);
    await repo.load();
    await repo.verifyTrust(server);
    await writeFile(file, "changed");
    await assert.rejects(repo.verifyTrust(server), /changed/);
  }
  const packaged = new CatalogRepository(fileURLToPath(new URL("../../data/catalog.json", import.meta.url)), state, undefined, trust);
  await packaged.load();
  assert.equal(packaged.get("demo-echo")?.trusted, true);
  assert.equal(packaged.get("ml-experiment-review")?.trusted, true);
});

test("two writers merge configuration and serialize duplicate proposals", async () => {
  const { repo, catalog, state, trust } = await fixture();
  const other = new CatalogRepository(catalog, state, undefined, trust);
  await Promise.all([repo.setConfig("one", { n: 1 }), other.setConfig("two", { n: 2 })]);
  await repo.load();
  assert.deepEqual(repo.configFor("one"), { n: 1 });
  assert.deepEqual(repo.configFor("two"), { n: 2 });
  const result = await Promise.allSettled([repo.saveProposal(remote), other.saveProposal(remote)]);
  assert.equal(result.filter(r => r.status === "fulfilled").length, 1);
  assert.equal((await repo.proposals()).length, 1);
});

test("admin review names secret sources and destinations, import never grants trust", async () => {
  const { repo, root, admin } = await fixture();
  const proposal = await repo.saveProposal(remote);
  let expected = "";
  await assert.rejects(admin("approve", proposal.id), (error: Error & { stdout: string }) => {
    assert.match(error.stdout, /TEST_TOKEN/);
    assert.match(error.stdout, /https:\/\/example.test\/mcp/);
    assert.doesNotMatch(error.stdout, /private-test-value/);
    assert.match(error.message, /--yes/);
    expected = error.stdout.match(/"digest": "([a-f0-9]{64})"/)![1]!;
    return true;
  });
  await assert.rejects(admin("approve", proposal.id, "--yes", "--expect", "wrong"), /Digest changed/);
  await assert.rejects(admin("approve", proposal.id, "--yes"), /--expect/);
  await admin("approve", proposal.id, "--yes", "--expect", expected);
  await admin("doctor");
  const file = path.join(root, "import.json");
  await writeFile(file, JSON.stringify({ mcpServers: { imported: { command: "node", args: ["./main.js"] } } }));
  await admin("import", file, "--yes");
  const [pending] = await repo.proposals();
  assert.equal(pending?.entry.trusted, false);
  await admin("reject", pending!.id, "--yes");
  assert.deepEqual(await repo.proposals(), []);
  await admin("revoke", remote.name, "--yes");
  await repo.load();
  assert.equal(repo.get(remote.name)?.trusted, false);
});

test("an indirect trust directory inside the workspace cannot receive keys", async () => {
  const { root, repo, catalog, state } = await fixture([remote]);
  const alias = path.join(root, "alias");
  await symlink(repo.catalogDir, alias, process.platform === "win32" ? "junction" : "dir");
  const linked = new CatalogRepository(catalog, state, undefined, alias);
  await assert.rejects(linked.trust(remote.name), /private|separate/);
  const nested = new CatalogRepository(catalog, state, undefined, path.join(alias, "keys"));
  await assert.rejects(nested.trust(remote.name), /separate/);
  assert.deepEqual(await readdir(path.join(alias, "keys")), []);
});

test("approval at capacity preserves the original state and pending proposal", async () => {
  const { repo, catalog, state } = await fixture();
  const entries = Array.from({ length: 10_000 }, (_, i) => ({ ...remote, name: "remote-" + i }));
  const original = JSON.stringify({ version: 1, entries });
  await mkdir(state);
  const approved = path.join(state, "approved.json");
  await writeFile(approved, original);
  const pending = await repo.saveProposal(remote);
  await assert.rejects(repo.approve(pending.id), /10000/);
  assert.equal(await readFile(approved, "utf8"), original);
  assert.equal((await repo.proposals())[0]?.id, pending.id);
  assert.equal(JSON.parse(await readFile(catalog, "utf8")).entries.length, 0);
});
test("two independent hub processes preserve both configs and cannot exceed 50 pending proposals", async () => {
  const { repo, catalog, state, trust } = await fixture();
  const seed = await repo.saveProposal(remote);
  await Promise.all(Array.from({ length: 48 }, async (_, index) => {
    const id = crypto.randomUUID();
    await writeFile(path.join(state, "pending", id + ".json"),
      JSON.stringify({ ...seed, id, entry: { ...seed.entry, name: "seed-" + index } }));
  }));
  const run = (name: string) => promisify(execFile)(process.execPath, [
    "--input-type=module", "-e", `
      const [, url, catalog, state, trust, name, entry] = process.argv;
      const { CatalogRepository } = await import(url);
      const repository = new CatalogRepository(catalog, state, undefined, trust);
      await repository.setConfig(name, { name });
      try {
        await repository.saveProposal({ ...JSON.parse(entry), name });
        process.stdout.write("accepted");
      } catch (error) {
        if (!error.message.includes("already holds 50")) throw error;
        process.stdout.write("full");
      }
    `, new URL("../src/catalog.js", import.meta.url).href, catalog, state, trust, name, JSON.stringify(remote),
  ], { windowsHide: true });
  const results = await Promise.all([run("one"), run("two")]);
  assert.deepEqual(results.map(r => r.stdout).sort(), ["accepted", "full"]);
  await repo.load();
  assert.deepEqual(repo.configFor("one"), { name: "one" });
  assert.deepEqual(repo.configFor("two"), { name: "two" });
  assert.equal((await repo.proposals()).length, 50);
});
