#!/usr/bin/env node
// .vercelignore against what the deployed app needs (Dec 21 QA, TM-15). Free, no browser, no network.
//
//   node scripts/qa/vercelignore-tests.mjs
//
// Production served repository files that are not part of the app (docs, notes, experiment data, CI
// workflows), because the whole repo is the static root and .vercelignore listed only scripts/. The
// repo is public, so that was untidy rather than a leak. .vercelignore now leaves them out.
//
// The risk is the other direction: a path in .vercelignore is removed from the deployment for the
// serverless functions too. Ignoring something a function imports, or a file the page fetches, breaks
// production, and nothing else in `npm test` would notice (tests run from the full repo). So:
// 1. .vercelignore holds plain paths only, and every line matches something or is a known local-only folder.
// 2. Nothing a deployment needs is ignored: every api/*.mjs and its whole import graph, index.html and
//    everything it links and imports, and every file path the browser code names (the Example Profile's
//    /data/example-profile.json is fetched at runtime). See scripts/qa/lib/deploy-files.mjs for how the
//    set is found, and its limits.
// 3. The files that prompted this stay out of the deployment.
//
// This models .vercelignore. It cannot run Vercel: after the first deployment with a changed
// .vercelignore, check production itself (the app loads, /api/* answer, the Example Profile opens, and
// /docs/HANDOFF.md is a 404).

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSuite } from "./lib/assert.mjs";
import { ignoreMatch, neededFiles, parseVercelIgnore } from "./lib/deploy-files.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const { check, eq, finish } = createSuite("vercelignore tests");

// ---- 1. the file itself -----------------------------------------------------------------------------
const { rules, problems: ruleProblems } = parseVercelIgnore(readFileSync(join(ROOT, ".vercelignore"), "utf8"));
check(".vercelignore holds plain paths only", ruleProblems.length === 0, ruleProblems.join("; "));
check(".vercelignore still leaves out scripts/", rules.some((rule) => rule.path === "scripts"));

// Folders that exist only on some machines (docs/HANDOFF.md: kept out of git through .git/info/exclude).
// A CLI deploy from such a checkout would upload them, so they are listed even though git never has them.
const LOCAL_ONLY = new Set(["research_notes", "reports"]);
for (const rule of rules) {
  check(`"${rule.raw}" names something in the repo`, existsSync(join(ROOT, rule.path)) || LOCAL_ONLY.has(rule.path), "nothing at that path: a typo would silently ignore nothing");
}

// ---- 2. nothing the deployment needs is ignored -------------------------------------------------------
const { needed, fn, browser } = neededFiles(ROOT);

check("the scan could follow every import and file reference", fn.problems.length + browser.problems.length === 0, [...fn.problems, ...browser.problems].slice(0, 6).join("; "));

// The scan has to be seeing the real app, or "nothing needed is ignored" would pass by finding nothing.
const vercelConfig = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8"));
check("every function configured in vercel.json is a function the scan found", Object.keys(vercelConfig.functions ?? {}).every((file) => fn.entries.includes(file)), Object.keys(vercelConfig.functions ?? {}).filter((file) => !fn.entries.includes(file)).join(", "));
check("the function scan reaches the shared server code", ["src/server/anthropic.mjs", "src/server/db.mjs", "src/catalog/providers.mjs", "src/data/domains.js"].every((file) => fn.files.includes(file)), `${fn.files.length} files`);
check("the function scan found the npm packages they use", ["@neondatabase/serverless", "@vercel/functions"].every((name) => fn.packages.includes(name)), fn.packages.join(", "));
check("the page scan starts from index.html's scripts and stylesheets", browser.linked.includes("src/app.js") && browser.linked.includes("styles/base.css") && browser.linked.includes("favicon.ico"), browser.linked.join(", "));
check("the page scan reaches the screens and the model", ["src/screens/recommendations.js", "src/model/evidence.js", "src/data/domains.js", "src/example-profile.js"].every((file) => browser.modules.includes(file)), `${browser.modules.length} modules`);
check("browser code imports no npm package (there is no bundler)", browser.packages.length === 0, browser.packages.join(", "));
check("the page scan sees the Example Profile's runtime fetch", browser.runtimePaths.includes("data/example-profile.json"), browser.runtimePaths.join(", "));
check("every vercel.json rewrite points at a deployed file", (vercelConfig.rewrites ?? []).every((rewrite) => needed.has(rewrite.destination.replace(/^\//, ""))));

const blocked = [...needed].map(([file, why]) => ({ file, why, match: ignoreMatch(rules, file) })).filter((entry) => entry.match);
check("nothing the deployment needs is ignored", blocked.length === 0,
  blocked.slice(0, 8).map(({ file, why, match }) => `${file} (${why}) is removed by "${match.rule}"${match.how === "nested" ? ' if that line is read as "any folder with this name"' : ""}`).join("; "));
eq("the Example Profile's data file is deployed", ignoreMatch(rules, "data/example-profile.json"), null);

// ---- 3. what prompted this stays out ------------------------------------------------------------------
const LEFT_OUT = [
  "docs/HANDOFF.md", "docs/evidence-contract.md", "docs/proposals/323-partly-plan.md",
  "notes/case-study-candidates.md", "experiments/002-discovery-adventure/holdout.json",
  "data/training.json", "data/holdout.json",
  ".github/workflows/test.yml", ".claude/launch.json", "README.md",
  "scripts/qa/run-unit.mjs"
];
for (const file of LEFT_OUT) {
  check(`${file} is a real file (this list is current)`, existsSync(join(ROOT, file)));
  check(`${file} is left out of the deployment`, ignoreMatch(rules, file)?.how === "root", "not matched from the repo root by any line");
  check(`${file} is not something the deployment needs`, !needed.has(file), needed.get(file));
}

finish();
