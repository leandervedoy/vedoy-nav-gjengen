"use strict";

const crypto = require("node:crypto");
const { promisify } = require("node:util");
const scrypt = promisify(crypto.scrypt);
const SESSION_COOKIE = "__Host-nav_session";
const CSRF_COOKIE = "__Host-nav_csrf";
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const now = () => Date.now();

function secret(env = process.env) {
  const value = env.NAV_GJENGEN_SESSION_SECRET;
  if (!value || value.length < 32) throw Object.assign(new Error("Innlogging er midlertidig utilgjengelig."), { status: 503, code: "auth_unavailable" });
  return value;
}

function digest(value, env = process.env) {
  return crypto.createHmac("sha256", secret(env)).update(String(value)).digest("hex");
}

function constantEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function cookies(header = "") {
  const result = Object.create(null);
  for (const part of String(header).split(";")) {
    const match = part.trim().match(/^([^=]+)=(.*)$/);
    if (match && !Object.hasOwn(result, match[1])) result[match[1]] = match[2];
  }
  return result;
}

function cookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function appendCookie(response, value) {
  const existing = response.getHeader?.("Set-Cookie");
  response.setHeader("Set-Cookie", [...(Array.isArray(existing) ? existing : existing ? [existing] : []), value]);
}

function clearSession(response) {
  appendCookie(response, cookie(SESSION_COOKIE, "", 0));
}

function csrfFor(request, response, env = process.env) {
  const input = cookies(request.headers?.cookie)[CSRF_COOKIE];
  if (input && /^[A-Za-z0-9_-]{43}\.[a-f0-9]{64}$/.test(input)) {
    const [random, signature] = input.split(".");
    if (constantEqual(signature, digest(`csrf:${random}`, env))) return input;
  }
  const random = crypto.randomBytes(32).toString("base64url");
  const value = `${random}.${digest(`csrf:${random}`, env)}`;
  appendCookie(response, cookie(CSRF_COOKIE, value, SESSION_SECONDS));
  return value;
}

function allowedOrigins(env = process.env) {
  const values = [env.APP_URL, ...[env.VERCEL_URL, env.VERCEL_PROJECT_PRODUCTION_URL].filter(Boolean).map((host) => `https://${host}`)];
  const origins = new Set();
  for (const value of values) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) origins.add(url.origin);
    } catch { /* Missing explicit origin is never inferred from a client header. */ }
  }
  return origins;
}

function requireCsrf(request, env = process.env) {
  if (!allowedOrigins(env).has(request.headers?.origin)) {
    throw Object.assign(new Error("Forespørselen kommer fra feil nettsted."), { status: 403, code: "origin" });
  }
  if (!String(request.headers?.["content-type"] || "").toLowerCase().startsWith("application/json")) {
    throw Object.assign(new Error("Forespørselen må bruke JSON."), { status: 415, code: "content_type" });
  }
  const input = cookies(request.headers?.cookie)[CSRF_COOKIE];
  const supplied = request.headers?.["x-csrf-token"];
  const [random = "", signature = ""] = String(input || "").split(".");
  if (!/^[A-Za-z0-9_-]{43}$/.test(random) || !constantEqual(signature, digest(`csrf:${random}`, env)) || !constantEqual(supplied, input)) {
    throw Object.assign(new Error("Siden har vært åpen lenge. Last den inn på nytt og prøv igjen."), { status: 403, code: "csrf" });
  }
}

function sessionUser(state, request, env = process.env) {
  const token = cookies(request.headers?.cookie)[SESSION_COOKIE];
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const session = state.sessions[digest(`session:${token}`, env)];
  if (!session || session.expiresAt <= now()) return null;
  const user = state.users[session.userId];
  return user && !user.suspended ? user : null;
}

function newSession(state, user, env = process.env) {
  const token = crypto.randomBytes(32).toString("base64url");
  const id = digest(`session:${token}`, env);
  const sessions = Object.entries(state.sessions).filter(([, s]) => s.userId === user.id).sort((a, b) => a[1].createdAt - b[1].createdAt);
  for (const [key] of sessions.slice(0, Math.max(0, sessions.length - 4))) delete state.sessions[key];
  state.sessions[id] = { userId: user.id, createdAt: now(), expiresAt: now() + SESSION_SECONDS * 1000 };
  return { token, cookie: cookie(SESSION_COOKIE, token, SESSION_SECONDS) };
}

function destroySessions(state, userId) {
  for (const [key, session] of Object.entries(state.sessions)) if (session.userId === userId) delete state.sessions[key];
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$32768$8$1$${salt}$${derived.toString("hex")}`;
}

async function verifyPassword(password, encoded) {
  const pieces = String(encoded || "").split("$");
  // An absent user takes the same KDF path, without an unbounded input cost.
  const valid = pieces.length === 6 && pieces[0] === "scrypt" && pieces[1] === "32768" && pieces[2] === "8" && pieces[3] === "1" && /^[a-f0-9]{32}$/.test(pieces[4]) && /^[a-f0-9]{128}$/.test(pieces[5]);
  const salt = valid ? pieces[4] : "0123456789abcdef0123456789abcdef";
  const derived = await scrypt(String(password).slice(0, 128), salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return valid && constantEqual(derived.toString("hex"), pieces[5]);
}

function recoveryKey() { return crypto.randomBytes(24).toString("base64url"); }
function publicUser(user) { return user ? { id: user.id, username: user.username, displayName: user.username, role: user.role, createdAt: user.createdAt } : null; }

module.exports = { SESSION_COOKIE, CSRF_COOKIE, SESSION_SECONDS, secret, digest, constantEqual, cookies, cookie, appendCookie, clearSession, csrfFor, requireCsrf, sessionUser, newSession, destroySessions, hashPassword, verifyPassword, recoveryKey, publicUser };
