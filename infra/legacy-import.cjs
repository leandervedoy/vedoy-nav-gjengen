#!/usr/bin/env node
"use strict";

const crypto = require("node:crypto");
const { initialState, createAdapter } = require("../server/store.js");
const { resolveRuntimeEnv } = require("../server/shield-config.js");
const SOURCE_REF = "niedmgyyougvgiiuwcvw";
const CATEGORIES = new Set(["AAP", "Uføretrygd", "Sykepenger", "Dagpenger", "Sosialhjelp", "Tilleggsstønader", "Bostøtte"]);
const MAX_ROWS = 15000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(message) { throw Object.assign(new Error(message), { userSafe: true }); }
function key(value) { return String(value || "").normalize("NFKC").toLowerCase(); }
function stableId(kind, oldId) {
  const bytes = crypto.createHash("sha256").update(`nav-gjengen:${SOURCE_REF}:${kind}:${oldId}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function legacyId(value) {
  const text = String(value);
  if (!/^\d+$/.test(text)) fail("Unexpected legacy ID; import stopped before writing.");
  return text;
}
function timestamp(value) {
  const time = new Date(value);
  if (!value || !Number.isFinite(time.getTime())) fail("A legacy record has an invalid timestamp; import stopped.");
  return time.toISOString();
}
function chunks(values, size = 75) { return Array.from({ length: Math.ceil(values.length / size) }, (_, i) => values.slice(i * size, (i + 1) * size)); }
function seenKey(kind, id) { return crypto.createHash("sha256").update(`${SOURCE_REF}:${kind}:${id}`).digest("hex"); }

/** Pure and idempotent. Never delete, replace, or reassign an existing record. */
function mergeLegacy(input, payload) {
  const state = initialState(structuredClone(input));
  // Minimal deletion markers prevent a later source export from resurrecting
  // content or accounts that somebody deleted in the live destination. The
  // ledger stores only source-scoped hashes and booleans, never extra authors.
  state.system ||= {};
  state.system.legacyImportSeen ||= {};
  const seen = state.system.legacyImportSeen[SOURCE_REF] ||= { users: {}, posts: {}, comments: {}, votes: {} };
  for (const kind of ["users", "posts", "comments", "votes"]) seen[kind] ||= {};
  const added = { users: 0, posts: 0, comments: 0, votes: 0 };
  const skipped = { users: 0, posts: 0, comments: 0, votes: 0 };
  const roles = new Map(payload.roles.map((row) => [row.user_id, row.role]));
  const actors = new Map(payload.actors.map((row) => [row.id, row]));
  const userMap = new Map();
  for (const profile of payload.profiles) {
    if (!UUID.test(profile.id) || typeof profile.username !== "string") fail("Unexpected legacy profile shape.");
    const originalId = profile.id.toLowerCase();
    const marker = seenKey("users", originalId);
    const previous = Object.values(state.users).find((user) => user.legacySource === SOURCE_REF && user.oauthSubject === originalId);
    if (previous) { userMap.set(originalId, previous.id); seen.users[marker] = true; skipped.users += 1; continue; }
    if (seen.users[marker]) { userMap.set(originalId, null); skipped.users += 1; continue; }
    const collision = state.users[originalId] && state.users[originalId].legacySource !== SOURCE_REF;
    const id = collision ? stableId("user", originalId) : originalId;
    userMap.set(originalId, id);
    if (state.users[id]) fail("A destination account identifier collides with the source; nothing was imported.");
    const originalUsername = profile.username.normalize("NFKC").slice(0, 30);
    let username = originalUsername;
    if (Object.values(state.users).some((user) => user.usernameKey === key(username))) username = `legacy_${id.replace(/-/g, "").slice(0, 12)}`;
    state.users[id] = {
      id, username, usernameKey: key(username), passwordHash: null, recoveryHash: null,
      role: "user", suspended: true, createdAt: timestamp(profile.created_at),
      legacySource: SOURCE_REF, oauthSubject: originalId, legacyOriginalUsername: originalUsername,
      legacyRole: roles.get(originalId) || null, legacyAccountNeedsLink: true,
    };
    seen.users[marker] = true;
    added.users += 1;
  }
  const author = (id) => {
    if (!id || !UUID.test(id)) fail("A legacy author ID is invalid.");
    const mapped = userMap.get(id.toLowerCase());
    if (!userMap.has(id.toLowerCase())) fail("A referenced legacy author profile is missing; import stopped.");
    return mapped;
  };
  const postMap = new Map();
  for (const row of payload.posts) {
    const oldId = legacyId(row.id);
    if (!CATEGORIES.has(row.category) || typeof row.title !== "string" || typeof row.content !== "string") fail("The source is not the expected NAV-gjengen posts schema.");
    const id = stableId("post", oldId);
    const marker = seenKey("posts", oldId);
    if (state.posts[id]) {
      if (state.posts[id].legacySource !== SOURCE_REF || String(state.posts[id].legacyId) !== oldId) fail("A destination post identifier collides with the source; nothing was imported.");
      postMap.set(oldId, id); seen.posts[marker] = true; skipped.posts += 1; continue;
    }
    if (seen.posts[marker]) { postMap.set(oldId, null); skipped.posts += 1; continue; }
    const actor = row.actor_id ? actors.get(row.actor_id) : null;
    if ((!row.user_id && !actor) || (row.user_id && actor)) fail("A legacy post has an ambiguous author.");
    const userId = row.user_id ? author(row.user_id) : null;
    if (row.user_id && userId === null) { seen.posts[marker] = true; postMap.set(oldId, null); skipped.posts += 1; continue; }
    const status = row.moderation_status === "approved" ? "approved" : row.moderation_status === "blocked" ? "blocked" : "review";
    state.posts[id] = {
      id, userId,
      ...(actor ? { systemAuthor: String(actor.display_name).slice(0, 40), isAi: Boolean(actor.is_ai), authorBadge: String(actor.badge || "").slice(0, 12) } : {}),
      category: row.category, title: row.title, content: row.content, isAnonymous: row.is_anonymous !== false,
      tags: [], status, moderationReason: status === "approved" ? null : "Overført med tidligere modereringsstatus.",
      createdAt: timestamp(row.created_at), updatedAt: timestamp(row.created_at),
      legacySource: SOURCE_REF, legacyId: oldId, legacyModerationSource: row.moderation_source || null,
    };
    postMap.set(oldId, id); seen.posts[marker] = true;
    added.posts += 1;
  }
  for (const row of payload.comments) {
    const oldPostId = legacyId(row.post_id);
    const postId = postMap.get(oldPostId);
    if (!postMap.has(oldPostId)) fail("A legacy comment points outside the imported forum scope.");
    const oldId = legacyId(row.id);
    const id = stableId("comment", oldId);
    const marker = seenKey("comments", oldId);
    const userId = author(row.user_id);
    if (postId === null || userId === null) { seen.comments[marker] = true; skipped.comments += 1; continue; }
    if (state.comments[id]) {
      if (state.comments[id].legacySource !== SOURCE_REF || String(state.comments[id].legacyId) !== oldId) fail("A destination reply identifier collides with the source; nothing was imported.");
      seen.comments[marker] = true; skipped.comments += 1; continue;
    }
    if (seen.comments[marker]) { skipped.comments += 1; continue; }
    if (typeof row.content !== "string") fail("A legacy comment has invalid content.");
    state.comments[id] = {
      id, postId, userId, parentId: null, content: row.content,
      isAnonymous: true, status: state.posts[postId].status === "approved" ? "approved" : "review",
      createdAt: timestamp(row.created_at), updatedAt: timestamp(row.created_at),
      legacySource: SOURCE_REF, legacyId: legacyId(row.id),
    };
    seen.comments[marker] = true;
    added.comments += 1;
  }
  for (const row of payload.votes) {
    const oldPostId = legacyId(row.post_id);
    const postId = postMap.get(oldPostId);
    if (!postMap.has(oldPostId)) fail("A legacy vote points outside the imported forum scope.");
    const userId = author(row.user_id);
    const marker = seenKey("votes", `${String(row.user_id).toLowerCase()}:${oldPostId}`);
    if (postId === null || userId === null) { seen.votes[marker] = true; skipped.votes += 1; continue; }
    const id = `${userId}:${postId}`;
    if (state.votes[id]) { seen.votes[marker] = true; skipped.votes += 1; continue; }
    if (seen.votes[marker]) { skipped.votes += 1; continue; }
    state.votes[id] = { userId, postId, createdAt: timestamp(row.created_at), legacySource: SOURCE_REF };
    seen.votes[marker] = true;
    added.votes += 1;
  }
  state.system = {
    ...state.system,
    legacyImport: { source: SOURCE_REF, lastImportedAt: new Date().toISOString(), added, skipped, snapshotBefore: payload.snapshotBefore },
  };
  if (Buffer.byteLength(JSON.stringify(state)) > 15 * 1024 * 1024) fail("The import exceeds the v1 state limit. Nothing was written; migrate to indexed tables first.");
  return { state, added, skipped };
}

async function fetchLegacy(env = process.env) {
  env = resolveRuntimeEnv(env);
  const source = env.SUPABASE_URL;
  const apiKey = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (source?.replace(/\/$/, "") !== `https://${SOURCE_REF}.supabase.co` || !apiKey) fail("The designated Supabase source and server-only key must be configured. A paused project cannot be exported.");
  const snapshotBefore = new Date().toISOString();
  async function rows(table, select, filters = {}, order = "id.asc") {
    const result = [];
    for (let offset = 0; ; offset += 500) {
      const query = new URLSearchParams({ select, order, limit: "500", offset: String(offset), ...filters });
      const response = await fetch(`${source.replace(/\/$/, "")}/rest/v1/${table}?${query}`, {
        headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) fail(`The Supabase export could not read ${table} (HTTP ${response.status}). Nothing was imported.`);
      const page = await response.json();
      if (!Array.isArray(page)) fail("Unexpected Supabase export response. Nothing was imported.");
      result.push(...page);
      if (result.length > MAX_ROWS) fail("Export limit reached. Use a reviewed batch migration; nothing was imported.");
      if (page.length < 500) return result;
    }
  }
  const posts = await rows("posts", "id,user_id,actor_id,category,title,content,is_anonymous,moderation_status,moderation_source,created_at", { created_at: `lte.${snapshotBefore}` });
  if (posts.some((post) => !CATEGORIES.has(post.category))) fail("The posts table includes non-NAV-gjengen data. Scope must be reviewed before export.");
  const comments = [], votes = [], profiles = [], roles = [], actors = [];
  for (const ids of chunks(posts.map((post) => legacyId(post.id)))) {
    comments.push(...await rows("comments", "id,post_id,user_id,content,created_at", { post_id: `in.(${ids.join(",")})`, created_at: `lte.${snapshotBefore}` }));
    votes.push(...await rows("post_upvotes", "post_id,user_id,created_at", { post_id: `in.(${ids.join(",")})`, created_at: `lte.${snapshotBefore}` }, "post_id.asc,user_id.asc"));
  }
  const referencedUsers = [...new Set([...posts, ...comments, ...votes].map((row) => row.user_id).filter(Boolean))];
  if (referencedUsers.some((id) => !UUID.test(id))) fail("Invalid author identifier in source.");
  for (const ids of chunks(referencedUsers)) {
    profiles.push(...await rows("profiles", "id,username,created_at", { id: `in.(${ids.join(",")})` }));
    roles.push(...await rows("nav_gjengen_roles", "user_id,role", { user_id: `in.(${ids.join(",")})` }, "user_id.asc"));
  }
  const actorIds = [...new Set(posts.map((post) => post.actor_id).filter(Boolean))];
  if (actorIds.some((id) => !UUID.test(id))) fail("Invalid system actor identifier in source.");
  for (const ids of chunks(actorIds)) actors.push(...await rows("forum_actors", "id,display_name,badge,is_ai", { id: `in.(${ids.join(",")})` }));
  if (posts.length + comments.length + votes.length + profiles.length > MAX_ROWS) fail("Export size limit reached; nothing was imported.");
  return { sourceRef: SOURCE_REF, snapshotBefore, posts, comments, votes, profiles, roles, actors };
}

async function main(argv = process.argv.slice(2)) {
  const apply = argv.includes("--apply");
  const index = argv.indexOf("--expected-target-version");
  const expected = index >= 0 ? argv[index + 1] : undefined;
  if (apply && (!expected || !/^\d+$/.test(expected))) fail("An apply requires --expected-target-version with the inspected Neon revision.");
  if (apply && process.env.NAV_GJENGEN_LEGACY_SOURCE_FROZEN !== "true") fail("Freeze writes to the legacy source and set NAV_GJENGEN_LEGACY_SOURCE_FROZEN=true before importing.");
  const payload = await fetchLegacy();
  const target = createAdapter({ ...process.env, NAV_GJENGEN_ACTIVE_STORE: "neon" });
  const snapshot = await target.read();
  if (!snapshot || !Number.isSafeInteger(Number(snapshot.version))) fail("The Neon target did not return a valid revision.");
  if (apply && Number(snapshot.version) !== Number(expected)) fail("The Neon revision changed. Nothing was imported; run a fresh dry run.");
  const merged = mergeLegacy(snapshot.data, payload);
  const report = { source: SOURCE_REF, target: "neon", targetRevision: Number(snapshot.version), sourceCounts: Object.fromEntries(["posts", "comments", "votes", "profiles", "roles", "actors"].map((name) => [name, payload[name].length])), added: merged.added, skipped: merged.skipped, applied: false };
  if (apply) {
    if (snapshot.data.system?.writeLocked) fail("The target is locked for a database transfer. Resolve that operation first.");
    const saved = await target.commit(snapshot.version, merged.state);
    if (!saved?.committed) fail("The target changed during import. Nothing was overwritten; retry the idempotent merge.");
    report.applied = true;
    report.newRevision = Number(saved.version);
  }
  console.log(JSON.stringify(report, null, 2));
}

if (require.main === module) main().catch((error) => {
  console.error(error.userSafe ? error.message : "Import failed. No records or credentials are printed. Existing source and target data were not deleted.");
  process.exitCode = 1;
});
module.exports = { stableId, mergeLegacy, fetchLegacy };
