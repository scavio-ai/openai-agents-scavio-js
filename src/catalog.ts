/**
 * Every Scavio endpoint for the OpenAI Agents SDK, from the tool list bundled with the
 * `scavio` package (`client.tools`).
 *
 *   const agent = new Agent({ name: "Research", tools: await buildScavioAgentTools() });
 *   const agent = new Agent({ name: "Retail", tools: await buildScavioPlatformTools(["costco", "walmart"]) });
 *
 * Searching and reading a tool's details are free; calling a tool bills that endpoint's credits.
 */
import { tool as agentTool } from "@openai/agents";
import { Scavio } from "scavio";

export interface CatalogToolsOptions {
  /** Scavio API key. Falls back to the SCAVIO_API_KEY env var. */
  apiKey?: string;
  /** An existing Scavio client to use instead. */
  client?: Scavio;
}

type Schema = { type?: unknown; properties?: Record<string, unknown>; required?: string[]; [k: string]: unknown };

function scavioClient(options: CatalogToolsOptions): Scavio {
  return options.client ?? new Scavio(options.apiKey ? { apiKey: options.apiKey } : {});
}

/** A non-strict tool needs `required` and `additionalProperties: true` at the top level. */
function parameters(schema: Schema) {
  return {
    ...schema,
    type: "object" as const,
    properties: (schema.properties ?? {}) as Record<string, never>,
    required: schema.required ?? [],
    additionalProperties: true as const,
  };
}

function args(input: unknown): Record<string, unknown> {
  if (typeof input === "string") {
    try {
      const parsed = JSON.parse(input) as unknown;
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return input && typeof input === "object" ? (input as Record<string, unknown>) : {};
}

/** Catalog name to tool name: prefixed so it cannot clash, hyphens made underscores. */
export function scavioToolName(name: string): string {
  return `scavio_${name.replaceAll("-", "_")}`;
}

/**
 * search_tools, get_tool_details and call_tool: three tools that give an agent every Scavio
 * endpoint. The agent describes the data it needs, reads the inputs of the tool it picked and
 * calls it. Errors come back as `{ error }` for the model to read; an input the API refuses
 * returns the tool's schema and is not charged.
 */
export async function buildScavioAgentTools(options: CatalogToolsOptions = {}) {
  const client = scavioClient(options);
  const specs = (await client.tools.agentTools("json_schema")) as { name: string; description: string; parameters: Schema }[];
  return specs.map((spec) =>
    agentTool({
      name: spec.name,
      description: spec.description,
      parameters: parameters(spec.parameters),
      strict: false,
      execute: async (input: unknown) => client.tools.runAgentTool(spec.name, args(input)),
    }),
  );
}

/**
 * Every endpoint of the named platforms as its own tool, e.g. `["costco", "walmart"]`. Tool
 * names are `scavio_<platform>_<endpoint>` (`scavio_costco_gas`); descriptions state the credit
 * cost and the parameters are the endpoint's own JSON Schema. Keep the list short: each tool's
 * definition is sent to the model on every turn.
 */
export async function buildScavioPlatformTools(platforms: string | readonly string[], options: CatalogToolsOptions = {}) {
  const client = scavioClient(options);
  const defs = (await client.tools.definitions({ platforms, format: "json_schema" })) as {
    name: string;
    description: string;
    parameters: Schema;
  }[];
  return defs.map((d) =>
    agentTool({
      name: scavioToolName(d.name),
      description: d.description,
      parameters: parameters(d.parameters),
      strict: false,
      execute: async (input: unknown) => {
        try {
          return await client.tools.call(d.name, args(input));
        } catch (err) {
          return { error: err instanceof Error ? err.message : String(err) };
        }
      },
    }),
  );
}
