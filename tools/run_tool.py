"""Run one SEO tool against SITE and write out/result.json: {status, summary, report}."""
import csv, glob, io, json, os, re, shutil, subprocess, sys

TOOL = os.environ["TOOL"].strip().lower()
SITE = os.environ["SITE"].rstrip("/")
UA = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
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
               "--chrome-flags=--headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage --user-agent=" + UA, "--emulated-user-agent=" + UA, "--max-wait-for-load=60000", "--quiet", "--only-categories=performance,seo,accessibility,best-practices"]
        if strat == "desktop":
            cmd.append("--preset=desktop")
        try:
            r = sh(cmd, 420)
        except subprocess.TimeoutExpired:
            out[strat] = {"error": "timeout"}
            continue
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
    r = sh(["linkchecker", "-r", "3", "-t", "10", "--timeout", "15", "--no-warnings", "--no-status", SITE + "/"], 1500)
    text = (r.stdout or "") + (r.stderr or "")
    m = re.search(r"(\d+) links? in (\d+) URLs? checked\.\s*(\d+) warnings? found.*?(\d+) errors? found", text, re.S)
    if not m:
        save("failed", {"error": text[-300:]}, text[-200000:])
        return
    links, urls, warns, errs = (int(x) for x in m.groups())
    save("done", {"checked": links, "urls": urls, "broken": errs}, text[-800000:])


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


def geo():
    sh([sys.executable, "-m", "pip", "install", "--quiet", "geo-optimizer-skill"], 400)
    r = sh(["geo", "audit", "--url", SITE + "/", "--format", "json"], 900)
    out = r.stdout or ""
    summary, report = {}, out
    try:
        j = json.loads(out[out.index("{"):])
        summary = {"score": j.get("score"), "band": j.get("band")}
        report = json.dumps(j, ensure_ascii=False, indent=1)
    except Exception:
        r = sh(["geo", "audit", "--url", SITE + "/"], 900)
        report = re.sub(r"\x1b\[[0-9;]*m", "", (r.stdout or "") + (r.stderr or ""))
        m = re.search(r"(\d{1,3})\s*/\s*100", report)
        if m:
            summary = {"score": int(m.group(1))}
    if summary.get("score") is None:
        summary["error"] = report[-300:]
    save("done" if summary.get("score") is not None else "failed", summary, report[-800000:])


def osc():
    sh(["git", "clone", "--depth", "1", "https://github.com/puneetindersingh/open-seo-crawler.git", "out/osc"], 180)
    sh([sys.executable, "-m", "venv", "out/osc/venv"], 120)
    py = os.path.abspath("out/osc/venv/bin/python3")
    sh([py, "-m", "pip", "install", "--quiet", "-r", "out/osc/requirements.txt"], 900)
    srv = subprocess.Popen([py, "app.py"], cwd="out/osc", stdout=open("out/osc.log", "w"), stderr=subprocess.STDOUT)
    import time, urllib.request
    for _ in range(60):
        try:
            urllib.request.urlopen("http://127.0.0.1:5002/", timeout=3)
            break
        except Exception as e:
            if getattr(e, "code", None):
                break
            time.sleep(2)
    r = sh([py, "out/osc/osc.py", "crawl", SITE + "/", "--max-pages", "200", "--json"], 1500)
    text = (r.stdout or "") + (r.stderr or "")
    summary = {"exit": r.returncode}
    try:
        j = json.loads((r.stdout or "")[(r.stdout or "").index("{"):])
        for k, v in j.items():
            if isinstance(v, (int, float, str)) and len(str(v)) < 80:
                summary[k] = v
        text = json.dumps(j, ensure_ascii=False, indent=1)
    except Exception:
        pass
    b = sh([py, "out/osc/osc.py", "bots", SITE + "/"], 300)
    text += "\n\n=== AI crawler readability ===\n" + (b.stdout or "") + (b.stderr or "")
    pc = None
    try:
        pc = j["status"]["pages_crawled"]
        summary["pages"] = pc
    except Exception:
        pass
    if r.returncode == 0 and pc is not None and pc < 2:
        summary["error"] = "الموقع رفض الاتصال من سيرفرات GitHub (زحف صفحة واحدة فقط)"
        save("failed", summary, text[-800000:])
        srv.terminate()
        return
    if r.returncode != 0:
        summary["error"] = ((r.stderr or "") + (r.stdout or ""))[-300:]
    srv.terminate()
    save("done" if r.returncode == 0 else "failed", summary, text[-800000:])


{"lighthouse": lighthouse, "linkchecker": linkchecker, "siteone": siteone, "geo": geo, "osc": osc}[TOOL]()
