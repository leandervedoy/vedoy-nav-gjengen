"use strict";

// Bootstrap material is used only here. Application modules receive a validated
// environment copy with plaintext operational values, never the Shield keyring.
const CONFIG_CONTEXT = Object.freeze({ app: "nav-gjengen", environment: "production", purpose: "server-config" });
const SECRET_FIELDS = Object.freeze([
  "NEON_DATABASE_URL", "NAV_GJENGEN_SESSION_SECRET", "NAV_ADMIN_CLAIM_HASH",
  "NAV_ADMIN_CLAIM_EXPIRES", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY",
]);
const SECRET_SET = new Set(SECRET_FIELDS);
const resolvedEnvironments = new WeakSet();

function unavailable() {
  return Object.assign(new Error("Sikker serverkonfigurasjon er midlertidig utilgjengelig."), { status: 503, code: "config_unavailable" });
}
function own(object, property) { return Object.hasOwn(object, property); }
function object(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function requireString(value, minimum = 1, maximum = 4096) {
  if (typeof value !== "string" || value.length < minimum || value.length > maximum || /[\u0000-\u001f\u007f]/.test(value)) throw unavailable();
  return value;
}
function parseObject(input, maximum) {
  if (typeof input !== "string" || input.length < 2 || input.length > maximum) throw unavailable();
  const parsed = JSON.parse(input);
  if (!object(parsed)) throw unavailable();
  return parsed;
}
function decodeKeys(input) {
  const values = parseObject(input, 8192);
  const names = Object.keys(values);
  if (names.length < 1 || names.length > 8) throw unavailable();
  const keys = Object.create(null);
  try {
    for (const name of names) {
      if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(name) || ["constructor", "prototype", "__proto__"].includes(name)) throw unavailable();
      const encoded = values[name];
      if (typeof encoded !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(encoded)) throw unavailable();
      const key = Buffer.from(encoded, "base64url");
      if (key.length !== 32 || key.toString("base64url") !== encoded) { key.fill(0); throw unavailable(); }
      keys[name] = key;
    }
    return keys;
  } catch (error) {
    for (const key of Object.values(keys)) key.fill(0);
    throw error;
  }
}
function validateSecrets(secrets, env) {
  if (!object(secrets) || Object.keys(secrets).some((field) => !SECRET_SET.has(field))) throw unavailable();
  for (const value of Object.values(secrets)) requireString(value);
  requireString(secrets.NAV_GJENGEN_SESSION_SECRET, 32, 512);
  if (!/^[a-f0-9]{64}$/.test(secrets.NAV_ADMIN_CLAIM_HASH || "")) throw unavailable();
  if (own(secrets, "NAV_ADMIN_CLAIM_EXPIRES")) {
    const expiry = secrets.NAV_ADMIN_CLAIM_EXPIRES;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(expiry) || !Number.isFinite(Date.parse(expiry))) throw unavailable();
    const canonicalExpiry = expiry.replace(/(?:\.(\d{1,3}))?Z$/, (_, fraction = "") => `.${fraction.padEnd(3, "0")}Z`);
    if (new Date(expiry).toISOString() !== canonicalExpiry) throw unavailable();
    // An expired owner-claim link must not take the entire forum offline.
    // The claim endpoint independently enforces its expiry.
  }
  if (own(secrets, "NEON_DATABASE_URL")) {
    const url = new URL(secrets.NEON_DATABASE_URL);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname.endsWith(".neon.tech") ||
        !url.username || !url.password || url.hash || !["require", "verify-ca", "verify-full"].includes(url.searchParams.get("sslmode"))) throw unavailable();
  }
  for (const name of ["SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"]) {
    if (own(secrets, name)) requireString(secrets[name], 20, 4096);
  }
  const activeStore = env.NAV_GJENGEN_ACTIVE_STORE || "supabase";
  if (!["neon", "supabase"].includes(activeStore)) throw unavailable();
  if (activeStore === "neon" && !own(secrets, "NEON_DATABASE_URL")) throw unavailable();
  if (activeStore === "supabase") {
    if (!secrets.SUPABASE_SECRET_KEY && !secrets.SUPABASE_SERVICE_ROLE_KEY) throw unavailable();
    const url = new URL(requireString(env.SUPABASE_URL));
    if (url.protocol !== "https:" || !url.hostname.endsWith(".supabase.co") || url.username || url.password || url.search || url.hash || !["", "/"].includes(url.pathname)) throw unavailable();
  }
}

function resolveRuntimeEnv(env = process.env) {
  try {
    if (!object(env)) throw unavailable();
    if (resolvedEnvironments.has(env)) return env;
    const mandatory = env.VERCEL === "1" || own(env, "VERCEL_ENV") || env.NODE_ENV === "production" ||
      own(env, "VEDOY_SHIELD_SECRETS") || own(env, "VEDOY_SHIELD_KEYS");
    if (!mandatory) {
      const local = Object.freeze({ ...env });
      resolvedEnvironments.add(local);
      return local;
    }
    // This envelope belongs only to production. Never reuse production secrets
    // in a preview/development deployment, or guess an unknown Vercel target.
    if ((own(env, "VERCEL_ENV") && env.VERCEL_ENV !== "production") ||
        (env.VERCEL === "1" && env.VERCEL_ENV !== "production")) throw unavailable();
    const envelope = parseObject(env.VEDOY_SHIELD_SECRETS, 65536);
    const keys = decodeKeys(env.VEDOY_SHIELD_KEYS);
    let secrets;
    try {
      const { openSecrets } = require("./vendor/vedoy-shield/secrets.cjs");
      const decrypted = openSecrets(envelope, { keys, context: CONFIG_CONTEXT });
      secrets = parseObject(decrypted, 24576);
      validateSecrets(secrets, env);
    } finally {
      for (const key of Object.values(keys)) key.fill(0);
    }
    const resolved = { ...env };
    // Remove every raw secret first. An absent optional encrypted key must not
    // silently pick up an unencrypted legacy environment value.
    for (const field of SECRET_FIELDS) delete resolved[field];
    delete resolved.VEDOY_SHIELD_SECRETS;
    delete resolved.VEDOY_SHIELD_KEYS;
    Object.assign(resolved, secrets);
    Object.freeze(resolved);
    resolvedEnvironments.add(resolved);
    return resolved;
  } catch {
    // Never return crypto exceptions, JSON text, connection strings or key IDs.
    throw unavailable();
  }
}

module.exports = { resolveRuntimeEnv, CONFIG_CONTEXT };
