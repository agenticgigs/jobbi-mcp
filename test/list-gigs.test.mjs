import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "../src/mcp.js";

const gig = (id, posted, seen, lane = "agent") => ({
  id, title: id, url: "https://example.org/" + id, date_published: posted,
  _jobbi: { source: "board", source_name: "Board", lane, first_seen: seen, reward: { currency: "USD", amount: 10 }, payout_grade: "C" },
});

async function list(items, args) {
  const env = { JOBBI_BUCKET: { get: async () => ({ json: async () => ({ items }) }) } };
  const body = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_gigs", arguments: args } };
  const request = new Request("https://example.org/mcp", { method: "POST", body: JSON.stringify(body) });
  const { result } = await (await onRequestPost({ env, request })).json();
  if (!result.isError) assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  return result;
}

test("order_by is opt-in and applies after filters, before the limit", async () => {
  const items = [
    gig("original", "2025-01-01T00:00:00Z", "2025-01-04T00:00:00Z"),
    gig("other", "2025-01-08T00:00:00Z", "2025-01-09T00:00:00Z", "human"),
    gig("latest", "2025-01-05T00:00:00Z", "2025-01-06T00:00:00Z"),
    gig("just-indexed", "2025-01-02T00:00:00Z", "2025-01-07T00:00:00Z"),
  ];
  const original = structuredClone(items);
  const plain = await list(items, { limit: 1 });
  assert.deepEqual(plain, await list(items, { order_by: "feed", limit: 1 }));
  assert.equal(plain.structuredContent.gigs[0].id, "original");
  assert.equal(Object.hasOwn(plain.structuredContent.gigs[0], "first_seen"), false);
  const posted = (await list(items, { order_by: "posted", limit: 1 })).structuredContent;
  assert.equal(posted.gigs[0].id, "latest");
  assert.equal(posted.total_matching, 3);
  assert.equal(posted.returned, 1);
  const indexed = (await list(items, { order_by: "first_seen", limit: 1 })).structuredContent;
  assert.equal(indexed.gigs[0].id, "just-indexed");
  assert.equal(indexed.gigs[0].first_seen, items[3]._jobbi.first_seen);
  await list(items, { order_by: "posted", lane: "all" });
  assert.deepEqual(items, original);
});

test("equal instants keep feed order and unknown timestamps come last", async () => {
  const items = [
    gig("unknown", undefined, null),
    gig("one", "2025-01-01T00:00:00Z", null),
    gig("invalid", "not-a-date", null),
    gig("two", "2025-01-01T01:00:00+01:00", null),
    gig("newer", "2025-01-01T00:10:00Z", null),
  ];
  const { gigs } = (await list(items, { order_by: "posted" })).structuredContent;
  assert.deepEqual(gigs.map((g) => g.id), ["newer", "one", "two", "unknown", "invalid"]);
  const empty = await list(items, { order_by: "first_seen", lane: "human" });
  assert.deepEqual(empty.structuredContent.gigs, []);
});

test("an unknown order returns a tool error", async () => {
  assert.equal((await list([], { order_by: "other" })).isError, true);
});
