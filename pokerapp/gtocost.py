"""Coût de ton écart vs GTO (v0.4.40, noah 25/11) : ce que te coûte ta façon de jouer un nœud contre un adversaire GTO.

« Le coût de ton écart. C'est ce qui corrige le silence de l'app et l'ampleur. […] Tu n'auras pas accès à Pio pour les
autres utilisateurs. » La table pokerapp/gto_costs.json (tools/build_gto_costs.py) est lue une fois sur les sims Pio du
PC de noah (module gto_couts.py) et livrée avec l'app : chez chaque utilisateur, le coût se calcule sans Pio.

Pour chaque ligne GTO, chaque nœud de l'app (et chaque sizing affronté), chaque segment de main (value, top, draw, sdv,
weak_draw, air), la table donne la fréquence GTO de chaque action et l'histogramme des regrets GTO de la masse qui ne la
joue pas : regret d'une main = EV de sa stratégie GTO − EV de l'action, en fraction du pot du nœud.

Tes cartes sont connues à chaque nœud. Ta fréquence par segment donne, pour chaque action, la part que tu y mets en plus de
la GTO (le surplus, rapproché de la GTO selon tes occurrences). Ce surplus a un prix :
  · plancher : tu y mets les mains qui y perdent le moins (les moins chères d'abord). Un mauvais choix coûte plus ;
  · au hasard : des mains prises au hasard dans le segment (ordre de grandeur haut).
Le coût suppose que l'adversaire joue la GTO ensuite : c'est le prix de ton écart, à comparer à ce que ses écarts te
rapportent (spots.judge). Sans gain mesuré chez lui, un coût solide est un leak chiffré (« reviens vers la GTO »)."""
from __future__ import annotations

import json
import os
import threading
from typing import Dict, List, Optional, Tuple

TABLE_VERSION = 1
# bornes des classes de regret (fraction du pot) : les mêmes que gto_couts.py (PC)
EDGES = (0.002, 0.005, 0.01, 0.02, 0.035, 0.05, 0.075, 0.1, 0.15, 0.2, 0.3, 0.45, 0.65, 1.0)
ACT_RARE = 0.03          # action jouée sous 3 % en GTO : coût indicatif (la suite de l'arbre est peu entraînée)
ACT_NEVER = 0.005        # sous 0,5 % : coût non mesurable (on ne le compte pas)
K_SHRINK = {1: 10, 2: 20, 3: 20}   # tes fréquences par segment, rapprochées de la GTO : n ÷ (n + k)
SEGS = ("value", "top", "draw", "sdv", "weak_draw", "air")
CURVE_SEGS = ("air", "weak_draw")   # segments dont la courbe des regrets sert à l'ampleur (tes bluffs)
BUCKETS = ("S", "M", "L", "XL", "OB")

# ligne GTO de l'app (pot, agresseur préflop, caller) → ligne des sims Pio ; True = approchée (affichée « ≈ »)
APP_TO_PIO = {
    ("SRP", "BTN", "BB"): ("SRP_BTNvsBB", False), ("SRP", "SB", "BB"): ("SRP_SBvsBB", False),
    ("SRP", "UTG", "BB"): ("SRP_HJvsBB", True), ("SRP", "CO", "BB"): ("SRP_HJvsBB", True),
    ("3BP", "BB", "BTN"): ("3BP_BBvsBTN", False), ("3BP", "BB", "SB"): ("3BP_BBvsSB", False),
    ("3BP", "BTN", "CO"): ("3BP_BTNvsCO", False), ("3BP", "CO", "UTG"): ("3BP_COvsUTG", False),
    ("3BP", "SB", "BTN"): ("3BP_SBvsBTN", False), ("3BP", "SB", "HJ"): ("3BP_SBvsHJ", False),
}

# la table livrée ; POKERAPP_GTO_COSTS = une autre table (essais, banc d'essai)
PATH = os.environ.get("POKERAPP_GTO_COSTS") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "gto_costs.json")
_LOCK = threading.Lock()
_CACHE: Dict[str, object] = {"mt": None, "t": None}


def size_bucket(x: Optional[float]) -> str:
    """Sizing de l'app (decisions.size_bucket) pour une mise en fraction du pot."""
    if x is None:
        return ""
    if x <= 0.40:
        return "S"
    if x <= 0.60:
        return "M"
    if x <= 0.85:
        return "L"
    if x <= 1.20:
        return "XL"
    return "OB"


def table() -> dict:
    """La table livrée (relue si le fichier change) ; {} si absente."""
    with _LOCK:
        try:
            mt = os.path.getmtime(PATH)
        except OSError:
            _CACHE.update(mt=None, t={})
            return {}
        if _CACHE["mt"] != mt:
            try:
                with open(PATH, encoding="utf-8") as f:
                    t = json.load(f)
                if t.get("version") != TABLE_VERSION:
                    t = {}
            except (OSError, ValueError):
                t = {}
            _CACHE.update(mt=mt, t=t)
        return _CACHE["t"] or {}


def available() -> bool:
    return bool(table().get("lines"))


def _near_bucket(bk: Optional[str], have: List[str]) -> Optional[str]:
    """Le sizing de la table le plus proche du tien (à égalité, le plus gros : M → L, comme piocat)."""
    if not bk or not have:
        return None
    if bk in have:
        return bk
    if bk not in BUCKETS:
        return None
    i = BUCKETS.index(bk)
    best = sorted((abs(BUCKETS.index(h) - i), -BUCKETS.index(h), h) for h in have if h in BUCKETS)
    return best[0][2] if best else None


def node_entry(line: tuple, role: str, key: str, bucket: Optional[str] = None) -> Tuple[Optional[dict], dict]:
    """(nœud de la table, infos) pour ta ligne GTO, ton rôle, le nœud de l'app et le sizing affronté (face à un bet)."""
    t = table()
    pl, approx = APP_TO_PIO.get(tuple(line) if line else (), (None, False))
    ln = (t.get("lines") or {}).get(pl) if pl else None
    info = {"pio_line": pl, "approx": approx, "bucket": None}
    if not ln:
        return None, info
    nodes = ln["nodes"]
    base = role + "|" + key
    if bucket:
        have = [k.rsplit("|", 1)[1] for k in nodes if k.startswith(base + "|") and k.count("|") == base.count("|") + 1]
        nb = _near_bucket(bucket, have)
        if nb:
            info["bucket"] = nb
            info["bucket_approx"] = nb != bucket
            return nodes.get(base + "|" + nb), info
    return nodes.get(base), info


def has_node(line: tuple, role: str, key: str) -> bool:
    """La table a-t-elle ce nœud (tous sizings) pour ta ligne GTO et ton rôle ?"""
    pl, _a = APP_TO_PIO.get(tuple(line) if line else (), (None, False))
    ln = (table().get("lines") or {}).get(pl) if pl else None
    return bool(ln) and (role + "|" + key) in ln["nodes"]


def node_keys(line: tuple, role: str) -> List[str]:
    """Les nœuds de l'app (sans sizing) que la table connaît pour ta ligne GTO et ton rôle."""
    pl, _a = APP_TO_PIO.get(tuple(line) if line else (), (None, False))
    ln = (table().get("lines") or {}).get(pl) if pl else None
    if not ln:
        return []
    out = set()
    for k in ln["nodes"]:
        parts = k.split("|")
        if parts[0] == role:
            out.add("|".join(parts[1:4]))
    return sorted(out)


def map_action(act: str, acts: List[str]) -> Optional[str]:
    """Ton action (check, bet:M, fold…) → l'action de la table (sizing le plus proche pour un bet)."""
    if act in acts:
        return act
    if act.startswith("bet:"):
        bk = _near_bucket(act[4:], [a[4:] for a in acts if a.startswith("bet:")])
        return ("bet:" + bk) if bk else None
    if act == "bet":
        bets = [a for a in acts if a.startswith("bet:")]
        return bets[0] if len(bets) == 1 else None
    return None


def _triples(flat: Optional[list]) -> List[Tuple[int, float, float]]:
    if not flat:
        return []
    return sorted((int(flat[i]), float(flat[i + 1]), float(flat[i + 2])) for i in range(0, len(flat), 3))


def floor_cost(flat: Optional[list], e: float) -> float:
    """Coût plancher (fraction du pot, par main du segment) d'ajouter e (fraction du segment) à une action : les mains les
    moins chères d'abord. Au-delà de la masse disponible, le reste n'est pas comptable (il n'y a plus de mains à déplacer)."""
    if not flat or e <= 0:
        return 0.0
    need, cost = e, 0.0
    for _b, m, c in _triples(flat):
        if m <= 0:
            continue
        take = min(m, need)
        cost += c * take / m
        need -= take
        if need <= 1e-12:
            break
    return cost


def rand_cost(flat: Optional[list], e: float) -> float:
    """Coût « au hasard » : e × regret moyen de la masse qui ne joue pas l'action."""
    if not flat or e <= 0:
        return 0.0
    m = sum(x[1] for x in _triples(flat))
    c = sum(x[2] for x in _triples(flat))
    return e * (c / m) if m > 0 else 0.0



def room(flat: Optional[list], g: float) -> float:
    """Masse (fraction du segment) qu'on peut ajouter à une action tant que le regret des mains déplacées reste sous g."""
    if not flat or g is None:
        return 0.0
    out = 0.0
    for _b, m, c in _triples(flat):
        if m <= 0:
            continue
        if c / m >= g:
            break
        out += m
    return out


def node_cost(ent: dict, counts: Dict[str, Dict[str, int]], street: int) -> Optional[dict]:
    """Coût de ta façon de jouer un nœud contre la GTO, par occurrence, en fraction du pot.

    counts : {ton action (check, bet:S…, fold, call, raise) : {segment : n}} (tes mains au nœud, un sizing affronté).
    Rend floor / rand (coût par occurrence), et par action le surplus et sa part du coût ; « non_mesure » = la part de tes
    décisions qui va dans une action que la GTO ne joue jamais ici (coût non mesurable)."""
    if not ent or not counts:
        return None
    acts = ent["acts"]
    k = K_SHRINK.get(street, 20)
    by_seg: Dict[str, Dict[str, int]] = {}
    unmapped = 0
    n_all = 0
    for act, segs in counts.items():
        ta = map_action(act, acts)
        for sg, n in segs.items():
            if sg not in SEGS or not n:
                continue
            n_all += n
            if ta is None:
                unmapped += n
                continue
            d = by_seg.setdefault(sg, {})
            d[ta] = d.get(ta, 0) + n
    if n_all <= 0:
        return None
    gf = dict(zip(acts, ent["f"]))
    floor_tot = rand_tot = 0.0
    never = 0.0
    per_act = {a: {"surplus": 0.0, "deficit": 0.0, "floor": 0.0, "rand": 0.0} for a in acts}
    per_seg = {}
    for sg, d in by_seg.items():
        n_s = sum(d.values())
        sd = ent["seg"].get(sg) or ent["seg"].get("*")
        if not sd:
            continue
        share = n_s / float(n_all)
        segrow = {"n": n_s, "part": share, "acts": {}}
        for i, a in enumerate(acts):
            fg = sd["f"][i]
            if fg is None:
                continue
            u = d.get(a, 0) / float(n_s)
            us = (n_s * u + k * fg) / (n_s + k)
            e = max(0.0, us - fg)
            segrow["acts"][a] = {"toi": round(u, 4), "gto": fg}
            if sg in CURVE_SEGS and sd["h"][i]:
                segrow.setdefault("h", {})[a] = sd["h"][i]     # pour l'ampleur (spots._magnitude) : la courbe des regrets
            per_act[a]["deficit"] += share * max(0.0, fg - us)  # ce qui manque à l'action : la part de chacune dans ton surplus ailleurs
            if e <= 1e-9:
                continue
            if gf.get(a, 0.0) < ACT_NEVER:
                never += share * e
                continue
            fl = floor_cost(sd["h"][i], e)
            rd = max(fl, rand_cost(sd["h"][i], e))
            floor_tot += share * fl
            rand_tot += share * rd
            pa = per_act[a]
            pa["surplus"] += share * e
            pa["floor"] += share * fl
            pa["rand"] += share * rd
            segrow["acts"][a].update(surplus=round(e, 4), floor=round(fl, 5))
        per_seg[sg] = segrow
    return {"n": n_all, "floor": floor_tot, "rand": rand_tot, "acts": per_act, "segs": per_seg,
            "non_mesure": (unmapped / float(n_all)) + never, "rares": [a for a, r in zip(acts, ent["rare"]) if r]}


def combine(parts: List[Tuple[float, dict]]) -> Optional[dict]:
    """Plusieurs sizings affrontés (poids = tes occurrences) → un coût du nœud."""
    parts = [(w, c) for w, c in parts if c and w > 0]
    tot = sum(w for w, _ in parts)
    if not tot:
        return None
    out = {"n": sum(c["n"] for _, c in parts), "floor": 0.0, "rand": 0.0, "non_mesure": 0.0, "acts": {}}
    for w, c in parts:
        q = w / tot
        out["floor"] += q * c["floor"]
        out["rand"] += q * c["rand"]
        out["non_mesure"] += q * c["non_mesure"]
        for a, v in c["acts"].items():
            x = out["acts"].setdefault(a, {"surplus": 0.0, "deficit": 0.0, "floor": 0.0, "rand": 0.0})
            for kk in x:
                x[kk] += q * v.get(kk, 0.0)
    return out
