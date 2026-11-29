"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { copyState, digest } = require("./sync-store.cjs");
function memory(data, version = 0) {
  let current = { data: structuredClone(data), version };
  return {
    read: async () => structuredClone(current),
    commit: async (expected, next) => {
      if (current.version !== expected) return { committed: false, version: current.version };
      current = { data: structuredClone(next), version: current.version + 1 };
      return { committed: true, version: current.version };
    },
  };
}
test("backup leaves the source writable and locks the verified standby", async () => {
  const source = memory({ posts: { p1: { content: "first" } } }, 4);
  const target = memory({});
  const result = await copyState({ source, target, from: "neon", to: "supabase", expectedTargetVersion: 0, mode: "backup" });
  assert.equal(result.verified, true);
  assert.equal((await source.read()).version, 4);
  const replica = (await target.read()).data;
  assert.equal(replica.system.writeLocked, true);
  assert.equal(replica.posts.p1.content, "first");
  assert.equal(replica.system.replica.sourceRevision, 4);
});
test("cutover keeps old writer locked and enables only the verified target", async () => {
  const source = memory({ users: { u1: { role: "user" } } }, 8);
  const target = memory({});
  await copyState({ source, target, from: "neon", to: "supabase", expectedTargetVersion: 0, mode: "cutover" });
  assert.equal((await source.read()).data.system.writeLocked, true);
  assert.equal((await target.read()).data.system.writeLocked, false);
  assert.deepEqual((await target.read()).data.users, { u1: { role: "user" } });
});
test("stale target revision is rejected before freezing or overwriting", async () => {
  const source = memory({ posts: {} }, 3);
  const target = memory({ posts: { newer: {} } }, 2);
  await assert.rejects(copyState({ source, target, from: "neon", to: "supabase", expectedTargetVersion: 1, mode: "cutover" }), /Target revision changed/);
  assert.equal((await source.read()).version, 3);
  assert.equal((await target.read()).version, 2);
});
test("hashes survive PostgreSQL JSONB key ordering", () => {
  assert.equal(digest({ b: { z: 1, a: 2 }, a: [3, 4] }), digest({ a: [3, 4], b: { a: 2, z: 1 } }));
});
test("failed target verification never unlocks it or the old source", async () => {
  const source = memory({ posts: {} });
  const target = memory({});
  const originalRead = target.read;
  let reads = 0;
  target.read = async () => { const value = await originalRead(); if (++reads > 1) value.data.tampered = true; return value; };
  await assert.rejects(copyState({ source, target, from: "neon", to: "supabase", expectedTargetVersion: 0, mode: "cutover" }), /verification failed/);
  assert.equal((await source.read()).data.system.writeLocked, true);
  assert.equal((await originalRead()).data.system.writeLocked, true);
});
