export const ISSUE_LABELS = {
  http_error: "صفحة بتفشل (4xx/5xx)", redirect_302: "تحويل مؤقت 302", no_title: "بدون عنوان", short_title: "عنوان قصير (<30)", long_title: "عنوان طويل (>65)",
  no_desc: "بدون وصف", short_desc: "وصف قصير (<70)", long_desc: "وصف طويل (>160)", no_h1: "بدون H1", multi_h1: "أكثر من H1", thin: "محتوى رفيع (<150 كلمة)",
  no_canonical: "بدون canonical", no_og: "بدون Open Graph", imgs_no_dims: "صور بدون width/height", imgs_no_alt: "صور بدون alt", slow: "بطيئة (>2ث)",
  brand_title: "عنوان فيه WeLearn", year_title: "عنوان فيه 2027", wa_no_rel: "رابط واتساب بدون target/rel",
};

// Fix plan: each fix is "solved" automatically when its issue code / site check is clean in the latest run.
export const FIXES = [
  { id: "nav", p: 1, effort: "ساعة", title: "روابط القائمة والفوتر بتشاور على صفحات بتتحوّل", how: "Appearance > Menus: غيّر الرابط للصفحة النهائية مباشرة (/foundation-courses/ و/terms-and-conditions/ و/register/).", check: "links_to_redirects" },
  { id: "speed", p: 2, effort: "ساعتين", title: "صفحات بطيئة (خصوصًا /en/)", how: "LiteSpeed Cache: تأكد إن /en/ مش مستثناة، Purge All ثم سخّن الصفحات.", code: "slow", check: "en_vs_ar_speed" },
  { id: "meta", p: 3, effort: "ساعة", title: "صفحات بدون وصف أو بعنوان قصير", how: "Rank Math: عنوان 40–60 حرف + وصف 120–155 حرف لكل صفحة.", code: ["no_desc", "short_desc", "short_title", "no_title"] },
  { id: "sitemap", p: 4, effort: "30 د", title: "الـ sitemap ناقص أو فيه روابط ميتة", how: "تأكد إن الصفحات المهمة غير مستبعدة في Rank Math وإن الصفحات المحذوفة اتشالت.", check: "sitemap" },
  { id: "img", p: 5, effort: "ساعة", title: "صور بدون width/height", how: "LiteSpeed Cache > Page Optimization: Add Missing Sizes.", code: "imgs_no_dims" },
  { id: "root", p: 6, effort: "10 د", title: "الجذر / بيتحوّل 302", how: "خلّيه 301.", check: "root_redirect" },
  { id: "brand", p: 7, effort: "ساعة", title: "اسم العلامة غير ثابت و2027 في العناوين", how: "اسم واحد في Rank Math > Titles وشيل السنة.", code: ["brand_title", "year_title"] },
  { id: "alt", p: 8, effort: "ساعة", title: "صور بدون alt", how: "Media Library: أضف alt.", code: "imgs_no_alt" },
  { id: "wa", p: 9, effort: "20 د", title: "روابط واتساب بدون target/rel", how: 'target="_blank" rel="noopener".', code: "wa_no_rel" },
  { id: "ai", p: 10, effort: "30 د", title: "روبوتات AI / llms.txt", how: "اسمح لروبوتات الذكاء الاصطناعي في robots.txt وأضف llms.txt.", check: ["robots_ai", "llms_txt"] },
];

export function buildReport(run, pages, checks, psi) {
  const agg = {};
  for (const p of pages) for (const c of p.issues || []) (agg[c] ||= { code: c, label: ISSUE_LABELS[c] || c, count: 0, examples: [] }, agg[c].count++, agg[c].examples.length < 6 && agg[c].examples.push(p.url));
  const ok = pages.filter(p => p.status === 200), ms = ok.map(p => p.ms || 0);
  const chk = Object.fromEntries(checks.map(c => [c.id, c]));
  const fixes = FIXES.map(f => {
    const codes = [].concat(f.code || []), cks = [].concat(f.check || []);
    const n = codes.reduce((s, c) => s + (agg[c]?.count || 0), 0);
    const bad = cks.filter(c => chk[c] && chk[c].ok === false);
    const state = n === 0 && bad.length === 0 ? "ok" : "open";
    return { ...f, state, count: n, detail: cks.map(c => chk[c]?.detail).filter(Boolean).join(" · ") };
  });
  const scores = pages.map(p => p.score).filter(x => x != null);
  return {
    run, totals: { pages: pages.length, ok: ok.length, errors: pages.filter(p => p.status >= 400 || p.status === 0).length, redirects: pages.filter(p => p.status >= 300 && p.status < 400).length,
      avg_ms: ms.length ? Math.round(ms.reduce((s, x) => s + x, 0) / ms.length) : null, avg_score: scores.length ? Math.round(scores.reduce((s, x) => s + x, 0) / scores.length) : null },
    issues: Object.values(agg).sort((a, b) => b.count - a.count), fixes, checks, psi,
    slowest: [...ok].sort((a, b) => b.ms - a.ms).slice(0, 10).map(p => ({ url: p.url, ms: p.ms })),
    worst: [...pages].filter(p => p.score != null).sort((a, b) => a.score - b.score).slice(0, 10).map(p => ({ url: p.url, score: p.score, issues: p.issues })),
  };
}

const q = v => { const s = v == null ? "" : Array.isArray(v) ? v.join("|") : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export function pagesCsv(pages) {
  const cols = ["url", "status", "redirect_to", "ms", "title", "description", "h1", "words", "noindex", "imgs_no_dims", "imgs_no_alt", "score", "issues"];
  return "\ufeff" + [cols.join(","), ...pages.map(p => cols.map(c => q(p[c])).join(","))].join("\r\n");
}
