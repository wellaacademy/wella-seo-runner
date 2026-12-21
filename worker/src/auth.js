// Fails closed: dashboard is served only if Cloudflare Access JWT verifies, or DASH_TOKEN matches.
let jwks = null, jwksAt = 0;
const b64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

export async function verifyAccess(request, env, keys) {
  const tok = request.headers.get("Cf-Access-Jwt-Assertion"); if (!tok) return false;
  const [h, p, s] = tok.split("."); if (!s) return false;
  try {
    const head = JSON.parse(new TextDecoder().decode(b64(h))), pay = JSON.parse(new TextDecoder().decode(b64(p)));
    if (head.alg !== "RS256" || pay.exp * 1000 < Date.now() || ![].concat(pay.aud).includes(env.ACCESS_AUD)) return false;
    if (!keys) {
      if (!jwks || Date.now() - jwksAt > 3600e3) { jwks = (await (await fetch(`https://${env.ACCESS_TEAM}.cloudflareaccess.com/cdn-cgi/access/certs`)).json()).keys; jwksAt = Date.now(); }
      keys = jwks;
    }
    const jwk = keys.find(k => k.kid === head.kid); if (!jwk) return false;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64(s), new TextEncoder().encode(h + "." + p));
  } catch { return false; }
}

export async function authorize(request, env, keys) {
  if (env.ACCESS_AUD && env.ACCESS_TEAM) return { ok: await verifyAccess(request, env, keys) };
  if (env.DASH_TOKEN) {
    const u = new URL(request.url), cookie = (request.headers.get("Cookie") || "").match(/(?:^|;\s*)k=([^;]+)/)?.[1];
    if (u.searchParams.get("k") === env.DASH_TOKEN) return { ok: true };
    return { ok: cookie === env.DASH_TOKEN };
  }
  return { ok: false, unconfigured: true };
}
