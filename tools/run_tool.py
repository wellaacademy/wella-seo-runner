"""Run one SEO tool against SITE and write out/result.json: {status, summary, report}."""
import csv, glob, io, json, os, re, shutil, subprocess, sys

TOOL = os.environ["TOOL"].strip().lower()
SITE = os.environ["SITE"].rstrip("/")
os.makedirs("out", exist_ok=True)
if not re.match(r"^https?://[A-Za-z0-9.-]+(:\d+)?$", SITE):
    sys.exit("bad site")


def save(status, summary, report=""):
    json.dump({"status": status, "summary": summary, "report": report}, open("out/result.json", "w", encoding="utf-8"), ensure_ascii=False)


def sh(cmd, timeout):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)


def lighthouse():
    out = {}
    report = {}
    for strat in ("mobile", "desktop"):
        cmd = ["npx", "--yes", "lighthouse@12", SITE + "/", "--output=json", "--output-path=out/lh-%s.json" % strat,
               "--chrome-flags=--headless=new --no-sandbox", "--quiet", "--only-categories=performance,seo,accessibility,best-practices"]
        if strat == "desktop":
            cmd.append("--preset=desktop")
        r = sh(cmd, 600)
        try:
            j = json.load(open("out/lh-%s.json" % strat, encoding="utf-8"))
        except Exception:
            out[strat] = {"error": (r.stderr or r.stdout)[-300:]}
            continue
        if j.get("runtimeError"):
            out[strat] = {"error": "%s: %s" % (j["runtimeError"].get("code"), (j["runtimeError"].get("message") or "")[:200]), "finalUrl": j.get("finalDisplayedUrl")}
            continue
        cats = {k: round((v.get("score") or 0) * 100) for k, v in j["categories"].items()}
        a = j["audits"]
        g = lambda k: (a.get(k) or {}).get("displayValue")
        out[strat] = {"scores": cats, "lcp": g("largest-contentful-paint"), "cls": g("cumulative-layout-shift"),
                      "tbt": g("total-blocking-time"), "fcp": g("first-contentful-paint")}
        fails = [{"id": k, "title": v.get("title"), "score": v.get("score"), "value": v.get("displayValue")}
                 for k, v in a.items() if v.get("score") is not None and v["score"] < 0.9 and v.get("scoreDisplayMode") in ("numeric", "binary")]
        report[strat] = sorted(fails, key=lambda x: x["score"])[:40]
    ok = any("scores" in v for v in out.values())
    save("done" if ok else "failed", out, json.dumps(report, ensure_ascii=False, indent=1))


def linkchecker():
    sh([sys.executable, "-m", "pip", "install", "--quiet", "linkchecker"], 300)
    r = sh(["linkchecker", "-r", "3", "-t", "10", "--timeout", "15", "--no-warnings", "-F", "csv/utf-8/out/links.csv", SITE + "/"], 1500)
    rows = []
    try:
        txt = "\n".join(l for l in open("out/links.csv", encoding="utf-8", errors="replace") if not l.startswith("#") and l.strip())
        rows = list(csv.DictReader(io.StringIO(txt), delimiter=";"))
    except Exception:
        pass
    bad = [r for r in rows if (r.get("valid") or "").strip().lower() in ("false", "0")]
    summary = {"checked": len(rows), "broken": len(bad)}
    if not rows:
        summary["error"] = ((r.stderr or "") + (r.stdout or ""))[-400:]
    lines = ["%s  <-  %s  (%s)" % (r.get("urlname"), r.get("parentname"), (r.get("result") or "").strip()) for r in bad[:500]]
    save("done" if rows else "failed", summary, "\n".join(lines))


def siteone():
    import urllib.request
    tok = os.environ.get("GITHUB_TOKEN", "")
    req = urllib.request.Request("https://api.github.com/repos/janreges/siteone-crawler/releases/latest", headers={"Authorization": "Bearer " + tok, "User-Agent": "wella"})
    rel = json.load(urllib.request.urlopen(req, timeout=60))
    url = next(a["browser_download_url"] for a in rel["assets"] if a["name"].endswith("linux-x64.tar.gz"))
    os.makedirs("out/s1", exist_ok=True)
    sh(["bash", "-c", "curl -sL '%s' | tar -xz -C out/s1" % url], 300)
    binp = None
    for root, _, files in os.walk("out/s1"):
        for f in files:
            if f == "siteone-crawler":
                binp = os.path.join(root, f)
    if not binp:
        save("failed", {"error": "binary not found in release " + rel.get("tag_name", "")})
        return
    os.chmod(binp, 0o755)
    base = [binp, "--url=" + SITE + "/", "--output=text", "--no-color"]
    r = sh(base + ["--max-reqs-per-sec=5", "--workers=2", "--timeout=15", "--max-visited-urls=300"], 1500)
    text = (r.stdout or "") + (r.stderr or "")
    if r.returncode != 0 and re.search(r"(?i)unknown|unrecognized|invalid option|usage", text):
        r = sh(base, 1500)
        text = (r.stdout or "") + (r.stderr or "")
    text = re.sub(r"\x1b\[[0-9;]*m", "", text)
    summary = {"exit": r.returncode, "bytes": len(text), "version": rel.get("tag_name")}
    m = re.search(r"(?i)total execution time[^\n]*", text)
    if m:
        summary["time"] = m.group(0).strip()[:120]
    if r.returncode != 0 or not text.strip():
        summary["error"] = text[-300:]
    save("done" if r.returncode == 0 and text.strip() else "failed", summary, text[-800000:])


{"lighthouse": lighthouse, "linkchecker": linkchecker, "siteone": siteone}[TOOL]()
