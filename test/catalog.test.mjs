import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Scavio } from "scavio";

import { buildScavioAgentTools, buildScavioPlatformTools } from "../dist/index.js";

let calls;
const realFetch = globalThis.fetch;
beforeEach(() => {
  calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : undefined, method: init?.method });
    return new Response(JSON.stringify({ data: { ok: true } }), { status: 200, headers: { "content-type": "application/json" } });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const client = () => new Scavio({ apiKey: "sk_test" });
const run = (t, input) => t.invoke({}, JSON.stringify(input));

test("three agent tools reach every endpoint", async () => {
  const tools = await buildScavioAgentTools({ client: client() });
  assert.deepEqual(tools.map((t) => t.name), ["search_tools", "get_tool_details", "call_tool"]);
  assert.equal(tools[0].strict, false);
  assert.equal(tools[0].parameters.additionalProperties, true);
  const [search, details, call] = tools;
  const found = await run(search, { query: "etsy ceramic mug" });
  assert.equal((typeof found === "string" ? JSON.parse(found) : found).tools[0].name, "etsy_search");
  const d = await run(details, { name: "etsy_search" });
  assert.equal((typeof d === "string" ? JSON.parse(d) : d).path, "/api/v1/etsy/search");
  const refused = await run(call, { name: "etsy_search" });
  assert.match(JSON.stringify(refused), /needs query/);
  assert.equal(calls.length, 0);
  await run(call, { name: "etsy_search", arguments: { query: "mug" } });
  assert.equal(calls[0].url, "https://api.scavio.dev/api/v1/etsy/search");
  assert.deepEqual(calls[0].body, { query: "mug" });
});

test("platform tools: one per endpoint, prefixed, priced", async () => {
  const tools = await buildScavioPlatformTools(["costco", "Home Depot"], { client: client() });
  const names = tools.map((t) => t.name);
  assert.ok(names.includes("scavio_costco_gas"));
  assert.ok(names.includes("scavio_homedepot_clearance"));
  assert.ok(names.every((n) => n.startsWith("scavio_") && !n.includes("-")));
  const clearance = tools.find((t) => t.name === "scavio_homedepot_clearance");
  assert.match(clearance.description, /credit/);
  await run(clearance, { store_id: "1103" });
  assert.equal(calls.at(-1).url, "https://api.scavio.dev/api/v1/homedepot/clearance");
  assert.match(JSON.stringify(await run(clearance, {})), /needs store_id/);
});

test("unknown platform fails loudly", async () => {
  await assert.rejects(buildScavioPlatformTools("not-a-site", { client: client() }), /Unknown platform/);
});
