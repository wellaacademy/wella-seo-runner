import { analyze, pageIssues, internalLink } from "./analyze.js";

const UA = "Mozilla/5.0 (compatible; WellaSEOBot/1.0; +owner-site-audit)";
const AI_BOTS = ["GPTBot", "ChatGPT-User", "OAI-SearchBot", "ClaudeBot", "Claude-Web", "anthropic-ai", "PerplexityBot", "Google-Extended", "CCBot", "Bytespider", "Applebot-Extended", "Amazonbot", "cohere-ai", "Meta-ExternalAgent"];
export const CFG = { batch: 30, maxPages: 300, maxDepth: 4, timeoutMs: 15000, everyHours: 24 };

async function get(url, timeout = CFG.timeoutMs) {
  const t = Date.now();
  try {
    const r = await fetch(url, { redirect: "manual", headers: { "User-Agent": UA, "Accept-Language": "ar,en;q=0.8" }, signal: AbortSignal.timeout(timeout) });
    const ct = r.headers.get("content-type") || "";
    const body = r.status < 300 && /text|xml|json/.test(ct) ? (await r.text()).slice(0, 1_500_000) : "";
    return { status: r.status, loc: r.headers.get("location"), ms: Date.now() - t, body, ct, headers: r.headers };
  } catch { return { status: 0, loc: null, ms: Date.now() - t, body: "", ct: "", headers: new Headers() }; }
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

export async function sitemapUrls(site, cap = 400, fetcher = get) {
  const seen = new Set(), urls = new Set(), queue = [site + "/sitemap_index.xml"];
  let calls = 0;
  while (queue.length && calls < 8) {
    const sm = queue.shift(); if (seen.has(sm)) continue; seen.add(sm); calls++;
    const r = await fetcher(sm); if (r.status !== 200) continue;
    for (const m of r.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
      const u = m[1].replace(/&amp;/g, "&");
      if (/\.xml$/i.test(u)) queue.push(u); else if (urls.size < cap) urls.add(u);
    }
  }
  return [...urls];
}

export async function startRun(db, site, trigger) {
  const run = await db.createRun(site, trigger);
  const seeds = new Set([site + "/"]);
  for (const u of await sitemapUrls(site)) { const l = internalLink(u, site); if (l) seeds.add(l); }
  await db.enqueue(run.id, [...seeds].slice(0, CFG.maxPages).map(url => ({ url, depth: 0 })));
  await db.updateRun(run.id, { note: "sitemap:" + seeds.size });
  return run;
}

// One bounded unit of work (<= ~45 subrequests). Called by cron every 2 min and by "run now".
export async function tick(db, env, now = Date.now()) {
  let run = await db.activeRun();
  if (!run) {
    let projects = db.listProjects ? await db.listProjects() : [];
    if (!projects.length && env.SITE) projects = [{ site: env.SITE }];
    for (const p of projects) {
      const last = await db.lastRun(p.site.replace(/\/$/, ""));
      if (!last || now - Date.parse(last.started_at) >= CFG.everyHours * 3600e3) { run = await startRun(db, p.site.replace(/\/$/, ""), "cron"); break; }
    }
    if (!run) return { idle: true };
  }
  const site = run.site.replace(/\/$/, "");
  const rows = await db.claim(run.id, CFG.batch);
  if (!rows.length) {
    const c = await db.queueCounts(run.id);
    if (c.todo + c.doing === 0) return await finalize(db, env, run, site);
    return { waiting: true, counts: c };
  }
  const results = await pool(rows, 6, async ({ url, depth }) => {
    const r = await get(url); const p = { run_id: run.id, url, status: r.status, ms: r.ms, redirect_to: null, links: [], schema_types: [] };
    let found = [];
    if (r.status >= 300 && r.status < 400 && r.loc) {
      const t = internalLink(new URL(r.loc, url).href, url); p.redirect_to = new URL(r.loc, url).href; if (t) found = [t];
    } else if (r.status === 200 && /html/.test(r.ct)) {
      const a = analyze(url, r.body); found = a.links;
      Object.assign(p, { title: a.title, description: a.description, canonical: a.canonical, h1: a.h1, words: a.words, noindex: a.noindex, imgs: a.imgs, imgs_no_dims: a.imgs_no_dims, imgs_no_alt: a.imgs_no_alt, og: a.og, schema_types: a.schema_types, links: a.links, wa_bad: a.wa_bad });
    }
    const { issues, score } = pageIssues({ ...p, ms: r.ms });
    p.issues = issues; p.score = score; delete p.wa_bad;
    return { p, found, depth, url };
  });
  await db.savePages(results.map(x => x.p));
  const counts = await db.queueCounts(run.id);
  const room = Math.max(0, CFG.maxPages - (counts.todo + counts.doing + counts.done));
  const next = new Map();
  for (const x of results) if (x.depth < CFG.maxDepth) for (const l of x.found) if (!next.has(l)) next.set(l, x.depth + 1);
  await db.enqueue(run.id, [...next].slice(0, room).map(([url, depth]) => ({ url, depth })));
  await db.markDone(run.id, rows.map(r => r.url));
  return { crawled: rows.length };
}

export async function finalize(db, env, run, site) {
  const pages = await db.getPages(run.id), checks = [], add = (id, ok, detail) => checks.push({ run_id: run.id, id, ok, detail });
  const byUrl = new Map(pages.map(p => [p.url, p]));

  // links that point at URLs which redirect (the #1 finding of the Dec 21 crawl)
  const toRedirect = new Map();
  for (const p of pages) for (const l of p.links || []) { const t = byUrl.get(l); if (t && t.status >= 300 && t.status < 400) toRedirect.set(l, (toRedirect.get(l) || 0) + 1); }
  const top = [...toRedirect].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([u, n]) => `${u.replace(site, "")} ×${n}`);
  add("links_to_redirects", toRedirect.size === 0, toRedirect.size ? `${toRedirect.size} رابط داخلي بيشاور على تحويل: ${top.join("، ")}` : "لا توجد روابط داخلية على تحويلات");

  const root = await get(site + "/");
  add("root_redirect", !(root.status >= 300 && root.status < 400) || root.status === 301 || root.status === 308, `الجذر / → HTTP ${root.status}${root.loc ? " إلى " + root.loc : ""}`);

  const avg = pre => { const a = pages.filter(p => p.status === 200 && p.url.startsWith(site + pre)).map(p => p.ms); return a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : null; };
  const ar = avg("/ar/"), en = avg("/en/");
  add("en_vs_ar_speed", ar == null || en == null ? null : en < ar * 1.8 + 200, `متوسط الاستجابة: /ar/ ${ar ?? "—"}ms · /en/ ${en ?? "—"}ms`);

  const sm = new Set((await sitemapUrls(site)).map(u => u.replace(/\/?$/, "/")));
  const indexable = pages.filter(p => p.status === 200 && !p.noindex && !/\/register\//.test(p.url));
  const missing = indexable.filter(p => !sm.has(p.url.replace(/\/?$/, "/"))).map(p => p.url.replace(site, ""));
  const dead = [...sm].filter(u => { const p = byUrl.get(u) || byUrl.get(u.replace(/\/$/, "")); return p && p.status >= 400; }).map(u => u.replace(site, ""));
  add("sitemap", missing.length === 0 && dead.length === 0, `${sm.size} رابط في الـ sitemap` + (missing.length ? ` · صفحات مفهرسة غير موجودة فيه: ${missing.slice(0, 6).join("، ")}` : "") + (dead.length ? ` · روابط ميتة فيه: ${dead.slice(0, 6).join("، ")}` : ""));

  const rob = await get(site + "/robots.txt"), blocked = [];
  if (rob.status === 200) for (const b of AI_BOTS) { const m = rob.body.match(new RegExp("user-agent:\\s*" + b + "\\s*([\\s\\S]*?)(?=user-agent:|$)", "i")); if (m && /disallow:\s*\/\s*$/im.test(m[1])) blocked.push(b); }
  add("robots_ai", rob.status === 200 ? blocked.length === 0 : null, rob.status !== 200 ? `robots.txt → HTTP ${rob.status}` : blocked.length ? "ممنوع على: " + blocked.join("، ") : "روبوتات الذكاء الاصطناعي مسموحة");
  const llms = await get(site + "/llms.txt");
  add("llms_txt", llms.status === 200 && llms.body.length > 50, `llms.txt → HTTP ${llms.status}`);
  await db.saveChecks(checks);

  const psi = [];
  if (env.PSI_KEY) for (const strategy of ["mobile", "desktop"]) {
    const url = env.PSI_URL && site === (env.SITE || "").replace(/\/$/, "") ? env.PSI_URL : site + "/";
    const q = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(url)}&strategy=${strategy}&category=PERFORMANCE&category=SEO&category=ACCESSIBILITY&category=BEST_PRACTICES&key=${env.PSI_KEY}`;
    try {
      const r = await fetch(q, { signal: AbortSignal.timeout(70000) }); if (!r.ok) continue; const j = await r.json(); const c = j.lighthouseResult?.categories || {}, a = j.lighthouseResult?.audits || {};
      const sc = k => c[k] ? Math.round(c[k].score * 100) : null;
      psi.push({ run_id: run.id, strategy, url, performance: sc("performance"), seo: sc("seo"), accessibility: sc("accessibility"), best_practices: sc("best-practices"), lcp_ms: Math.round(a["largest-contentful-paint"]?.numericValue || 0) || null, cls: a["cumulative-layout-shift"]?.numericValue ?? null });
    } catch {}
  }
  await db.savePsi(psi);
  const issues = pages.reduce((s, p) => s + (p.issues || []).length, 0);
  await db.updateRun(run.id, { status: "done", finished_at: new Date().toISOString(), pages: pages.length, issues });
  return { finished: run.id, pages: pages.length };
}
