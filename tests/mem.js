import { randomUUID } from "node:crypto";
export class MemoryDB {
  constructor() { this.runs = []; this.queue = []; this.pages = []; this.checks = []; this.psi = []; }
  async activeRun() { return this.runs.filter(r => r.status === "running").at(-1) || null; }
  async lastRun(site) { return this.runs.filter(r => !site || r.site === site).at(-1) || null; }
  async listRuns() { return [...this.runs].reverse(); }
  async getRun(id) { return this.runs.find(r => r.id === id) || null; }
  async createRun(site, trigger) { const r = { id: randomUUID(), site, trigger, status: "running", started_at: new Date().toISOString(), pages: 0, issues: 0 }; this.runs.push(r); return r; }
  async updateRun(id, p) { Object.assign(this.runs.find(r => r.id === id), p); }
  async enqueue(id, items) { for (const i of items) if (!this.queue.some(q => q.run_id === id && q.url === i.url)) this.queue.push({ run_id: id, url: i.url, depth: i.depth, state: "todo" }); }
  async claim(id, n) { const rows = this.queue.filter(q => q.run_id === id && q.state === "todo").sort((a, b) => a.depth - b.depth).slice(0, n); rows.forEach(r => r.state = "doing"); return rows.map(r => ({ url: r.url, depth: r.depth })); }
  async markDone(id, urls) { this.queue.filter(q => q.run_id === id && urls.includes(q.url)).forEach(q => q.state = "done"); }
  async queueCounts(id) { const c = { todo: 0, doing: 0, done: 0 }; this.queue.filter(q => q.run_id === id).forEach(q => c[q.state]++); return c; }
  async savePages(rows) { for (const r of rows) { this.pages = this.pages.filter(p => !(p.run_id === r.run_id && p.url === r.url)); this.pages.push(r); } }
  async getPages(id) { return this.pages.filter(p => p.run_id === id); }
  async saveChecks(rows) { this.checks.push(...rows); }
  async getChecks(id) { return this.checks.filter(c => c.run_id === id); }
  async savePsi(rows) { this.psi.push(...rows); }
  async getPsi(id) { return this.psi.filter(c => c.run_id === id); }
}
