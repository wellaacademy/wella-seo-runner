// Static UI bundled as text modules (wrangler [[rules]] Text) so no separate asset upload is needed.
import html from "./ui/index.html";
import css from "./ui/style.css";
import app from "./ui/app.txt";
const T = { "/": [html, "text/html"], "/index.html": [html, "text/html"], "/style.css": [css, "text/css"], "/app.js": [app, "application/javascript"] };
export function serveUi(pathname) {
  const hit = T[pathname]; if (!hit) return new Response("not found", { status: 404 });
  return new Response(hit[0], { headers: { "Content-Type": hit[1] + "; charset=utf-8", "Cache-Control": "no-store" } });
}
