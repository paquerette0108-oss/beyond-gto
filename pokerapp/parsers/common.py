"""Utilitaires partagés par les parseurs : montants, cartes, dates, découpage des fichiers."""
from __future__ import annotations

import re
from datetime import datetime, timedelta
from typing import List, Optional

from ..model import norm_card

AMOUNT_RE = re.compile(r"[-+]?\d[\d\s]*(?:[.,]\d+)?")


def parse_amount(s: str) -> float:
    """'0.30€' -> 0.30 ; '$1,234.50' -> 1234.5 ; '1 234,50' -> 1234.5 ; '' -> 0."""
    if s is None:
        return 0.0
    s = s.replace(" ", " ").replace("\xa0", " ")
    s = re.sub(r"[^\d.,\-+ ]", "", s).strip()
    if not s:
        return 0.0
    # virgule décimale si pas de point et une seule virgule suivie de 1-2 chiffres
    if "." not in s and s.count(",") == 1 and re.search(r",\d{1,2}$", s):
        s = s.replace(",", ".")
    else:
        s = s.replace(",", "")
    s = s.replace(" ", "")
    try:
        return float(s)
    except ValueError:
        return 0.0


def parse_cards(s: str) -> List[str]:
    """'[Ks 7d 2c]' ou 'Ks 7d 2c' -> ['Ks','7d','2c']."""
    s = s.replace("[", " ").replace("]", " ")
    return [norm_card(c) for c in re.findall(r"(?:10|[2-9TJQKA])[cdhs]", s, flags=re.I)]


def variant_from_text(text: str, hole_cards: Optional[int] = None) -> str:
    """Nom de variante normalisé : NLHE, PLO4, PLO5, PLO6, LHE, NLO8..."""
    t = text.lower()
    hilo = "hi/lo" in t or "hi-lo" in t or "8 or better" in t
    if hole_cards:
        if hole_cards == 2:
            return "LHE" if ("fixed" in t or ("limit" in t and "no limit" not in t and "pot limit" not in t)) else "NLHE"
        if hole_cards == 4:
            return "PLO8" if hilo else "PLO4"
        if hole_cards == 5:
            return "PLO5"
        if hole_cards == 6:
            return "PLO6"
    if "omaha" in t or "plo" in t:
        if "5 card" in t or "5-card" in t or "omaha5" in t or "plo5" in t or "plo-5" in t or "omaha-5" in t:
            return "PLO5"
        if "6 card" in t or "6-card" in t or "omaha6" in t or "plo6" in t or "plo-6" in t:
            return "PLO6"
        if hilo:
            return "PLO8"
        return "PLO4"
    if "hold" in t:
        if "no limit" in t or "no-limit" in t or "nl" in t:
            return "NLHE"
        if "pot limit" in t:
            return "PLHE"
        if "limit" in t:
            return "LHE"
        return "NLHE"
    return "NLHE"


def _us_dst(dt: datetime) -> bool:
    """Heure d'été aux USA : du 2e dimanche de mars au 1er dimanche de novembre."""
    y = dt.year
    march = datetime(y, 3, 1)
    second_sunday_march = march + timedelta(days=(6 - march.weekday()) % 7 + 7)
    nov = datetime(y, 11, 1)
    first_sunday_nov = nov + timedelta(days=(6 - nov.weekday()) % 7)
    return second_sunday_march.replace(hour=2) <= dt < first_sunday_nov.replace(hour=2)


TZ_OFFSETS = {"UTC": 0, "GMT": 0, "CET": 1, "CEST": 2, "WET": 0, "BST": 1, "EET": 2, "MSK": 3,
              "ET": None, "EST": -5, "EDT": -4, "PT": None, "PST": -8, "PDT": -7, "CT": None, "CST": -6, "CDT": -5,
              "AEST": 10, "JST": 9, "HKT": 8, "SGT": 8, "BRT": -3}


def to_utc_iso(date_str: str, tz: str) -> tuple[str, str]:
    """('2023/11/14 20:13:20', 'ET') -> ('2023-11-15T01:13:20', 'UTC'). Fuseau inconnu : heure gardée telle quelle."""
    date_str = date_str.strip()
    dt = None
    for fmt in ("%Y/%m/%d %H:%M:%S", "%Y-%m-%d %H:%M:%S", "%Y/%m/%d %H:%M", "%d/%m/%Y %H:%M:%S", "%Y-%m-%dT%H:%M:%S"):
        try:
            dt = datetime.strptime(date_str, fmt)
            break
        except ValueError:
            continue
    if dt is None:
        return date_str, tz or "local"
    tz = (tz or "").strip().upper()
    off = TZ_OFFSETS.get(tz, "unknown")
    if off is None:  # fuseau américain avec heure d'été
        base = {"ET": -5, "CT": -6, "PT": -8}[tz]
        off = base + (1 if _us_dst(dt) else 0)
    if off == "unknown":
        return dt.strftime("%Y-%m-%dT%H:%M:%S"), tz or "local"
    utc = dt - timedelta(hours=off)
    return utc.strftime("%Y-%m-%dT%H:%M:%S"), "UTC"


def read_text(path: str) -> str:
    """Lecture tolérante : UTF-8 (avec ou sans BOM), sinon cp1252, sinon latin-1."""
    with open(path, "rb") as f:
        raw = f.read()
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def split_hands(text: str, header_re: re.Pattern) -> List[str]:
    """Découpe un fichier en blocs, un par main, sur les lignes d'en-tête."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    starts = [m.start() for m in header_re.finditer(text)]
    if not starts:
        return []
    blocks = []
    for i, s in enumerate(starts):
        e = starts[i + 1] if i + 1 < len(starts) else len(text)
        block = text[s:e].strip()
        if block:
            blocks.append(block)
    return blocks
