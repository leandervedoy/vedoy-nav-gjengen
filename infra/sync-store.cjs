#!/usr/bin/env node
"use strict";

const { createHash, randomUUID } = require("node:crypto");

function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}
function digest(data) { return createHash("sha256").update(canonical(data)).digest("hex"); }
function safeError(message) { return Object.assign(new Error(message), { userSafe: true }); }
function validateSnapshot(snapshot) {
  if (!snapshot || !Number.isSafeInteger(Number(snapshot.version)) || Number(snapshot.version) < 0 ||
      !snapshot.data || typeof snapshot.data !== "object" || Array.isArray(snapshot.data)) {
    throw safeError("The store returned an invalid snapshot. No transfer was performed.");
  }
  return { version: Number(snapshot.version), data: snapshot.data };
}
function summary(name, snapshot) {
  const value = validateSnapshot(snapshot);
  return {
    store: name, revision: value.version, sha256: digest(value.data),
    bytes: Buffer.byteLength(canonical(value.data)),
    writeLocked: value.data.system?.writeLocked === true,
    replica: value.data.system?.replica || null,
  };
}

/**
 * One explicit authoritative writer. backup produces a locked point-in-time
 * replica. cutover freezes the source before copying, verifies the copy, then
 * unlocks only the target. Old source deployments remain read-only.
 */
async function copyState({ from, to, source, target, expectedTargetVersion, mode, now = () => new Date().toISOString() }) {
  if (!["backup", "cutover"].includes(mode) || from === to) throw safeError("Choose backup or cutover between distinct stores.");
  let before = validateSnapshot(await source.read());
  const targetBefore = validateSnapshot(await target.read());
  if (targetBefore.version !== expectedTargetVersion) throw safeError("Target revision changed. Inspect both stores again; nothing was overwritten.");
  if (before.data.system?.writeLocked === true) throw safeError("Source is already locked. Resolve the previous transfer before starting another.");
  const transferId = randomUUID();

  if (mode === "cutover") {
    const frozen = structuredClone(before.data);
    frozen.system = { ...frozen.system, writeLocked: true, lockReason: "store-cutover", transferId, lockedAt: now(), cutoverTarget: to };
    const lock = await source.commit(before.version, frozen);
    if (!lock?.committed) throw safeError("Source changed before its write lock. Retry from a fresh inspection.");
    before = validateSnapshot(await source.read());
    if (before.data.system?.transferId !== transferId || before.data.system?.writeLocked !== true) {
      throw safeError("Source lock could not be verified. Transfer stopped; inspect the stores.");
    }
  }

  const sourceDigest = digest(before.data);
  const copied = structuredClone(before.data);
  copied.system = {
    ...copied.system,
    writeLocked: true,
    lockReason: "standby-replica",
    replica: { source: from, sourceRevision: before.version, sourceDigest, copiedAt: now(), transferId, mode },
  };
  const commit = await target.commit(targetBefore.version, copied);
  if (!commit?.committed) throw safeError("Target changed during transfer. The source may remain locked; inspect both stores before recovery.");
  let verified = validateSnapshot(await target.read());
  if (digest(verified.data) !== digest(copied)) throw safeError("Target verification failed. It remains locked. Do not switch the application.");

  if (mode === "cutover") {
    const sourceAfter = validateSnapshot(await source.read());
    if (sourceAfter.version !== before.version || digest(sourceAfter.data) !== sourceDigest) {
      throw safeError("Source changed while locked. The target remains locked; do not switch the application.");
    }
    const writable = structuredClone(verified.data);
    writable.system = {
      ...writable.system, writeLocked: false, lockReason: null,
      activeStore: to, lastCutoverAt: now(),
    };
    const unlocked = await target.commit(verified.version, writable);
    if (!unlocked?.committed) throw safeError("Target changed before activation. It may still be locked; inspect both stores.");
    verified = validateSnapshot(await target.read());
    if (digest(verified.data) !== digest(writable)) throw safeError("Final target verification failed. Do not change deployment settings.");
  }

  return {
    mode, transferId, sourceRevision: before.version, targetRevision: verified.version,
    sourceDigest, targetDigest: digest(verified.data), verified: true,
    sourceLocked: mode === "cutover", targetLocked: mode === "backup",
    next: mode === "cutover"
      ? `Set NAV_GJENGEN_ACTIVE_STORE=${to} and deploy. Keep ${from} locked until it is refreshed as the standby.`
      : "A point-in-time standby is ready. New source writes require another backup.",
  };
}

async function main(argv = process.argv.slice(2)) {
  const action = argv[0] || "inspect";
  const option = (name) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : undefined; };
  const { createAdapter } = require("../server/store.js");
  const adapter = (name) => createAdapter({ ...process.env, NAV_GJENGEN_ACTIVE_STORE: name });
  if (action === "inspect") {
    for (const name of ["neon", "supabase"]) {
      try { console.log(JSON.stringify(summary(name, await adapter(name).read()))); }
      catch { console.log(JSON.stringify({ store: name, status: "unavailable-or-not-configured" })); }
    }
    return;
  }
  const from = option("--from");
  const to = option("--to");
  const revision = option("--expected-target-version");
  if (!["neon", "supabase"].includes(from) || !["neon", "supabase"].includes(to) ||
      revision === undefined || !/^\d+$/.test(revision)) {
    throw safeError("Usage: node infra/sync-store.cjs backup|cutover --from neon|supabase --to neon|supabase --expected-target-version NUMBER");
  }
  if (from !== process.env.NAV_GJENGEN_ACTIVE_STORE) throw safeError("The source must match NAV_GJENGEN_ACTIVE_STORE.");
  const result = await copyState({ from, to, source: adapter(from), target: adapter(to), expectedTargetVersion: Number(revision), mode: action });
  console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.userSafe ? error.message : "Store operation failed. No credentials or database diagnostics are printed. Inspect both stores before retrying.");
    process.exitCode = 1;
  });
}
module.exports = { canonical, digest, summary, copyState };
