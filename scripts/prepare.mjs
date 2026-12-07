// npm runs `prepare` on voltron-ui's own `npm ci`/`npm install`, and also
// when an app installs it with `file:../voltron-ui` (npm links run their
// prepare). So it only builds when it has to and can:
// - dist/ is already built: nothing to do (an app install never rebuilds
//   voltron-ui under a running build:watch);
// - dist/ is missing and voltron-ui's own tools (vite) are installed: build;
// - otherwise (an app installing a fresh, never-installed checkout): stop
//   with a hint to run scripts/bootstrap.sh.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const BOOTSTRAP_HINT =
  "voltron-ui isn't built: run ../voltron-ui/scripts/bootstrap.sh (npm ci and a build in voltron-ui), then install again.";

/** What prepare does, given whether dist/ is built and vite is installed. */
export function decide({ distBuilt, viteInstalled }) {
  if (distBuilt) return "skip";
  return viteInstalled ? "build" : "fail";
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const action = decide({
    distBuilt: existsSync(join(root, "dist", "index.js")),
    viteInstalled: existsSync(join(root, "node_modules", ".bin", "vite")),
  });
  if (action === "build") {
    execFileSync(process.execPath, [join(root, "scripts", "build.mjs")], {
      cwd: root,
      stdio: "inherit",
    });
  } else if (action === "fail") {
    console.error(BOOTSTRAP_HINT);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
