#!/usr/bin/env node
/**
 * Single Source of Truth for QMF Shell REV synchronization & verification.
 *
 * Keeps all 3 locations in lockstep (both _src and dist):
 *   1. var REV = '<REV>'           in qmf-shell.js
 *   2. shell: '<REV>'              in qmf-shell.runtime.js
 *   3. <REV>                          in qmf-shell.rev
 *
 * Usage:
 *   node /opt/QMF/scripts/bump-shell.mjs --verify
 *   node /opt/QMF/scripts/bump-shell.mjs 2.2.96 [--dry-run] [--purge]
 *   node /opt/QMF/scripts/bump-shell.mjs --next-patch [--dry-run] [--purge]
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { execSync } from "child_process";
import { join, resolve } from "path";

const ROOT = resolve(import.meta.dirname, "..");
const SRC_SHELL = join(ROOT, "_src", "modules", "shell");
const DIST_TARGETS = [
  join(ROOT, "dist", "modules", "shell"),
  join(ROOT, "dist", "modules-v3", "shell"),
];
const CDN_BASE = process.env.QMF_CDN_BASE || "https://ui.quizzman.com";
const REV_RE = /^[0-9A-Za-z._+-]+$/;

function readTriple(dir) {
  const loaderPath = join(dir, "qmf-shell.js");
  const runtimePath = join(dir, "qmf-shell.runtime.js");
  const revPath = join(dir, "qmf-shell.rev");
  if (!existsSync(loaderPath) || !existsSync(runtimePath) || !existsSync(revPath)) {
    return { missing: true, dir };
  }
  const loaderSrc = readFileSync(loaderPath, "utf8");
  const runtimeSrc = readFileSync(runtimePath, "utf8");
  const revRaw = readFileSync(revPath, "utf8").trim().split(/\r?\n/)[0].trim();

  const mLoader = loaderSrc.match(/var\s+REV\s*=\s*['"]([^'"]+)['"]/);
  const mRuntime = runtimeSrc.match(/\bshell\s*:\s*['"]([^'"]+)['"]/);
  return {
    missing: false,
    dir,
    loader: mLoader ? mLoader[1] : null,
    runtime: mRuntime ? mRuntime[1] : null,
    rev: revRaw || null,
  };
}

function assertTriple(label, t) {
  if (t.missing) {
    console.error(`✗ [${label}] Missing shell files in ${t.dir}`);
    return { ok: false };
  }
  const ok = Boolean(t.loader && t.runtime && t.rev && t.loader === t.runtime && t.loader === t.rev);
  console.log(
    `${ok ? "✓" : "✗"} [${label}] loader=${t.loader} runtime=${t.runtime} rev=${t.rev}`
  );
  return { ok, rev: t.loader };
}

function verifyLive(expectedRev) {
  const fetchText = (path) =>
    execSync(`curl -fsSL --max-time 8 "${CDN_BASE}${path}?_=${Date.now()}"`, { encoding: "utf8" });

  const loaderSrc = fetchText("/qmf/dist/modules/shell/qmf-shell.js");
  const revLive = fetchText("/qmf/dist/modules/shell/qmf-shell.rev").trim().split(/\r?\n/)[0].trim();
  const mLoader = loaderSrc.match(/var\s+REV\s*=\s*['"]([^'"]+)['"]/);
  const loaderLive = mLoader ? mLoader[1] : null;
  const runtimeSrc = fetchText(`/qmf/dist/modules/shell/qmf-shell.runtime.js?v=${encodeURIComponent(loaderLive || "")}`);
  const mRuntime = runtimeSrc.match(/\bshell\s*:\s*['"]([^'"]+)['"]/);
  const runtimeLive = mRuntime ? mRuntime[1] : null;

  const ok =
    Boolean(loaderLive && runtimeLive && revLive) &&
    loaderLive === runtimeLive &&
    loaderLive === revLive &&
    (!expectedRev || loaderLive === expectedRev);

  console.log(
    `${ok ? "✓" : "✗"} [live ${CDN_BASE}] loader=${loaderLive} runtime=${runtimeLive} rev=${revLive}`
  );
  return ok;
}

function nextPatch(rev) {
  const parts = String(rev || "").split(".");
  if (parts.length < 2 || !/^\d+$/.test(parts[parts.length - 1])) {
    throw new Error(`Cannot auto-increment REV "${rev}"`);
  }
  parts[parts.length - 1] = String(Number(parts[parts.length - 1]) + 1);
  return parts.join(".");
}

function main() {
  const args = process.argv.slice(2);
  const verifyOnly = args.includes("--verify") || args.includes("--verify-only");
  const dryRun = args.includes("--dry-run");
  const doPurge = args.includes("--purge");
  const useNextPatch = args.includes("--next-patch");
  const skipLive = args.includes("--skip-live");

  const srcBefore = readTriple(SRC_SHELL);

  if (verifyOnly) {
    let allOk = true;
    const rSrc = assertTriple("_src", srcBefore);
    if (!rSrc.ok) allOk = false;

    for (const d of DIST_TARGETS) {
      if (!existsSync(d)) continue;
      const r = assertTriple(d.replace(ROOT + "/", ""), readTriple(d));
      if (!r.ok || (rSrc.rev && r.rev !== rSrc.rev)) {
        if (r.ok && rSrc.rev && r.rev !== rSrc.rev) {
          console.error(`✗ [drift] ${d} REV (${r.rev}) != _src REV (${rSrc.rev})`);
        }
        allOk = false;
      }
    }
    if (!skipLive) {
      try {
        if (!verifyLive(rSrc.rev)) allOk = false;
      } catch (err) {
        console.error(`✗ [live] ${err.message}`);
        allOk = false;
      }
    }
    process.exit(allOk ? 0 : 1);
  }

  let targetRev = args.find((a) => !a.startsWith("-"));
  if (useNextPatch) {
    if (!srcBefore.loader) {
      console.error("Cannot determine current REV from _src/modules/shell/qmf-shell.js");
      process.exit(1);
    }
    targetRev = nextPatch(srcBefore.loader);
  }
  if (!targetRev || !REV_RE.test(targetRev)) {
    console.error("Usage: bump-shell.mjs --verify | <REV> [--dry-run] [--purge] | --next-patch");
    process.exit(1);
  }

  console.log(`${dryRun ? "[dry-run] " : ""}Bumping qmf-shell REV: ${srcBefore.loader} → ${targetRev}`);

  const loaderPath = join(SRC_SHELL, "qmf-shell.js");
  const runtimePath = join(SRC_SHELL, "qmf-shell.runtime.js");
  const revPath = join(SRC_SHELL, "qmf-shell.rev");

  const loaderOrig = readFileSync(loaderPath, "utf8");
  const runtimeOrig = readFileSync(runtimePath, "utf8");

  if (!/var\s+REV\s*=\s*['"][^'"]+['"]/.test(loaderOrig)) {
    console.error("Pattern var REV = '...' not found in qmf-shell.js");
    process.exit(1);
  }
  if (!/\bshell\s*:\s*['"][^'"]+['"]/.test(runtimeOrig)) {
    console.error("Pattern shell: '...' not found in qmf-shell.runtime.js");
    process.exit(1);
  }

  const loaderNew = loaderOrig.replace(/var\s+REV\s*=\s*['"][^'"]+['"]/, `var REV = '${targetRev}'`);
  const runtimeNew = runtimeOrig.replace(/\bshell\s*:\s*['"][^'"]+['"]/, `shell: '${targetRev}'`);

  if (!dryRun) {
    writeFileSync(loaderPath, loaderNew, "utf8");
    writeFileSync(runtimePath, runtimeNew, "utf8");
    writeFileSync(revPath, `${targetRev}\n`, "utf8");

    for (const d of DIST_TARGETS) {
      mkdirSync(d, { recursive: true });
      copyFileSync(loaderPath, join(d, "qmf-shell.js"));
      copyFileSync(runtimePath, join(d, "qmf-shell.runtime.js"));
      copyFileSync(revPath, join(d, "qmf-shell.rev"));
    }

    const checkSrc = assertTriple("_src", readTriple(SRC_SHELL));
    const checkDist = assertTriple("dist/modules/shell", readTriple(DIST_TARGETS[0]));
    if (!checkSrc.ok || !checkDist.ok || checkSrc.rev !== targetRev || checkDist.rev !== targetRev) {
      console.error("✗ Post-write verification failed!");
      process.exit(1);
    }

    if (doPurge) {
      const purgeScript = join(ROOT, "scripts", "purge-cf-cdn.mjs");
      if (existsSync(purgeScript)) {
        console.log("→ Running purge-cf-cdn.mjs...");
        execSync(`node "${purgeScript}"`, { stdio: "inherit" });
      }
    }
    if (!skipLive) {
      const liveOk = verifyLive(targetRev);
      if (!liveOk) process.exit(1);
    }
  } else {
    console.log("  would update _src/modules/shell/{qmf-shell.js,qmf-shell.runtime.js,qmf-shell.rev}");
    console.log("  would sync to dist/modules/shell and dist/modules-v3/shell");
  }
}

main();
