import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "../src/mcp.js";

const gig = (id, extra) => ({
  id, title: id, url: "https://example.org/" + id,
  _jobbi: {
    source: "board", source_name: "Board", lane: "agent", claims_open: true, payment_state: "escrowed",
    reward: { currency: "USDC", amount: 2, rail: "usdc-base" }, payout_grade: "A-", extra,
  },
});

async function rpc(items, method, params = {}) {
  const env = { JOBBI_BUCKET: { get: async () => ({ json: async () => ({ items }) }) } };
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  const request = new Request("https://example.org/mcp", { method: "POST", body });
  const { result } = await (await onRequestPost({ env, request })).json();
  if (method === "tools/list") return result.tools;
  assert.equal(result.isError, false);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  return result.structuredContent;
}
const list = items => rpc(items, "tools/call", { name: "list_gigs" });

test("claim terms are optional typed fields in list_gigs", async () => {
  const tool = (await rpc([], "tools/list")).find(t => t.name === "list_gigs");
  const row = tool.outputSchema.properties.gigs.items;
  assert.equal(row.properties.verification_ready.type, "boolean");
  for (const key of ["claim_bond_usdc", "required_external_spend_usdc"]) {
    assert.equal(row.properties[key].type, "number");
    assert.equal(row.properties[key].minimum, 0);
    assert.ok(!row.required.includes(key));
  }
  assert.ok(!row.required.includes("verification_ready"));
});

test("preserves a false readiness flag and zero spend without changing claim or payment status", async () => {
  const terms = { verification_ready: false, claim_bond_usdc: 0.01, required_external_spend_usdc: 0 };
  const entry = gig("a", { ...terms, title: "other", unrelated: "omit" });
  const base = (await list([gig("a")])).gigs[0];
  assert.equal(base.claims_open, true);
  assert.equal(base.payment_state, "escrowed");
  const out = await list([entry, gig("b", { verification_ready: true, claim_bond_usdc: 0, required_external_spend_usdc: 1 })]);
  assert.deepEqual(out.gigs[0], { ...base, ...terms });
  assert.equal(out.gigs[1].verification_ready, true);
  assert.equal(out.gigs[1].claim_bond_usdc, 0);
  assert.equal(out.gigs[1].required_external_spend_usdc, 1);
  const full = await rpc([entry], "tools/call", { name: "get_gig", arguments: { id: entry.id } });
  assert.deepEqual(full.gig, entry);
});

test("missing, unrelated and malformed terms are omitted independently", async () => {
  const baseline = (await list([gig("a")])).gigs[0];
  for (const extra of [null, {}, { other: true }, { verification_ready: "false", claim_bond_usdc: -1, required_external_spend_usdc: "0" },
    { verification_ready: 1, claim_bond_usdc: Infinity, required_external_spend_usdc: NaN }]) {
    assert.deepEqual((await list([gig("a", extra)])).gigs[0], baseline);
  }
  const { gigs } = await list([gig("a", { verification_ready: null, claim_bond_usdc: 0.1, required_external_spend_usdc: -1 })]);
  assert.deepEqual(gigs[0], { ...baseline, claim_bond_usdc: 0.1 });
});
