"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createStore, initialState } = require("../server/store");
const { createHandler } = require("../api/community");
const { consumeLimits } = require("../server/community");

function fixture() {
  let data = {}; let version = 0;
  const adapter = {
    name: "test-persistent",
    read: async () => ({ version, data: structuredClone(data) }),
    commit: async (expected, next) => {
      if (expected !== version) return { committed: false, version };
      data = structuredClone(next); version += 1;
      return { committed: true, version };
    },
  };
  const store = createStore(adapter);
  const adminCode = crypto.randomBytes(32).toString("base64url");
  const env = { APP_URL: "https://forum.example", NAV_GJENGEN_SESSION_SECRET: crypto.randomBytes(32).toString("hex"), NAV_ADMIN_CLAIM_HASH: crypto.createHash("sha256").update(adminCode).digest("hex") };
  const handler = createHandler({ store, env });
  let clientSequence = 0;
  function client() {
    const jar = {}; let csrfToken; const ip = `192.0.2.${++clientSequence}`;
    return {
      jar,
      async request(method, body = {}, extra = {}) {
        const headers = { origin: env.APP_URL, "content-type": "application/json", "x-csrf-token": csrfToken, "x-forwarded-for": ip, cookie: Object.entries(jar).map(([name, value]) => `${name}=${value}`).join("; "), ...extra.headers };
        let statusCode = 200; let result;
        const responseHeaders = {};
        const response = {
          setHeader(name, value) { responseHeaders[name.toLowerCase()] = value; },
          getHeader(name) { return responseHeaders[name.toLowerCase()]; },
          status(value) { statusCode = value; return this; },
          json(value) { result = value; return this; },
        };
        await handler({ method, headers, body: method === "POST" ? body : undefined, query: method === "GET" ? body : undefined, url: "/api/community", socket: { remoteAddress: ip } }, response);
        for (const raw of responseHeaders["set-cookie"] || []) {
          const [name, value] = raw.split(";")[0].split("=");
          if (/Max-Age=0(?:;|$)/.test(raw)) delete jar[name]; else jar[name] = value;
        }
        if (result?.csrfToken) csrfToken = result.csrfToken;
        return { status: statusCode, body: result, headers: responseHeaders };
      },
      get(action = "bootstrap", values = {}) { return this.request("GET", { action, ...values }); },
      post(action, values = {}, extra) { return this.request("POST", { action, ...values }, extra); },
      async register(username) {
        await this.get();
        return this.post("register", { username, password: "A long enough passphrase!", termsAccepted: true });
      },
    };
  }
  return { store, adapter, env, adminCode, client, snapshot: () => structuredClone(data) };
}

test("CSRF protects registration and public first signup cannot claim administration", async () => {
  const f = fixture(); const user = f.client();
  const fresh = await user.get();
  assert.equal(fresh.status, 200);
  assert.deepEqual(fresh.body.posts, []);
  assert.match(fresh.headers["set-cookie"][0], /__Host-nav_csrf=.*HttpOnly; Secure; SameSite=Lax/);
  const rejected = await user.post("register", { username: "person1", password: "A long enough passphrase!", termsAccepted: true }, { headers: { origin: "https://attacker.example" } });
  assert.equal(rejected.status, 403);
  assert.deepEqual(f.snapshot().users, undefined);
  const created = await user.register("person1");
  assert.equal(created.status, 200);
  assert.equal(created.body.user.role, "user");
  assert.equal((await user.post("claimAdmin", { adminCode: "bad" })).status, 403);
  assert.equal((await user.post("claimAdmin", { adminCode: f.adminCode })).body.isAdmin, true);
  assert.equal((await user.post("claimAdmin", { adminCode: f.adminCode })).status, 403);
  const stored = Object.values(f.snapshot().users)[0];
  assert.match(stored.passwordHash, /^scrypt\$/);
  assert.equal(JSON.stringify(f.snapshot()).includes(created.body.recoveryKey), false);
});

test("moderation persists pending posts, whitelists anonymous output, and rejects unsafe edits", async () => {
  const f = fixture(); const alice = f.client(); const admin = f.client(); const guest = f.client();
  const registered = await alice.register("alice_private");
  await admin.register("owner_person"); await admin.post("claimAdmin", { adminCode: f.adminCode });
  const requestId = crypto.randomUUID();
  const values = { title: "Hvordan forbereder dere møtene?", content: "Jeg skriver en liste med spørsmål før møtet.", category: "AAP", isAnonymous: true, requestId };
  const made = await alice.post("post", values);
  assert.equal(made.status, 200);
  assert.equal(made.body.pending, true);
  assert.equal((await guest.get()).body.posts.length, 0);
  assert.equal((await alice.get()).body.posts[0].moderationStatus, "review");
  const queue = await admin.get("adminQueue");
  assert.equal(queue.body.posts.length, 1);
  await admin.post("adminModerate", { kind: "post", id: made.body.post.id, status: "approved" });
  const publicView = (await guest.get()).body;
  assert.equal(publicView.posts[0].author, "Anonym bruker");
  assert.equal(JSON.stringify(publicView).includes(registered.body.user.id), false);
  assert.equal(JSON.stringify(publicView).includes("alice_private"), false);
  assert.equal(JSON.stringify(publicView).includes("passwordHash"), false);
  const duplicate = await alice.post("post", values);
  assert.equal(duplicate.body.duplicate, true);
  assert.equal(Object.keys(f.snapshot().posts).length, 1);
  const unsafe = await alice.post("editPost", { ...values, requestId: crypto.randomUUID(), postId: made.body.post.id, content: "Her er saksnummer: 123456789" });
  assert.equal(unsafe.status, 422);
  assert.equal(f.snapshot().posts[made.body.post.id].content, values.content);
});

test("nested replies, saves, votes, reports, notifications and exports preserve ownership", async () => {
  const f = fixture(); const owner = f.client(); const first = f.client(); const second = f.client(); const guest = f.client();
  await owner.register("owner_person"); await owner.post("claimAdmin", { adminCode: f.adminCode });
  const firstReg = await first.register("first_private"); await second.register("second_private");
  const made = await first.post("post", { title: "Gode rutiner i hverdagen", content: "Jeg legger kommende frister i en kalender.", category: "Dagpenger", isAnonymous: true });
  const postId = made.body.post.id;
  await owner.post("adminModerate", { kind: "post", id: postId, status: "approved" });
  const comment = await second.post("comment", { postId, content: "Jeg bruker også en kalender.", isAnonymous: true });
  assert.equal(comment.body.pending, true);
  assert.equal((await guest.get()).body.posts[0].comments.length, 0);
  await owner.post("adminModerate", { kind: "comment", id: comment.body.comment.id, status: "approved" });
  const reply = await first.post("comment", { postId, parentId: comment.body.comment.id, content: "Takk for at du delte!", isAnonymous: true });
  assert.equal(reply.status, 200);
  assert.equal(reply.body.comment.parentId, comment.body.comment.id);
  await second.post("vote", { postId, active: true });
  await second.post("vote", { postId, active: true });
  await second.post("save", { postId, active: true });
  const saved = await second.get("feed", { sort: "saved" });
  assert.equal(saved.body.posts.length, 1); assert.equal(saved.body.posts[0].upvotes, 1);
  assert.equal((await first.get()).body.notifications.some((n) => n.type === "reply"), true);
  const report = await second.post("report", { postId, reason: "Jeg ønsker at moderator ser gjennom dette." });
  const queue = await owner.get("adminQueue");
  assert.equal(queue.body.reports[0].id, report.body.id);
  assert.equal(JSON.stringify(queue.body.reports).includes("second_private"), false);
  await owner.post("adminModerate", { kind: "report", id: report.body.id, status: "resolved" });
  assert.equal((await owner.get("adminQueue")).body.reports.length, 0);
  const exported = (await first.post("export")).body.export;
  assert.equal(exported.account.id, firstReg.body.user.id);
  assert.equal(exported.comments.length, 1);
  assert.equal(JSON.stringify(exported).includes("passwordHash"), false);
  assert.equal(JSON.stringify(exported).includes("second_private"), false);
  const illegal = await second.post("editPost", { postId, title: "Stolen change", content: "This is not my content", category: "AAP" });
  assert.equal(illegal.status, 403);
  assert.equal((await second.get("adminQueue")).status, 403);
});

test("explicit preferences and blocking do not expose the private author mapping", async () => {
  const f = fixture(); const owner = f.client(); const first = f.client(); const second = f.client();
  await owner.register("owner_person"); await owner.post("claimAdmin", { adminCode: f.adminCode });
  await first.register("private_author"); await second.register("reader_person");
  const made = await first.post("post", { title: "Erfaringer med oversikt", content: "Jeg vil gjerne dele en liten metode som hjelper.", category: "AAP", isAnonymous: true });
  await owner.post("adminModerate", { kind: "post", id: made.body.post.id, status: "approved" });
  const blocked = await second.post("blockAuthor", { postId: made.body.post.id, active: true });
  assert.equal(blocked.body.preferences.blockedCount, 1);
  assert.equal((await second.get()).body.posts.length, 0);
  assert.equal((await second.get("feed", { postId: made.body.post.id })).status, 404);
  await second.post("preferences", { clearBlocked: true, topics: ["AAP"], personalized: true });
  assert.equal((await second.get("feed", { sort: "foryou" })).body.posts.length, 1);
  await second.post("hide", { postId: made.body.post.id, active: true });
  assert.equal((await second.get()).body.posts.length, 0);
});

test("recovery rotates credentials, revokes old sessions, and account deletion removes owned data", async () => {
  const f = fixture(); const user = f.client(); const otherSession = f.client();
  const created = await user.register("recovery_person");
  await otherSession.get();
  await otherSession.post("login", { username: "recovery_person", password: "A long enough passphrase!" });
  const recoveryClient = f.client(); await recoveryClient.get();
  const recovered = await recoveryClient.post("recover", { username: "recovery_person", recoveryKey: created.body.recoveryKey, newPassword: "A different long passphrase!" });
  assert.equal(recovered.status, 200);
  assert.notEqual(recovered.body.recoveryKey, created.body.recoveryKey);
  assert.equal((await user.get()).body.authenticated, false);
  assert.equal((await otherSession.get()).body.authenticated, false);
  const reuse = await user.post("recover", { username: "recovery_person", recoveryKey: created.body.recoveryKey, newPassword: "Yet another long passphrase!" });
  assert.equal(reuse.status, 401);
  await recoveryClient.post("post", { title: "Mitt eget bidrag", content: "Dette er et innlegg jeg vil kunne slette senere.", category: "AAP" });
  assert.equal(Object.keys(f.snapshot().posts).length, 1);
  await f.store.transact((state) => {
    state.notifications.other = { id: "other", userId: "another-user", createdAt: new Date().toISOString(), dedupKey: `vote:${created.body.user.id}:an-unrelated-post` };
    state.audit.other = { id: "other", actorId: "another-admin", targetId: created.body.user.id, action: "account_check", createdAt: new Date().toISOString() };
  });
  const deleted = await recoveryClient.post("deleteAccount", { password: "A different long passphrase!", confirmation: "SLETT" });
  assert.equal(deleted.status, 200);
  assert.equal(Object.keys(f.snapshot().users).length, 0);
  assert.equal(Object.keys(f.snapshot().posts).length, 0);
  assert.equal(Object.keys(f.snapshot().sessions).length, 0);
  assert.equal(JSON.stringify(f.snapshot()).includes(created.body.user.id), false);
});

test("optimistic concurrency, rate limits, and maintenance survive separate service instances", async () => {
  const f = fixture();
  const store2 = createStore(f.adapter);
  await Promise.all(Array.from({ length: 4 }, (_, index) => (index % 2 ? store2 : f.store).transact(async (state) => {
    const value = state.counter || 0;
    await new Promise((resolve) => setTimeout(resolve, 2));
    state.counter = value + 1;
  })));
  assert.equal(f.snapshot().counter, 4);
  await f.store.transact((state) => consumeLimits(state, [["unit", "same actor", 1, 600]], f.env));
  await assert.rejects(store2.transact((state) => consumeLimits(state, [["unit", "same actor", 1, 600]], f.env)), { status: 429 });
  await f.store.transact((state) => { state.system = { writeLocked: true }; });
  await assert.rejects(store2.transact((state) => { state.counter = 500; }), { status: 503, code: "maintenance" });
  assert.equal(f.snapshot().counter, 4);
  assert.equal((await f.client().get()).body.service.maintenance, true);
});

test("database errors fail closed and legacy system authors retain AI attribution", async () => {
  const bad = createStore({ name: "failed", read: async () => { throw new Error("secret=must-not-appear"); } });
  await assert.rejects(bad.read(), (error) => error.status === 503 && !error.message.includes("secret"));
  const state = initialState(); const id = crypto.randomUUID();
  state.posts[id] = { id, userId: null, systemAuthor: "Vedi", isAi: true, authorBadge: "KI", isAnonymous: false, category: "AAP", title: "Et eldre systeminnlegg", content: "Dette kom fra den gamle databasen.", status: "approved", createdAt: new Date().toISOString() };
  const f = fixture(); await f.store.transact((current) => Object.assign(current, state));
  const post = (await f.client().get()).body.posts[0];
  assert.equal(post.isAi, true); assert.equal(post.authorBadge, "KI");
});

test("an invalid owner expiry cannot disable expiry checking", async () => {
  const f = fixture(); const user = f.client();
  f.env.NAV_ADMIN_CLAIM_EXPIRES = "invalid-date";
  await user.register("owner_person");
  assert.equal((await user.post("claimAdmin", { adminCode: f.adminCode })).status, 403);
  assert.equal(f.snapshot().adminClaimed, false);
});

test("topics require active opt-in and opting out removes the sensitive preference", async () => {
  const f = fixture(); const user = f.client();
  await user.register("preference_person");
  const absent = await user.post("preferences", { topics: ["AAP"] });
  assert.deepEqual(absent.body.preferences.topics, []);
  const allowed = await user.post("preferences", { topics: ["AAP"], personalized: true });
  assert.deepEqual(allowed.body.preferences.topics, ["AAP"]);
  assert.equal(allowed.body.preferences.personalizationPolicyVersion, "2026-11-29");
  assert.ok(allowed.body.preferences.personalizationConsentAt);
  const stopped = await user.post("preferences", { personalized: false });
  assert.deepEqual(stopped.body.preferences.topics, []);
  assert.equal(stopped.body.preferences.personalizationConsentAt, undefined);
});
