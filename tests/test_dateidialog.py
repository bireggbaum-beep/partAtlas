"""Der Dateidialog: immer nur einer, ein offener hält das Beenden nicht auf, Abbrechen und Antwort kommen richtig zurück. Geht ein
Dialogprogramm gar nicht auf (Manjaro 27, 7.12.2026: kein Fenster, keine Meldung), kommt das nächste dran; scheitern alle, zeigt die Seite
ihren eigenen Ordnerwähler — ein Scheitern sieht nicht mehr aus wie „Abbrechen“."""
import os
import sys
import tempfile
import threading
import time

import muster
from muster import check
from partatlas import dateidialog

if __name__ == "__main__":
    muster.zeitgrenze(60)
    py = sys.executable

    check("Antwort des Dialogs kommt zurück", dateidialog._lauf([py, "-c", "print('/tmp/x')"]) == "/tmp/x")
    check("Abbrechen im Dialog (nichts gewählt): None", dateidialog._lauf([py, "-c", "pass"]) is None)
    check("Dialog mit Fehlercode: None", dateidialog._lauf([py, "-c", "print('/tmp/x'); raise SystemExit(1)"]) is None)

    # Ein Dialog, der offen bleibt, bis jemand ihn schliesst.
    ergebnis = []
    t = threading.Thread(target=lambda: ergebnis.append(dateidialog._lauf([py, "-c", "import time; time.sleep(60)"])))
    t.start()
    for _ in range(100):
        if dateidialog._offen is not None:
            break
        time.sleep(0.05)
    try:
        dateidialog._lauf([py, "-c", "pass"])
        zweiter = "kein Fehler"
    except dateidialog.DialogOffen:
        zweiter = "DialogOffen"
    check("Ein zweiter Dialog, solange einer offen ist, wird abgelehnt statt dahinter zu hängen", zweiter == "DialogOffen")
    dateidialog.abbrechen()
    t.join(10)
    check("abbrechen() beendet den offenen Dialog, der Thread kommt zurück (sonst hielte er das Beenden auf)",
          not t.is_alive() and ergebnis == [None])
    check("Danach geht wieder ein Dialog", dateidialog._lauf([py, "-c", "print('/tmp/y')"]) == "/tmp/y")

    # ---- Ein Dialogprogramm, das nicht aufgeht, ist kein „Abbrechen“
    try:
        dateidialog._lauf([py, "-c", "import sys; sys.stderr.write('cannot open display'); raise SystemExit(1)"])
        sofort = "None"
    except dateidialog.Gescheitert as e:
        sofort = str(e)
    check("Endet ein Dialog sofort mit Fehlermeldung, gilt er als gescheitert — mit dem Grund", "cannot open display" in sofort)
    check("Wer sich Zeit lässt und abbricht (auch mit Warnungen auf stderr), hat abgebrochen",
          dateidialog._lauf([py, "-c", "import sys, time; time.sleep(1.7); sys.stderr.write('Gtk-WARNING'); raise SystemExit(1)"]) is None)

    bin_ = tempfile.mkdtemp()
    protokoll = os.path.join(bin_, "aufrufe.txt")

    def attrappe(name, inhalt):
        pfad = os.path.join(bin_, name)
        with open(pfad, "w") as f:
            f.write(f'#!/bin/sh\necho "{name}" >> "{protokoll}"\n{inhalt}\n')
        os.chmod(pfad, 0o755)

    def waehlen(desktop):
        if os.path.exists(protokoll):
            os.remove(protokoll)
        os.environ.update({"PATH": bin_ + ":/usr/bin:/bin", "XDG_CURRENT_DESKTOP": desktop, "DESKTOP_SESSION": ""})   # die Attrappen vorn
        os.environ.pop("DISPLAY", None)
        os.environ.pop("WAYLAND_DISPLAY", None)                    # kein Tk-Rückfall in der Prüfung
        try:
            ergebnis = dateidialog.ordner_waehlen("Ordner")
        except dateidialog.KeinDialog as e:
            ergebnis = f"KeinDialog: {e}"
        return ergebnis, open(protokoll).read().split() if os.path.exists(protokoll) else []

    alt_umgebung = dict(os.environ)
    attrappe("zenity", "echo 'Gtk-ERROR: cannot open display' >&2; exit 1")
    attrappe("kdialog", "echo /home/tester/Filamentstation")
    ergebnis, aufrufe = waehlen("GNOME")
    check("zenity geht nicht auf: kdialog springt ein und liefert den Ordner", ergebnis == "/home/tester/Filamentstation" and aufrufe == ["zenity", "kdialog"])
    ergebnis, aufrufe = waehlen("KDE")
    check("Unter KDE kommt kdialog zuerst", ergebnis == "/home/tester/Filamentstation" and aufrufe == ["kdialog"])
    attrappe("kdialog", "echo 'kdialog: could not connect to display' >&2; exit 1")
    ergebnis, aufrufe = waehlen("KDE")
    check("Gehen alle nicht auf: KeinDialog mit den Gründen — die Seite zeigt ihren eigenen Ordnerwähler",
          ergebnis.startswith("KeinDialog") and "could not connect" in ergebnis and "cannot open display" in ergebnis and aufrufe == ["kdialog", "zenity"])
    attrappe("kdialog", "sleep 1.7; exit 1")
    ergebnis, aufrufe = waehlen("KDE")
    check("Abbrechen im ersten Dialog öffnet keinen zweiten", ergebnis is None and aufrufe == ["kdialog"])
    os.environ.clear()
    os.environ.update(alt_umgebung)
    muster.ende()
