"""
Ordner wählen wie im Dateimanager — für „Ordner hinzufügen“, damit niemand
einen Pfad tippen muss. Nur lesen: Namen von Ordnern und wie viele
Modelldateien darin liegen. Server und Anwender sitzen am selben Rechner
(KONZEPT §2); die Wache lässt nur die eigene Seite fragen.
"""
import getpass
import os
import string
import sys

from .formate import FORMATE

# Beim Zählen nicht ewig laufen: ein ganzes Laufwerk hat Millionen Dateien.
# Darüber steht „mehr als …“ — genug, um zu sehen, dass es der richtige Ordner ist.
ZAEHL_GRENZE = 60_000


def _sichtbar(name):
    return not name.startswith(".") and not name.startswith("$")


def zaehlen(pfad):
    """(Modelldateien, vollständig gezählt?)."""
    modelle, ganz, _ = zaehlen_je_format(pfad)
    return modelle, ganz


def zaehlen_je_format(pfad):
    """(Modelldateien, vollständig gezählt?, {format: Anzahl}) — für die Übersicht vor dem Einlesen."""
    modelle = gesehen = 0
    je_format = {}
    for ordner, unter, dateien in os.walk(pfad):
        unter[:] = [u for u in unter if _sichtbar(u)]
        for d in dateien:
            gesehen += 1
            f = FORMATE.get(os.path.splitext(d)[1].lower())
            if f:
                modelle += 1
                je_format[f] = je_format.get(f, 0) + 1
        if gesehen > ZAEHL_GRENZE:
            return modelle, False, je_format
    return modelle, True, je_format


def sprungziele():
    """Wo man typischerweise anfängt: der eigene Ordner, Downloads und
    Dokumente, eingehängte Laufwerke (USB-Stick, zweite Platte)."""
    home = os.path.expanduser("~")
    ziele = [{"name": "Persönlicher Ordner", "pfad": home, "art": "home"}]
    for name in ("3D-Druck", "3D", "3d-druck", "Downloads", "Dokumente", "Documents", "Schreibtisch", "Desktop"):
        p = os.path.join(home, name)
        if os.path.isdir(p) and not any(z["pfad"] == p for z in ziele):
            ziele.append({"name": name, "pfad": p, "art": "ordner"})
    if sys.platform.startswith("win"):
        for b in string.ascii_uppercase:
            if os.path.isdir(f"{b}:\\"):
                ziele.append({"name": f"Laufwerk {b}:", "pfad": f"{b}:\\", "art": "laufwerk"})
    else:
        benutzer = getpass.getuser()
        for basis in (f"/run/media/{benutzer}", f"/media/{benutzer}", "/mnt"):
            if os.path.isdir(basis):
                for n in sorted(os.listdir(basis)):
                    p = os.path.join(basis, n)
                    if os.path.isdir(p) and _sichtbar(n):
                        ziele.append({"name": n, "pfad": p, "art": "laufwerk"})
    return ziele


def sprungziele_programme():
    """Wo Programme liegen: AppImages im eigenen Ordner, Downloads, /opt, /usr/bin — für den eigenen Programmwähler."""
    home = os.path.expanduser("~")
    ziele = [{"name": "Persönlicher Ordner", "pfad": home, "art": "home"}]
    for name in ("Applications", "AppImages", "Apps", "bin", "Downloads", "Schreibtisch", "Desktop"):
        p = os.path.join(home, name)
        if os.path.isdir(p):
            ziele.append({"name": name, "pfad": p, "art": "ordner"})
    for p in ("/opt", "/usr/bin", "/usr/local/bin"):
        if os.path.isdir(p):
            ziele.append({"name": p, "pfad": p, "art": "ordner"})
    return ziele


def programme_in(pfad):
    """Die ausführbaren Dateien eines Ordners (AppImage, Programm) — für den eigenen Programmwähler, wenn der Rechner keinen Dateidialog
    öffnen kann (Tester, Manjaro 27: weder zenity noch kdialog installiert, Tk ohne libtk; 13.12.2026)."""
    try:
        namen = os.listdir(pfad)
    except (PermissionError, FileNotFoundError):
        return []
    aus = []
    for n in sorted(namen, key=str.lower):
        p = os.path.join(pfad, n)
        if _sichtbar(n) and os.path.isfile(p) and (sys.platform.startswith("win") and n.lower().endswith(".exe") or os.access(p, os.X_OK)):
            aus.append({"name": n, "pfad": p})
    return aus


def auflisten(pfad=None, programme=False):
    """Ein Ordner zum Hineinklicken. `programme`: statt Modelldateien zu zählen, die ausführbaren Dateien darin (eigener Programmwähler)."""
    pfad = os.path.abspath(os.path.expanduser(pfad or "~"))
    if not os.path.isdir(pfad):
        raise FileNotFoundError(pfad)
    try:
        namen = sorted((n for n in os.listdir(pfad) if _sichtbar(n) and os.path.isdir(os.path.join(pfad, n))),
                       key=str.lower)
    except PermissionError:
        namen = []
    eltern = os.path.dirname(pfad)
    if programme:
        return {"pfad": pfad, "eltern": eltern if eltern != pfad else None,
                "ordner": [{"name": n, "pfad": os.path.join(pfad, n)} for n in namen],
                "programme": programme_in(pfad), "sprungziele": sprungziele_programme()}
    # Im Wurzelverzeichnis und in Systemordnern wird nicht gezählt: es liefe durch das ganze Dateisystem.
    if eltern == pfad or pfad in ("/proc", "/sys", "/dev", "/run", "/etc", "/usr", "/var", "/boot"):
        modelle, ganz = None, True
    else:
        modelle, ganz = zaehlen(pfad)
    return {"pfad": pfad, "eltern": eltern if eltern != pfad else None,
            "ordner": [{"name": n, "pfad": os.path.join(pfad, n)} for n in namen],
            "modelle": modelle, "vollstaendig": ganz, "sprungziele": sprungziele()}
