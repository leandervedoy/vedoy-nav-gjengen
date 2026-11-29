# Pinned Vedoy Shield source

This directory contains the exact Shield Secrets v1 implementation from
`leandervedoy/vedoy-vspe-transport-shield`, Node package version 0.4.0.

- Source commit: `1c5d2cf80cd67b923710979682297b63471e0a61`.
- Source file: `node/secrets.cjs`.
- SHA-256 of the vendored `secrets.cjs`: `071b9adf13c18814a78d1cbb6be7557b419b5783c9ed21941d64862b03a06722`.
- Licence: MIT, included as `LICENSE`.
- Format/API: see the exact upstream `SECRETS.md` beside this file.
- No application-specific modifications were made to the module.

Source: https://github.com/leandervedoy/vedoy-vspe-transport-shield/blob/1c5d2cf80cd67b923710979682297b63471e0a61/node/secrets.cjs

NAV-gjengen uses this new server-secrets extension to seal database and
authentication configuration before uploading it. It does not use the
experimental VSPE transport encryption or Rust snapshot format. The app's
`server/shield-config.js` validates allowed fields and refuses missing or
invalid configuration on Vercel. Keys and ciphertext never enter the static
asset allowlist.

This is an explicitly pinned source copy so production deployment does not
depend on an unpublished npm release, mutable Git branch, or install script.
To update it, review and test the upstream change, copy the implementation and
its MIT licence, and update this commit and checksum together.

The module has automated security and interoperability tests and has not had
an independent security audit. It encrypts server settings, not forum rows.
The Vercel runtime must possess the wrapping key to run the application.
