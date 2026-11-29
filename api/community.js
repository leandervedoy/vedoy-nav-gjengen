"use strict";

const { getStore } = require("../server/store");
const { createCommunity, failure } = require("../server/community");
const { csrfFor, requireCsrf } = require("../server/auth");
const { resolveRuntimeEnv } = require("../server/shield-config");

function createHandler({ store, env = process.env } = {}) {
  return async function handler(request, response) {
    response.setHeader("Cache-Control", "private, no-store, max-age=0");
    response.setHeader("Pragma", "no-cache");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Vary", "Cookie");
    try {
      if (!["GET", "POST"].includes(request.method)) {
        response.setHeader("Allow", "GET, POST");
        throw failure(405, "Metoden støttes ikke.", "method_not_allowed");
      }
      const runtimeEnv = resolveRuntimeEnv(env);
      const service = createCommunity({ store: store || getStore(), env: runtimeEnv });
      const csrfToken = csrfFor(request, response, runtimeEnv);
      if (request.method === "GET") {
        const query = request.query || Object.fromEntries(new URL(request.url, runtimeEnv.APP_URL).searchParams);
        const result = await service.read(request, String(query.action || "bootstrap"), query);
        return response.status(200).json({ ...result, csrfToken });
      }
      requireCsrf(request, runtimeEnv);
      if (Number(request.headers?.["content-length"]) > 32 * 1024) throw failure(413, "Forespørselen er for stor.", "body_too_large");
      const body = request.body;
      if (!body || typeof body !== "object" || Array.isArray(body) || Buffer.byteLength(JSON.stringify(body)) > 32 * 1024) throw failure(400, "Forespørselen er ugyldig.");
      const action = String(body.action || "");
      const result = await service.mutate(request, response, action, body);
      return response.status(200).json({ ...result, csrfToken });
    } catch (error) {
      if (error.retryAfter) response.setHeader("Retry-After", String(error.retryAfter));
      const status = error.status && error.status >= 400 && error.status <= 599 ? error.status : 500;
      // Application errors are safe messages. Unexpected driver/runtime details
      // are intentionally not returned and may contain secrets or personal data.
      return response.status(status).json({ ok: false, error: status === 500 ? "Noe gikk galt. Prøv igjen om litt." : error.message, code: error.code || "server_error" });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
