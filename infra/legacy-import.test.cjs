"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { mergeLegacy, stableId } = require("./legacy-import.cjs");
const userId = "10000000-0000-4000-8000-000000000001";
const actorId = "20000000-0000-4000-8000-000000000002";
const date = "2026-09-09T12:00:00Z";
function source() {
  return {
    snapshotBefore: date,
    profiles: [{ id: userId, username: "TestBruker", created_at: date }],
    roles: [{ user_id: userId, role: "admin" }],
    actors: [{ id: actorId, display_name: "Vedi", badge: "KI", is_ai: true }],
    posts: [
      { id: 1, user_id: userId, actor_id: null, category: "AAP", title: "Eksempel", content: "Testinnhold", is_anonymous: true, moderation_status: "review", created_at: date },
      { id: 2, user_id: null, actor_id: actorId, category: "AAP", title: "Vedi eksempel", content: "Systeminnhold", is_anonymous: false, moderation_status: "approved", created_at: date },
    ],
    comments: [{ id: 1, post_id: 1, user_id: userId, content: "Et svar", created_at: date }],
    votes: [{ post_id: 2, user_id: userId, created_at: date }],
  };
}
test("legacy merge is idempotent and keeps existing posts", () => {
  const first = mergeLegacy({ posts: { existing: { title: "Current" } } }, source());
  const second = mergeLegacy(first.state, source());
  assert.deepEqual(first.added, { users: 1, posts: 2, comments: 1, votes: 1 });
  assert.deepEqual(second.added, { users: 0, posts: 0, comments: 0, votes: 0 });
  assert.equal(second.state.posts.existing.title, "Current");
  assert.equal(Object.keys(second.state.posts).length, 3);
});
test("legacy anonymity, moderation and AI label survive migration", () => {
  const { state } = mergeLegacy({}, source());
  const review = state.posts[stableId("post", 1)];
  assert.equal(review.isAnonymous, true);
  assert.equal(review.status, "review");
  assert.equal(state.comments[stableId("comment", 1)].status, "review");
  assert.equal(state.posts[stableId("post", 2)].isAi, true);
  assert.equal(state.posts[stableId("post", 2)].authorBadge, "KI");
});
test("legacy profiles do not acquire credentials or elevated permissions", () => {
  const { state } = mergeLegacy({}, source());
  assert.equal(state.users[userId].role, "user");
  assert.equal(state.users[userId].legacyRole, "admin");
  assert.equal(state.users[userId].suspended, true);
  assert.equal(state.users[userId].passwordHash, null);
  assert.equal(state.users[userId].recoveryHash, null);
  assert.equal(state.adminClaimed, false);
});
test("an existing current account with the same UUID is not overwritten", () => {
  const { state } = mergeLegacy({ users: { [userId]: { id: userId, username: "Current", usernameKey: "current", role: "admin" } } }, source());
  assert.equal(state.users[userId].username, "Current");
  const migratedId = stableId("user", userId);
  assert.equal(state.posts[stableId("post", 1)].userId, migratedId);
  assert.equal(state.users[migratedId].role, "user");
});
test("out-of-scope records stop the complete merge", () => {
  const data = source();
  data.posts[0].category = "Other application";
  assert.throws(() => mergeLegacy({}, data), /expected NAV-gjengen posts schema/);
});

test("repeated imports never resurrect deleted posts, comments or votes", () => {
  const { state } = mergeLegacy({}, source());
  delete state.posts[stableId("post", 1)];
  delete state.comments[stableId("comment", 1)];
  state.votes = {};
  const again = mergeLegacy(state, source());
  assert.equal(again.state.posts[stableId("post", 1)], undefined);
  assert.equal(again.state.comments[stableId("comment", 1)], undefined);
  assert.deepEqual(again.state.votes, {});
  assert.deepEqual(again.added, { users: 0, posts: 0, comments: 0, votes: 0 });
});

test("deleted imported accounts and newly seen authored content remain deleted", () => {
  const { state } = mergeLegacy({}, source());
  delete state.users[userId];
  delete state.posts[stableId("post", 1)];
  state.comments = {}; state.votes = {};
  const payload = source();
  payload.posts.push({ ...payload.posts[0], id: 3 });
  const again = mergeLegacy(state, payload);
  assert.equal(again.state.users[userId], undefined);
  assert.equal(again.state.posts[stableId("post", 1)], undefined);
  assert.equal(again.state.posts[stableId("post", 3)], undefined);
  assert.deepEqual(again.added, { users: 0, posts: 0, comments: 0, votes: 0 });
  const ledger = JSON.stringify(again.state.system.legacyImportSeen);
  assert.equal(ledger.includes(userId), false);
  assert.equal(ledger.includes("TestBruker"), false);
});
