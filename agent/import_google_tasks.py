"""Einmalig: Google-Tasks-Export (tasks-import.json) -> aufgaben.json für make_static.py."""
import json, re, sys, hashlib
DAYS = {"SU": 0, "MO": 1, "TU": 2, "WE": 3, "TH": 4, "FR": 5, "SA": 6}
UNIT = {"DAILY": "day", "WEEKLY": "week", "MONTHLY": "month", "YEARLY": "year"}
# Ort fehlte in Google Tasks: begründete Annahme (Chris kann korrigieren)
GUESS = {"Einkaufen": "unterwegs", "Bei George melden": "überall"}

def conv(t):
    r = dict(kv.split("=") for kv in (t.get("rrule") or "").split(";") if "=" in kv)
    rep = None
    if r:
        rep = {"every": int(r.get("INTERVAL", 1)), "unit": UNIT[r["FREQ"]]}
        days = r.get("BYDAY")
        if days:
            m = re.fullmatch(r"(-?\d)([A-Z]{2})", days)
            if m and rep["unit"] == "month": rep["nth"] = [int(m.group(1)), DAYS[m.group(2)]]
            elif rep["unit"] == "week": rep["weekdays"] = [DAYS[d[-2:]] for d in days.split(",")]
    loc = t.get("location") or GUESS.get(t["title"], "zuhause")
    notes = t.get("notes") or ""
    if notes.strip() == loc: notes = ""
    return {"id": "g-" + hashlib.sha1(t["title"].encode()).hexdigest()[:10], "title": t["title"], "location": loc,
            "locationGuessed": not t.get("location"), "due": t["due"], "repeat": rep, "notes": notes.strip(), "starred": t.get("starred", False)}

src = json.load(open(sys.argv[1], encoding="utf-8"))
out = {"tasks": [conv(t) for t in src["tasks"] if not t.get("done")]}
json.dump(out, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(len(out["tasks"]), "Aufgaben;", sum(t["locationGuessed"] for t in out["tasks"]), "mit geschätztem Ort")
