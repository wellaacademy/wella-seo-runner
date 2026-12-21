// Supabase REST (PostgREST) adapter. Same interface as MemoryDB in tests.
export class SupabaseDB {
  constructor(url, key, token) { this.base = url.replace(/\/$/, "") + "/rest/v1"; this.h = { apikey: key, Authorization: "Bearer " + key, "x-wella-token": token || "", "Content-Type": "application/json" }; }
  async req(path, { method = "GET", body, prefer } = {}) {
    const r = await fetch(this.base + path, { method, headers: { ...this.h, ...(prefer ? { Prefer: prefer } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) throw new Error(`supabase ${method} ${path.split("?")[0]} -> ${r.status} ${(await r.text()).slice(0, 200)}`);
    const t = await r.text(); return t ? JSON.parse(t) : null;
  }
  async activeRun() { return (await this.req("/runs?status=eq.running&order=started_at.desc&limit=1"))[0] || null; }
  async lastRun(site) { return (await this.req("/runs?order=started_at.desc&limit=1" + (site ? `&site=eq.${encodeURIComponent(site)}` : "")))[0] || null; }
  async listRuns(n = 30, site) { return this.req(`/runs?order=started_at.desc&limit=${n}` + (site ? `&site=eq.${encodeURIComponent(site)}` : "")); }
  async listProjects() { return this.req("/projects?order=created_at.asc"); }
  async addProject(p) { return (await this.req("/projects", { method: "POST", body: p, prefer: "return=representation" }))[0]; }
  async getRun(id) { return (await this.req(`/runs?id=eq.${id}`))[0] || null; }
  async createRun(site, trigger) { return (await this.req("/runs", { method: "POST", body: { site, trigger }, prefer: "return=representation" }))[0]; }
  async updateRun(id, patch) { await this.req(`/runs?id=eq.${id}`, { method: "PATCH", body: patch }); }
  async enqueue(runId, items) { if (items.length) await this.req("/queue?on_conflict=run_id,url", { method: "POST", body: items.map(i => ({ run_id: runId, url: i.url, depth: i.depth })), prefer: "resolution=ignore-duplicates" }); }
  async claim(runId, n) { return this.req("/rpc/claim_urls", { method: "POST", body: { p_run: runId, p_n: n } }); }
  async markDone(runId, urls) { if (urls.length) await this.req(`/queue?run_id=eq.${runId}&url=in.(${urls.map(u => '"' + u.replace(/"/g, "%22") + '"').join(",")})`, { method: "PATCH", body: { state: "done" } }); }
  async queueCounts(runId) {
    const rows = await this.req(`/queue?run_id=eq.${runId}&select=state`); const c = { todo: 0, doing: 0, done: 0 };
    for (const r of rows) c[r.state]++; return c;
  }
  async savePages(rows) { if (rows.length) await this.req("/pages?on_conflict=run_id,url", { method: "POST", body: rows, prefer: "resolution=merge-duplicates" }); }
  async getPages(runId) { return this.req(`/pages?run_id=eq.${runId}&order=url&limit=2000`); }
  async saveChecks(rows) { if (rows.length) await this.req("/site_checks?on_conflict=run_id,id", { method: "POST", body: rows, prefer: "resolution=merge-duplicates" }); }
  async getChecks(runId) { return this.req(`/site_checks?run_id=eq.${runId}`); }
  async savePsi(rows) { if (rows.length) await this.req("/psi?on_conflict=run_id,strategy", { method: "POST", body: rows, prefer: "resolution=merge-duplicates" }); }
  async getPsi(runId) { return this.req(`/psi?run_id=eq.${runId}`); }
}
