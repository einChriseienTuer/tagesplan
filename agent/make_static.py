"""Verschlüsselt Vorlage + wiederkehrende Aufgaben in data/static.enc.json.

Aufruf: python3 agent/make_static.py <ordner mit vorlage.json und aufgaben.json>

aufgaben.json: {"tasks": [{"id": "g-1", "title": "...", "location": "zuhause",
  "due": "2026-12-08", "repeat": {"every": 1, "unit": "day|week|month|year", "weekdays": [1,3]} | null}]}
weekdays: 0=So ... 6=Sa (nur bei unit "week").
"""
import json, sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from tpcrypto import encrypt_for

ROOT = pathlib.Path(__file__).resolve().parent.parent
src = pathlib.Path(sys.argv[1])
tpl = json.loads((src / "vorlage.json").read_text(encoding="utf-8"))
tasks = json.loads((src / "aufgaben.json").read_text(encoding="utf-8")).get("tasks", [])
key = json.loads((ROOT / "data/key.json").read_text())
(ROOT / "data/static.enc.json").write_text(json.dumps(encrypt_for(key["publicKey"], {"template": tpl, "tasks": tasks})))
print(f"ok: Vorlage + {len(tasks)} wiederkehrende Aufgaben")
