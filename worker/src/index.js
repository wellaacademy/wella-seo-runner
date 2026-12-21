import { SupabaseDB } from "./db.js";
import { tick, startRun } from "./crawl.js";
import { buildReport, pagesCsv } from "./report.js";
import { authorize } from "./auth.js";

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
export const dbFor = env => new SupabaseDB(env.SUPABASE_URL, env.SUPABASE_KEY, env.WORKER_TOKEN);

export async function handle(request, env, ctx, db = dbFor(env), authKeys) {
  const a = await authorize(request, env, authKeys);
  if (!a.ok) return new Response(a.unconfigured ? "Not configured: set ACCESS_AUD + ACCESS_TEAM (or DASH_TOKEN)." : "Forbidden", { status: a.unconfigured ? 503 : 403 });
  const u = new URL(request.url); let res;
  try {
    const projects = await (db.listProjects ? db.listProjects() : Promise.resolve([])).catch(() => []);
    const want = u.searchParams.get("site") || "";
    const site = ((projects.find(p => p.id === want || p.site === want) || projects[0] || { site: env.SITE }).site || "").replace(/\/$/, "");
    if (u.pathname === "/api/projects" && request.method === "POST") {
      const b = await request.json().catch(() => ({})); let s; try { s = new URL(String(b.site || "")); } catch { s = null; }
      if (!s || !/^https?:$/.test(s.protocol)) res = json({ error: "invalid site" }, 400);
      else res = json(await db.addProject({ id: s.hostname.replace(/[^a-z0-9]/gi, "-").slice(0, 40), name: String(b.name || s.hostname).slice(0, 60), site: s.origin }));
    } else if (u.pathname === "/api/projects") res = json({ projects });
    else if (u.pathname === "/api/reports") {
      const runs = (await db.listRuns(200, site)).filter(r => r.status === "done");
      res = json({ site, projects, runs: runs.map(r => ({ id: r.id, at: r.started_at, pages: r.pages, issues: r.issues })) });
    } else if (u.pathname === "/api/summary") {
      const runs = await db.listRuns(30, site); const id = u.searchParams.get("run") || runs.find(r => r.status === "done")?.id || runs[0]?.id;
      const run = id ? runs.find(r => r.id === id) || await db.getRun(id) : null;
      const active = runs.find(r => r.status === "running");
      const rep = run ? buildReport(run, await db.getPages(run.id), await db.getChecks(run.id), await db.getPsi(run.id)) : null;
      res = json({ site, projects, report: rep, active: active ? { id: active.id, counts: await db.queueCounts(active.id) } : null,
        history: runs.filter(r => r.status === "done").reverse().map(r => ({ id: r.id, at: r.started_at, pages: r.pages, issues: r.issues })) });
    } else if (u.pathname === "/api/report.json") {
      const id = u.searchParams.get("run") || (await db.listRuns(5, site)).find(r => r.status === "done")?.id; const run = id ? await db.getRun(id) : null;
      res = new Response(JSON.stringify(run ? buildReport(run, await db.getPages(run.id), await db.getChecks(run.id), await db.getPsi(run.id)) : {}, null, 1), { headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="seo-report.json"` } });
    } else if (u.pathname === "/api/run-now" && request.method === "POST") {
      const active = await db.activeRun();
      if (active) res = json({ started: false, id: active.id });
      else { const run = await startRun(db, site, "manual"); ctx.waitUntil(tick(db, env).catch(() => {})); res = json({ started: true, id: run.id }); }
    } else if (u.pathname === "/api/export.csv") {
      const id = u.searchParams.get("run") || (await db.listRuns(5, site)).find(r => r.status === "done")?.id;
      res = new Response(id ? pagesCsv(await db.getPages(id)) : "", { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="seo-pages.csv"' } });
    } else res = env.ASSETS ? await env.ASSETS.fetch(request) : (await import("./ui.js")).serveUi(u.pathname);
  } catch (e) { res = json({ error: String(e.message || e) }, 500); }
  if (a.setCookie) { res = new Response(res.body, res); res.headers.append("Set-Cookie", a.setCookie); }
  return res;
}

export default {
  fetch: (req, env, ctx) => handle(req, env, ctx),
  scheduled: (event, env, ctx) => { ctx.waitUntil(tick(dbFor(env), env).catch(e => console.log("tick failed", e.message))); },
};
