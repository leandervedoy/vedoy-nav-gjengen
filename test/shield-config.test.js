"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { resolveRuntimeEnv, CONFIG_CONTEXT } = require("../server/shield-config");
const { sealSecrets } = require("../server/vendor/vedoy-shield/secrets.cjs");

const SYNTHETIC_SECRETS = Object.freeze({
  NEON_DATABASE_URL: "postgresql://synthetic_user:synthetic_password@ep-synthetic.eu-central-1.aws.neon.tech/nav_test?sslmode=require",
  NAV_GJENGEN_SESSION_SECRET: "synthetic-session-secret-for-unit-tests-only-123456789",
  NAV_ADMIN_CLAIM_HASH: "a".repeat(64),
  NAV_ADMIN_CLAIM_EXPIRES: "2020-01-01T00:00:00.000Z",
});
function fixture({ secrets = SYNTHETIC_SECRETS, context = CONFIG_CONTEXT, overrides = {}, kid = "test-key-1" } = {}) {
  const key = crypto.randomBytes(32);
  return {
    NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production",
    APP_URL: "https://forum.example", NAV_GJENGEN_ACTIVE_STORE: "neon",
    VEDOY_SHIELD_SECRETS: JSON.stringify(sealSecrets(JSON.stringify(secrets), { key, kid, context })),
    VEDOY_SHIELD_KEYS: JSON.stringify({ [kid]: key.toString("base64url") }),
    ...overrides,
  };
}
function unavailable(operation) {
  assert.throws(operation, (error) => {
    assert.equal(error.status, 503);
    assert.equal(error.code, "config_unavailable");
    assert.equal(error.message, "Sikker serverkonfigurasjon er midlertidig utilgjengelig.");
    assert.equal(error.cause, undefined);
    return true;
  });
}

test("local raw environments are copied without mutating input", () => {
  const env = { NODE_ENV: "test", NAV_GJENGEN_SESSION_SECRET: "local-secret", APP_URL: "http://localhost:3000" };
  const resolved = resolveRuntimeEnv(env);
  assert.notEqual(resolved, env);
  assert.deepEqual(resolved, env);
  assert.equal(resolveRuntimeEnv(resolved), resolved);
  assert.equal(Object.isFrozen(resolved), true);
});

test("production decrypts only allowed secrets and strips bootstrap material", () => {
  const env = fixture({ overrides: { NEON_DATABASE_URL: "raw-value-must-not-win", SUPABASE_SECRET_KEY: "raw-optional-must-not-leak" } });
  const original = { ...env };
  const resolved = resolveRuntimeEnv(env);
  assert.equal(resolved.NEON_DATABASE_URL, SYNTHETIC_SECRETS.NEON_DATABASE_URL);
  assert.equal(resolved.NAV_GJENGEN_SESSION_SECRET, SYNTHETIC_SECRETS.NAV_GJENGEN_SESSION_SECRET);
  assert.equal(resolved.NAV_ADMIN_CLAIM_HASH, SYNTHETIC_SECRETS.NAV_ADMIN_CLAIM_HASH);
  assert.equal(resolved.NAV_ADMIN_CLAIM_EXPIRES, SYNTHETIC_SECRETS.NAV_ADMIN_CLAIM_EXPIRES);
  assert.equal(resolved.APP_URL, env.APP_URL);
  assert.equal(resolved.VEDOY_SHIELD_KEYS, undefined);
  assert.equal(resolved.VEDOY_SHIELD_SECRETS, undefined);
  assert.equal(resolved.SUPABASE_SECRET_KEY, undefined);
  assert.deepEqual(env, original);
  assert.equal(resolveRuntimeEnv(resolved), resolved);
});

test("JSON whitespace in a valid envelope and keyring is accepted", () => {
  const env = fixture();
  env.VEDOY_SHIELD_SECRETS = JSON.stringify(JSON.parse(env.VEDOY_SHIELD_SECRETS), null, 2);
  env.VEDOY_SHIELD_KEYS = JSON.stringify(JSON.parse(env.VEDOY_SHIELD_KEYS), null, 2);
  assert.equal(resolveRuntimeEnv(env).NEON_DATABASE_URL, SYNTHETIC_SECRETS.NEON_DATABASE_URL);
});

test("each production or Shield trigger fails closed when bootstrap is missing", () => {
  for (const trigger of [{ VERCEL: "1" }, { VERCEL_ENV: "production" }, { NODE_ENV: "production" }, { VEDOY_SHIELD_SECRETS: "" }, { VEDOY_SHIELD_KEYS: "" }]) {
    unavailable(() => resolveRuntimeEnv({ ...SYNTHETIC_SECRETS, ...trigger }));
  }
});

test("preview and development cannot use the production envelope", () => {
  for (const environment of ["preview", "development", "", "unknown"]) {
    unavailable(() => resolveRuntimeEnv(fixture({ overrides: { VERCEL_ENV: environment } })));
  }
  const missingTarget = fixture(); delete missingTarget.VERCEL_ENV;
  unavailable(() => resolveRuntimeEnv(missingTarget));
});

test("wrong key, unknown key, malformed envelope and altered ciphertext share one safe failure", () => {
  const wrongKey = fixture();
  wrongKey.VEDOY_SHIELD_KEYS = JSON.stringify({ "test-key-1": crypto.randomBytes(32).toString("base64url") });
  unavailable(() => resolveRuntimeEnv(wrongKey));
  const unknownKey = fixture();
  unknownKey.VEDOY_SHIELD_KEYS = JSON.stringify({ "different-key": crypto.randomBytes(32).toString("base64url") });
  unavailable(() => resolveRuntimeEnv(unknownKey));
  unavailable(() => resolveRuntimeEnv(fixture({ overrides: { VEDOY_SHIELD_SECRETS: "not-json" } })));
  unavailable(() => resolveRuntimeEnv(fixture({ overrides: { VEDOY_SHIELD_SECRETS: "[]" } })));
  const tampered = fixture();
  const envelope = JSON.parse(tampered.VEDOY_SHIELD_SECRETS);
  envelope.ciphertext = "A" + String(envelope.ciphertext).slice(1);
  if (envelope.ciphertext === JSON.parse(tampered.VEDOY_SHIELD_SECRETS).ciphertext) envelope.ciphertext = "B" + envelope.ciphertext.slice(1);
  tampered.VEDOY_SHIELD_SECRETS = JSON.stringify(envelope);
  unavailable(() => resolveRuntimeEnv(tampered));
});

test("context authentication prevents cross-app and cross-environment config reuse", () => {
  unavailable(() => resolveRuntimeEnv(fixture({ context: { ...CONFIG_CONTEXT, app: "another-app" } })));
  unavailable(() => resolveRuntimeEnv(fixture({ context: { ...CONFIG_CONTEXT, environment: "preview" } })));
  unavailable(() => resolveRuntimeEnv(fixture({ context: { ...CONFIG_CONTEXT, purpose: "backup" } })));
});

test("unknown decrypted fields and missing or invalid required secrets are rejected", () => {
  unavailable(() => resolveRuntimeEnv(fixture({ secrets: { ...SYNTHETIC_SECRETS, ADMIN_ROLE: "admin" } })));
  unavailable(() => resolveRuntimeEnv(fixture({ secrets: { ...SYNTHETIC_SECRETS, NAV_ADMIN_CLAIM_HASH: "not-a-hash" } })));
  unavailable(() => resolveRuntimeEnv(fixture({ secrets: { ...SYNTHETIC_SECRETS, NAV_GJENGEN_SESSION_SECRET: "short" } })));
  unavailable(() => resolveRuntimeEnv(fixture({ secrets: { ...SYNTHETIC_SECRETS, NAV_ADMIN_CLAIM_EXPIRES: "not-a-date" } })));
  unavailable(() => resolveRuntimeEnv(fixture({ secrets: { ...SYNTHETIC_SECRETS, NAV_ADMIN_CLAIM_EXPIRES: "2026-02-30T12:00:00Z" } })));
  const withoutDatabase = { ...SYNTHETIC_SECRETS }; delete withoutDatabase.NEON_DATABASE_URL;
  unavailable(() => resolveRuntimeEnv(fixture({ secrets: withoutDatabase, overrides: { NEON_DATABASE_URL: SYNTHETIC_SECRETS.NEON_DATABASE_URL } })));
  unavailable(() => resolveRuntimeEnv(fixture({ secrets: { ...SYNTHETIC_SECRETS, NEON_DATABASE_URL: "https://neon.tech.invalid/credentials" } })));
});

test("keyring parsing rejects short, padded, noncanonical and dangerous key names", () => {
  const variants = ["[]", "{}", JSON.stringify({ test: "tiny" }), JSON.stringify({ test: crypto.randomBytes(32).toString("base64") }), '{"__proto__":"' + "A".repeat(43) + '"}'];
  for (const value of variants) unavailable(() => resolveRuntimeEnv(fixture({ overrides: { VEDOY_SHIELD_KEYS: value } })));
});

test("the selected Supabase store requires encrypted service credentials and its HTTPS origin", () => {
  const payload = { ...SYNTHETIC_SECRETS, SUPABASE_SECRET_KEY: "sb_secret_synthetic_test_only_1234567890" };
  const configured = fixture({ secrets: payload, overrides: { NAV_GJENGEN_ACTIVE_STORE: "supabase", SUPABASE_URL: "https://synthetic.supabase.co" } });
  assert.equal(resolveRuntimeEnv(configured).SUPABASE_SECRET_KEY, payload.SUPABASE_SECRET_KEY);
  unavailable(() => resolveRuntimeEnv(fixture({ overrides: { NAV_GJENGEN_ACTIVE_STORE: "supabase", SUPABASE_URL: "https://synthetic.supabase.co", SUPABASE_SECRET_KEY: payload.SUPABASE_SECRET_KEY } })));
  unavailable(() => resolveRuntimeEnv({ ...configured, SUPABASE_URL: "http://synthetic.supabase.co" }));
  unavailable(() => resolveRuntimeEnv(fixture({ overrides: { NAV_GJENGEN_ACTIVE_STORE: "unrecognized" } })));
});
