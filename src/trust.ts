import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CatalogRepository } from "./catalog.js";
import type { CapabilityEntry, McpCapabilityEntry } from "./types.js";
import { writeJsonAtomic } from "./state-lock.js";

const packagedCatalog = fileURLToPath(new URL("../../data/catalog.json", import.meta.url));
// Generated from the canonical parsed entries and LF-normalized bundled files.
// Never derive these values from the installation being checked at runtime.
const bundled = new Map([
  ["demo-echo", ["ca2d4c6d3113ea56b14dfb4c3704502f82ceecf7f1ad7e62066e4ea40bf0abcd", "93e941cc3e8ae63eefd94403359d561b13aa5b3db3a673120c4fa5aea2c5917e"]],
  ["ml-experiment-review", ["21d1dd9c56b43fb1263088fe64d0a68408f29786de41d8fc77be18e77413cf0e", "b14248fc31ab11ef31649999761675be44f23ae37de91ccba250b8eda1757ec5"]],
]);

function canonical(value: unknown): string {
  return JSON.stringify(value, (_, obj) => obj && typeof obj === "object" && !Array.isArray(obj)
    ? Object.fromEntries(Object.keys(obj).sort().map(key => [key, obj[key]])) : obj);
}

export function digest(value: unknown): string {
  return createHash("sha256").update(canonical(value)).digest("hex");
}

function sha(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function toolsDigest(tools: unknown[]): string {
  return digest(tools.map(digest).sort());
}

export function defaultTrustDirectory(): string {
  return process.env.NEOXIDER_HUB_TRUST_DIR ?? path.join(os.userInfo().homedir, ".neoxider-mcp-hub", "trust");
}

interface Snapshot {
  entry: string;
  files: Record<string, string>;
  tools?: string;
}

async function ensurePrivate(directory: string, create: boolean): Promise<void> {
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink() ||
      (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))) {
    throw new Error("Trust directory must be private, owned by this user and not a symlink");
  }
}

function inside(parent: string, file: string): boolean {
  const relative = path.relative(parent, file);
  return relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative));
}

export class TrustStore {
  readonly #scope: string;
  readonly #directory: string;
  constructor(private readonly repository: CatalogRepository, root: string) {
    this.#scope = digest(["v1", repository.catalogPath, repository.stateDir]);
    if (!path.isAbsolute(root)) throw new Error("Trust directory must be absolute");
    this.#directory = path.resolve(root, this.#scope);
    if ([repository.catalogDir, repository.stateDir].some(dir => inside(dir, this.#directory))) {
      throw new Error("Trust directory must be outside the catalog and state directories");
    }
  }

  private async checkLocation(create: boolean): Promise<void> {
    const root = path.dirname(this.#directory);
    await ensurePrivate(root, create);
    const canonical = await realpath(root);
    for (const dir of [this.repository.catalogDir, this.repository.stateDir]) {
      let actual: string;
      try {
        actual = await realpath(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT" && !create) continue;
        throw error;
      }
      if (inside(actual, canonical) || inside(canonical, actual)) {
        throw new Error("Trust directory must be separate from the catalog and state directories");
      }
    }
    await ensurePrivate(this.#directory, create);
    if (!inside(canonical, await realpath(this.#directory))) throw new Error("Unsafe approval path");
  }

  private async mac(name: string, snapshot: Snapshot | null, create: boolean): Promise<Buffer> {
    await this.checkLocation(create);
    const keyFile = path.join(this.#directory, "key");
    if (create) {
      try {
        await writeFile(keyFile, randomBytes(32), { flag: "wx", mode: 0o600 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    const info = await lstat(keyFile);
    if (!info.isFile() || info.size !== 32 ||
        (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0))) {
      throw new Error("Invalid permissions or format for the approval key");
    }
    return createHmac("sha256", await readFile(keyFile)).update(canonical([this.#scope, name, snapshot])).digest();
  }

  private record(name: string): string {
    return path.join(this.#directory, digest(name) + ".json");
  }

  async sign(name: string, snapshot: Snapshot | null): Promise<void> {
    const mac = (await this.mac(name, snapshot, true)).toString("hex");
    await writeJsonAtomic(this.record(name), { snapshot, mac });
  }

  async approved(entry: CapabilityEntry): Promise<Snapshot> {
    const file = this.record(entry.name);
    let raw: string | undefined;
    try {
      const info = await lstat(file);
      if (!info.isFile() || info.isSymbolicLink()) throw new Error("Unsafe approval record");
      await this.checkLocation(false);
      raw = await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (raw === undefined) {
      const expected = bundled.get(entry.name);
      if (this.repository.catalogPath !== packagedCatalog || expected?.[0] !== digest(entry)) {
        throw new Error("Missing approval. Review the entry and run admin trust");
      }
      const file = entry.kind === "skill"
        ? await this.repository.resolveSkillLocation(entry)
        : path.join(this.repository.packageDir, "dist", "src", "fixture-echo.js");
      const bytes = await readFile(file);
      if (sha(Buffer.from(bytes.toString("utf8").replace(/\r\n/g, "\n"))) !== expected[1]) {
        throw new Error("Bundled file changed");
      }
      return { entry: expected[0], files: { [file]: sha(bytes) } };
    }
    const { snapshot, mac } = JSON.parse(raw) as { snapshot: Snapshot | null; mac: string };
    if (typeof mac !== "string" || !/^[0-9a-f]{64}$/.test(mac) ||
        !timingSafeEqual(Buffer.from(mac, "hex"), await this.mac(entry.name, snapshot, false))) {
      throw new Error("Invalid approval signature");
    }
    if (!snapshot) throw new Error("Approval revoked");
    if (snapshot.entry !== digest(entry)) throw new Error("Entry changed since approval");
    return snapshot;
  }
}

async function fileDigest(file: string): Promise<string> {
  const info = await stat(file);
  if (!info.isFile()) throw new Error("Expected a regular file: " + file);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function supportingFiles(dir: string, files: Record<string, string>, depth = 0): Promise<void> {
  let info;
  try {
    info = await lstat(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" && depth === 0) return;
    throw error;
  }
  if (depth > 32 || !info.isDirectory() || info.isSymbolicLink()) throw new Error("Unsafe skill directory: " + dir);
  for (const child of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, child.name);
    if (child.isDirectory()) await supportingFiles(file, files, depth + 1);
    else if (child.isFile()) files[file] = await fileDigest(file);
    else throw new Error("Unsupported skill file or symlink: " + file);
  }
}

export async function resolveCommand(repository: CatalogRepository, entry: McpCapabilityEntry): Promise<string> {
  if (entry.transport.type !== "stdio") throw new Error("No executable for HTTP");
  const command = repository.resolveExecutableTemplate(entry.transport.command);
  if (command === "node") return process.execPath;
  if (!path.isAbsolute(command)) throw new Error("Use an absolute executable path or node");
  if (/^(?:npx|npm|pnpm|yarn|bunx|uvx)(?:\.(?:exe|cmd))?$/i.test(path.basename(command))) {
    throw new Error("Install a pinned version first and point to its local executable or script");
  }
  await realpath(command);
  return command;
}

export async function snapshotOf(repository: CatalogRepository, entry: CapabilityEntry, tools?: unknown[]): Promise<Snapshot> {
  if (!entry.trusted) throw new Error("Entry is marked untrusted");
  const files: Record<string, string> = {};
  if (entry.kind === "skill") {
    if (tools) throw new Error("Tool snapshots require an MCP server");
    const file = await repository.resolveSkillLocation(entry);
    files[file] = await fileDigest(file);
    for (const subdir of ["scripts", "references"]) await supportingFiles(path.join(path.dirname(file), subdir), files);
  } else if (entry.transport.type === "stdio") {
    const command = await resolveCommand(repository, entry);
    // The hub's own Node runtime is already part of the trusted host. External
    // executables, including alternate Node installations, get a separate pin.
    if (command !== process.execPath) files[command] = await fileDigest(command);
    const cwd = entry.transport.cwd ? repository.resolveExecutableTemplate(entry.transport.cwd) : process.cwd();
    if (!(await stat(cwd)).isDirectory()) throw new Error("Invalid working directory");
    const args = entry.transport.args ?? [];
    for (const [index, raw] of args.entries()) {
      if (raw.startsWith("-")) continue;
      const script = /\.(?:[cm]?[jt]s|pyw?|ps1|sh|rb|pl|jar|cmd|bat|exe)$/i.test(raw);
      const entryPoint = index === 0 && /^(?:node|python[\d.]*)(?:\.exe)?$/i.test(path.basename(command));
      if (!script && !entryPoint) continue;
      const file = path.resolve(cwd, repository.resolveExecutableTemplate(raw));
      files[file] = await fileDigest(file);
    }
  }
  return { entry: digest(entry), files, ...(tools && { tools: toolsDigest(tools) }) };
}

export async function verifySnapshot(repository: CatalogRepository, entry: CapabilityEntry, approved: Snapshot, bytes?: Buffer): Promise<void> {
  const actual = await snapshotOf(repository, entry);
  if (actual.entry !== approved.entry || digest(actual.files) !== digest(approved.files)) {
    throw new Error("Entry or pinned files changed since approval");
  }
  if (bytes && entry.kind === "skill" && approved.files[await repository.resolveSkillLocation(entry)] !== sha(bytes)) {
    throw new Error("Skill contents changed while reading");
  }
}
