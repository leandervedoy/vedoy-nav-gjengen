"use strict";

const crypto = require("node:crypto");
const auth = require("./auth");
const { moderateContent } = require("./moderation");

const POLICY_VERSION = "2026-11-29";
const CATEGORIES = ["AAP", "Uføretrygd", "Sykepenger", "Dagpenger", "Sosialhjelp", "Tilleggsstønader", "Bostøtte"];
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const DATE = () => new Date().toISOString();
const defaultPreferences = () => ({ topics: [], personalized: false, notifications: true });
const own = (object, key) => Object.hasOwn(object, key);
const pair = (a, b) => `${a}:${b}`;

function failure(status, message, code = "invalid_request") { return Object.assign(new Error(message), { status, code }); }
function requireId(id) { if (typeof id !== "string" || !UUID.test(id)) throw failure(400, "Ugyldig innhold."); return id; }
function requireUser(state, request, env) {
  const user = auth.sessionUser(state, request, env);
  if (!user) throw failure(401, "Logg inn for å gjøre dette.", "login_required");
  return user;
}
function requireAdmin(user) { if (user?.role !== "admin") throw failure(403, "Bare administrator kan gjøre dette.", "admin_required"); }
function usernameKey(username) { return String(username || "").normalize("NFKC").toLowerCase(); }
function validUsername(value) {
  const username = String(value || "").normalize("NFKC").trim();
  if (!/^[\p{L}\p{N}_.-]{3,30}$/u.test(username)) throw failure(400, "Brukernavnet må ha 3–30 bokstaver, tall, punktum, bindestrek eller understrek.");
  if (/^\d{8,}$/.test(username)) throw failure(400, "Velg et brukernavn uten telefon-, konto- eller fødselsnummer.");
  if (["nav", "nav-gjengen", "administrator", "admin", "system", "vedi", "moderator"].includes(usernameKey(username))) throw failure(400, "Velg et personlig brukernavn uten en offisiell rolle.");
  return username;
}
function validPassword(password) {
  if (typeof password !== "string" || password.length < 12 || password.length > 128) throw failure(400, "Passordet må ha mellom 12 og 128 tegn. En lang setning er fint.");
  return password;
}
function cleanText(value, minimum, maximum, label) {
  const text = typeof value === "string" ? value.normalize("NFC").trim() : "";
  if (text.length < minimum || text.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text)) throw failure(400, `${label} må ha ${minimum}–${maximum} tegn.`);
  return text;
}
function cleanTags(tags) {
  if (tags === undefined) return [];
  if (!Array.isArray(tags) || tags.length > 5) throw failure(400, "Bruk høyst fem emneknagger.");
  return [...new Set(tags.map((tag) => cleanText(tag, 2, 30, "Emneknaggen").replace(/^#/, "").toLowerCase()))];
}
function postContent(body) {
  if (!CATEGORIES.includes(body.category)) throw failure(400, "Velg et gyldig tema.");
  if (body.isAnonymous !== undefined && typeof body.isAnonymous !== "boolean") throw failure(400, "Velg hvordan navnet skal vises.");
  return {
    title: cleanText(body.title, 3, 110, "Overskriften"),
    content: cleanText(body.content, 3, 2400, "Innlegget"),
    category: body.category,
    isAnonymous: body.isAnonymous !== false,
    tags: cleanTags(body.tags),
  };
}

function cleanup(state) {
  const now = Date.now();
  for (const [key, value] of Object.entries(state.sessions)) if (value.expiresAt <= now) delete state.sessions[key];
  for (const [key, value] of Object.entries(state.rates)) if (value.resetAt <= now) delete state.rates[key];
  for (const [key, value] of Object.entries(state.requests)) if (value.expiresAt <= now) delete state.requests[key];
  for (const [key, value] of Object.entries(state.notifications)) if (Date.parse(value.createdAt) < now - 30 * 86400000) delete state.notifications[key];
  for (const [key, value] of Object.entries(state.audit)) if (Date.parse(value.createdAt) < now - 90 * 86400000) delete state.audit[key];
  for (const [key, value] of Object.entries(state.reports)) if (value.status === "resolved" && Date.parse(value.updatedAt || value.createdAt) < now - 90 * 86400000) delete state.reports[key];
}

function clientIp(request) {
  // Vercel overwrites these proxy headers at the trusted edge. Local tests use
  // the socket address. Only a keyed hash is retained, never the address.
  const forwarded = request.headers?.["x-vercel-forwarded-for"] || request.headers?.["x-forwarded-for"];
  return String(forwarded || request.socket?.remoteAddress || "unknown").split(",")[0].trim().slice(0, 128);
}

function consumeLimits(state, limits, env) {
  const now = Date.now();
  const buckets = limits.map(([scope, identity, max, seconds]) => {
    const key = auth.digest(`rate:${scope}:${identity}`, env);
    const bucket = state.rates[key];
    return { key, max, seconds, count: bucket?.resetAt > now ? bucket.count : 0, resetAt: bucket?.resetAt > now ? bucket.resetAt : now + seconds * 1000 };
  });
  const full = buckets.find((bucket) => bucket.count >= bucket.max);
  if (full) throw Object.assign(failure(429, "Litt mange forsøk på kort tid. Vent før du prøver igjen.", "rate_limit"), { retryAfter: Math.max(1, Math.ceil((full.resetAt - now) / 1000)) });
  for (const bucket of buckets) state.rates[bucket.key] = { count: bucket.count + 1, resetAt: bucket.resetAt };
}

async function rateGate(store, request, action, body, env) {
  return store.transact((state) => {
    cleanup(state);
    const user = auth.sessionUser(state, request, env);
    const ip = clientIp(request);
    const limits = [["all-ip", ip, 180, 600]];
    if (["register", "login", "recover"].includes(action)) limits.push(["auth-ip", ip, 30, 900]);
    if (action === "register") limits.push(["register-ip", ip, 5, 3600]);
    if (action === "login") limits.push(["login-name", usernameKey(body.username), 12, 900]);
    if (action === "recover") limits.push(["recovery-name", usernameKey(body.username), 5, 3600], ["recovery-ip", ip, 10, 3600]);
    if (action === "claimAdmin") limits.push(["claim-ip", ip, 5, 3600]);
    if (user) {
      limits.push(["user", user.id, 120, 600]);
      if (action === "post") limits.push(["post", user.id, 5, 600], ["post-day", user.id, 40, 86400]);
      if (action === "comment") limits.push(["comment", user.id, 20, 600]);
      if (action === "report") limits.push(["report", user.id, 15, 3600]);
    }
    consumeLimits(state, limits, env);
  });
}

function visiblePost(state, post, viewer) {
  if (!post) return false;
  if (viewer?.role === "admin" || (viewer && post.userId === viewer.id)) return true;
  if (post.status !== "approved") return false;
  return !viewer || !state.blocks[pair(viewer.id, post.userId)];
}

function getPost(state, id, viewer) {
  const post = state.posts[requireId(id)];
  if (!visiblePost(state, post, viewer)) throw failure(404, "Innlegget finnes ikke eller er ikke offentlig tilgjengelig.", "not_found");
  return post;
}

function safeComment(state, comment, viewer) {
  const owner = state.users[comment.userId];
  const result = {
    id: comment.id, postId: comment.postId, parentId: comment.parentId || null,
    content: comment.content,
    author: comment.isAnonymous || !owner ? "Anonym bruker" : owner.username,
    isAnonymous: comment.isAnonymous,
    createdAt: comment.createdAt, created_at: comment.createdAt,
    moderationStatus: comment.status,
    owned: Boolean(viewer && comment.userId === viewer.id),
  };
  if (result.owned || viewer?.role === "admin") result.moderationReason = comment.moderationReason || null;
  return result;
}

function safePost(state, post, viewer) {
  const owner = state.users[post.userId];
  const comments = Object.values(state.comments)
    .filter((comment) => comment.postId === post.id && (comment.status === "approved" || (viewer && viewer.id === comment.userId) || viewer?.role === "admin"))
    .filter((comment) => !viewer || viewer.role === "admin" || !state.blocks[pair(viewer.id, comment.userId)])
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((comment) => safeComment(state, comment, viewer));
  const result = {
    id: post.id, category: post.category, title: post.title, content: post.content,
    author: post.systemAuthor || (post.isAnonymous || !owner ? "Anonym bruker" : owner.username),
    authorBadge: post.systemAuthor ? (post.authorBadge || (post.isAi ? "KI" : "Redaksjon")) : null,
    isAi: Boolean(post.systemAuthor && post.isAi), isAnonymous: Boolean(post.isAnonymous),
    createdAt: post.createdAt, created_at: post.createdAt, updatedAt: post.updatedAt,
    moderationStatus: post.status,
    upvotes: Object.values(state.votes).filter((vote) => vote.postId === post.id).length,
    liked: Boolean(viewer && state.votes[pair(viewer.id, post.id)]),
    saved: Boolean(viewer && state.saved[pair(viewer.id, post.id)]),
    owned: Boolean(viewer && viewer.id === post.userId),
    tags: post.tags || [], comments, commentsCount: comments.length,
  };
  if (result.owned || viewer?.role === "admin") result.moderationReason = post.moderationReason || null;
  // Intentionally whitelist. Never spread a stored author or profile object.
  return result;
}

function preferencesFor(state, user) {
  return {
    ...defaultPreferences(), ...(user ? state.preferences[user.id] : {}),
    blockedCount: user ? Object.values(state.blocks).filter((block) => block.userId === user.id).length : 0,
  };
}

function notificationList(state, user) {
  if (!user) return [];
  return Object.values(state.notifications).filter((entry) => entry.userId === user.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 80)
    .map(({ id, type, message, postId, createdAt, read }) => ({ id, type, message, postId, createdAt, read }));
}

function buildView(state, user, query = {}) {
  const preferences = preferencesFor(state, user);
  let posts = Object.values(state.posts).filter((post) => visiblePost(state, post, user));
  if (query.postId) posts = [getPost(state, String(query.postId), user)];
  else {
    posts = posts.filter((post) => !user || !state.hidden[pair(user.id, post.id)]);
    if (query.category && query.category !== "Alle") posts = posts.filter((post) => post.category === query.category);
    const term = String(query.search || "").normalize("NFKC").toLowerCase().slice(0, 150);
    if (term) posts = posts.filter((post) => `${post.title} ${post.content} ${(post.tags || []).join(" ")}`.normalize("NFKC").toLowerCase().includes(term));
    if (query.sort === "saved") posts = user ? posts.filter((post) => state.saved[pair(user.id, post.id)]) : [];
    if (query.sort === "mine") posts = user ? posts.filter((post) => post.userId === user.id) : [];
    if (query.sort === "popular") {
      const score = Object.create(null);
      for (const vote of Object.values(state.votes)) score[vote.postId] = (score[vote.postId] || 0) + 1;
      posts.sort((a, b) => (score[b.id] || 0) - (score[a.id] || 0) || b.createdAt.localeCompare(a.createdAt));
    } else if (query.sort === "foryou" && preferences.personalized) {
      const score = (post) => Number(preferences.topics.includes(post.category)) * 4 + (post.tags || []).filter((tag) => preferences.topics.includes(tag)).length;
      posts.sort((a, b) => score(b) - score(a) || b.createdAt.localeCompare(a.createdAt));
    } else posts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  const total = posts.length;
  const cursor = Math.max(0, Math.min(Number(query.cursor) || 0, total));
  const limit = Math.max(1, Math.min(Number(query.limit) || 50, 100));
  posts = posts.slice(cursor, cursor + limit);
  return {
    ok: true, authenticated: Boolean(user), user: auth.publicUser(user), isAdmin: user?.role === "admin",
    categories: CATEGORIES, posts: posts.map((post) => safePost(state, post, user)), preferences,
    notifications: notificationList(state, user), policyVersion: POLICY_VERSION,
    hasMore: cursor + limit < total, nextCursor: cursor + limit < total ? cursor + limit : null,
    service: { available: true, maintenance: state.system?.writeLocked === true },
  };
}

function notify(state, userId, type, message, postId = null, key = null) {
  if (!userId || !state.users[userId] || preferencesFor(state, state.users[userId]).notifications === false) return;
  if (key && Object.values(state.notifications).some((entry) => entry.dedupKey === key)) return;
  const id = crypto.randomUUID();
  state.notifications[id] = { id, userId, type, message, postId, createdAt: DATE(), read: false, dedupKey: key };
}

function audit(state, user, action, targetId) {
  const id = crypto.randomUUID();
  state.audit[id] = { id, actorId: user.id, action, targetId, createdAt: DATE() };
}

function statusFor(state, user, title, content, { system = false } = {}) {
  const checked = moderateContent(title, content);
  if (checked.decision === "block") throw failure(422, checked.reason, "content_blocked");
  const approvedBefore = Object.values(state.posts).some((post) => post.userId === user.id && post.status === "approved") || Object.values(state.comments).some((comment) => comment.userId === user.id && comment.status === "approved");
  if (checked.decision === "review") return { status: "review", moderationReason: checked.reason };
  if (!system && user.role !== "admin" && !approvedBefore) return { status: "review", moderationReason: "Det første bidraget ditt venter på en moderator. Bare du og moderator kan se det nå." };
  return { status: "approved", moderationReason: null };
}

function deletePostData(state, postId) {
  delete state.posts[postId];
  for (const name of ["comments", "votes", "saved", "hidden", "notifications", "reports"]) {
    for (const [key, entry] of Object.entries(state[name])) if (entry.postId === postId) delete state[name][key];
  }
}

function deleteCommentData(state, id) {
  delete state.comments[id];
  for (const comment of Object.values(state.comments)) if (comment.parentId === id) comment.parentId = null;
  for (const [key, report] of Object.entries(state.reports)) if (report.targetType === "comment" && report.targetId === id) delete state.reports[key];
}

function ownExport(state, user) {
  return {
    exportedAt: DATE(), format: "nav-gjengen-persondata-v1",
    account: { ...auth.publicUser(user), acceptedPolicyVersion: user.acceptedPolicyVersion, consentAt: user.consentAt },
    preferences: preferencesFor(state, user),
    posts: Object.values(state.posts).filter((post) => post.userId === user.id).map((post) => ({ id: post.id, title: post.title, content: post.content, category: post.category, tags: post.tags, isAnonymous: post.isAnonymous, status: post.status, createdAt: post.createdAt, updatedAt: post.updatedAt })),
    comments: Object.values(state.comments).filter((comment) => comment.userId === user.id).map((comment) => ({ id: comment.id, postId: comment.postId, parentId: comment.parentId, content: comment.content, isAnonymous: comment.isAnonymous, status: comment.status, createdAt: comment.createdAt })),
    votes: Object.values(state.votes).filter((row) => row.userId === user.id).map(({ postId, createdAt }) => ({ postId, createdAt })),
    saved: Object.values(state.saved).filter((row) => row.userId === user.id).map(({ postId, createdAt }) => ({ postId, createdAt })),
    hidden: Object.values(state.hidden).filter((row) => row.userId === user.id).map(({ postId, createdAt }) => ({ postId, createdAt })),
    notifications: notificationList(state, user),
    reports: Object.values(state.reports).filter((report) => report.userId === user.id).map(({ id, postId, targetType, targetId, reason, status, createdAt }) => ({ id, postId, targetType, targetId, reason, status, createdAt })),
  };
}

function adminQueue(state, user) {
  requireAdmin(user);
  return {
    ok: true,
    posts: Object.values(state.posts).filter((post) => post.status === "review").sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, 100).map((post) => safePost(state, post, user)),
    comments: Object.values(state.comments).filter((comment) => comment.status === "review").sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, 100).map((comment) => safeComment(state, comment, user)),
    reports: Object.values(state.reports).filter((report) => report.status !== "resolved").sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, 100).map(({ id, targetType, targetId, postId, reason, status, createdAt }) => ({ id, targetType, targetId, postId, reason, status, createdAt })),
    audit: Object.values(state.audit).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50).map(({ id, action, targetId, createdAt }) => ({ id, action, targetId, createdAt })),
  };
}

function createCommunity({ store, env = process.env }) {
  async function read(request, action, query) {
    const { state } = await store.read();
    const user = auth.sessionUser(state, request, env);
    if (action === "adminQueue") return adminQueue(state, requireUser(state, request, env));
    if (action === "export") return { ok: true, export: ownExport(state, requireUser(state, request, env)) };
    if (action === "health") return { ok: true, database: "connected", readOnly: state.system?.writeLocked === true };
    if (!["bootstrap", "feed"].includes(action)) throw failure(404, "Denne funksjonen finnes ikke.", "not_found");
    return buildView(state, user, query);
  }

  async function authenticate(request, response, action, body) {
    if (action === "register") {
      const username = validUsername(body.username);
      const password = validPassword(body.password);
      if (body.termsAccepted !== true) throw failure(400, "Du må ha lest og godtatt vilkårene før du oppretter konto.");
      const passwordHash = await auth.hashPassword(password);
      const recoveryKey = auth.recoveryKey();
      const id = crypto.randomUUID();
      const result = await store.transact((state) => {
        if (Object.values(state.users).some((user) => user.usernameKey === usernameKey(username))) throw failure(409, "Brukernavnet er allerede i bruk. Velg et annet.", "username_taken");
        const user = { id, username, usernameKey: usernameKey(username), passwordHash, recoveryHash: auth.digest(`recovery:${recoveryKey}`, env), role: "user", createdAt: DATE(), acceptedPolicyVersion: POLICY_VERSION, consentAt: DATE(), suspended: false };
        state.users[id] = user;
        state.preferences[id] = defaultPreferences();
        const session = auth.newSession(state, user, env);
        return { session, view: buildView(state, user), recoveryKey };
      });
      auth.appendCookie(response, result.session.cookie);
      return { ...result.view, recoveryKey: result.recoveryKey };
    }
    if (action === "login") {
      const key = usernameKey(body.username).slice(0, 100);
      const { state } = await store.read();
      const user = Object.values(state.users).find((entry) => entry.usernameKey === key);
      const valid = await auth.verifyPassword(body.password, user?.passwordHash);
      if (!valid || user?.suspended) throw failure(401, "Brukernavn eller passord er feil.", "invalid_credentials");
      const result = await store.transact((latest) => {
        const current = latest.users[user.id];
        if (!current || current.suspended || current.passwordHash !== user.passwordHash) throw failure(401, "Logg inn på nytt.", "invalid_credentials");
        return { session: auth.newSession(latest, current, env), view: buildView(latest, current) };
      });
      auth.appendCookie(response, result.session.cookie);
      return result.view;
    }
    if (action === "recover") {
      const password = validPassword(body.newPassword);
      const key = String(body.recoveryKey || "").trim();
      if (!/^[A-Za-z0-9_-]{32}$/.test(key)) throw failure(401, "Brukernavn eller gjenopprettingsnøkkel er feil.", "invalid_credentials");
      const passwordHash = await auth.hashPassword(password);
      const newKey = auth.recoveryKey();
      const result = await store.transact((state) => {
        const user = Object.values(state.users).find((entry) => entry.usernameKey === usernameKey(body.username));
        if (!user || user.suspended || !auth.constantEqual(user.recoveryHash, auth.digest(`recovery:${key}`, env))) throw failure(401, "Brukernavn eller gjenopprettingsnøkkel er feil.", "invalid_credentials");
        user.passwordHash = passwordHash;
        user.recoveryHash = auth.digest(`recovery:${newKey}`, env);
        user.passwordChangedAt = DATE();
        auth.destroySessions(state, user.id);
        return { session: auth.newSession(state, user, env), view: buildView(state, user) };
      });
      auth.appendCookie(response, result.session.cookie);
      return { ...result.view, recoveryKey: newKey };
    }
    return null;
  }

  async function mutate(request, response, action, body) {
    await rateGate(store, request, action, body, env);
    if (["register", "login", "recover"].includes(action)) return authenticate(request, response, action, body);
    let verifiedPasswordHash;
    if (["deleteAccount", "changePassword", "rotateRecovery"].includes(action)) {
      const { state } = await store.read();
      const user = requireUser(state, request, env);
      if (!(await auth.verifyPassword(body.password, user.passwordHash))) throw failure(401, "Skriv inn riktig passord for å bekrefte.", "invalid_credentials");
      verifiedPasswordHash = user.passwordHash;
    }
    const newPasswordHash = action === "changePassword" ? await auth.hashPassword(validPassword(body.newPassword)) : null;
    const replacementRecoveryKey = action === "rotateRecovery" ? auth.recoveryKey() : null;
    const result = await store.transact((state) => {
      const user = requireUser(state, request, env);
      const requestId = typeof body.requestId === "string" && UUID.test(body.requestId) ? body.requestId : null;
      const cacheKey = requestId ? pair(user.id, requestId) : null;
      const deduplicated = new Set(["post", "comment", "editPost", "editComment", "vote", "save", "hide", "blockAuthor", "preferences", "report", "readNotifications", "deletePost", "deleteComment", "adminModerate", "adminVedi"]);
      const fingerprint = auth.digest(`request:${JSON.stringify({ ...body, requestId: undefined })}`, env);
      if (cacheKey && deduplicated.has(action) && state.requests[cacheKey]) {
        const previous = state.requests[cacheKey];
        if (previous.fingerprint !== fingerprint) throw failure(409, "Denne forespørselen er allerede brukt til noe annet.", "idempotency_conflict");
        // Never replay an old representation that could expose removed content.
        return { ok: true, duplicate: true, id: previous.resultId || null };
      }

      let result;
      if (action === "logout") {
        const token = auth.cookies(request.headers?.cookie)[auth.SESSION_COOKIE];
        if (token) delete state.sessions[auth.digest(`session:${token}`, env)];
        result = { ok: true, loggedOut: true };
      } else if (action === "claimAdmin") {
        const token = String(body.adminCode || body.token || "");
        const supplied = crypto.createHash("sha256").update(token).digest("hex");
        const hash = String(env.NAV_ADMIN_CLAIM_HASH || "");
        const expires = env.NAV_ADMIN_CLAIM_EXPIRES ? Date.parse(env.NAV_ADMIN_CLAIM_EXPIRES) : null;
        if (state.adminClaimed || !/^[a-f0-9]{64}$/.test(hash) || token.length < 32 || !auth.constantEqual(supplied, hash) || (expires !== null && (!Number.isFinite(expires) || Date.now() > expires))) throw failure(403, "Eierlenken er ugyldig eller er allerede brukt.", "claim_invalid");
        user.role = "admin";
        state.adminClaimed = true;
        audit(state, user, "owner_claimed", user.id);
        result = { ok: true, user: auth.publicUser(user), isAdmin: true };
      } else if (action === "post" || action === "editPost") {
        const fields = postContent(body);
        const existing = action === "editPost" ? getPost(state, body.postId, user) : null;
        if (existing && existing.userId !== user.id && user.role !== "admin") throw failure(403, "Du kan bare endre egne innlegg.");
        const id = existing?.id || crypto.randomUUID();
        const moderation = statusFor(state, user, fields.title, `${fields.content}\n${fields.tags.join(" ")}`);
        const post = { ...existing, id, userId: existing?.userId || user.id, ...fields, ...moderation, createdAt: existing?.createdAt || DATE(), updatedAt: DATE() };
        state.posts[id] = post;
        if (existing && user.role === "admin" && existing.userId !== user.id) audit(state, user, "post_edited", id);
        result = { ok: true, post: safePost(state, post, user), pending: post.status === "review", message: moderation.moderationReason || "Innlegget er publisert." };
      } else if (action === "comment" || action === "editComment") {
        const existing = action === "editComment" ? state.comments[requireId(body.commentId)] : null;
        if (action === "editComment" && (!existing || (existing.userId !== user.id && user.role !== "admin"))) throw failure(403, "Du kan bare endre egne svar.");
        const post = getPost(state, existing?.postId || body.postId, user);
        if (post.status !== "approved") throw failure(409, "Du kan svare når innlegget er godkjent.");
        const parentId = existing?.parentId || body.parentId || null;
        if (parentId) {
          const parent = state.comments[requireId(parentId)];
          if (!parent || parent.postId !== post.id || parent.status !== "approved") throw failure(404, "Svaret du vil svare på finnes ikke.");
          let depth = 0; let ancestor = parent;
          while (ancestor?.parentId && depth < 6) { ancestor = state.comments[ancestor.parentId]; depth += 1; }
          if (depth >= 5) throw failure(400, "Svar på hovedinnlegget for å fortsette denne samtalen.");
        }
        const content = cleanText(body.content, 1, 1000, "Svaret");
        const moderation = statusFor(state, user, "Svar", content);
        const id = existing?.id || crypto.randomUUID();
        const comment = { ...existing, id, userId: existing?.userId || user.id, postId: post.id, parentId, content, isAnonymous: body.isAnonymous !== false, ...moderation, createdAt: existing?.createdAt || DATE(), updatedAt: DATE() };
        state.comments[id] = comment;
        if (!existing && comment.status === "approved") {
          const recipients = new Set([post.userId, parentId ? state.comments[parentId]?.userId : null]);
          for (const recipient of recipients) if (recipient && recipient !== user.id && !state.blocks[pair(recipient, user.id)]) notify(state, recipient, "reply", "Du har fått et nytt svar i en samtale.", post.id, `reply:${id}:${recipient}`);
        }
        result = { ok: true, comment: safeComment(state, comment, user), pending: comment.status === "review", message: moderation.moderationReason || "Svaret er publisert." };
      } else if (["vote", "save", "hide", "blockAuthor"].includes(action)) {
        const post = getPost(state, body.postId, user);
        if (post.status !== "approved") throw failure(409, "Innlegget er ikke godkjent ennå.");
        if (typeof body.active !== "boolean") throw failure(400, "Velg om handlingen skal være aktiv.");
        const name = { vote: "votes", save: "saved", hide: "hidden", blockAuthor: "blocks" }[action];
        if (action === "blockAuthor" && (!post.userId || post.userId === user.id)) throw failure(400, "Du kan ikke blokkere denne forfatteren.");
        const key = pair(user.id, action === "blockAuthor" ? post.userId : post.id);
        const existed = Boolean(state[name][key]);
        if (body.active) state[name][key] = action === "blockAuthor" ? { userId: user.id, blockedId: post.userId, createdAt: DATE() } : { userId: user.id, postId: post.id, createdAt: DATE() };
        else delete state[name][key];
        if (action === "vote" && body.active && !existed && post.userId !== user.id && !state.blocks[pair(post.userId, user.id)]) notify(state, post.userId, "reaction", "Noen trykket «Hjalp meg» på innlegget ditt.", post.id, `vote:${user.id}:${post.id}`);
        result = { ok: true, active: body.active, preferences: preferencesFor(state, user) };
      } else if (action === "preferences") {
        const preferences = preferencesFor(state, user);
        if (body.topics !== undefined) {
          if (!Array.isArray(body.topics) || body.topics.length > 20 || body.topics.some((item) => typeof item !== "string" || item.length > 30 || item.length < 2)) throw failure(400, "Velg inntil 20 temaer eller emneknagger.");
          preferences.topics = [...new Set(body.topics)];
        }
        for (const key of ["personalized", "notifications"]) if (body[key] !== undefined) {
          if (typeof body[key] !== "boolean") throw failure(400, "Ugyldig innstilling.");
          preferences[key] = body[key];
        }
        if (body.personalized === true && !state.preferences[user.id]?.personalized) {
          preferences.personalizationConsentAt = DATE();
          preferences.personalizationPolicyVersion = POLICY_VERSION;
        }
        if (preferences.personalized !== true) {
          preferences.topics = [];
          delete preferences.personalizationConsentAt;
          delete preferences.personalizationPolicyVersion;
        }
        if (body.clearBlocked === true) for (const [key, block] of Object.entries(state.blocks)) if (block.userId === user.id) delete state.blocks[key];
        if (body.clearHidden === true) for (const [key, hidden] of Object.entries(state.hidden)) if (hidden.userId === user.id) delete state.hidden[key];
        delete preferences.blockedCount;
        state.preferences[user.id] = preferences;
        result = { ok: true, preferences: preferencesFor(state, user) };
      } else if (action === "report") {
        const post = getPost(state, body.postId, user);
        const comment = body.commentId ? state.comments[requireId(body.commentId)] : null;
        if (body.commentId && (!comment || comment.postId !== post.id || comment.status !== "approved")) throw failure(404, "Svaret finnes ikke.");
        const targetType = comment ? "comment" : "post";
        const targetId = comment?.id || post.id;
        const reason = cleanText(body.reason, 3, 600, "Begrunnelsen");
        const existing = Object.values(state.reports).find((entry) => entry.userId === user.id && entry.targetId === targetId && entry.status === "open");
        const id = existing?.id || crypto.randomUUID();
        state.reports[id] = { id, userId: user.id, targetType, targetId, postId: post.id, reason, status: "open", createdAt: existing?.createdAt || DATE(), updatedAt: DATE() };
        for (const admin of Object.values(state.users).filter((entry) => entry.role === "admin")) notify(state, admin.id, "report", "Et innlegg eller svar er rapportert til moderering.", post.id, `report:${id}`);
        result = { ok: true, message: "Rapporten er sendt til moderator.", id };
      } else if (action === "readNotifications") {
        if (body.ids !== undefined && (!Array.isArray(body.ids) || body.ids.some((id) => typeof id !== "string" || !UUID.test(id)))) throw failure(400, "Ugyldige varsler.");
        for (const entry of Object.values(state.notifications)) if (entry.userId === user.id && (!body.ids || body.ids.includes(entry.id))) entry.read = true;
        result = { ok: true };
      } else if (action === "deletePost") {
        const post = getPost(state, body.postId, user);
        if (post.userId !== user.id && user.role !== "admin") throw failure(403, "Du kan bare slette egne innlegg.");
        deletePostData(state, post.id);
        if (user.role === "admin") audit(state, user, "post_deleted", post.id);
        result = { ok: true, deleted: true };
      } else if (action === "deleteComment") {
        const comment = state.comments[requireId(body.commentId)];
        if (!comment || (comment.userId !== user.id && user.role !== "admin")) throw failure(403, "Du kan bare slette egne svar.");
        deleteCommentData(state, comment.id);
        if (user.role === "admin") audit(state, user, "comment_deleted", comment.id);
        result = { ok: true, deleted: true };
      } else if (action === "adminModerate") {
        requireAdmin(user);
        const kind = body.kind;
        if (!["post", "comment", "report"].includes(kind)) throw failure(400, "Velg innlegg, svar eller rapport.");
        const collection = { post: "posts", comment: "comments", report: "reports" }[kind];
        const entry = state[collection][requireId(body.id)];
        if (!entry) throw failure(404, "Innholdet er allerede fjernet.");
        const reason = body.reason ? cleanText(body.reason, 1, 600, "Begrunnelsen") : null;
        if (kind === "report") {
          if (body.status !== "resolved") throw failure(400, "Velg at rapporten er behandlet.");
          entry.status = "resolved";
          entry.updatedAt = DATE();
          notify(state, entry.userId, "moderation", "Moderator har behandlet rapporten din.", entry.postId);
        } else {
          if (!["approved", "blocked"].includes(body.status)) throw failure(400, "Velg godkjenn eller skjul.");
          const checked = moderateContent(entry.title || "Svar", `${entry.content}\n${(entry.tags || []).join(" ")}`);
          if (body.status === "approved" && checked.decision === "block") throw failure(422, checked.reason, "content_blocked");
          const prior = entry.status;
          entry.status = body.status;
          entry.updatedAt = DATE();
          entry.moderationReason = reason || (body.status === "blocked" ? "Moderator har skjult bidraget fordi det kan bryte forumets regler. Kontakt Vedøy hvis du ønsker en ny vurdering." : null);
          notify(state, entry.userId, "moderation", body.status === "approved" ? "Bidraget ditt er godkjent og offentlig tilgjengelig." : "Bidraget ditt er skjult av moderator. Se begrunnelsen under Mine innlegg.", kind === "post" ? entry.id : entry.postId);
          if (kind === "comment" && prior !== "approved" && body.status === "approved") {
            const post = state.posts[entry.postId];
            if (post?.userId !== entry.userId) notify(state, post?.userId, "reply", "Du har fått et nytt svar i en samtale.", entry.postId, `reply:${entry.id}:${post?.userId}`);
          }
        }
        audit(state, user, `${kind}_${body.status}`, entry.id);
        result = { ok: true };
      } else if (action === "adminVedi") {
        requireAdmin(user);
        const category = CATEGORIES.includes(body.category) ? body.category : "AAP";
        const id = crypto.randomUUID();
        const post = { id, userId: null, systemAuthor: "NAV-gjengen", category, title: "Velkommen! Del erfaringer og hjelp hverandre", content: "Dette er et uavhengig forum for erfaringsdeling. Fortell gjerne hva som har hjulpet deg å få oversikt eller forberede gode spørsmål. Ikke publiser dokumenter, helseopplysninger, saksnummer eller andre personopplysninger. Regler og egne vedtak må du kontrollere hos NAV eller Husbanken.", isAnonymous: false, tags: ["velkommen"], status: "approved", createdAt: DATE(), updatedAt: DATE() };
        state.posts[id] = post;
        audit(state, user, "editorial_post", id);
        result = { ok: true, post: safePost(state, post, user) };
      } else if (action === "export") {
        result = { ok: true, export: ownExport(state, user) };
      } else if (action === "changePassword") {
        if (user.passwordHash !== verifiedPasswordHash) throw failure(409, "Passordet er nettopp endret. Logg inn på nytt.");
        user.passwordHash = newPasswordHash;
        user.passwordChangedAt = DATE();
        auth.destroySessions(state, user.id);
        result = { ok: true, loggedOut: true };
      } else if (action === "rotateRecovery") {
        if (user.passwordHash !== verifiedPasswordHash) throw failure(409, "Passordet er nettopp endret. Logg inn på nytt.");
        user.recoveryHash = auth.digest(`recovery:${replacementRecoveryKey}`, env);
        result = { ok: true, recoveryKey: replacementRecoveryKey };
      } else if (action === "deleteAccount") {
        if (body.confirmation !== "SLETT") throw failure(400, "Skriv SLETT for å bekrefte sletting av kontoen.");
        if (user.passwordHash !== verifiedPasswordHash) throw failure(409, "Passordet er nettopp endret. Logg inn på nytt.");
        if (user.role === "admin" && Object.values(state.users).filter((entry) => entry.role === "admin" && !entry.suspended).length < 2) throw failure(409, "Overfør administratortilgangen før du sletter den siste administratorkontoen.", "last_admin");
        for (const post of Object.values(state.posts)) if (post.userId === user.id) deletePostData(state, post.id);
        for (const comment of Object.values(state.comments)) if (comment.userId === user.id) deleteCommentData(state, comment.id);
        for (const name of ["votes", "saved", "hidden", "blocks", "notifications", "reports", "sessions"]) for (const [key, value] of Object.entries(state[name])) if (value.userId === user.id || value.blockedId === user.id) delete state[name][key];
        for (const key of Object.keys(state.requests)) if (key.startsWith(`${user.id}:`)) delete state.requests[key];
        for (const entry of Object.values(state.notifications)) if (entry.dedupKey?.includes(user.id)) delete entry.dedupKey;
        for (const entry of Object.values(state.audit)) {
          if (entry.actorId === user.id) entry.actorId = "deleted";
          if (entry.targetId === user.id) entry.targetId = "deleted";
        }
        delete state.preferences[user.id];
        delete state.users[user.id];
        result = { ok: true, deleted: true, loggedOut: true };
      } else if (action === "adminRole") {
        requireAdmin(user);
        const target = Object.values(state.users).find((entry) => entry.usernameKey === usernameKey(body.username));
        if (!target || !["admin", "user"].includes(body.role)) throw failure(400, "Velg en eksisterende bruker og gyldig rolle.");
        if (target.id === user.id && body.role !== "admin" && Object.values(state.users).filter((entry) => entry.role === "admin" && !entry.suspended).length < 2) throw failure(409, "Forumet må ha minst én administrator.");
        target.role = body.role;
        audit(state, user, `role_${body.role}`, target.id);
        result = { ok: true };
      } else throw failure(404, "Denne funksjonen finnes ikke.", "not_found");

      if (cacheKey && deduplicated.has(action)) state.requests[cacheKey] = { action, fingerprint, resultId: result.post?.id || result.comment?.id || result.id || null, expiresAt: Date.now() + 24 * 3600000 };
      return result;
    });
    if (result.loggedOut) auth.clearSession(response);
    return result;
  }
  return { read, mutate };
}

module.exports = { createCommunity, buildView, safePost, safeComment, ownExport, consumeLimits, statusFor, CATEGORIES, POLICY_VERSION, failure };
