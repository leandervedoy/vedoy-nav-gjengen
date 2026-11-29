"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const assets = require("./assets");
const root = path.resolve(__dirname, "..");
const output = path.join(root, "public");

(async () => {
  await fs.rm(output, { recursive: true, force: true });
  for (const asset of assets) {
    const source = path.join(root, asset);
    const target = path.join(output, asset);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(source, target);
  }
  console.log(`${assets.length} offentlige filer klare.`);
})().catch(() => { console.error("Bygget mangler en offentlig fil. Kontroller scripts/assets.js."); process.exitCode = 1; });
