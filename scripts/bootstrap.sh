#!/usr/bin/env bash
# Prepares a fresh voltron-ui checkout for the apps that build against it
# (`file:../voltron-ui` and the crates' path deps): installs exactly the
# locked dependencies and builds dist/, which git doesn't track. CI and each
# app's release preflight run this before the app's own `npm ci`.
set -euo pipefail
cd "$(dirname "$0")/.."
npm ci
# Always build: prepare only builds a missing dist/, and a release must not
# ship a stale one.
npm run build
node -e '
const fs = require("node:fs");
const pkg = require("./package.json");
const targets = (v) => typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(targets) : [];
const missing = [pkg.main, pkg.types, ...targets(pkg.exports)].filter((f) => !fs.existsSync(f));
if (missing.length) { console.error("voltron-ui build is missing:", missing.join(", ")); process.exit(1); }
'
echo "voltron-ui is built: $(pwd)/dist"
