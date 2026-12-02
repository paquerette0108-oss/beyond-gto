"""Détection du format d'un fichier d'historique et dispatch vers le bon parseur.

Formats pris en charge : Winamax (texte), PokerStars et dérivés (GGPoker, Natural8, et
toute room qui exporte « à la PokerStars »), iPoker (XML : partypoker.fr, Betclic, PMU…), Unibet. Les autres formats (888poker, iPoker XML,
partypoker ancien format) sont détectés et signalés comme non pris en charge, pour
que l'import dise clairement ce qu'il a ignoré.
"""
from __future__ import annotations

import os
import re
from typing import List, Tuple

from ..model import Hand
from . import betclic, ipoker, stars_like, unibet, winamax
from .common import read_text

UNSUPPORTED_HINTS = [
    (re.compile(r"^\*\*\*\*\* 888poker Hand History", re.M), "888poker"),
    (re.compile(r"^\*\*\*\*\* Hand History for Game", re.M), "partypoker (ancien format)"),
    (re.compile(r"^Game started at:", re.M), "ACR / Winning Poker Network"),
    (re.compile(r"^Hand #\d+ - ", re.M), "Bovada / Ignition"),
]


def detect_format(text: str) -> str:
    head = text[:6000]
    if "Winamax Poker" in head:
        return "winamax"
    if re.search(r"^Unibet Hand #", head, re.M):
        return "unibet"
    if re.search(r"^\*\*\* HEADER \*\*\*\s*\nSite: Betclic", head, re.M):
        return "betclic"
    if re.search(r"<general>|<game gamecode=|<session ", head, re.I):
        return "ipoker"
    if re.search(r"Hand #[A-Za-z0-9\-]+:", head) and ("PokerStars" in head or re.search(r"^Poker Hand #", head, re.M)
                                                       or "Seat #" in head):
        return stars_like.detect_site(head)
    for rx, name in UNSUPPORTED_HINTS:
        if rx.search(head):
            return "unsupported:" + name
    return "unknown"


def parse_text(text: str) -> Tuple[List[Hand], List[str], str]:
    fmt = detect_format(text)
    if fmt == "winamax":
        hands, warnings = winamax.parse_file_text(text)
    elif fmt in ("pokerstars", "ggpoker", "partypoker", "stars_like"):
        hands, warnings = stars_like.parse_file_text(text, site=fmt)
    elif fmt == "ipoker":
        hands, warnings = ipoker.parse_file_text(text)
    elif fmt == "unibet":
        hands, warnings = unibet.parse_file_text(text)
    elif fmt == "betclic":
        hands, warnings = betclic.parse_file_text(text)
    elif fmt.startswith("unsupported:"):
        return [], ["format %s : pas encore pris en charge" % fmt.split(":", 1)[1]], fmt
    else:
        return [], ["format non reconnu"], fmt
    return hands, warnings, fmt


def parse_file(path: str) -> Tuple[List[Hand], List[str], str]:
    text = read_text(path)
    hands, warnings, fmt = parse_text(text)
    base = os.path.basename(path)
    return hands, ["%s : %s" % (base, w) for w in warnings], fmt


def iter_files(root: str):
    """Tous les fichiers texte/xml d'un dossier, récursivement."""
    if os.path.isfile(root):
        yield root
        return
    for dirpath, _, files in os.walk(root):
        for fn in sorted(files):
            if fn.lower().endswith((".txt", ".log", ".xml", ".hh")):
                yield os.path.join(dirpath, fn)
