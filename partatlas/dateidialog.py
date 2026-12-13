"""
Der Dateidialog des Betriebssystems — „Programm auswählen …“ in den Einstellungen.

Der Browser kann keinen Pfad liefern (er sieht aus Sicherheitsgründen nur den
Dateinamen), und eine Pfadeingabe von Hand ist keine Bedienung. Server und
Anwender sitzen am selben Rechner (KONZEPT §2): der Server öffnet den Dialog,
den der Rechner ohnehin hat, und gibt den gewählten Pfad zurück.

Windows: Windows-Formulare über PowerShell. macOS: AppleScript. Linux: zenity
(GNOME), kdialog (KDE) oder, wenn beides fehlt, Tk aus der Python-Installation.
Scheitert ein Programm sofort (Tester, Manjaro 27, 7.12.2026: kein Fenster, keine
Meldung), kommt das nächste dran; scheitern alle, zeigt die Seite ihren eigenen
Ordnerwähler (KeinDialog). Abbrechen im Dialog bleibt Abbrechen.
"""
import importlib.util
import logging
import os
import shutil
import subprocess
import sys
import threading
import time


class KeinDialog(Exception):
    """Auf diesem Rechner lässt sich kein Dateidialog öffnen."""


class DialogOffen(Exception):
    """Es ist schon ein Dialog offen — ein zweiter hinge nur hinter dem ersten."""


class Gescheitert(Exception):
    """Das Dialogprogramm liess sich nicht öffnen (sofort beendet, mit Fehlermeldung) — ein anderes versuchen."""


log = logging.getLogger("partatlas.dateidialog")
# Ein Mensch schliesst einen Dialog nicht in so kurzer Zeit; endet ein Programm schneller mit Fehler und sagt etwas dazu, ist es nicht
# aufgegangen. Wie beim Start eines Programms (programme.oeffnen, 1,2 s).
SOFORT_S = 1.5


_offen = None
_sperre = threading.Lock()


def _lauf(befehl):
    """Antwort des Dialogs; None, wenn abgebrochen. Der Anwender darf sich Zeit lassen.

    Immer nur ein Dialog: Ging einer hinter einem Fenster auf, sah der Anwender nichts, klickte erneut, und jeder Klick hängte einen
    weiteren Prozess an den Server (Windows, 12.10.2026). `abbrechen()` schliesst ihn beim Beenden, sonst wartet Python darauf."""
    global _offen
    with _sperre:
        if _offen is not None:
            raise DialogOffen("Ein Dialog ist schon offen — schau in der Taskleiste nach einem Fenster hinter dem Browser.")
        # Ohne eigenes Konsolenfenster: unter Windows blitzte sonst bei jedem Dialog eine PowerShell-Konsole auf.
        flags = subprocess.CREATE_NO_WINDOW if sys.platform.startswith("win") else 0
        # Die Fehlerausgabe wird gelesen, nicht verworfen: sonst sah ein Dialog, der gar nicht aufging, aus wie „Abbrechen“.
        start = time.monotonic()
        _offen = p = subprocess.Popen(befehl, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                      creationflags=flags)
    try:
        ausgabe, fehler = p.communicate(timeout=900)
    except subprocess.TimeoutExpired:
        p.kill()
        p.communicate()
        return None
    finally:
        with _sperre:
            _offen = None
    pfad = (ausgabe or "").strip()
    fehler = (fehler or "").strip()
    if p.returncode != 0 and fehler and time.monotonic() - start < SOFORT_S:
        log.warning("Dateidialog %s ging nicht auf (Code %s): %s", os.path.basename(befehl[0]), p.returncode, fehler[:500])
        raise Gescheitert(f"{os.path.basename(befehl[0])}: {fehler.splitlines()[-1][:200]}")
    if p.returncode != 0 or not pfad:
        return None
    return pfad


def abbrechen():
    """Einen offenen Dialog schliessen (beim Beenden von PartAtlas)."""
    with _sperre:
        if _offen is not None and _offen.poll() is None:
            _offen.kill()


def programm_waehlen(titel):
    """Pfad des gewählten Programms, None bei „Abbrechen“; KeinDialog, wenn es keinen Dialog gibt."""
    return _waehlen(titel, ordner=False)


def ordner_waehlen(titel):
    """Pfad des gewählten Ordners, None bei „Abbrechen“; KeinDialog, wenn es keinen Dialog gibt."""
    return _waehlen(titel, ordner=True)


def _waehlen(titel, ordner):
    if sys.platform.startswith("win"):
        # Der unsichtbare Eigentümer ganz oben bringt den Dialog nach vorn; ohne ihn ging er hinter dem Browser auf, und es sah aus,
        # als täte der Knopf nichts.
        vorn = "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.Form -Property @{TopMost = $true}; "
        if ordner:
            skript = (vorn + "$d = New-Object System.Windows.Forms.FolderBrowserDialog; "
                      f"$d.Description = '{titel}'; $d.ShowNewFolderButton = $true; "
                      "if ($d.ShowDialog($f) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }")
        else:
            skript = (vorn + "$d = New-Object System.Windows.Forms.OpenFileDialog; "
                      f"$d.Title = '{titel}'; $d.Filter = 'Programme (*.exe)|*.exe|Alle Dateien|*.*'; "
                      "$d.InitialDirectory = $env:ProgramFiles; "
                      "if ($d.ShowDialog($f) -eq 'OK') { [Console]::Out.Write($d.FileName) }")
        return _lauf(["powershell", "-NoProfile", "-STA", "-Command", skript])
    if sys.platform == "darwin":
        ort = "path to home folder" if ordner else "path to applications folder"
        art = "folder" if ordner else "file"
        pfad = _lauf(["osascript", "-e", f'POSIX path of (choose {art} with prompt "{titel}" default location ({ort}))'])
        return pfad.rstrip("/") if pfad else None
    start = os.path.expanduser("~") + "/" if ordner else "/usr/bin/"
    zenity = ["zenity", "--file-selection", *(["--directory"] if ordner else []), f"--title={titel}", f"--filename={start}"]
    kdialog = ["kdialog", "--title", titel, "--getexistingdirectory" if ordner else "--getopenfilename", start]
    # Unter KDE der eigene Dialog zuerst: zenity ist dort oft nur als Abhängigkeit installiert und nach einem Update das, was bricht.
    kde = "kde" in (os.environ.get("XDG_CURRENT_DESKTOP", "") + os.environ.get("DESKTOP_SESSION", "")).lower()
    versuche = [b for b in ((kdialog, zenity) if kde else (zenity, kdialog)) if shutil.which(b[0])]
    if (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")) and importlib.util.find_spec("tkinter"):
        frage = "askdirectory" if ordner else "askopenfilename"
        versuche.append([sys.executable, "-c", ("import tkinter, tkinter.filedialog as f; r = tkinter.Tk(); r.withdraw(); "
                                                f"print(f.{frage}(title={titel!r}, initialdir={start!r}))")])
    gruende = []
    for befehl in versuche:
        try:
            return _lauf(befehl)
        except Gescheitert as e:
            gruende.append(str(e))
    if gruende:
        # Fehlen zenity und kdialog ganz, ist das der eigentliche Grund — nicht, dass auch Tk nicht ging (Tester, Manjaro 27).
        fehlt = "" if shutil.which("zenity") or shutil.which("kdialog") else " Es fehlen zenity und kdialog (Manjaro/KDE: sudo pacman -S kdialog)."
        raise KeinDialog("Der Dateidialog des Rechners liess sich nicht öffnen (" + "; ".join(gruende) + ")." + fehlt)
    raise KeinDialog("Auf diesem Rechner lässt sich kein Dateidialog öffnen. Installiere zenity oder kdialog (Manjaro/Arch: sudo pacman -S zenity).")
