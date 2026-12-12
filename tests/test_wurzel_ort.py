"""„Ort ändern …“ am Wurzelordner (1.0.21): derselbe Ordner liegt jetzt anderswo (neuer Einhängepunkt, anderes Laufwerk). Die Orte der Dateien
sind relativ zur Wurzel; nur der Pfad der Wurzel wird umgesetzt, Modelle, Tags und Sammlungen bleiben, nichts wird neu berechnet."""
import os
import tempfile

import muster
from muster import check
from fastapi.testclient import TestClient
from partatlas import sicherung
from partatlas.main import erstelle_app


def baum(c):
    return {w["id"]: w for w in c.get("/api/ordner").json()}


def ort_sicherungen(bestand):
    return [x for x in sicherung.liste(bestand) if x["grund"] == "vor-ort-aendern"]


if __name__ == "__main__":
    muster.zeitgrenze(180)
    tmp = tempfile.mkdtemp()
    alt, neu = os.path.join(tmp, "alt"), os.path.join(tmp, "neu")
    os.makedirs(os.path.join(alt, "Unter"))
    muster.stl_binaer(os.path.join(alt, "A.stl"), 10, 20, 30)
    muster.stl_binaer(os.path.join(alt, "B.stl"), 11, 20, 30)
    muster.stl_binaer(os.path.join(alt, "C.stl"), 12, 20, 30)
    muster.stl_binaer(os.path.join(alt, "Unter", "D.stl"), 13, 20, 30)
    fremd = os.path.join(tmp, "fremd")
    os.makedirs(fremd)
    muster.stl_binaer(os.path.join(fremd, "X.stl"), 20, 21, 22)
    leer = os.path.join(tmp, "leer")
    os.makedirs(leer)
    bestand = os.path.join(tmp, "bestand")

    with TestClient(erstelle_app(bestand, prozesse=2)) as c:
        z = c.app.state.zustand
        s = z["scanner"]
        wid = c.post("/api/wurzeln", json={"pfad": alt}).json()["id"]
        s.warten(120)
        ids = {m["name"]: m["id"] for m in c.get("/api/modelle").json()}
        c.post("/api/stapel", json={"aktion": "tag", "modelle": [ids["A"]], "wert": "wichtig"})
        sid = c.post("/api/sammlungen", json={"name": "Meine"}).json()["id"]
        c.post(f"/api/sammlungen/{sid}/modelle", json={"modelle": [ids["B"]]})
        check("Aufbau: vier Modelle eingelesen", sorted(ids) == ["A", "B", "C", "D"])

        # -- Der Ordner zieht um
        os.rename(alt, neu)
        s.einlesen()
        m = c.get("/api/modelle").json()
        check("Umgezogen, nicht umgesetzt: Wurzel nicht erreichbar, kein Modell „fehlt“",
              baum(c)[wid]["erreichbar"] is False and not any(x.get("fehlt") for x in m) and len(m) == 4)
        check("Unter „Nicht erreichbar“ steht der Hinweis auf „Ort ändern“ nicht im Server (nur Seite): Pfad der Wurzel noch der alte",
              c.get("/api/wurzeln").json()[0]["pfad"] == alt)

        # -- Prüfen
        r = c.post(f"/api/wurzeln/{wid}/ort/pruefen", json={"pfad": neu})
        check("pruefen: alle bekannten Dateien liegen im neuen Ordner", r.status_code == 200
              and r.json() == {"pfad": neu, "bekannt": 4, "geprueft": 4, "gefunden": 4})
        r = c.post(f"/api/wurzeln/{wid}/ort/pruefen", json={"pfad": fremd})
        check("pruefen: falscher Ordner liefert gefunden == 0", r.status_code == 200 and r.json()["gefunden"] == 0 and r.json()["bekannt"] == 4)
        check("pruefen ändert nichts", c.get("/api/wurzeln").json()[0]["pfad"] == alt and not ort_sicherungen(bestand))

        # -- Falscher Ordner: der Server verlässt sich nicht auf die Seite
        r = c.post(f"/api/wurzeln/{wid}/ort", json={"pfad": fremd})
        check("ort in den falschen Ordner: Fehler mit dem Satz, Wurzel unverändert", r.status_code == 400
              and "keine der bekannten Dateien" in r.json()["fehler"] and c.get("/api/wurzeln").json()[0]["pfad"] == alt
              and not ort_sicherungen(bestand))

        # -- Ablehnungen
        abgelehnt = {
            "derselbe Pfad": alt,
            "nicht vorhanden": os.path.join(tmp, "gibtsnicht"),
            "Systemordner": "/etc",
            "Laufwerksordner": "/",
            "innerhalb des Bestands": os.path.join(bestand, "x"),
        }
        os.makedirs(os.path.join(bestand, "x"), exist_ok=True)
        for was, p in abgelehnt.items():
            if was == "derselbe Pfad":
                # der alte Pfad ist weg (umgezogen) → für diese Probe kurz wieder anlegen
                os.makedirs(alt)
            r = c.post(f"/api/wurzeln/{wid}/ort", json={"pfad": p})
            check(f"Abgelehnt: {was} (Status {r.status_code})", r.status_code == 400 and c.get("/api/wurzeln").json()[0]["pfad"] == alt)
            if was == "derselbe Pfad":
                check("… mit dem Satz „schon der Ort“", "schon der Ort" in r.json()["fehler"])
                os.rmdir(alt)
        # Überschneidung mit einer anderen Wurzel
        w2 = c.post("/api/wurzeln", json={"pfad": fremd}).json()["id"]
        s.warten(120)
        r = c.post(f"/api/wurzeln/{wid}/ort", json={"pfad": os.path.join(fremd)})
        check("Abgelehnt: überschneidet sich mit einer anderen Wurzel", r.status_code == 400 and "berschneidet" in r.json()["fehler"]
              and c.get("/api/wurzeln").json()[0]["pfad"] == alt)
        r = c.post(f"/api/wurzeln/{w2}/ort", json={"pfad": leer})
        check("Wurzel mit Dateien in einen leeren Ordner: abgelehnt", r.status_code == 400)

        # -- Während des Einlesens
        s.status["laeuft"] = True
        try:
            r = c.post(f"/api/wurzeln/{wid}/ort", json={"pfad": neu})
        finally:
            s.status["laeuft"] = False
        check("Während des Einlesens: Fehler, nichts geändert", r.status_code == 400 and "Einlesen" in r.json()["fehler"]
              and c.get("/api/wurzeln").json()[0]["pfad"] == alt)

        # -- Ändern
        s.starten = lambda: None            # das Einlesen nicht anwerfen: „erreichbar“ muss allein vom Ändern kommen, nicht vom Einlesen
        try:
            r = c.post(f"/api/wurzeln/{wid}/ort", json={"pfad": neu})
            sofort = baum(c)[wid]["erreichbar"]
        finally:
            del s.starten
        check("ort: ok, neuer Pfad, Nummer des Laufs", r.status_code == 200 and r.json()["ok"] and r.json()["pfad"] == neu
              and isinstance(r.json().get("lauf"), int))
        check("Wurzel zeigt auf den neuen Ort, Name folgt, der alte steht als ort_vorher",
              next(w for w in c.get("/api/wurzeln").json() if w["id"] == wid)["pfad"] == neu
              and next(w for w in c.get("/api/wurzeln").json() if w["id"] == wid)["name"] == "neu"
              and next(w for w in c.get("/api/wurzeln").json() if w["id"] == wid)["ort_vorher"] == alt)
        check("Sofort erreichbar (ordner_platte_lesen), ohne dass ein Einlesen lief", sofort is True)
        check("Eine Sicherung „vor-ort-aendern“ liegt vor", len(ort_sicherungen(bestand)) == 1)
        s.einlesen()
        m = {x["name"]: x for x in c.get("/api/modelle").json()}
        check("Nach dem Einlesen: dieselben Modell-IDs, kein Modell fehlt",
              {n: x["id"] for n, x in m.items() if n in ids} == ids and not any(x.get("fehlt") for x in m.values()))
        check("Tag und Sammlung noch da", "wichtig" in c.get(f"/api/modelle/{ids['A']}").json()["tags"]
              and ids["B"] in [x["id"] for x in c.get("/api/modelle", params={"sammlung": sid}).json()])
        st = s.status
        check(f"Nichts neu berechnet (zu_pruefen {st.get('zu_pruefen')}, neu {st.get('neu')}, verschoben {st.get('verschoben')}, "
              f"entfernt {st.get('entfernt')})", st.get("zu_pruefen") == 0 and st.get("neu") == 0 and st.get("entfernt") == 0
              and st.get("verschoben") == 0 and st.get("geaendert") == 0)
        absolut = c.get(f"/api/modelle/{ids['D']}").json()["orte"][0]["absolut"]
        check("Die Datei des Modells liegt am neuen Ort (Auslieferung, absoluter Pfad)", absolut == os.path.join(neu, "Unter", "D.stl")
              and c.get(f"/api/modelle/{ids['D']}/netz").status_code == 200)
        check("Der Ordnerbaum nennt den neuen Pfad", baum(c)[wid]["pfad"] == neu and baum(c)[wid]["name"] == "neu")

        # -- Stichprobe: bei mehr Orten als erlaubt gleichmässig über die sortierte Liste, nicht die ersten
        import shutil
        neu3 = os.path.join(tmp, "neu3")
        shutil.copytree(neu, neu3)                  # bekannt sind vier, sortiert A, B, C, Unter/D
        os.remove(os.path.join(neu3, "B.stl"))
        k = z["katalog"]
        k.PRUEFUNG_STICHPROBE = 2
        geprueft = []
        echt = os.path.isfile
        os.path.isfile = lambda p: (geprueft.append(os.path.basename(p)) if p.startswith(neu3) else None) or echt(p)
        try:
            r = k.wurzel_ort_pruefen(wid, neu3)
        finally:
            os.path.isfile = echt
            k.PRUEFUNG_STICHPROBE = 1000
        check(f"Stichprobe bei 4 Orten und Grenze 2: A und C (verteilt), nicht A und B; B fehlt, wird also nicht gesehen — geprüft {geprueft}",
              geprueft == ["A.stl", "C.stl"] and r["bekannt"] == 4 and r["geprueft"] == 2 and r["gefunden"] == 2)
        shutil.rmtree(neu3)

        # -- Teiltreffer: eine Datei fehlt am neuen Ort
        neu2 = os.path.join(tmp, "neu2")
        os.rename(neu, neu2)
        os.remove(os.path.join(neu2, "C.stl"))
        s.einlesen()                        # neu ist weg → nicht erreichbar
        r = c.post(f"/api/wurzeln/{wid}/ort/pruefen", json={"pfad": neu2})
        check("pruefen bei Teiltreffer: 3 von 4", r.json()["gefunden"] == 3 and r.json()["geprueft"] == 4)
        r = c.post(f"/api/wurzeln/{wid}/ort", json={"pfad": neu2})
        s.warten(120)
        m = {x["name"]: x for x in c.get("/api/modelle").json()}
        check("Teiltreffer geht durch; danach fehlt genau das eine Modell",
              r.status_code == 200 and [n for n, x in m.items() if x.get("fehlt")] == ["C"] and len(ort_sicherungen(bestand)) == 2)

        # -- Wurzel ohne bekannte Orte: keine Sicherung
        n_vorher = len(ort_sicherungen(bestand))
        w3 = c.post("/api/wurzeln", json={"pfad": leer}).json()["id"]
        s.warten(120)
        leer2 = os.path.join(tmp, "leer2")
        os.makedirs(leer2)
        r = c.post(f"/api/wurzeln/{w3}/ort/pruefen", json={"pfad": leer2})
        check("Ohne bekannte Dateien: bekannt 0", r.json()["bekannt"] == 0 and r.json()["geprueft"] == 0)
        r = c.post(f"/api/wurzeln/{w3}/ort", json={"pfad": leer2})
        s.warten(120)
        check("Wurzel ohne Orte: Ort geändert, keine Sicherung", r.status_code == 200 and len(ort_sicherungen(bestand)) == n_vorher
              and next(w for w in c.get("/api/wurzeln").json() if w["id"] == w3)["pfad"] == leer2)

        # -- Entfernte Wurzeln
        c.delete(f"/api/wurzeln/{w3}")
        r = c.post(f"/api/wurzeln/{w3}/ort", json={"pfad": leer})
        check("Eine entfernte Wurzel kann ihren Ort nicht ändern", r.status_code == 400)
        r = c.post(f"/api/wurzeln/{w3}/ort/pruefen", json={"pfad": leer})
        check("… auch nicht prüfen", r.status_code == 400)
        liste = c.get("/api/wurzeln/entfernt").json()
        check("Sie steht weiter unter den entfernten", any(x["id"] == w3 for x in liste))
        r = c.post(f"/api/wurzeln/{w3}/wiederherstellen")
        check("Wiederherstellen geht weiter", r.status_code == 200 and any(w["id"] == w3 for w in c.get("/api/wurzeln").json()))
        s.warten(120)
        r = c.post(f"/api/wurzeln/gibtsnicht/ort", json={"pfad": leer})
        check("Unbekannte Wurzel: Fehler", r.status_code == 400)

    muster.ende()
