"""All-in EV : ce que tu aurais gagné en moyenne dans tes mains all-in avant la river (équité × pot), au lieu de ce
que la carte a donné. Hold'em seulement (deux cartes privatives).

Une main compte quand le board se termine sans action après le dernier all-in (toutes les cartes connues des joueurs
encore dans le coup) : équité exacte au flop et au turn (toutes les fins de board), tirage fixe de 2 000 boards
préflop (même résultat à chaque calcul). Les side pots sont gérés pot par pot ; le rake est retiré au prorata.
Résultat gardé dans data/allin_ev.json : seules les nouvelles mains sont calculées à chaque import.
"""
from __future__ import annotations

import json
import os
import random
import threading
from itertools import combinations
from typing import Dict, List, Optional

from .db import _unpack

VERSION = 1
SAMPLES = 2000
_RANKS = "23456789TJQKA"
_SUITS = "cdhs"
_STREET = {"preflop": 0, "flop": 1, "turn": 2, "river": 3}
_KNOWN = [0, 3, 4, 5]


def card_int(c: str) -> int:
    return _RANKS.index(c[0].upper()) * 4 + _SUITS.index(c[1].lower())


def _straight(m: int) -> int:
    if m >> 14 & 1:
        m |= 2                    # l'as compte aussi pour 1
    for h in range(14, 4, -1):
        if (m >> (h - 4)) & 0x1F == 0x1F:
            return h
    return 0


def eval7(cs: List[int]) -> int:
    """Force d'une main de 5 à 7 cartes (entiers 0-51) : plus grand = meilleur. Catégorie dans les bits 20-23."""
    cnt = [0] * 15
    sm = [0, 0, 0, 0]
    sc = [0, 0, 0, 0]
    mask = 0
    for c in cs:
        r = (c >> 2) + 2
        s = c & 3
        cnt[r] += 1
        sc[s] += 1
        sm[s] |= 1 << r
        mask |= 1 << r
    for s in range(4):
        if sc[s] >= 5:
            m = sm[s]
            h = _straight(m)
            if h:
                return 0x800000 | h
            top, k = 0, 0
            for r in range(14, 1, -1):
                if m >> r & 1:
                    top = (top << 4) | r
                    k += 1
                    if k == 5:
                        break
            return 0x500000 | top
    q = 0
    trips: List[int] = []
    pairs: List[int] = []
    singles: List[int] = []
    for r in range(14, 1, -1):
        n = cnt[r]
        if n == 4:
            q = r
        elif n == 3:
            trips.append(r)
        elif n == 2:
            pairs.append(r)
        elif n == 1:
            singles.append(r)
    if q:
        k = max([r for r in range(2, 15) if cnt[r] and r != q] or [0])
        return 0x700000 | (q << 4) | k
    if trips and (len(trips) > 1 or pairs):
        p = max(trips[1] if len(trips) > 1 else 0, pairs[0] if pairs else 0)
        return 0x600000 | (trips[0] << 4) | p
    h = _straight(mask)
    if h:
        return 0x400000 | h
    if trips:
        ks = singles[:2] + [0, 0]
        return 0x300000 | (trips[0] << 8) | (ks[0] << 4) | ks[1]
    if len(pairs) >= 2:
        rest = [r for r in range(14, 1, -1) if cnt[r] and r != pairs[0] and r != pairs[1]] + [0]
        return 0x200000 | (pairs[0] << 8) | (pairs[1] << 4) | rest[0]
    if pairs:
        ks = singles[:3] + [0, 0, 0]
        return 0x100000 | (pairs[0] << 12) | (ks[0] << 8) | (ks[1] << 4) | ks[2]
    ks = singles[:5] + [0] * 5
    return (ks[0] << 16) | (ks[1] << 12) | (ks[2] << 8) | (ks[3] << 4) | ks[4]


def hand_ev(h: dict, samples: int = SAMPLES) -> Optional[dict]:
    """{"ev": gain moyen du hero en bb, "net": gain réel en bb} pour une main all-in avant la river, sinon None."""
    players = [p for p in h.get("players") or [] if p.get("dealt", True)]
    hero = next((p for p in players if p.get("is_hero")), None)
    bb = h.get("bb") or 0
    if not hero or not bb or not hero.get("hole_cards") or len(hero["hole_cards"]) != 2:
        return None
    acts = [a for a in h.get("actions") or [] if not str(a.get("kind", "")).startswith("post")]
    folded = {a["player"] for a in acts if a.get("kind") == "fold"}
    inv = {p["name"]: float(p.get("invested") or 0.0) for p in players}
    alive = [p for p in players if p["name"] not in folded and inv[p["name"]] > 0]
    if hero["name"] in folded or len(alive) < 2:
        return None
    if any(not p.get("hole_cards") or len(p["hole_cards"]) != 2 for p in alive):
        return None
    board = h.get("board") or []
    if len(board) != 5:
        return None
    last = max((_STREET.get(a.get("street"), 0) for a in acts), default=0)
    known = _KNOWN[last]
    if known >= 5:
        return None                       # all-in à la river : pas de carte à venir
    try:
        holes = {p["name"]: [card_int(c) for c in p["hole_cards"]] for p in alive}
        bd = [card_int(c) for c in board[:known]]
        dead = set(bd)
        for p in players:                 # cartes montrées par d'autres : hors du paquet
            for c in p.get("hole_cards") or []:
                dead.add(card_int(c))
    except (ValueError, IndexError):
        return None
    # pots : couche par couche selon ce que chacun a mis ; une couche va aux joueurs encore là qui l'ont payée
    levels = sorted({inv[p["name"]] for p in alive})
    layers = []
    prev = 0.0
    for lv in levels:
        amt = sum(max(0.0, min(v, lv) - min(v, prev)) for v in inv.values())
        elig = [p["name"] for p in alive if inv[p["name"]] >= lv - 1e-9]
        layers.append([amt, elig])
        prev = lv
    total = sum(inv.values())
    rest = total - sum(a for a, _ in layers)
    if rest > 1e-9 and layers:
        layers[-1][0] += rest
    collected = sum(float(p.get("collected") or 0.0) for p in players)
    ratio = collected / total if total > 0 and collected > 0 else 1.0
    deck = [c for c in range(52) if c not in dead]
    need = 5 - known
    if need <= 2:
        runs = combinations(deck, need)
    else:
        rnd = random.Random(str(h.get("hand_id")))
        runs = (rnd.sample(deck, need) for _ in range(samples))
    me = hero["name"]
    share = 0.0
    n = 0
    names = [p["name"] for p in alive]
    for add in runs:
        full = bd + list(add)
        rk = {nm: eval7(holes[nm] + full) for nm in names}
        for amt, elig in layers:
            if me not in elig:
                continue
            best = max(rk[x] for x in elig)
            if rk[me] == best:
                share += amt / sum(1 for x in elig if rk[x] == best)
        n += 1
    if not n:
        return None
    ev = share / n * ratio - inv[me]
    return {"ev": ev / bb, "net": float(hero.get("net") or 0.0) / bb}


class EvCache:
    """EV all-in de tes mains, gardée sur disque et complétée en tâche de fond après chaque import."""

    def __init__(self, data_dir: str):
        self.path = os.path.join(data_dir, "allin_ev.json")
        self.lock = threading.Lock()
        self.state = {"running": False, "done": 0, "total": 0}
        self.ev: Dict[str, Optional[list]] = {}
        try:
            with open(self.path, encoding="utf-8") as fh:
                raw = json.load(fh)
            if raw.get("version") == VERSION:
                self.ev = raw.get("hands") or {}
        except (OSError, ValueError):
            self.ev = {}

    def save(self) -> None:
        try:
            tmp = self.path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump({"version": VERSION, "hands": self.ev}, fh)
            os.replace(tmp, self.path)
        except OSError:
            pass

    def adjust(self) -> Dict[str, float]:
        """{hand_id: ev en bb} des mains all-in calculées (les autres gardent leur résultat réel)."""
        return {k: v[0] for k, v in self.ev.items() if v}

    def refresh(self, db) -> None:
        """Calcule les mains pas encore vues (à lancer dans un thread)."""
        with self.lock:
            if self.state["running"]:
                return
            self.state.update(running=True, done=0, total=0)
        try:
            rows = db.conn.execute(
                "SELECT h.hand_id FROM hand_players h WHERE h.is_hero=1 AND h.saw_sd=1 AND h.variant='NLHE' AND EXISTS "
                "(SELECT 1 FROM hand_players o WHERE o.hand_id=h.hand_id AND o.is_hero=0 AND o.saw_sd=1)").fetchall()
            todo = [r["hand_id"] for r in rows if r["hand_id"] not in self.ev]
            self.state["total"] = len(todo)
            for i, hid in enumerate(todo):
                row = db.conn.execute("SELECT json FROM hands WHERE hand_id=?", (hid,)).fetchone()
                res = None
                if row:
                    try:
                        res = hand_ev(json.loads(_unpack(row["json"])))
                    except Exception:   # noqa: BLE001 — une main mal formée ne doit pas arrêter le calcul
                        res = None
                self.ev[hid] = [round(res["ev"], 3), round(res["net"], 3)] if res else None
                self.state["done"] = i + 1
                if (i + 1) % 500 == 0:
                    self.save()
            self.save()
        finally:
            self.state["running"] = False
