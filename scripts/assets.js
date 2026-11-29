"use strict";
// Explicit browser asset allowlist; database/infra/server sources never enter
// the public directory, even when a new server file is added to this repository.
module.exports = [
  "index.html", "app.js", "styles.css", "community.css", "icon.svg",
  "manifest.webmanifest", "vilkar.html", "rights.html", "rights.js",
  "rights.css", "rights-core.js", "data/rights-catalog.js",
];
