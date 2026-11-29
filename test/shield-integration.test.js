"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createStore } = require("../server/store");
const { createHandler } = require("../api/community");
const { sealConfig } = require("../infra/seal-config.cjs");

test("the production API authenticates with Shield secrets and fails closed on tampering", async () => {
  const raw = {
    APP_URL: "https://forum.example", NAV_GJENGEN_ACTIVE_STORE: "neon",
    NEON_DATABASE_URL: "postgresql://test:test@ep-test.eu-central-1.aws.neon.tech/test?sslmode=require",
    NAV_GJENGEN_SESSION_SECRET: crypto.randomBytes(32).toString("base64url"),
    NAV_ADMIN_CLAIM_HASH: crypto.createHash("sha256").update("synthetic-unused-owner-code").digest("hex"),
  };
  const envelope = sealConfig({ env: raw, kid: "integration-test" });
  const env = { APP_URL: raw.APP_URL, NAV_GJENGEN_ACTIVE_STORE: "neon", VERCEL: "1", VERCEL_ENV: "production", ...envelope };
  let data = {}; let version = 0;
  const store = createStore({ name: "isolated-test", read: async () => ({ data, version }), commit: async (expected, next) => {
    if (expected !== version) return { committed: false, version };
    data = structuredClone(next); version += 1; return { committed: true, version };
  } });
  const handler = createHandler({ store, env });
  const cookies = {};
  let csrf;
  async function request(activeHandler, method, body) {
    let status; let output; const responseHeaders = {};
    await activeHandler({ method, url: "/api/community", query: { action: "bootstrap" }, body,
      headers: { origin: env.APP_URL, "content-type": "application/json", "x-csrf-token": csrf, "x-forwarded-for": "192.0.2.200", cookie: Object.entries(cookies).map(([k,v]) => `${k}=${v}`).join("; ") },
    }, {
      setHeader(name, value) { responseHeaders[name] = value; }, getHeader(name) { return responseHeaders[name]; },
      status(code) { status = code; return this; }, json(value) { output = value; return this; },
    });
    for (const value of responseHeaders["Set-Cookie"] || []) {
      const [name, content] = value.split(";")[0].split("="); cookies[name] = content;
    }
    if (output?.csrfToken) csrf = output.csrfToken;
    return { status, output };
  }
  assert.equal((await request(handler, "GET")).status, 200);
  const registered = await request(handler, "POST", { action: "register", username: "shield_test_person", password: "synthetic-only-long-passphrase", termsAccepted: true });
  assert.equal(registered.status, 200);
  assert.equal(registered.output.user.username, "shield_test_person");
  const signedIn = await request(handler, "GET");
  assert.equal(signedIn.output.authenticated, true);
  assert.equal(JSON.stringify(signedIn.output).includes(raw.NAV_GJENGEN_SESSION_SECRET), false);
  const damaged = JSON.parse(env.VEDOY_SHIELD_SECRETS);
  damaged.tag = crypto.randomBytes(16).toString("base64url");
  const brokenHandler = createHandler({ store, env: { ...raw, ...env, VEDOY_SHIELD_SECRETS: JSON.stringify(damaged) } });
  const failed = await request(brokenHandler, "GET");
  assert.equal(failed.status, 503);
  assert.equal(failed.output.code, "config_unavailable");
  assert.equal(JSON.stringify(failed.output).includes(raw.NEON_DATABASE_URL), false);
});
