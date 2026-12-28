import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CatalogRepository } from "../dist/src/catalog.js";
import { isReadAction } from "../dist/src/schema.js";

const packageDir = fileURLToPath(new URL("../", import.meta.url));
const cliDir = path.join(packageDir, "node_modules", "@playwright", "mcp");
const expectedVersion = "0.0.79";
export const outerTool = action => isReadAction(action) ? "capability_hub_read" : "capability_hub";

// Accept display metadata only. Never approve a command, policy, environment,
// path or skill body from a checked-out catalog or a caller-provided fixture.
export function fixtureEntries() {
  const template = JSON.parse(readFileSync(new URL("./catalog.json", import.meta.url), "utf8"));
  return template.entries.map(({ name, tags, description }) => ({ kind: "mcp", name, tags, description }));
}

export async function withBenchCatalog(entries, run) {
  const manifest = JSON.parse(readFileSync(path.join(cliDir, "package.json"), "utf8"));
  if (manifest.name !== "@playwright/mcp" || manifest.version !== expectedVersion) {
    throw new Error("Install the pinned @playwright/mcp devDependency first");
  }
  const root = await mkdtemp(path.join(os.tmpdir(), "hub-bench-"));
  const catalogDir = path.join(root, "catalog");
  const catalogPath = path.join(catalogDir, "catalog.json");
  const stateDir = path.join(root, "state");
  const trustDir = path.join(root, "trust");
  try {
    await mkdir(catalogDir);
    await writeFile(path.join(catalogDir, "sample.md"), "Deterministic benchmark skill.\n");
    const safe = entries.map(({ kind, name, description, tags }) => {
      const row = { kind, name, description, tags, trusted: true };
      if (kind === "skill") return { ...row, skill: { type: "file", path: "${catalogDir}/sample.md" } };
      if (name !== "playwright") return { ...row, transport: { type: "stdio", command: "node", args: ["--version"] } };
      return { ...row, transport: { type: "stdio", command: "node", args: [path.join(cliDir, "cli.js"), "--headless", "--isolated"] },
        source: "devDependency:@playwright/mcp@" + expectedVersion,
        declaredPermissions: ["Starts a browser process", "Reads and interacts with any page you navigate to"],
        toolPolicy: { browser_navigate: "allow" } };
    });
    await writeFile(catalogPath, JSON.stringify({ version: 1, entries: safe }));
    const repo = new CatalogRepository(catalogPath, stateDir, undefined, trustDir);
    for (const entry of safe) await repo.trust(entry.name);
    return await run({ catalogPath, stateDir, trustDir });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
