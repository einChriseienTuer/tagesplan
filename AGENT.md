# Anleitung für den Agenten (läuft regelmäßig)

Ziel: Termine und Obsidian-Aufgaben holen, verschlüsseln, ins Repo schreiben. Planen macht die App.

1. Google Kalender lesen, Zeitraum: gestern 00:00 bis heute + 14 Tage (Europe/Berlin), je Kalender:
   - `chrisandoor@gmail.com` -> cal "main"
   - `d.benharroum@googlemail.com` (Dina & Chris) -> cal "dina"
   - `klohb34h10r5lm7itoo6orst2s@group.calendar.google.com` (Arbeit) -> cal "arbeit"
   Alle anderen Kalender ignorieren. Abgesagte Termine weglassen.
2. Als `/tmp/roh.json` schreiben:
   `{"events":[{"cal":"main","title":"...","start":"2026-12-08T17:00:00+01:00","end":"...","allDay":false,"location":""}]}`
   Ganztägig: `"start":"2026-12-08","end":"2026-12-09","allDay":true` (Ende wie von Google, exklusiv).
3. Google Drive: Datei `1DPP44eVoIV9reNdwYe1QTQ2G_dVh9GYT` (Aufgaben & Projekte.md) lesen und den Text
   unverändert nach `/tmp/obsidian.md` schreiben. Nichts in Obsidian ändern.
4. `python3 agent/build.py /tmp/roh.json /tmp/obsidian.md`
5. Nur wenn sich `data/data.enc.json` geändert hat: committen ("Daten aktualisiert") und auf `main` pushen.
   Kein Passwort nötig, das Skript verschlüsselt mit dem öffentlichen Schlüssel.
