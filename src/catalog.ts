import { randomUUID } from "node:crypto";
import { readFile, readdir, realpath, rename } from "node:fs/promises";
import { readOptional, withStateLock, writeJsonAtomic } from "./state-lock.js";
import {
  defaultTrustDirectory, digest, resolveCommand, snapshotOf, toolsDigest, TrustStore, verifySnapshot,
} from "./trust.js";
import path from "node:path";
import {
  catalogDocumentSchema,
  capabilityEntrySchema,
  persistedConfigSchema,
  proposalDocumentSchema,
} from "./schema.js";
import type {
  CapabilityEntry,
  CatalogDocument,
  JsonValue,
  McpCapabilityEntry,
  PersistedConfig,
  ProposalDocument,
  SkillCapabilityEntry,
} from "./types.js";

const EMPTY_CONFIG: PersistedConfig = { version: 1, capabilities: {} };
const MAX_PENDING_PROPOSALS = 50;

async function readJson(filePath: string): Promise<unknown> {
  return JSON.parse(await readFile(filePath, "utf8"));
}

async function readJsonIfExists(filePath: string): Promise<unknown | undefined> {
  const raw = await readOptional(filePath);
  return raw === undefined ? undefined : JSON.parse(raw);
}

function assertUnique(entries: readonly CapabilityEntry[]): void {
  const names = new Set<string>();
  for (const entry of entries) {
    if (names.has(entry.name)) throw new Error(`Duplicate capability name: ${entry.name}`);
    names.add(entry.name);
  }
}

function isWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
  );
}

export class CatalogRepository {
  readonly catalogPath: string;
  readonly stateDir: string;
  readonly catalogDir: string;
  readonly packageDir: string;

  #entries = new Map<string, CapabilityEntry>();
  #configs: PersistedConfig = structuredClone(EMPTY_CONFIG);
  #clientId: string | undefined;

  readonly #store: TrustStore;
  readonly trustIssues = new Map<string, string>();

  get clientId(): string | undefined { return this.#clientId; }

  constructor(catalogPath: string, stateDir: string, clientId?: string, trustDir = defaultTrustDirectory()) {
    this.#clientId = clientId;
    this.catalogPath = path.resolve(catalogPath);
    this.stateDir = path.resolve(stateDir);
    this.catalogDir = path.dirname(this.catalogPath);
    this.packageDir =
      path.basename(this.catalogDir).toLocaleLowerCase() === "data"
        ? path.resolve(this.catalogDir, "..")
        : this.catalogDir;
    this.#store = new TrustStore(this, trustDir);
  }

  async documents(): Promise<CapabilityEntry[]> {
    const base = catalogDocumentSchema.parse(await readJson(this.catalogPath)) as CatalogDocument;
    const approvedRaw = await readJsonIfExists(path.join(this.stateDir, "approved.json"));
    const approved = approvedRaw !== undefined
      ? (catalogDocumentSchema.parse(approvedRaw) as CatalogDocument)
      : ({ version: 1, entries: [] } satisfies CatalogDocument);
    const combined = [...base.entries, ...approved.entries];
    assertUnique(combined);
    return combined;
  }

  private async readConfig(): Promise<PersistedConfig> {
    const raw = await readJsonIfExists(path.join(this.stateDir, "config.json"));
    return raw === undefined ? structuredClone(EMPTY_CONFIG) : persistedConfigSchema.parse(raw) as PersistedConfig;
  }

  async load(): Promise<void> {
    try {
      const entries = await this.documents();
      const configs = await this.readConfig();
      const issues = new Map<string, string>();
      for (const entry of entries) {
        try {
          if (!entry.trusted) throw new Error("Marked untrusted");
          await verifySnapshot(this, entry, await this.#store.approved(entry));
        } catch (error) {
          issues.set(entry.name, error instanceof Error ? error.message : "Trust check failed");
          entry.trusted = false;
        }
      }
      this.trustIssues.clear();
      for (const [name, reason] of issues) this.trustIssues.set(name, reason);
      this.#entries = new Map(entries.map(entry => [entry.name, entry]));
      this.#configs = configs;
      const ids = entries.flatMap(entry => [...entry.clients ?? [], ...entry.excludeClients ?? []]);
      if (this.#clientId && ids.length && !ids.includes(this.#clientId)) {
        console.error("Client id %s is absent from the catalog visibility filters", JSON.stringify(this.#clientId));
      }
    } catch (error) {
      this.#entries.clear();
      this.trustIssues.clear();
      this.#configs = structuredClone(EMPTY_CONFIG);
      throw error;
    }
  }

  async trust(name: string, tools?: unknown[], expected?: string): Promise<void> {
    await withStateLock(this.stateDir, async () => {
      const entry = (await this.documents()).find(item => item.name === name);
      if (!entry) throw new Error("Unknown capability: " + name);
      const snapshot = await snapshotOf(this, entry, tools);
      if (expected && digest(snapshot) !== expected) throw new Error("Changed during review");
      await this.#store.sign(name, snapshot);
    });
  }

  async revoke(name: string): Promise<void> {
    await withStateLock(this.stateDir, async () => {
      if (!(await this.documents()).some(entry => entry.name === name)) throw new Error("Unknown capability: " + name);
      await this.#store.sign(name, null);
    });
  }

  async verifyTrust(entry: CapabilityEntry, bytes?: Buffer): Promise<void> {
    if (!entry.trusted || !this.get(entry.name)?.trusted) throw new Error("Untrusted capability: " + entry.name);
    const current = (await this.documents()).find(item => item.name === entry.name);
    if (!current || digest(current) !== digest(entry)) throw new Error("Catalog changed since load: " + entry.name);
    await verifySnapshot(this, entry, await this.#store.approved(entry), bytes);
  }

  async verifySkillContent(entry: SkillCapabilityEntry, bytes: Buffer): Promise<void> {
    await this.verifyTrust(entry, bytes);
  }

  async verifyTools(entry: McpCapabilityEntry, tools: unknown[]): Promise<void> {
    await this.verifyTrust(entry);
    const snapshot = await this.#store.approved(entry);
    if (snapshot.tools && toolsDigest(tools) !== snapshot.tools) {
      throw new Error("Tool list differs from approved snapshot: " + entry.name);
    }
  }

  async resolveCommand(entry: McpCapabilityEntry): Promise<string> {
    await this.verifyTrust(entry);
    return resolveCommand(this, entry);
  }

  all(): CapabilityEntry[] {
    return [...this.#entries.values()].filter((entry) => this.visibleTo(entry));
  }

  get(name: string): CapabilityEntry | undefined {
    const entry = this.#entries.get(name);
    return entry !== undefined && this.visibleTo(entry) ? entry : undefined;
  }

  // `clients` limits an entry to the client ids named in it; `excludeClients` hides it
  // from the ids named there and wins over `clients`. The operator declares each process's
  // id at startup (--client on the server, clientId on the plugin); a process without an
  // id sees only unrestricted entries, so what a host learns at session
  // start from description and instructions matches what that host can enable or call.
  private visibleTo(entry: CapabilityEntry): boolean {
    const id = this.#clientId;
    if (!id) return entry.clients === undefined && entry.excludeClients === undefined;
    return !entry.excludeClients?.includes(id) && (!entry.clients || entry.clients.includes(id));
  }

  search(query = "", kind?: "mcp" | "skill"): CapabilityEntry[] {
    const terms = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return this.all()
      .filter((entry) => kind === undefined || entry.kind === kind)
      .filter((entry) => {
        const text = [entry.name, entry.description, ...(entry.tags ?? [])].join(" ").toLocaleLowerCase();
        return terms.every((term) => text.includes(term));
      })
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  configFor(name: string): Record<string, JsonValue> {
    return structuredClone(this.#configs.capabilities[name] ?? {});
  }

  async setConfig(name: string, config: Record<string, JsonValue>): Promise<void> {
    await withStateLock(this.stateDir, async () => {
      const configs = await this.readConfig();
      configs.capabilities[name] = structuredClone(config);
      await writeJsonAtomic(path.join(this.stateDir, "config.json"), configs);
      this.#configs = configs;
    });
  }

  resolveTemplate(value: string, config: Record<string, JsonValue>): string {
    return value.replace(/\$\{(catalogDir|packageDir|config:([A-Za-z0-9_.-]+))\}/g, (_match, token, key) => {
      if (token === "catalogDir") return this.catalogDir;
      if (token === "packageDir") return this.packageDir;
      const configured = config[key as string];
      if (typeof configured !== "string" && typeof configured !== "number" && typeof configured !== "boolean") {
        throw new Error(`Configuration key "${String(key)}" is required and must be scalar`);
      }
      return String(configured);
    });
  }

  // The executable itself must never come from model-supplied configuration, even if
  // an operator allowlisted the key: directory tokens are fine, ${config:...} is not.
  resolveExecutableTemplate(value: string): string {
    if (/\$\{config:/.test(value)) {
      throw new Error("A transport command cannot interpolate ${config:...}; put configurable values in args");
    }
    return this.resolveTemplate(value, {});
  }

  async resolveTrustedSkillPath(entry: SkillCapabilityEntry): Promise<string> {
    await this.verifyTrust(entry);
    return this.resolveSkillLocation(entry);
  }

  async resolveSkillLocation(entry: SkillCapabilityEntry): Promise<string> {
    if (!entry.trusted) throw new Error(`Skill "${entry.name}" is untrusted and cannot be loaded`);
    const candidate = await realpath(this.resolveTemplate(entry.skill.path, {}));
    const configuredRoots = entry.skill.allowedRoots ?? [];
    const roots = await Promise.all(
      [this.catalogDir, this.packageDir, ...configuredRoots].map(async (root) => {
        return await realpath(this.resolveTemplate(root, {}));
      }),
    );
    if (!roots.some((root) => isWithin(root, candidate))) {
      throw new Error(
        `Skill "${entry.name}" resolves outside its trusted roots; approve an explicit skill.allowedRoots entry first`,
      );
    }
    return candidate;
  }

  async saveProposal(entryInput: CapabilityEntry): Promise<ProposalDocument> {
    const parsed = capabilityEntrySchema.parse({ ...entryInput, trusted: false }) as CapabilityEntry;
    return withStateLock(this.stateDir, () => this.enqueue(parsed));
  }

  private async enqueue(parsed: CapabilityEntry): Promise<ProposalDocument> {
    // Without a quota a looping model fills the disk: an entry may be 200 KB and nothing
    // stopped it re-proposing the same name, which measured 163 MiB in two seconds.
    const existing = await this.proposals();
    if (existing.length >= MAX_PENDING_PROPOSALS) {
      throw new Error(`The approval queue already holds ${existing.length} proposals; a human must review them before more are accepted`);
    }
    if (existing.some((proposal) => proposal.entry.name === parsed.name)) {
      throw new Error(`A proposal for "${parsed.name}" is already awaiting review`);
    }
    const proposal: ProposalDocument = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      entry: parsed,
    };
    await writeJsonAtomic(path.join(this.stateDir, "pending", `${proposal.id}.json`), proposal);
    return proposal;
  }

  async proposals(): Promise<ProposalDocument[]> {
    const directory = path.join(this.stateDir, "pending");
    let names: string[];
    try {
      names = await readdir(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const proposals = await Promise.all(
      names
        .filter((name) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.json$/i.test(name))
        .map(async (name) => {
          return proposalDocumentSchema.parse(await readJson(path.join(directory, name))) as ProposalDocument;
        }),
    );
    return proposals.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  async proposal(proposalId: string): Promise<ProposalDocument> {
    // The id becomes a filename, so it is constrained to the UUID shape that
    // saveProposal generates instead of being trusted as an operator-typed string.
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(proposalId)) {
      throw new Error(`"${proposalId}" is not a valid proposal id`);
    }
    const pendingPath = path.join(this.stateDir, "pending", `${proposalId}.json`);
    const proposal = proposalDocumentSchema.parse(await readJson(pendingPath)) as ProposalDocument;
    if (proposal.id !== proposalId) throw new Error("Proposal ID does not match its filename");
    return proposal;
  }

  async reject(id: string): Promise<void> {
    await withStateLock(this.stateDir, async () => {
      await this.proposal(id);
      const file = path.join(this.stateDir, "pending", id);
      await rename(file + ".json", file + ".rejected.json");
    });
  }

  async approve(proposalId: string, tools?: unknown[], expected?: string): Promise<ProposalDocument> {
    return withStateLock(this.stateDir, async () => {
      const pendingPath = path.join(this.stateDir, "pending", proposalId + ".json");
      const proposal = await this.proposal(proposalId);
      const entry = capabilityEntrySchema.parse({ ...proposal.entry, trusted: true }) as CapabilityEntry;
      const approvedPath = path.join(this.stateDir, "approved.json");
      const raw = await readJsonIfExists(approvedPath);
      const current = raw === undefined ? [] : catalogDocumentSchema.parse(raw).entries;
      const combined = await this.documents();
      if (combined.some(candidate => candidate.name === entry.name)) {
        throw new Error('Capability "' + entry.name + '" conflicts with the base or approved catalog');
      }
      // Validate the post-approval size before any persistent write.
      catalogDocumentSchema.parse({ version: 1, entries: [...combined, entry] });
      const snapshot = await snapshotOf(this, entry, tools);
      if (expected && digest(snapshot) !== expected) throw new Error("Changed during review");
      // A failure before signing leaves a disabled entry, never implicit trust.
      await writeJsonAtomic(approvedPath, { version: 1, entries: [...current, entry] });
      await this.#store.sign(entry.name, snapshot);
      await rename(pendingPath, path.join(this.stateDir, "pending", proposalId + ".approved.json"));
      return { ...proposal, entry };
    });
  }
}
