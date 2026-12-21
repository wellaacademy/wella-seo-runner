"""Send out/result.json to the Supabase ingest_tool RPC using the one-time token.
The anon key is public by design; tables are locked by RLS, only this RPC accepts the token."""
import json, os, sys, urllib.request

URL = "https://rinlvdasmydvuzmvydyn.supabase.co/rest/v1/rpc/ingest_tool"
ANON = ("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJpbmx2ZGFzbXlkdnV6bXZ5ZHluIiwicm9sZSI6ImFub24i"
        "LCJpYXQiOjE3OTc4NzY3MTksImV4cCI6MjExMzQ1MjcxOX0.EI6YUfDKnDvt8fRMqPZkJxvAsD1d2_XDNLEpHAJJ-U4")

try:
    res = json.load(open("out/result.json", encoding="utf-8"))
except Exception as e:
    res = {"status": "failed", "summary": {"error": "no result: %s" % e}, "report": ""}
if os.environ.get("STEP_OUTCOME") == "failure" and res.get("status") != "failed":
    res["status"] = "failed"
body = json.dumps({"p_id": os.environ["RUN_ID"], "p_token": os.environ["TOKEN"], "p_status": res.get("status", "done"),
                   "p_summary": res.get("summary", {}), "p_report": res.get("report", "")}).encode()
req = urllib.request.Request(URL, data=body, headers={"apikey": ANON, "Authorization": "Bearer " + ANON, "Content-Type": "application/json"})
out = urllib.request.urlopen(req, timeout=60).read().decode()
print("ingest ->", out)
if out.strip() != "true":
    sys.exit(1)
