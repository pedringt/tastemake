// What the deployed app needs from this repo, and what .vercelignore keeps out of a deployment
// (Dec 21 QA, TM-15). Used by scripts/qa/vercelignore-tests.mjs. No dependencies, no network.
//
// There is no build step: Vercel serves the repo root as static files and bundles each api/*.mjs with
// whatever it imports. A path in .vercelignore is removed from the deployment for both. So the set that
// must never be ignored is:
//   - every api/*.mjs and everything it imports (followed through src/), plus package.json,
//     package-lock.json (the functions' npm packages are installed from them) and vercel.json;
//   - index.html and every local file it links, every module the page's scripts import, every local file
//     the stylesheets pull in, and every root-relative file path the browser code names as a string
//     (that is how the fetch of /data/example-profile.json is found).
//
// Limits (read before trusting a green run):
// - Imports and paths are found as string literals. A path built at runtime (`"/data/" + name`) is
//   invisible here. To keep that honest, code that could load files in a way this cannot follow makes
//   the scan report it (a non-literal import(), node:fs, import.meta.url, require) instead of passing.
// - This models .vercelignore; it cannot run Vercel. Only a real deployment proves the result.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, posix } from "node:path";

const read = (root, file) => readFileSync(join(root, file), "utf8");

// ---- .vercelignore ----------------------------------------------------------------------------------
// Plain paths only. Wildcards and "!" exceptions are reported as problems, so that this file can say
// exactly what a line removes.
export function parseVercelIgnore(text) {
  const rules = [];
  const problems = [];
  for (const line of text.split(/\r?\n/)) {
    const raw = line.trim();
    if (!raw || raw.startsWith("#")) continue;
    if (/[*?[\]\\!]/.test(raw) || /\s/.test(raw)) { problems.push(`"${raw}" is not a plain path (no wildcards, "!" or spaces)`); continue; }
    const path = raw.replace(/^\/+/, "").replace(/\/+$/, "");
    if (!path || path.split("/").some((part) => part === "." || part === "..")) { problems.push(`"${raw}" is not a usable path`); continue; }
    rules.push({ raw, path });
  }
  return { rules, problems };
}

// How a rule could remove a file: "root" when the rule names the file or a folder above it from the repo
// root (how every rule here is meant), "nested" when it would only match if read as "this name at any
// depth" (how .gitignore reads a name with no slash before its end, such as "scripts/"). Needed files
// must match neither; files meant to be left out must match "root".
export function ignoreMatch(rules, file) {
  const parts = file.split("/");
  for (const rule of rules) {
    for (let start = 0; start < parts.length; start += 1) {
      const rest = parts.slice(start).join("/");
      if (rest === rule.path || rest.startsWith(`${rule.path}/`)) return { rule: rule.raw, how: start === 0 ? "root" : "nested" };
    }
  }
  return null;
}

// ---- import graph -----------------------------------------------------------------------------------
const IMPORT_FROM = /(?:^|[\s;}])(?:import|export)\s+(?:[^"'`;]*?\sfrom\s*)?["']([^"'\n]+)["']/g;
const DYNAMIC_IMPORT = /\bimport\s*\(\s*(["'`])([^"'`\n]*)\1\s*\)/g;
const ANY_DYNAMIC_IMPORT = /\bimport\s*\(/g;
const FILE_ACCESS = /node:fs|["']fs["']|import\.meta\.url|createRequire|\brequire\s*\(/;

// Comments are prose and mention imports ("a real circular import (confirmed ...)"). Only whole-line and
// space-led trailing // comments and line-leading /* */ blocks are dropped, so a URL or a path inside a
// string is never cut.
const withoutComments = (source) => source.replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, "").replace(/(^|[ \t])\/\/.*$/gm, "$1");

function specifiersIn(source) {
  const found = new Set();
  for (const match of source.matchAll(IMPORT_FROM)) found.add(match[1]);
  let literalDynamic = 0;
  for (const match of source.matchAll(DYNAMIC_IMPORT)) { literalDynamic += 1; found.add(match[2]); }
  const dynamic = [...source.matchAll(ANY_DYNAMIC_IMPORT)].length;
  return { specifiers: [...found], untraceableImports: dynamic - literalDynamic };
}

// Follows relative ("./x.js") and root-relative ("/src/x.js", browser only) imports from the entry files.
// Returns the files reached, the npm/node packages named, and anything it could not follow.
export function importGraph(root, entries, { rootRelative = false } = {}) {
  const files = new Set();
  const packages = new Set();
  const problems = [];
  const queue = [...entries];
  while (queue.length) {
    const file = queue.pop();
    if (files.has(file)) continue;
    if (!existsSync(join(root, file))) { problems.push(`${file} does not exist`); continue; }
    files.add(file);
    const source = withoutComments(read(root, file));
    const { specifiers, untraceableImports } = specifiersIn(source);
    if (untraceableImports) problems.push(`${file} has an import() whose target is not a plain string`);
    if (FILE_ACCESS.test(source)) problems.push(`${file} reads files in a way this scan does not follow (node:fs, import.meta.url or require)`);
    for (const specifier of specifiers) {
      if (specifier.startsWith(".")) queue.push(posix.normalize(posix.join(dirname(file), specifier)));
      else if (specifier.startsWith("/") && rootRelative) queue.push(specifier.slice(1));
      else if (specifier.startsWith("/")) problems.push(`${file} imports the absolute path ${specifier}`);
      else packages.add(specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0]);
    }
  }
  return { files: [...files].sort(), packages: [...packages].sort(), problems };
}

// ---- the two halves of a deployment -------------------------------------------------------------------
export function functionFiles(root) {
  const entries = readdirSync(join(root, "api")).filter((name) => name.endsWith(".mjs")).map((name) => `api/${name}`).sort();
  return { entries, ...importGraph(root, entries) };
}

const LOCAL_REF = /(?:href|src)\s*=\s*["'](\/[^"'#?]+)["']/g;
const CSS_REF = /url\(\s*["']?([^"')]+)["']?\s*\)|@import\s+["']([^"']+)["']/g;
// A root-relative path with a file extension, as a whole string: "/data/example-profile.json".
const PATH_LITERAL = /["'`](\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.[A-Za-z0-9]+)["'`]/g;

export function browserFiles(root) {
  const html = read(root, "index.html");
  // The nav links (/favorites, /library, ...) are app routes that vercel.json rewrites to index.html, not files.
  const routes = new Set((JSON.parse(read(root, "vercel.json")).rewrites ?? []).map((rewrite) => rewrite.source));
  const linked = [...html.matchAll(LOCAL_REF)].map((match) => match[1]).filter((ref) => !routes.has(ref)).map((ref) => ref.slice(1));
  const problems = linked.filter((file) => !existsSync(join(root, file))).map((file) => `index.html links ${file}, which does not exist`);
  const scripts = linked.filter((file) => /\.m?js$/.test(file));
  const graph = importGraph(root, scripts, { rootRelative: true });

  const styleAssets = [];
  for (const sheet of linked.filter((file) => file.endsWith(".css") && existsSync(join(root, file)))) {
    for (const match of read(root, sheet).matchAll(CSS_REF)) {
      const ref = (match[1] ?? match[2]).trim();
      if (/^(data:|https?:|#)/.test(ref)) continue;
      const file = ref.startsWith("/") ? ref.slice(1) : posix.normalize(posix.join(dirname(sheet), ref));
      if (existsSync(join(root, file))) styleAssets.push(file); else problems.push(`${sheet} refers to ${ref}, which does not exist`);
    }
  }

  // Root-relative paths named in browser code. Ones that are not files in the repo (/_vercel/... is added
  // by Vercel) cannot be affected by .vercelignore and are left out.
  const runtimePaths = new Set();
  for (const file of graph.files) {
    for (const match of read(root, file).matchAll(PATH_LITERAL)) {
      if (existsSync(join(root, match[1].slice(1)))) runtimePaths.add(match[1].slice(1));
    }
  }

  return {
    linked: [...new Set(linked)].sort(),
    modules: graph.files,
    styleAssets: [...new Set(styleAssets)].sort(),
    runtimePaths: [...runtimePaths].sort(),
    packages: graph.packages,
    problems: [...problems, ...graph.problems]
  };
}

// Everything a deployment needs, with why (for failure messages).
export function neededFiles(root) {
  const fn = functionFiles(root);
  const browser = browserFiles(root);
  const needed = new Map();
  const add = (file, why) => { if (!needed.has(file)) needed.set(file, why); };
  for (const file of ["index.html", "vercel.json", "package.json", "package-lock.json"]) add(file, "deployment root file");
  for (const file of fn.files) add(file, fn.entries.includes(file) ? "serverless function" : "imported by a serverless function");
  for (const file of browser.linked) add(file, "linked from index.html");
  for (const file of browser.modules) add(file, "imported by the page");
  for (const file of browser.styleAssets) add(file, "used by a stylesheet");
  for (const file of browser.runtimePaths) add(file, "named as a path in browser code (runtime fetch)");
  return { needed, fn, browser };
}
