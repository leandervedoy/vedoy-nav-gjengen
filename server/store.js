"use strict";

const { resolveRuntimeEnv } = require("./shield-config");

// One explicitly selected writer. Recovering Supabase must not silently serve
// an old snapshot while Neon receives new writes. See infra/sync-store.cjs.
class StoreUnavailable extends Error {
  constructor() {
    super("Lagringen er midlertidig utilgjengelig. Prøv igjen litt senere.");
    this.status = 503;
    this.code = "storage_unavailable";
  }
}

function initialState(input = {}) {
  const collections = ["users", "posts", "comments", "votes", "saved", "hidden", "blocks", "preferences", "notifications", "reports", "sessions", "rates", "audit", "requests"];
  const state = { schemaVersion: 1, adminClaimed: false, createdAt: new Date().toISOString(), ...input };
  for (const key of collections) {
    if (!state[key] || typeof state[key] !== "object" || Array.isArray(state[key])) state[key] = {};
  }
  return state;
}

function createAdapter(env = process.env) {
  env = resolveRuntimeEnv(env);
  const activeStore = env.NAV_GJENGEN_ACTIVE_STORE || "supabase";
  if (!["neon", "supabase"].includes(activeStore)) throw new StoreUnavailable();
  if (activeStore === "neon") {
    if (!env.NEON_DATABASE_URL) throw new StoreUnavailable();
    const { neon } = require("@neondatabase/serverless");
    const sql = neon(env.NEON_DATABASE_URL);
    return {
      name: "neon",
      async read() {
        const rows = await sql.query("select public.nav_gjengen_read_state() as result", [], { fetchOptions: { signal: AbortSignal.timeout(12000) } });
        return rows[0]?.result;
      },
      async commit(version, data) {
        const rows = await sql.query("select public.nav_gjengen_commit_state($1::bigint, $2::jsonb) as result", [String(version), JSON.stringify(data)], { fetchOptions: { signal: AbortSignal.timeout(12000) } });
        return rows[0]?.result;
      },
    };
  }
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !url.startsWith("https://")) throw new StoreUnavailable();
  async function rpc(name, body) {
    const result = await fetch(`${url.replace(/\/$/, "")}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
    if (!result.ok) throw new StoreUnavailable();
    return result.json();
  }
  return {
    name: "supabase",
    read: () => rpc("nav_gjengen_read_state", {}),
    commit: (version, data) => rpc("nav_gjengen_commit_state", { expected_version: version, next_data: data }),
  };
}

function createStore(adapter) {
  async function read() {
    try {
      const snapshot = await adapter.read();
      if (!snapshot || !Number.isSafeInteger(Number(snapshot.version)) || !snapshot.data || typeof snapshot.data !== "object") throw new StoreUnavailable();
      return { version: Number(snapshot.version), state: initialState(snapshot.data) };
    } catch (error) {
      // Never expose driver errors, connection strings or database internals.
      throw error instanceof StoreUnavailable ? error : new StoreUnavailable();
    }
  }
  async function transact(change) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const { version, state } = await read();
      if (state.system?.writeLocked === true) {
        throw Object.assign(new Error("Forumet vedlikeholdes akkurat nå. Du kan lese, men prøv å lagre igjen litt senere."), { status: 503, code: "maintenance" });
      }
      const result = await change(state);
      if (Buffer.byteLength(JSON.stringify(state), "utf8") > 15 * 1024 * 1024) {
        const error = new Error("Forumet trenger mer lagringskapasitet. Kontakt administrator.");
        error.status = 503;
        error.code = "capacity";
        throw error;
      }
      let saved;
      try { saved = await adapter.commit(version, state); }
      catch { throw new StoreUnavailable(); }
      if (saved?.committed === true) return result;
      if (!saved || saved.committed !== false) throw new StoreUnavailable();
      await new Promise((resolve) => setTimeout(resolve, 8 + Math.random() * 35));
    }
    const error = new Error("Mange skriver samtidig. Prøv igjen om et øyeblikk.");
    error.status = 409;
    error.code = "write_conflict";
    throw error;
  }
  return { read, transact, name: adapter.name };
}

let singleton;
function getStore() {
  if (!singleton) singleton = createStore(createAdapter());
  return singleton;
}

module.exports = { StoreUnavailable, initialState, createAdapter, createStore, getStore };
