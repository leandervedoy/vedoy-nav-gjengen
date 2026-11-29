#!/usr/bin/env node
"use strict";

// Local administration only. Never imported by a browser or a build step.
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { sealSecrets } = require("../server/vendor/vedoy-shield/secrets.cjs");
const { resolveRuntimeEnv, CONFIG_CONTEXT } = require("../server/shield-config");

function sealConfig({ env, kid }) {
  const names = ["NEON_DATABASE_URL", "NAV_GJENGEN_SESSION_SECRET", "NAV_ADMIN_CLAIM_HASH", "NAV_ADMIN_CLAIM_EXPIRES", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"];
  const secrets = Object.fromEntries(names.filter((name) => env[name]).map((name) => [name, env[name]]));
  const key = randomBytes(32);
  try {
    const envelope = sealSecrets(JSON.stringify(secrets), { key, kid, context: CONFIG_CONTEXT });
    const result = {
      VEDOY_SHIELD_SECRETS: JSON.stringify(envelope),
      VEDOY_SHIELD_KEYS: JSON.stringify({ [kid]: key.toString("base64url") }),
    };
    // Check the exact deployed decoding path before creating an output file.
    resolveRuntimeEnv({ ...env, VERCEL: "1", VERCEL_ENV: "production", ...result });
    return result;
  } finally {
    key.fill(0);
  }
}

function main(argv = process.argv.slice(2), env = process.env) {
  const option = (name) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : undefined; };
  const output = option("--out");
  const kid = option("--kid");
  if (!output || !kid || argv.length !== 4 || !argv.includes("--out") || !argv.includes("--kid")) {
    throw new Error("Usage: node --env-file=.env infra/seal-config.cjs --out PRIVATE_PATH --kid KEY_ID");
  }
  const requested = path.resolve(output);
  const target = path.join(fs.realpathSync(path.dirname(requested)), path.basename(requested));
  const repo = fs.realpathSync(path.resolve(__dirname, ".."));
  if (target === repo || target.startsWith(`${repo}${path.sep}`)) throw new Error("Write the private bundle outside the repository.");
  const bundle = sealConfig({ env, kid });
  fs.writeFileSync(target, `${JSON.stringify(bundle, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  return { written: true, mode: "0600", variables: Object.keys(bundle) };
}

if (require.main === module) {
  try { console.log(JSON.stringify(main())); }
  catch { console.error("Shield configuration was not written. Check the private input, output path and key ID. Existing files are never overwritten."); process.exitCode = 1; }
}
module.exports = { sealConfig, main };
