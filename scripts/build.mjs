// Builds dist/ without ever removing it: the library and its type
// declarations are built into a temporary folder, then each file is moved
// into dist/ (a rename replaces a file in one step) and files the new build
// no longer has are removed. An app whose tests read dist/ during a rebuild
// sees the old build or the new one, never a missing dist/. Chunks move
// before the entry files that import them.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const tmp = join(root, `.dist-build-${process.pid}`);
const bin = (name) => join(root, "node_modules", ".bin", name);
const run = (cmd, args) => execFileSync(bin(cmd), args, { cwd: root, stdio: "inherit" });

/** Every file under `dir`, as paths relative to it. */
function files(dir) {
  const out = [];
  const walk = (d) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const path = join(d, entry.name);
      if (entry.isDirectory()) walk(path);
      else out.push(relative(dir, path));
    }
  };
  walk(dir);
  return out;
}

/** The entry files package.json points at (paths relative to dist/). */
function entries() {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const targets = (v) =>
    typeof v === "string"
      ? [v]
      : v && typeof v === "object"
        ? Object.values(v).flatMap(targets)
        : [];
  return [pkg.main, pkg.types, ...targets(pkg.exports)];
}

/**
 * The order to move `files` (relative to dist/) in: everything else first
 * (the hashed chunks), then the entry files (`entryPaths`, as package.json
 * writes them), so an entry never lands before a chunk it imports.
 */
export function moveOrder(files, entryPaths) {
  const entry = new Set(entryPaths.map((p) => relative("dist", p)));
  return [...files.filter((f) => !entry.has(f)), ...files.filter((f) => entry.has(f))];
}

function build() {
  rmSync(tmp, { recursive: true, force: true });
  try {
    run("vite", ["build", "--outDir", tmp, "--emptyOutDir"]);
    run("tsc", ["-p", "tsconfig.build.json", "--outDir", tmp]);
    const fresh = files(tmp);
    mkdirSync(dist, { recursive: true });
    for (const file of moveOrder(fresh, entries())) {
      mkdirSync(dirname(join(dist, file)), { recursive: true });
      renameSync(join(tmp, file), join(dist, file));
    }
    const kept = new Set(fresh);
    for (const file of files(dist)) {
      if (!kept.has(file)) rmSync(join(dist, file));
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// Only when run as a script (importing it, as a test does, never builds).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) build();
