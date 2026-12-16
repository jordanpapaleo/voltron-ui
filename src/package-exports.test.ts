// The package's entry points live in dist/, which git ignores: a fresh clone
// only has them once `npm ci` (its `prepare`) or `npm run build` has run.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { moveOrder } from "../scripts/build.mjs";
import { BOOTSTRAP_HINT, decide } from "../scripts/prepare.mjs";

const root = resolve(__dirname, "..");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));

function targets(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value && typeof value === "object") return Object.values(value).flatMap(targets);
  return [];
}

describe("package.json", () => {
  it("prepares through the guarded script", () => {
    // npm runs a linked package's prepare when an app installs
    // file:../voltron-ui, so it must not blindly rebuild.
    expect(pkg.scripts.prepare).toBe("node scripts/prepare.mjs");
  });

  it("never deletes dist before the new build is ready", () => {
    // A consumer (an app's tests) reading dist mid-build must not find it gone.
    expect(pkg.scripts.build).not.toMatch(/rm\s+-rf\s+dist/);
  });

  it("has every export target on disk after a build", () => {
    const files = [pkg.main, pkg.types, ...targets(pkg.exports)];
    const missing = files.filter((f) => !existsSync(resolve(root, f)));
    expect(missing).toEqual([]);
  });
});

describe("prepare", () => {
  it("does nothing when dist is already built", () => {
    expect(decide({ distBuilt: true, viteInstalled: true })).toBe("skip");
    expect(decide({ distBuilt: true, viteInstalled: false })).toBe("skip");
  });

  it("builds a missing dist when voltron-ui's own tools are installed", () => {
    expect(decide({ distBuilt: false, viteInstalled: true })).toBe("build");
  });

  it("stops with a bootstrap hint when it can't build", () => {
    // An app installing a fresh, never-installed sibling checkout.
    expect(decide({ distBuilt: false, viteInstalled: false })).toBe("fail");
    expect(BOOTSTRAP_HINT).toContain("scripts/bootstrap.sh");
  });
});

describe("build", () => {
  it("moves chunks before the entry files that import them", () => {
    const order = moveOrder(
      [
        "chat.js",
        "client-BkLECe4c.js",
        "chat/index.d.ts",
        "index.js",
        "themes-a1.js",
        "voltron.css",
      ],
      ["./dist/index.js", "./dist/chat.js", "./dist/chat/index.d.ts", "./dist/voltron.css"],
    );
    expect(order.slice(0, 2).sort()).toEqual(["client-BkLECe4c.js", "themes-a1.js"]);
    expect(order.slice(2).sort()).toEqual(
      ["chat.js", "chat/index.d.ts", "index.js", "voltron.css"].sort(),
    );
  });
});
