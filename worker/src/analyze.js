// Pure HTML analysis (regex based: no DOM in Workers). No I/O here.
const SKIP_EXT = /\.(jpe?g|png|gif|webp|svg|ico|pdf|css|js|xml|zip|mp4|mp3|woff2?|txt|json)$/i;
const SKIP_PATH = /^\/(wp-admin|wp-json|wp-content|wp-includes|feed|cart|checkout|my-account)(\/|$)/i;

const attr = (tag, name) => { const m = tag.match(new RegExp("\\b" + name + "\\s*=\\s*(\"([^\"]*)\"|'([^']*)')", "i")); return m ? (m[2] ?? m[3] ?? "") : null; };
const decode = s => s.replace(/&amp;/g, "&").replace(/&#0?38;/g, "&").replace(/&#8211;|&ndash;/g, "–").replace(/&quot;|&#34;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();

export function metaContent(html, name) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const n = attr(tag, "name") || attr(tag, "property");
    if (n && n.toLowerCase() === name) return decode(attr(tag, "content") || "");
  }
  return "";
}

export function internalLink(href, base) {
  let u; try { u = new URL(href, base); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.host !== new URL(base).host) return null;
  if (u.search || SKIP_EXT.test(u.pathname) || SKIP_PATH.test(u.pathname)) return null;
  return u.origin + u.pathname;
}

export function analyze(url, html) {
  const title = decode(((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/\s+/g, " "));
  const body = html.replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, " ");
  const text = body.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ");
  const words = (text.match(/[\p{L}\p{N}]+/gu) || []).length;
  const imgs = html.match(/<img\b[^>]*>/gi) || [];
  const noDims = imgs.filter(t => !(attr(t, "width") && attr(t, "height"))).length;
  const noAlt = imgs.filter(t => { const a = attr(t, "alt"); return a === null || a.trim() === ""; }).length;
  const robots = metaContent(html, "robots").toLowerCase();
  const canon = (html.match(/<link\b[^>]*rel=["']canonical["'][^>]*>/i) || [""])[0];
  const types = new Set();
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { (function walk(o) { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === "object") { [].concat(o["@type"] || []).forEach(t => types.add(t)); walk(o["@graph"]); } })(JSON.parse(m[1])); } catch {}
  }
  const links = new Set(); let waBad = 0;
  for (const tag of html.match(/<a\b[^>]*>/gi) || []) {
    const href = attr(tag, "href"); if (!href) continue;
    if (/wa\.me|api\.whatsapp\.com/i.test(href) && !(/_blank/.test(tag) && /noopener/.test(tag))) waBad++;
    const l = internalLink(decode(href), url); if (l) links.add(l);
  }
  return {
    title, description: metaContent(html, "description"), canonical: canon ? decode(attr(canon, "href") || "") : "",
    h1: (body.match(/<h1\b/gi) || []).length, words, noindex: robots.includes("noindex"),
    imgs: imgs.length, imgs_no_dims: noDims, imgs_no_alt: noAlt, og: !!metaContent(html, "og:title"),
    schema_types: [...types], links: [...links].slice(0, 200), wa_bad: waBad,
  };
}

const W = { http_error: 40, no_title: 15, no_desc: 12, short_title: 5, long_title: 3, short_desc: 5, long_desc: 3, no_h1: 8, multi_h1: 4,
  thin: 8, no_canonical: 4, no_og: 3, imgs_no_dims: 4, imgs_no_alt: 4, slow: 6, redirect_302: 6, brand_title: 3, year_title: 3, wa_no_rel: 2 };

export function pageIssues(p, opts = {}) {
  const out = [], t = p.title || "", d = p.description || "";
  if (p.status >= 400 || p.status === 0) return { issues: ["http_error"], score: 100 - W.http_error };
  if (p.status >= 300) { if (p.status !== 301 && p.status !== 308) out.push("redirect_302"); return { issues: out, score: 100 - (out.length ? W.redirect_302 : 0) }; }
  if (!t) out.push("no_title"); else { if (t.length < 30) out.push("short_title"); if (t.length > 65) out.push("long_title"); }
  if (!d) out.push("no_desc"); else { if (d.length < 70) out.push("short_desc"); if (d.length > 160) out.push("long_desc"); }
  if (p.h1 === 0) out.push("no_h1"); else if (p.h1 > 1) out.push("multi_h1");
  if (p.words < 150) out.push("thin");
  if (!p.canonical) out.push("no_canonical");
  if (!p.og) out.push("no_og");
  if (p.imgs_no_dims > 0) out.push("imgs_no_dims");
  if (p.imgs_no_alt > 0) out.push("imgs_no_alt");
  if (p.ms > (opts.slowMs || 2000)) out.push("slow");
  if (/\bWeLearn\b/i.test(t)) out.push("brand_title");
  if (/2027/.test(t)) out.push("year_title");
  if (p.wa_bad > 0) out.push("wa_no_rel");
  return { issues: out, score: Math.max(0, 100 - out.reduce((s, c) => s + (W[c] || 2), 0)) };
}
