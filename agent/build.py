"""Baut die verschlüsselte Datendatei für die App.

Aufruf:  python3 agent/build.py <roh.json> [<obsidian.md>]

roh.json enthält die Termine, so wie der Agent sie aus Google Kalender holt:
  {"events": [{"cal": "main|dina|arbeit", "title": "...", "start": "2026-12-08T09:45:00+01:00",
               "end": "...", "allDay": false, "location": "..."}]}
Ganztägig: start/end als "YYYY-MM-DD" und allDay true (end exklusiv, wie bei Google).
obsidian.md ist der Inhalt von 'Aufgaben & Projekte.md' (nur der Abschnitt "Aufgaben" wird gelesen).
Schreibt data/data.enc.json.
"""
import json, re, sys, hashlib, datetime, pathlib

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from tpcrypto import encrypt_for

ROOT = pathlib.Path(__file__).resolve().parent.parent
CALS = {"main", "dina", "arbeit"}

# Obsidian-Überschrift -> Ort
HEADING_LOC = {
    "dina": "zuhause", "leute": "überall", "überall": "überall", "ueberall": "überall",
    "unterwegs": "unterwegs", "zuhause": "zuhause", "pc": "PC zuhause", "pc zuhause": "PC zuhause",
    "arbeitsweg": "Arbeitsweg", "arbeit": "Arbeit",
}


def clean(s: str) -> str:
    # Google-Drive-Export maskiert Markdown-Zeichen mit Backslashes
    s = re.sub(r"\\([\\`*_{}\[\]()#+\-.!&<>|~])", r"\1", s)
    s = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r"\2", s)  # [url](url) -> url
    return s.strip()


def parse_obsidian(md: str):
    tasks, in_aufgaben, heading = [], False, None
    for raw in md.splitlines():
        line = clean(raw.rstrip())
        if not line:
            continue
        m = re.match(r"^(#+)\s*(.+)$", line)
        if m:
            level, text = len(m.group(1)), m.group(2).strip()
            if level == 1:
                in_aufgaben = text.lower().startswith("aufgaben")
                heading = None
            elif in_aufgaben:
                heading = text
            continue
        if not in_aufgaben:
            continue
        indent = len(raw) - len(raw.lstrip(" \t"))
        m = re.match(r"^[-*]\s+(\[[ xX]\]\s+)?(.*)$", line)
        if not m:
            continue
        if m.group(1) and m.group(1).strip().lower() == "[x]":
            continue  # in Obsidian schon erledigt
        text = m.group(2).strip()
        if indent > 0 and tasks:
            tasks[-1]["notes"].append(text)
            continue
        key = (heading or "").split("(")[0].strip()
        loc = HEADING_LOC.get(key.lower(), "überall")
        tid = "o-" + hashlib.sha1(text.encode()).hexdigest()[:10]
        tasks.append({"id": tid, "title": text, "group": key or "Aufgaben", "location": loc, "notes": []})
    return tasks


def main():
    raw = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
    events = []
    for e in raw.get("events", []):
        if e.get("cal") not in CALS or not e.get("start"):
            continue
        if e.get("status") == "cancelled":
            continue
        events.append({k: e.get(k) for k in ("cal", "title", "start", "end", "allDay", "location")})
    events.sort(key=lambda e: e["start"])
    obsidian = None
    if len(sys.argv) > 2:
        obsidian = parse_obsidian(pathlib.Path(sys.argv[2]).read_text(encoding="utf-8"))
    else:
        obsidian = raw.get("obsidian")
    payload = {
        "updated": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "events": events,
        "obsidian": obsidian or [],
    }
    key = json.loads((ROOT / "data/key.json").read_text())
    (ROOT / "data/data.enc.json").write_text(json.dumps(encrypt_for(key["publicKey"], payload)))
    print(f"ok: {len(events)} Termine, {len(payload['obsidian'])} Obsidian-Aufgaben")


if __name__ == "__main__":
    main()
