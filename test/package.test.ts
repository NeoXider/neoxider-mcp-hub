import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("package allowlist excludes runtime state and compiled tests", async () => {
  const compiledRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const packageRoot = path.resolve(compiledRoot, "..");
  const manifest = JSON.parse(await readFile(path.join(packageRoot, "package.json"), "utf8")) as {
    files?: string[];
    version?: string;
  };
  const readme = await readFile(path.join(packageRoot, "README.md"), "utf8");

  assert.deepEqual(manifest.files, [
    "dist/src",
    "docs/*.md",
    "docs/catalog.schema.json",
    "data/catalog.json",
    "data/skills",
    "examples",
    "cordis.patch.yml",
    "README.md",
    "CHANGELOG.md",
    "SECURITY.md",
    "LICENSE",
  ]);
  const bundle = `https://github.com/NeoXider/neoxider-mcp-hub/releases/download/v${manifest.version}/neoxider-mcp-hub-${manifest.version}.tgz`;
  assert.ok(readme.includes(bundle), "Use the release bundle matching package.json");
  for (const match of readme.matchAll(/https:\/\/github\.com\/NeoXider\/neoxider-mcp-hub\/releases\/download\/[^\s"')]+\.tgz/g)) {
    assert.equal(match[0], bundle, "Outdated release URL");
  }
  assert.doesNotMatch(readme, /@neoxider\/mcp-hub(?:["'\s]|$)/, "Do not launch a floating npm package");
  assert.match(readme, new RegExp(`badge/version-${manifest.version?.replaceAll(".", "\\.")}-`));
  assert.match(
    await readFile(path.join(packageRoot, "CHANGELOG.md"), "utf8"),
    new RegExp(`^## \\[${manifest.version?.replaceAll(".", "\\.")}\\]`, "m"),
    "the changelog has a section for the current version, which the release workflow publishes",
  );
});
