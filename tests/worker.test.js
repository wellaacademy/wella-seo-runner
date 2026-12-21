import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { generateKeyPairSync, createSign } from "node:crypto";
import { MemoryDB } from "./mem.js";
import { analyze, pageIssues } from "../worker/src/analyze.js";
import { tick } from "../worker/src/crawl.js";
import { handle } from "../worker/src/index.js";
import { authorize } from "../worker/src/auth.js";

const LONG = "كلمة ".repeat(200);
const page = (t, extra = "") => `<html><head><title>${t}</title></head><body><h1>x</h1><p>${LONG}</p>${extra}</body></html>`;
function site() {
  const srv = http.createServer((req, res) => {
    const send = (c, b, h = {}) => { res.writeHead(c, { "Content-Type": "text/html", ...h }); res.end(b); };
    const host = "http://" + req.headers.host;
    if (req.url === "/") return send(302, "", { Location: "/ar/" });
    if (req.url === "/ar/") return send(200, page("الرئيسية العربية للأكاديمية الاختبارية الطويلة جدا", '<a href="/ar/register/">r</a><a href="/ar/about/">a</a><img src="a.png"><a href="https://wa.me/1">w</a>'));
    if (req.url === "/en/") return send(200, page("Home page english title that is long enough ok", '<a href="/ar/about/">a</a>'));
    if (req.url === "/ar/register/") return send(302, "", { Location: "/ar/register-new/" });
    if (req.url === "/ar/register-new/") return send(200, page("Register new page title long enough for check"));
    if (req.url === "/ar/about/") return send(200, "<html><title>x</title><body>hi</body></html>");
    if (req.url === "/sitemap_index.xml") return send(200, `<sitemapindex><sitemap><loc>${host}/p.xml</loc></sitemap></sitemapindex>`, { "Content-Type": "application/xml" });
    if (req.url === "/p.xml") return send(200, `<urlset><url><loc>${host}/ar/</loc></url><url><loc>${host}/en/</loc></url></urlset>`, { "Content-Type": "application/xml" });
    if (req.url === "/robots.txt") return send(200, "User-agent: GPTBot\nDisallow: /\n", { "Content-Type": "text/plain" });
    send(404, "nf");
  });
  return new Promise(r => srv.listen(0, "127.0.0.1", () => r({ srv, url: "http://127.0.0.1:" + srv.address().port })));
}

test("analyze finds title, h1, images, wa links, internal links", () => {
  const a = analyze("http://x.com/ar/", page("T", '<img src="a"><img src="b" width="1" height="1" alt="ok"><a href="https://wa.me/1">w</a><a href="/ar/b/?x=1">q</a><a href="/ar/c/#h">c</a>'));
  assert.equal(a.title, "T"); assert.equal(a.h1, 1); assert.equal(a.imgs, 2); assert.equal(a.imgs_no_dims, 1); assert.equal(a.imgs_no_alt, 1); assert.equal(a.wa_bad, 1);
  assert.deepEqual(a.links, ["http://x.com/ar/c/"]); assert.ok(a.words > 150);
});

test("pageIssues: 302 flagged, 301 not, short meta flagged", () => {
  assert.ok(pageIssues({ status: 302 }).issues.includes("redirect_302"));
  assert.deepEqual(pageIssues({ status: 301 }).issues, []);
  const r = pageIssues({ status: 200, title: "x", description: "", h1: 1, words: 500, canonical: "c", og: true, imgs_no_dims: 0, imgs_no_alt: 0, ms: 50 });
  assert.ok(r.issues.includes("short_title") && r.issues.includes("no_desc") && r.score < 100);
});

test("full crawl: queue drains, finalizes, report shows real findings", async () => {
  const { srv, url } = await site(); const db = new MemoryDB(); const env = { SITE: url };
  let out; for (let i = 0; i < 6; i++) { out = await tick(db, env); if (out.finished) break; }
  assert.ok(out.finished, JSON.stringify(out));
  const run = db.runs[0]; assert.equal(run.status, "done");
  const urls = db.pages.map(p => p.url.replace(url, "")); assert.ok(urls.includes("/ar/register-new/"), "followed redirect target");
  const checks = Object.fromEntries(db.checks.map(c => [c.id, c]));
  assert.equal(checks.links_to_redirects.ok, false); assert.match(checks.links_to_redirects.detail, /\/ar\/register\//);
  assert.equal(checks.root_redirect.ok, false); assert.equal(checks.robots_ai.ok, false); assert.match(checks.robots_ai.detail, /GPTBot/);
  assert.equal(checks.sitemap.ok, false); assert.match(checks.sitemap.detail, /about/);
  assert.equal((await tick(db, env)).idle, true, "no second run within 24h");
  const E = { ...env, DASH_TOKEN: "t" };
  assert.equal((await handle(new Request("http://d/api/summary"), E, {}, db)).status, 403);
  const ck = "k=t";
  const ok = await handle(new Request("http://d/api/summary", { headers: { Cookie: ck } }), E, {}, db);
  const j = await ok.json();
  assert.ok(j.report.issues.find(i => i.code === "imgs_no_dims")); assert.equal(j.report.fixes.find(f => f.id === "nav").state, "open");
  const csv = await (await handle(new Request("http://d/api/export.csv", { headers: { Cookie: ck } }), E, {}, db)).text(); assert.ok(csv.includes("/ar/about/"));
  srv.close();
});

test("run-now starts once, second call reports already running", async () => {
  const { srv, url } = await site(); const db = new MemoryDB(); const env = { SITE: url, DASH_TOKEN: "t" }; const ctx = { waitUntil: p => p };
  const ck = "k=t";
  const mk = () => new Request("http://d/api/run-now", { method: "POST", headers: { Cookie: ck } });
  assert.equal((await (await handle(mk(), env, ctx, db)).json()).started, true);
  assert.equal((await (await handle(mk(), env, ctx, db)).json()).started, false);
  srv.close();
});

test("auth fails closed; Access JWT verified with RS256", async () => {
  assert.equal((await authorize(new Request("http://d/"), {})).unconfigured, true);
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1" };
  const b = o => Buffer.from(JSON.stringify(o)).toString("base64url");
  const mk = (aud, exp) => { const h = b({ alg: "RS256", kid: "k1" }), p = b({ aud: [aud], exp }); const s = createSign("RSA-SHA256").update(h + "." + p).sign(privateKey).toString("base64url"); return `${h}.${p}.${s}`; };
  const env = { ACCESS_AUD: "A", ACCESS_TEAM: "t" }, req = t => new Request("http://d/", { headers: { "Cf-Access-Jwt-Assertion": t } });
  const now = Date.now() / 1000;
  assert.equal((await authorize(req(mk("A", now + 60)), env, [jwk])).ok, true);
  assert.equal((await authorize(req(mk("B", now + 60)), env, [jwk])).ok, false);
  assert.equal((await authorize(req(mk("A", now - 60)), env, [jwk])).ok, false);
  assert.equal((await authorize(new Request("http://d/"), env, [jwk])).ok, false);
});
