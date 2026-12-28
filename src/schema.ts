import { z } from "zod";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

const nameSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80);
const stringList = z.array(z.string().min(1).max(500)).max(100).optional();

const envName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/);
const timeout = z.number().int().positive().max(2_147_483_647).optional();
const capabilityBaseSchema = z.strictObject({
  kind: z.enum(["mcp", "skill"]),
  name: nameSchema,
  description: z.string().min(1).max(2_000),
  tags: stringList,
  trusted: z.boolean(),
  source: z.string().max(2_000).optional(),
  permissions: stringList,
  declaredPermissions: stringList,
  clients: z.array(nameSchema).max(20).optional(),
  excludeClients: z.array(nameSchema).max(20).optional(),
});

const stdioTransportSchema = z.strictObject({
  type: z.literal("stdio"),
  command: z.string().min(1).max(2_000),
  args: z.array(z.string().max(4_000)).max(200).optional(),
  cwd: z.string().max(2_000).optional(),
  requiredEnv: z.array(envName).max(100).optional(),
  env: z.record(envName, z.string().max(8_000)).optional(),
});

const httpTransportSchema = z.strictObject({
  type: z.literal("streamable-http"),
  // z.url() accepts any scheme, so a catalog entry could name file:// or point plain http
  // at an internal host. Encrypted transport is required, except on loopback where there
  // is no network to intercept and local development would otherwise need certificates.
  url: z
    .url()
    .refine((value) => {
      try {
        const url = new URL(value);
        if (url.protocol === "https:") return true;
        return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
      } catch {
        return false;
      }
    }, "A streamable-http transport must use https, or http on loopback"),
  headersFromEnv: z
    .record(
      z.string(),
      z.strictObject({
        env: envName,
        prefix: z.string().max(200).optional(),
      }),
    )
    .optional(),
});

export const mcpCapabilitySchema = capabilityBaseSchema.extend({
  kind: z.literal("mcp"),
  transport: z.union([stdioTransportSchema, httpTransportSchema]),
  configurable: stringList,
  configValues: z.record(z.string().min(1).max(500), z.array(z.string().max(8_000)).min(1).max(100)).optional(),
  toolPolicy: z.record(z.string().min(1).max(500), z.enum(["allow", "ask", "deny"])).optional(),
  timeoutMs: timeout,
  idleTimeoutMs: timeout,
});

export const skillCapabilitySchema = capabilityBaseSchema.extend({
  kind: z.literal("skill"),
  skill: z.strictObject({
    type: z.literal("file"),
    path: z.string().min(1).max(2_000),
    allowedRoots: stringList,
  }),
});

export const capabilityEntrySchema = z.discriminatedUnion("kind", [
  mcpCapabilitySchema,
  skillCapabilitySchema,
]);

export const proposalDocumentSchema = z.strictObject({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  entry: capabilityEntrySchema,
});

export const catalogDocumentSchema = z.strictObject({
  version: z.literal(1),
  entries: z.array(capabilityEntrySchema).max(10_000),
});

export const persistedConfigSchema = z.strictObject({
  version: z.literal(1),
  capabilities: z.record(z.string(), z.record(z.string(), z.json())),
});

// The tool schema is read by every client the hub serves, so it keeps to the subset all
// of them accept: type, properties, required, enum, a boolean additionalProperties and
// descriptions. DeepSeek Harness checks tools against that subset and degrades the rest
// (its run_code signatures turned the whole hub input into `unknown`), and constrained
// decoders compile it most reliably. Length limits are therefore refinements: they hold
// on input exactly as `.max()` did, but project no `maxLength` into the schema.
function boundedString(max: number) {
  return z.string().refine((value) => value.length <= max, { message: `At most ${max} characters` });
}

export const readInputSchema = z.strictObject({
  action: z.enum(["search", "inspect", "status", "tools", "skill.load", "proposals", "page"]),
  query: boundedString(500).optional().describe("Filter search or tools."),
  kind: z.enum(["mcp", "skill"]).optional(),
  name: boundedString(80).optional().describe("Exact capability name."),
  includeSchema: z.boolean().optional().describe("Include child tool schemas."),
  cursor: boundedString(80).optional().describe("For page, copy the previous result cursor."),
});

export const actionInputSchema = z.strictObject({
  action: z.enum([
    "configure", "enable", "disable", "call", "propose", "catalog.reload",
    "resources", "resource.read", "prompts", "prompt.get",
  ]),
  name: boundedString(80).optional().describe("Exact capability name."),
  cursor: boundedString(8_000).optional().describe("Child nextCursor for resources or prompts."),
  tool: boundedString(4_000).optional().describe("Child tool name, resource URI or prompt name."),
  payloadJson: boundedString(200_000).optional().describe(
    "JSON object for configure or enable settings, a proposal entry, or an alternative to arguments.",
  ),
  arguments: z.looseObject({}).meta({ additionalProperties: true }).optional()
    .describe("Arguments for call or prompt.get. Omit payloadJson when using this field."),
});

export function isReadAction(action: unknown): boolean {
  return readInputSchema.shape.action.safeParse(action).success;
}
