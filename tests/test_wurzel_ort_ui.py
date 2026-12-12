"""„Ort ändern …“ am Wurzelordner in der Oberfläche (1.0.21). Die Regeln prüft test_wurzel_ort; hier nur, was die Seite leistet: der Eintrag im
Rechtsklickmenü (nur an der Wurzel), der Ablauf bis zur erreichbaren Wurzel, und dass „Aus PartAtlas entfernen“ bei einer nicht erreichbaren
Wurzel den Pfad zeigt und nicht den Hinweistext aus dem title."""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time

import muster
from muster import check
from test_bereinigen_ui import abfrage, chromium, warte

HIER = os.path.dirname(os.path.abspath(__file__))

if __name__ == "__main__":
    muster.zeitgrenze(120)
    from playwright.sync_api import sync_playwright
    tmp = tempfile.mkdtemp()
    alt, neu = os.path.join(tmp, "alt"), os.path.join(tmp, "neu")
    os.makedirs(os.path.join(alt, "Unter"))
    muster.stl_binaer(os.path.join(alt, "Unter", "Teil.stl"), 10, 20, 30)
    muster.stl_binaer(os.path.join(alt, "Zwei.stl"), 11, 20, 30)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    umgebung = {**os.environ, "PARTATLAS_BESTAND": os.path.join(tmp, "bestand"), "PARTATLAS_PORT": str(port),
                "PYTHONPATH": os.environ.get("PARTATLAS_QUELLE") or os.path.join(HIER, "..")}
    server = subprocess.Popen([sys.executable, "-m", "partatlas"], env=umgebung, cwd=tmp, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        warte(lambda: abfrage(port, "/api/zaehler") is not None)
        wid = abfrage(port, "/api/wurzeln", {"pfad": alt})["id"]
        warte(lambda: len(abfrage(port, "/api/modelle")) == 2)
        warte(lambda: not abfrage(port, "/api/scan")["laeuft"])
        with sync_playwright() as p:
            b = p.chromium.launch(executable_path=chromium())
            pg = b.new_page()
            pg.goto(f"http://127.0.0.1:{port}/")
            wurzel = f'.eintrag[data-wurzel="{wid}"]'
            pg.wait_for_selector(wurzel)
            unter = f'.eintrag[data-ordner="{wid}/Unter"]'
            if not pg.locator(unter).count():
                pg.click(f'[data-klappe="{wid}"]')
            pg.wait_for_selector(unter)

            pg.click(unter, button="right")
            an_unterordner = pg.locator('[data-km="wurzel-ort"]').count()
            pg.keyboard.press("Escape")
            pg.mouse.click(5, 5)
            pg.click(wurzel, button="right")
            check("Rechtsklick auf die Wurzel zeigt „Ort ändern …“, auf einen Unterordner nicht",
                  an_unterordner == 0 and pg.inner_text('[data-km="wurzel-ort"]') == "Ort ändern …")
            pg.mouse.click(5, 5)

            # -- Der Ordner zieht um; Einlesen; die Wurzel ist nicht erreichbar
            os.rename(alt, neu)
            abfrage(port, "/api/scan", {})
            warte(lambda: not abfrage(port, "/api/scan")["laeuft"])
            pg.reload()
            pg.wait_for_selector(f"{wurzel}.unerreichbar", timeout=10000)
            check("Nach dem Umzug: Wurzel nicht erreichbar, der title nennt „Ort ändern“", "Ort ändern" in pg.get_attribute(wurzel, "title"))

            # -- Aus PartAtlas entfernen …: der Dialog zeigt den Pfad, nicht den Hinweistext
            pg.click(wurzel, button="right")
            pg.click('[data-km="wurzel-weg"]')
            pg.wait_for_selector("#dialog[open]")
            text = pg.inner_text("#dialog")
            check("Entfernen einer nicht erreichbaren Wurzel: der Dialog zeigt den Pfad, nicht den Hinweis",
                  alt in pg.inner_text("#dialog code") and "Nicht erreichbar" not in text)
            pg.click('#dialog button[value="nein"]')

            # -- Der ganze Ablauf; der Ordnerdialog des Rechners ist gestellt
            pg.route("**/api/wurzeln/waehlen", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps({"pfad": neu})))
            pg.click(wurzel, button="right")
            pg.click('[data-km="wurzel-ort"]')
            pg.wait_for_selector("#dialog[open]")
            check("Erster Dialog nennt den bisherigen Pfad", alt in pg.inner_text("#dialog code") and "Neuen Ort wählen" in pg.inner_text("#dialog"))
            pg.click('#dialog button[value="ja"]')
            pg.wait_for_function("document.querySelector('#dialog').innerText.includes('Alle geprüften Dateien liegen dort')", timeout=10000)
            check("Zweiter Dialog: alle geprüften Dateien liegen dort", "2 von 2" in pg.inner_text("#dialog"))
            pg.click('#dialog button[value="ja"]')
            warte(lambda: next(w for w in abfrage(port, "/api/wurzeln") if w["id"] == wid)["pfad"] == neu, 10)
            pg.wait_for_selector(f"{wurzel}:not(.unerreichbar)", timeout=15000)
            warte(lambda: not abfrage(port, "/api/scan")["laeuft"], 30)
            m = abfrage(port, "/api/modelle")
            check("Danach: Wurzel erreichbar, beide Modelle da und keines fehlt", len(m) == 2 and not any(x.get("fehlt") for x in m))

            # -- Falscher Ordner: kein Ändern-Knopf, nur Schließen
            fremd = os.path.join(tmp, "fremd")
            os.makedirs(fremd)
            muster.stl_binaer(os.path.join(fremd, "X.stl"), 30, 21, 22)
            pg.unroute("**/api/wurzeln/waehlen")
            pg.route("**/api/wurzeln/waehlen", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps({"pfad": fremd})))
            pg.click(wurzel, button="right")
            pg.click('[data-km="wurzel-ort"]')
            pg.wait_for_selector("#dialog[open]")
            pg.click('#dialog button[value="ja"]')
            pg.wait_for_function("document.querySelector('#dialog').innerText.includes('keine der bekannten Dateien')", timeout=10000)
            check("Falscher Ordner: keine der bekannten Dateien — kein Ändern-Knopf, nur Schließen",
                  pg.locator('#dialog button[value="ja"]').count() == 0 and pg.inner_text('#dialog button[value="nein"]') == "Schließen")
            pg.click('#dialog button[value="nein"]')
            check("… und der Ort ist unverändert", next(w for w in abfrage(port, "/api/wurzeln") if w["id"] == wid)["pfad"] == neu)

            # -- Ohne Dialog des Rechners: der eigene Ordnerwähler trägt die Überschrift „Neuen Ort wählen“
            pg.unroute("**/api/wurzeln/waehlen")
            pg.route("**/api/wurzeln/waehlen", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps({"keinDialog": True})))
            pg.click(wurzel, button="right")
            pg.click('[data-km="wurzel-ort"]')
            pg.wait_for_selector("#dialog[open]")
            pg.click('#dialog button[value="ja"]')
            pg.wait_for_selector("#ow-ok", timeout=10000)
            check("Eigener Ordnerwähler: Überschrift „Neuen Ort wählen“, Knopf „Diesen Ordner wählen“",
                  pg.inner_text("#dialog h2") == "Neuen Ort wählen" and pg.inner_text("#ow-ok") == "Diesen Ordner wählen")
            pg.click('#dialog button[value="nein"]')
            b.close()
    finally:
        server.terminate()
        try:
            server.wait(10)
        except Exception:
            server.kill()
    muster.ende()
