import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { notify, planManual, planPush, publicUrls } from "./indexnow_submit.mjs";

const base = "https://ptdtoday.com/";
const mockKey = () => ({ key: "test-only", keyLocation: base + "indexnow-key.txt" });

test("public URLs preserve unusual characters and exclude private and non-HTML paths", () => {
  assert.deepEqual(publicUrls([
    "./index.html", "index.html", "media/a b.html", "q/one\ntwo.html", "q/ç#?.html",
    "s/name/index.html", "old.html", "old.html", "indexnow-key.txt", ".hidden.html",
    "q/.hidden/x.html", "../fake.html", "/outside.html", "x/../fake.html", "x//y.html",
    "data/file.json", "docs\\no.html", "https://elsewhere.invalid/bad.html"
  ]), ["", "media/a%20b.html", "q/one%0Atwo.html", "q/%C3%A7%23%3F.html",
    "s/name/index.html", "old.html"].map(path => base + path));
});

test("no HTML changes require neither a key nor a network request", async () => {
  assert.equal(await notify(["file.txt"], { getKey: assert.fail, send: assert.fail, log: () => {} }), 0);
});

for (const count of [1, 10000, 10001, 13514, 20001]) {
  test(`${count} unique URLs arrive in bounded requests without truncation`, async () => {
    const files = Array.from({ length: count }, (_, i) => `media/archive-${i}.html`);
    const received = [], logs = [];
    const send = async (url, options) => {
      assert.equal(url, "https://api.indexnow.org/indexnow");
      assert.equal(options.method, "POST");
      const data = JSON.parse(options.body);
      assert.equal(data.host, "ptdtoday.com");
      assert.equal(data.keyLocation, mockKey().keyLocation);
      assert.equal(data.urlList.length, Math.min(10000, count - received.length));
      received.push(...data.urlList);
      return new Response(null, { status: received.length === count ? 202 : 200 });
    };
    assert.equal(await notify([...files, files[0]], { getKey: mockKey, send, log: s => logs.push(s) }), count);
    assert.deepEqual(received, files.map(f => base + f));
    assert.match(logs.at(-2), /validation pending/);
    assert.doesNotMatch(logs.join(" "), /test-only/);
  });
}

test("submission errors fail the run and report the affected batch without response data", async () => {
  const files = Array.from({ length: 10001 }, (_, i) => `q/${i}.html`);
  let calls = 0;
  await assert.rejects(notify(files, { getKey: mockKey, log: () => {},
    send: async () => new Response("sensitive response", { status: ++calls === 1 ? 200 : 429 })
  }), err => /Batch 2\/2 .*HTTP 429.*10000 of 10001/.test(err.message) && !err.message.includes("sensitive"));
  assert.equal(calls, 2);
});

test("shallow checkout handles a large merge, a multi-commit push, moves and one recovery", t => {
  const root = mkdtempSync(join(tmpdir(), "ptd-indexnow-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const src = join(root, "origin"), copy = join(root, "copy");
  const git = (...args) => execFileSync("git", ["-C", src, "-c", "user.name=Test",
    "-c", "user.email=test@example.invalid", "-c", "commit.gpgSign=false", ...args],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  mkdirSync(src);
  git("init", "-q", "-b", "main");
  const write = (p, data = "page") => writeFileSync(join(src, p), data);
  const commit = name => {
    git("add", "-A");
    git("commit", "-qm", name);
    return git("rev-parse", "HEAD");
  };
  const wf = ".github/workflows/indexnow.yml";
  mkdirSync(join(src, ".github/workflows"), { recursive: true });
  write(wf, "steps.changed.outputs.files");
  write("old page.html");
  write("gone.html");
  write("file.json");
  write("index.html");
  commit("Before release");
  git("mv", "old page.html", "new page.html");
  git("rm", "-q", "gone.html");
  write("index.html", "changed");
  write("file.json", "updated");
  const launch = commit("Launch");
  write("first.html");
  const before = commit("Prior push");
  write(wf, "new workflow");
  const repair = commit("Repair");
  write("second.html");
  const subsequent = commit("Later publication");
  git("clone", "-q", "--depth=2", pathToFileURL(src).href, copy);
  const recovered = ["gone.html", "index.html", "new page.html", "old page.html"];
  const plan = planPush(copy, before, repair, launch);
  assert.deepEqual(plan.files, recovered);
  assert.equal(plan.recovered, 4);
  assert.deepEqual(planPush(copy, repair, subsequent, launch), { files: ["second.html"], recovered: 0 });
  assert.deepEqual(planPush(copy, launch, subsequent, launch).files, ["first.html", "second.html", ...recovered]);
  assert.deepEqual(planManual(copy, false), ["index.html"]);
  assert.deepEqual(planManual(copy, true, launch), recovered);
  assert.equal(publicUrls(planPush(copy, "0".repeat(40), subsequent, launch).files).length, 4);
  assert.throws(() => planPush(copy, "--help", repair, launch), /revision/);
});
