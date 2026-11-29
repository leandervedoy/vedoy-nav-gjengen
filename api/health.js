"use strict";
const { getStore } = require("../server/store");

module.exports = async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "GET") return response.status(405).json({ ok: false });
  try {
    const { state } = await getStore().read();
    return response.status(200).json({ ok: true, database: "connected", readOnly: state.system?.writeLocked === true });
  } catch {
    return response.status(503).json({ ok: false, database: "unavailable" });
  }
};
