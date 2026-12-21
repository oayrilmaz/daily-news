import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const endpoint = "https://api.indexnow.org/indexnow";
const host = "ptdtoday.com";
const maxBatch = 10000;
const workflow = ".github/workflows/indexnow.yml";
// Pages deployed this merge, but the old IndexNow run #128 failed before sending.
const launch = "589c4e20effd95977d0ef050649afd4d6c4cc8c5";
const manualPages = new Set(["index.html", "cosmos-discoveries.html", "cosmos.html",
  "intelligence.html", "media.html", "groups.html", "support.html"]);

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 });
}

function paths(bytes) {
  // Git -z preserves every path, including spaces, tabs, quotes and line breaks.
  const names = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  return names.split("\0").filter(Boolean);
}

function revision(sha) {
  if (!/^[a-f0-9]{40}$/.test(sha ?? "")) throw new Error("Missing or invalid Git revision.");
  return sha;
}

function ensureCommit(cwd, sha, parent = false) {
  const object = revision(sha) + (parent ? "^1" : "") + "^{commit}";
  const present = () => spawnSync("git", ["rev-parse", "--verify", "--quiet", object],
    { cwd, stdio: "ignore" }).status === 0;
  if (!present()) {
    // A shallow checkout can omit the start of a multi-commit push or the launch.
    git(cwd, "fetch", "--no-tags", "--no-recurse-submodules", parent ? "--depth=2" : "--depth=1", "origin", sha);
    if (!present()) throw new Error("Could not fetch the required Git history.");
  }
}

function changed(cwd, from, to) {
  // Send both URLs of moves so search engines also learn which pages disappeared.
  return paths(git(cwd, "diff", "--no-renames", "--name-only", "-z",
    "--diff-filter=ACDMRT", from, to, "--", "*.html"));
}

function recovery(cwd, merge) {
  ensureCommit(cwd, merge, true);
  return changed(cwd, merge + "^1", merge);
}

function usedOldOutput(cwd, sha) {
  const spec = sha + ":" + workflow;
  if (spawnSync("git", ["cat-file", "-e", spec], { cwd, stdio: "ignore" }).status !== 0) return false;
  return git(cwd, "show", spec).toString("utf8").includes("steps.changed.outputs.files");
}

export function planPush(cwd, before, after, merge = launch) {
  revision(after);
  revision(before);
  if (/^0+$/.test(before)) {
    return { files: paths(git(cwd, "ls-tree", "-rz", "--name-only", after)), recovered: 0 };
  }
  ensureCommit(cwd, before);
  const files = changed(cwd, before, after);
  // Only the transition away from the broken output step automatically recovers #8.
  if (usedOldOutput(cwd, before) && !usedOldOutput(cwd, after)) {
    const missed = recovery(cwd, merge);
    return { files: files.concat(missed), recovered: missed.length };
  }
  return { files, recovered: 0 };
}

export function planManual(cwd, recover, merge = launch) {
  if (recover) return recovery(cwd, merge);
  return paths(git(cwd, "ls-files", "-z", "--", "*.html")).filter(p => manualPages.has(p));
}

export function publicUrls(files) {
  const urls = new Set();
  for (const raw of files) {
    const file = raw.replace(/^\.\//, "");
    if (!/\.html$/i.test(file) || file.includes("\\") || file.includes("\0")) continue;
    const parts = file.split("/");
    if (parts.some(p => !p || p.startsWith("."))) continue;
    const path = file === "index.html" ? "" : parts.map(encodeURIComponent).join("/");
    urls.add(`https://${host}/${path}`);
  }
  return [...urls];
}

function credentials() {
  const file = (process.env.INDEXNOW_KEY_FILE || "indexnow-key.txt").replace(/^\.\//, "");
  if (file.split("/").some(p => !p || p.startsWith(".") || p.includes("\\"))) {
    throw new Error("Invalid IndexNow key path.");
  }
  const key = (process.env.INDEXNOW_KEY || readFileSync(file, "utf8")).trim();
  if (!/^[A-Za-z0-9-]{8,128}$/.test(key)) throw new Error("Invalid IndexNow key.");
  return { key, keyLocation: `https://${host}/${file.split("/").map(encodeURIComponent).join("/")}` };
}

export async function notify(files, { send = fetch, getKey = credentials, log = console.log } = {}) {
  const urls = publicUrls(files);
  if (!urls.length) {
    log("No public HTML changes to submit.");
    return 0;
  }
  const { key, keyLocation } = getKey();
  const total = Math.ceil(urls.length / maxBatch);
  for (let i = 0; i < urls.length; i += maxBatch) {
    const urlList = urls.slice(i, i + maxBatch);
    const batch = `Batch ${1 + i / maxBatch}/${total} (${urlList.length} URLs)`;
    const response = await send(endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(45000),
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host, key, keyLocation, urlList })
    });
    await response.body?.cancel();
    if (response.status !== 200 && response.status !== 202) {
      throw new Error(`${batch} failed with HTTP ${response.status}. ${i} of ${urls.length} URLs previously submitted.`);
    }
    log(`${batch} returned HTTP ${response.status}${response.status === 202 ? " (key validation pending)" : ""}.`);
  }
  log(`Submitted ${urls.length} distinct URLs in ${total} batch(es).`);
  return urls.length;
}

async function main(args) {
  const cwd = process.cwd();
  let files;
  if (args[0] === "--push") {
    const plan = planPush(cwd, process.env.BEFORE_SHA, process.env.GITHUB_SHA);
    if (plan.recovered) console.log(`Including ${plan.recovered} changed HTML paths from PR #8.`);
    files = plan.files;
  } else if (args[0] === "--manual") {
    files = planManual(cwd, process.env.RECOVER_PR8 === "true");
  } else {
    files = args; // Preserve manual CLI use with explicit filenames.
  }
  await notify(files);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
