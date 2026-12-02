"""Stats par spot (matchup de positions), comme les onglets d'un tracker : SRP IP, Défense BB, SRP OOP, BvB,
P3B OOP, P3B IP. Un matchup = un pot à deux au flop entre deux positions précises, rôle préflop connu.

Pour chaque matchup :
- vue « toi » : toi, les regs dans le même siège, et la GTO du bot (HH jouées par PioSOLVER) dans le même siège ;
- vue « adversaire » : les regs dans le siège d'en face (ton adversaire) contre la GTO du bot dans ce siège.
Les exploits chiffrés sont les déviations des regs d'en face vs GTO ; tes leaks sont tes déviations vs GTO.

La GTO vient d'une base séparée (data/gto_hh.sqlite) lue avec le même moteur de stats (decisions).
Une stat face à un bet dépend du sizing : la ligne « Overall » GTO est recomposée sizing par sizing
avec les sizings réellement rencontrés par la population comparée.
"""
from __future__ import annotations

import os
from . import simul as SIMUL
import threading
from typing import Dict, List, Optional, Tuple

from . import stats as S

POS_LABEL = {"UTG": "LJ"}            # 6-max : le premier à parler s'appelle LJ


def plabel(p: str) -> str:
    """Libellé d'une position ; un groupe « UTG+HJ » s'écrit « LJ + HJ »."""
    return " + ".join(POS_LABEL.get(x, x) for x in (p or "").split("+"))


def flip(role: str) -> str:
    return "pfc" if role == "pfr" else "pfr"


# Onglets → groupes → matchups (position du hero, position de l'adversaire). Le rôle et l'IP sont ceux du hero.
TABS = [
    {"id": "srp_ip", "label": "SRP IP", "pot": "SRP", "groups": [
        {"title": "Tu open, la BB call", "role": "pfr", "ip": True,
         "matchups": [("BTN+CO", "BB"), ("UTG+HJ", "BB"), ("BTN", "BB"), ("CO", "BB"), ("HJ", "BB"), ("UTG", "BB")]}]},
    {"id": "bb_def", "label": "Défense BB", "pot": "SRP", "groups": [
        {"title": "Tu call l'open en BB", "role": "pfc", "ip": False,
         "matchups": [("BB", "BTN+CO"), ("BB", "UTG+HJ"), ("BB", "BTN"), ("BB", "CO"), ("BB", "HJ"), ("BB", "UTG")]}]},
    {"id": "srp_oop", "label": "SRP OOP", "pot": "SRP", "groups": [
        {"title": "Tu open, un joueur IP call", "role": "pfr", "ip": False,
         "matchups": [("UTG+HJ", "BTN+CO"), ("UTG", "HJ"), ("UTG", "CO"), ("UTG", "BTN"), ("HJ", "CO"), ("HJ", "BTN"), ("CO", "BTN")]}]},
    {"id": "bvb", "label": "BvB", "pot": "SRP", "groups": [
        {"title": "SB open, la BB call", "role": "pfr", "ip": False, "matchups": [("SB", "BB")]},
        {"title": "BB call l'open SB", "role": "pfc", "ip": True, "matchups": [("BB", "SB")]}]},
    {"id": "p3b_oop", "label": "P3B OOP", "pot": "3BP", "groups": [
        {"title": "Tu 3-bet", "role": "pfr", "ip": False,
         "matchups": [("SB", "BTN+CO"), ("SB", "UTG+HJ"), ("BB", "BTN+CO"), ("BB", "UTG+HJ"),
                      ("SB", "BTN"), ("SB", "CO"), ("SB", "HJ"), ("SB", "UTG"),
                      ("BB", "BTN"), ("BB", "CO"), ("BB", "HJ"), ("BB", "UTG")]},
        {"title": "Tu call le 3-bet", "role": "pfc", "ip": False,
         "matchups": [("UTG+HJ", "BTN+CO"), ("UTG", "HJ"), ("UTG", "CO"), ("UTG", "BTN"), ("HJ", "CO"), ("HJ", "BTN"), ("CO", "BTN"), ("SB", "BB")]}]},
    {"id": "p3b_ip", "label": "P3B IP", "pot": "3BP", "groups": [
        {"title": "Tu 3-bet", "role": "pfr", "ip": True,
         "matchups": [("BTN+CO", "UTG+HJ"), ("HJ", "UTG"), ("CO", "UTG"), ("CO", "HJ"), ("BTN", "UTG"), ("BTN", "HJ"), ("BTN", "CO"), ("BB", "SB")]},
        {"title": "Tu call le 3-bet", "role": "pfc", "ip": True,
         "matchups": [("BTN+CO", "SB"), ("BTN+CO", "BB"), ("UTG+HJ", "SB"), ("UTG+HJ", "BB"),
                      ("BTN", "SB"), ("BTN", "BB"), ("CO", "SB"), ("CO", "BB"), ("HJ", "SB"), ("HJ", "BB"), ("UTG", "SB"), ("UTG", "BB")]}]},
]

# Lignes jouées par le bot : (pot, position de l'agresseur préflop, position du caller).
GTO_LINES = {("SRP", "UTG", "BB"), ("SRP", "CO", "BB"), ("SRP", "BTN", "BB"), ("SRP", "SB", "BB"),
             ("3BP", "CO", "UTG"), ("3BP", "BTN", "CO"), ("3BP", "SB", "HJ"), ("3BP", "SB", "BTN"),
             ("3BP", "BB", "BTN"), ("3BP", "BB", "SB")}
# Ligne la plus proche quand le bot ne joue pas le matchup (affichée « ≈ »).
GTO_FALLBACK = {
    ("SRP", "HJ", "BB"): ("SRP", "UTG", "BB"),
    ("3BP", "SB", "CO"): ("3BP", "SB", "HJ"), ("3BP", "SB", "UTG"): ("3BP", "SB", "HJ"),
    ("3BP", "BB", "CO"): ("3BP", "BB", "BTN"), ("3BP", "BB", "HJ"): ("3BP", "BB", "BTN"), ("3BP", "BB", "UTG"): ("3BP", "BB", "BTN"),
    ("3BP", "HJ", "UTG"): ("3BP", "CO", "UTG"), ("3BP", "CO", "HJ"): ("3BP", "CO", "UTG"),
    ("3BP", "BTN", "UTG"): ("3BP", "BTN", "CO"), ("3BP", "BTN", "HJ"): ("3BP", "BTN", "CO"),
}
MIN_GAP = 0.03          # une déviation compte si elle est nette ou tendance ET d'au moins 3 pts
MIN_GTO_BUCKET = 20     # sizing du bot retenu pour la recomposition à partir de 20 décisions
MIN_GTO_NODE = 30       # nœud du bot retenu comme référence à partir de 30 décisions


def matchup_id(tab: str, gi: int, pos: str, opp: str) -> str:
    return "%s:%d:%s-%s" % (tab, gi, pos, opp)


def find(mid: str) -> Optional[dict]:
    try:
        tab_id, gi, pair = mid.split(":")
        pos, opp = pair.split("-")
        gi = int(gi)
    except ValueError:
        return None
    for tab in TABS:
        if tab["id"] != tab_id or gi >= len(tab["groups"]):
            continue
        g = tab["groups"][gi]
        if (pos, opp) in g["matchups"]:
            return {"tab": tab, "group": g, "gi": gi, "pot": tab["pot"], "pos": pos, "opp": opp, "role": g["role"], "ip": g["ip"]}
    return None


def gto_line(pot: str, pfr: str, pfc: str) -> Tuple[Optional[tuple], bool]:
    k = (pot, pfr, pfc)
    if k in GTO_LINES:
        return k, False
    if k in GTO_FALLBACK:
        return GTO_FALLBACK[k], True
    return None, False


def components(m: dict) -> List[Tuple[str, str]]:
    """Paires (ta position, la sienne) d'un matchup ; plusieurs pour un matchup groupé (BTN + CO…)."""
    return [(p, o) for p in m["pos"].split("+") for o in m["opp"].split("+")]


def lines_of(m: dict) -> List[dict]:
    """Lignes du bot d'un matchup : [{line, approx, comps}] ; un matchup groupé peut en mélanger plusieurs."""
    out: Dict[tuple, dict] = {}
    for p, o in components(m):
        pfr, pfc = (p, o) if m["role"] == "pfr" else (o, p)
        ln, ap = gto_line(m["pot"], pfr, pfc)
        if not ln:
            continue
        e = out.setdefault(ln, {"line": ln, "approx": False, "comps": []})
        e["approx"] = e["approx"] or ap
        e["comps"].append((p, o))
    return list(out.values())


def line_of(m: dict) -> Tuple[Optional[tuple], bool]:
    ls = lines_of(m)
    if not ls:
        return None, False
    return ls[0]["line"], any(x["approx"] for x in ls) or len(ls) < len(components(m))


def seat(pot: str, pos: str, opp: str, role: str) -> dict:
    f = {"pot_type": pot, "position": pos.replace("+", ","), "opp_pos": opp.replace("+", ","), "role": role, "n_flop": 2, "no_limp": "yes"}
    if pot == "3BP" and role == "pfc":
        f["opener"] = "yes"          # le caller du 3-bet est l'opener (pas un cold call)
    return f


def gto_seat(line: tuple, role: str) -> dict:
    pot, pfr, pfc = line
    return seat(pot, pfr, pfc, "pfr") if role == "pfr" else seat(pot, pfc, pfr, "pfc")


def label(m: dict) -> str:
    return "%s · %s vs %s" % ("P3B" if m["pot"] == "3BP" else "SRP", plabel(m["pos"]), plabel(m["opp"]))


# ---------------------------------------------------------------------------- comptages
def _counts(db, filters: dict) -> dict:
    """Comme stats._spot_counts, avec le pot moyen de chaque nœud (pour chiffrer les chips en jeu)."""
    where, params = S.build_where(filters, "decisions")
    sql = ("SELECT street, line, facing, action, size_bucket, facing_bucket, own_size_bucket, COUNT(*) AS n, "
           "SUM(pot_before_bb) AS pot FROM decisions WHERE %s AND street>0 AND action<>'' "
           "AND facing IN ('none','bet','raise') GROUP BY 1,2,3,4,5,6,7" % where)
    nodes: dict = {}
    for r in db.conn.execute(sql, params).fetchall():
        key = (r["street"], r["line"] or "", r["facing"] or "")
        nd = nodes.setdefault(key, {"n": 0, "acts": {}, "buckets": {}, "pot": 0.0})
        nd["n"] += r["n"]
        nd["pot"] += r["pot"] or 0.0
        act = r["action"]
        nd["acts"][act] = nd["acts"].get(act, 0) + r["n"]
        if key[2] == "none":
            bucket = r["size_bucket"]
        elif key[2] == "raise" and S.own_bet_before(key[1]):
            bucket = r["own_size_bucket"]
        else:
            bucket = r["facing_bucket"]
        if bucket:
            b = nd["buckets"].setdefault(bucket, {"n": 0, "acts": {}})
            b["acts"][act] = b["acts"].get(act, 0) + r["n"]
            if key[2] != "none" or act in ("bet", "raise"):
                b["n"] += r["n"]
    return nodes


def _mix(parts: List[Tuple[dict, float]]) -> dict:
    """Somme pondérée de comptages par nœud (GTO d'un matchup groupé)."""
    out: dict = {}
    for counts, w in parts:
        for key, nd in counts.items():
            o = out.setdefault(key, {"n": 0.0, "acts": {}, "buckets": {}, "pot": 0.0})
            o["n"] += w * nd["n"]
            o["pot"] += w * nd["pot"]
            for a, k in nd["acts"].items():
                o["acts"][a] = o["acts"].get(a, 0.0) + w * k
            for bk, b in nd["buckets"].items():
                ob = o["buckets"].setdefault(bk, {"n": 0.0, "acts": {}})
                ob["n"] += w * b["n"]
                for a, k in b["acts"].items():
                    ob["acts"][a] = ob["acts"].get(a, 0.0) + w * k
    return out


_BOT_HANDS: Dict[tuple, int] = {}


def gto_counts(db, gdb, base: dict, m: dict, side: str, pop: str, me: str = "hero") -> Tuple[Optional[dict], Optional[str], bool]:
    """Comptages GTO du siège lu (side hero : ton siège ; opp : le sien). Matchup groupé : chaque ligne du bot pondérée
    par la part de ses positions dans la population comparée (toi, ou les regs d'en face), à nombre de mains égal."""
    ls = lines_of(m)
    if not ls:
        return None, None, False
    role = m["role"] if side == "hero" else flip(m["role"])
    approx = any(x["approx"] for x in ls) or len(ls) < len(components(m))
    lbl = " / ".join("%s vs %s" % (plabel(x["line"][1]), plabel(x["line"][2])) for x in ls)
    if len(ls) == 1:
        return _counts(gdb, dict(gto_seat(ls[0]["line"], role), who="pool")), lbl, approx
    parts = []
    for x in ls:
        w = 0
        for p, o in x["comps"]:
            f = seat(m["pot"], p, o, m["role"]) if side == "hero" else seat(m["pot"], o, p, flip(m["role"]))
            w += _hands(db, dict(base, **(_me_f(me) if side == "hero" else _pop_f(pop, me)), **f))
        k = (id(gdb), x["line"], role)
        if k not in _BOT_HANDS:
            _BOT_HANDS[k] = _hands(gdb, dict(gto_seat(x["line"], role), who="pool")) or 1
        parts.append((x, w))
    tot = sum(w for _, w in parts) or 0
    mix = []
    for x, w in parts:
        share = (w / tot) if tot else 1.0 / len(parts)
        mix.append((_counts(gdb, dict(gto_seat(x["line"], role), who="pool")), share * 50000.0 / _BOT_HANDS[(id(gdb), x["line"], role)]))
    return _mix(mix), lbl, approx


def _me_f(me: Optional[str]) -> dict:
    """Le joueur dont on lit le jeu dans ton siège : toi, ou le joueur analysé à ta place (alias, groupe, ★, pseudo)."""
    return {"who": me or "hero"}


def _pop_f(pop: str, me: Optional[str]) -> dict:
    """La population comparée (les regs…), sans le joueur analysé quand ce n'est pas toi."""
    return {"who": pop} if (me or "hero") == "hero" else {"who": pop, "not_who": me}


def _vs_f(me: Optional[str], yes: bool) -> dict:
    """Les mains de ses adversaires face à toi (ou au joueur analysé), ou face aux autres : s'adapte-t-il ?"""
    if (me or "hero") == "hero":
        return {"hero_in_hand": "yes" if yes else "no"}
    return {"vs_who": me, "vs": "yes" if yes else "no"}


def _hands(db, filters: dict) -> int:
    where, params = S.build_where(filters, "decisions")
    r = db.conn.execute("SELECT COUNT(DISTINCT hand_id) AS n FROM decisions WHERE %s AND street=1 AND action<>''" % where, params).fetchone()
    return r["n"] or 0


def _cell(k: Optional[float], n: int) -> dict:
    return {"k": k, "n": n, "pct": (k / n) if (n and k is not None) else None}


def _cmp(a: dict, g: dict) -> dict:
    """Compare une cellule à la GTO : z à deux proportions, verdict 30/15, écart minimal de 3 pts."""
    if not a or not g or a.get("pct") is None or g.get("pct") is None or not a["n"] or not g["n"]:
        return {"z": None, "verdict": "insuffisant" if (a and a.get("n")) else "aucun", "gap": None}
    z = S.ztest(a["k"], a["n"], g["pct"] * g["n"], g["n"])
    v = S.verdict(a["n"], g["n"], z)
    gap = a["pct"] - g["pct"]
    if v in ("net", "tendance") and abs(gap) < MIN_GAP:
        v = "aucun"
    return {"z": z, "verdict": v, "gap": gap}


def _recompose(gnode: dict, mix: dict, act: str) -> Optional[dict]:
    """Fréquence GTO recomposée avec la répartition des sizings de la population comparée."""
    num = den = 0.0
    gn = 0
    for b, mb in (mix.get("buckets") or {}).items():
        gb = (gnode.get("buckets") or {}).get(b)
        if not gb or gb["n"] < MIN_GTO_BUCKET or not mb["n"]:
            continue
        num += mb["n"] * gb["acts"].get(act, 0) / gb["n"]
        den += mb["n"]
        gn += gb["n"]
    if not den:
        return None
    return {"k": None, "n": gn, "pct": num / den, "recomposed": True}


EMPTY = {"n": 0, "acts": {}, "buckets": {}, "pot": 0.0}
ADAPT_Z = 2.0           # sa réponse face à toi ≠ face aux autres : |z| ≥ 2, ≥ 3 pts, ≥ 30 occasions de chaque côté


def _adapt(h: Optional[dict], o: Optional[dict]) -> Optional[dict]:
    """S'adapte-t-il à toi ? (méthode, 1 bis.6) Sa réponse face à toi comparée à sa réponse face aux autres, mêmes nœuds."""
    if not h or not o or h.get("pct") is None or o.get("pct") is None or min(h.get("n") or 0, o.get("n") or 0) < S.MIN_CONCLUDE:
        return None
    z = S.ztest(h["k"], h["n"], o["k"], o["n"])
    return {"z": z, "sig": z is not None and abs(z) >= ADAPT_Z and abs(h["pct"] - o["pct"]) >= MIN_GAP}


def _eff(a: dict, g: Optional[dict], va: dict, h: dict, gh: Optional[dict], o: dict) -> dict:
    """Cellule effective d'une réponse de l'adversaire (méthode, point 9 b) : face à toi s'il joue autrement contre toi
    que contre les autres (il s'adapte à toi, ou ta range diffère), sinon tous ses spots (plus d'occasions)."""
    ad = _adapt(h, o)
    if ad and ad["sig"]:
        return {"a": h, "g": gh or g, "va": _cmp(h, gh or g) if (gh or g) else _cmp(h, None), "src": "toi", "h": h, "o": o, "z": ad["z"]}
    return {"a": a, "g": g, "va": va, "src": "tous", "h": h, "o": o, "z": ad["z"] if ad else None}


def _ef(c: Optional[dict]) -> Optional[dict]:
    return (c.get("e") or c) if c else c


def build_tree(A: dict, B: Optional[dict], G: Optional[dict], min_a: int = 1, min_b: int = 30,
               VH: Optional[dict] = None, VO: Optional[dict] = None) -> List[dict]:
    """Fusionne les comptages (A = population lue, B = regs dans le même siège ou None, G = GTO du bot ou None).
    VH / VO (siège d'en face) : la même population face à toi / face aux autres → cellule effective « e » de chaque réponse."""
    out = []
    facing_order = {"none": 0, "bet": 1, "raise": 2}
    prio = {"B": 0, "X": 1, "C": 2, "R": 3, "F": 4, "-": 5}
    keys = set(A) | set(B or {}) | set(G or {})
    for key in sorted(keys, key=lambda k: (k[0], len(k[1]), [prio.get(c, 9) for c in k[1]], facing_order.get(k[2], 9))):
        street, line, facing = key
        a, b, g = A.get(key, EMPTY), (B or {}).get(key, EMPTY), (G or {}).get(key, EMPTY)
        if g["n"] < MIN_GTO_NODE:
            g = EMPTY                            # trop peu de mains du bot à ce nœud : pas de référence
        if a["n"] < min_a and b["n"] < min_b and g["n"] < 200:
            continue
        if not a["n"] and not b["n"] and not g["n"]:
            continue
        acts = [x for x in ("bet", "check", "fold", "call", "raise") if x in a["acts"] or x in b["acts"] or x in g["acts"]]
        own = facing == "none"
        recompose = not own                      # face à un bet (ou ton bet raisé) : dépend du sizing
        vh = (VH or {}).get(key, EMPTY)
        vo = (VO or {}).get(key, EMPTY)
        cols = []
        for act in acts:
            ca, cb = _cell(a["acts"].get(act, 0), a["n"]), _cell(b["acts"].get(act, 0), b["n"])
            cg_raw = _cell(g["acts"].get(act, 0), g["n"]) if g["n"] else None
            cg_a = (_recompose(g, a, act) if recompose else cg_raw) if g["n"] else None
            cg_b = (_recompose(g, b, act) if recompose else cg_raw) if g["n"] else None
            va = _cmp(ca, cg_a) if cg_a else (dict(_cmp(ca, cb), ref="regs") if b["n"] else _cmp(ca, None))
            col = {"action": act, "letter": line + S.ACTION_LETTER[act], "a": ca, "b": cb,
                   "g": cg_a or cg_raw, "g_b": cg_b or cg_raw,
                   "va": va, "vb": _cmp(cb, cg_b)}
            if VH is not None:
                cg_h = ((_recompose(g, vh, act) if recompose else cg_raw) if g["n"] else None)
                col["e"] = _eff(ca, cg_a or cg_raw, va, _cell(vh["acts"].get(act, 0), vh["n"]), cg_h or cg_raw,
                                _cell(vo["acts"].get(act, 0), vo["n"]))
            cols.append(col)
        rows = []
        for bk in S.BUCKETS:
            ab, bb, gb = a["buckets"].get(bk), b["buckets"].get(bk), g["buckets"].get(bk)
            if not ab and not bb and not gb:
                continue
            hb, ob = vh["buckets"].get(bk) or EMPTY, vo["buckets"].get(bk) or EMPTY
            cells = {}
            for act in acts:
                if own and act not in ("bet", "raise"):
                    continue
                if own:   # part de « bet de ce sizing » parmi toutes les décisions du nœud
                    ca = _cell((ab or EMPTY)["acts"].get(act, 0), a["n"])
                    cb = _cell((bb or EMPTY)["acts"].get(act, 0), b["n"])
                    cg = _cell((gb or EMPTY)["acts"].get(act, 0), g["n"]) if g["n"] else None
                    ch, co = _cell(hb["acts"].get(act, 0), vh["n"]), _cell(ob["acts"].get(act, 0), vo["n"])
                else:
                    ca = _cell((ab or EMPTY)["acts"].get(act, 0), (ab or EMPTY)["n"])
                    cb = _cell((bb or EMPTY)["acts"].get(act, 0), (bb or EMPTY)["n"])
                    cg = _cell((gb or EMPTY)["acts"].get(act, 0), gb["n"]) if (gb and gb["n"] >= MIN_GTO_BUCKET) else None
                    ch, co = _cell(hb["acts"].get(act, 0), hb["n"]), _cell(ob["acts"].get(act, 0), ob["n"])
                va = _cmp(ca, cg) if cg else (dict(_cmp(ca, cb), ref="regs") if (bb or EMPTY)["n"] else _cmp(ca, None))
                cells[act] = {"a": ca, "b": cb, "g": cg, "va": va, "vb": _cmp(cb, cg),
                              "n_a": (ab or EMPTY)["n"], "n_b": (bb or EMPTY)["n"]}
                if VH is not None:
                    cells[act]["e"] = _eff(ca, cg, va, ch, cg, co)
            rows.append({"bucket": bk, "label": S.BUCKET_LABEL[bk], "cells": cells})
        row_kind = "own" if own or (facing == "raise" and S.own_bet_before(line)) else "facing"
        out.append({"street": street, "line": line, "facing": facing, "n_a": int(round(a["n"])), "n_b": int(round(b["n"])), "n_g": int(round(g["n"])),
                    "pot_a": round(a["pot"] / a["n"], 2) if a["n"] else None, "cols": cols, "rows": rows, "row_kind": row_kind})
    return out


_VARIANTS: Dict[tuple, List[str]] = {}


def _db_variants(db) -> List[str]:
    key = (id(db), getattr(db, "version", 0))
    v = _VARIANTS.get(key)
    if v is None:
        v = [r[0] for r in db.conn.execute("SELECT DISTINCT variant FROM hands").fetchall() if r[0]]
        _VARIANTS.clear()
        _VARIANTS[key] = v
    return v


def gto_variant_ok(db, base: dict) -> bool:
    """Le bot joue du NLHE : sa GTO ne s'applique qu'à des mains NLHE. Filtre « toutes » : seulement si la base
    ne contient que du NLHE (sinon on comparerait du PLO à la GTO hold'em)."""
    v = (base.get("variant") or "all")
    if v.lower() == "all":
        vs = _db_variants(db)
        return bool(vs) and all(x.upper() == "NLHE" for x in vs)
    return v.upper() == "NLHE"


def matchup(db, gdb, base: dict, mid: str, side: str = "hero", pop: str = "reg", player: Optional[str] = None, me: str = "hero") -> dict:
    """Arbre d'un matchup. side = « hero » (toi | regs | GTO dans ton siège) ou « opp » (regs | GTO en face de toi).
    me = le joueur lu dans ton siège : toi, ou un alias / groupe / ★ analysé à ta place (les regs comparés sont alors
    les autres, et ses adversaires sont lus face à lui)."""
    m = find(mid)
    if not m:
        return {"error": "matchup inconnu"}
    line, approx = line_of(m)
    use_gto = bool(gdb) and line is not None and gto_variant_ok(db, base)
    gto_lbl = None
    my = seat(m["pot"], m["pos"], m["opp"], m["role"])
    mirror = seat(m["pot"], m["opp"], m["pos"], flip(m["role"]))
    me = me or "hero"
    hero_total = _hero_total(db, base, me)
    extra = {}
    opp_pop = player_who(player, pop)
    if side == "opp":
        pop = opp_pop
        pf = _pop_f(pop, me)
        A = _counts(db, dict(base, **pf, **mirror))
        G = None
        if use_gto:
            G, gto_lbl, approx = gto_counts(db, gdb, base, m, "opp", pop, me)
        VH = _counts(db, dict(base, **pf, **_vs_f(me, True), **mirror))
        VO = _counts(db, dict(base, **pf, **_vs_f(me, False), **mirror))
        tree = build_tree(A, None, G, min_a=15, VH=VH, VO=VO)
        role, ip = flip(m["role"]), not m["ip"]
        extra["links"] = links(db, gdb if use_gto else None, base, mirror)   # nœud suivant de chaque côté : pour suivre l'arbre
        extra["vs_hero"] = _pack(VH)
        extra["vs_others"] = _pack(VO)
    else:
        A = _counts(db, dict(base, **_me_f(me), **my))
        B = _counts(db, dict(base, **_pop_f(pop, me), **my))
        G = None
        if use_gto:
            G, gto_lbl, approx = gto_counts(db, gdb, base, m, "hero", pop, me)
        tree = build_tree(A, B, G)
        if use_gto:
            attach_real(tree, real_for(gdb, m), margin_for(m))
        role, ip = m["role"], m["ip"]
        extra["links"] = links(db, gdb if use_gto else None, base, my)
    if line and not gto_lbl:
        gto_lbl = " / ".join("%s vs %s" % (plabel(x["line"][1]), plabel(x["line"][2])) for x in lines_of(m))
    return {"id": mid, "label": label(m), "tab": m["tab"]["label"], "group": m["group"]["title"], "pot": m["pot"],
            "pos": m["pos"], "opp": m["opp"], "role": role, "ip": ip, "side": side, "player": player, "me": me,
            "gto": {"available": use_gto, "line": gto_lbl, "approx": approx, "loaded": bool(gdb), "variant_ok": gto_variant_ok(db, base)},
            "counts": {"hero_total": hero_total, "hero_matchup": _hands(db, dict(base, **_me_f(me), **my)),
                       "regs_matchup": _hands(db, dict(base, **_pop_f(opp_pop, me), **mirror)),
                       "regs_same_seat": _hands(db, dict(base, **_pop_f(pop, me), **my)) if side == "hero" else None},
            "nodes": tree, **extra}


def _key(street, line, facing) -> str:
    return "%s|%s|%s" % (street, line or "", facing or "")


def _pack(counts: dict) -> dict:
    """Comptages par nœud, clés « street|line|facing » (pour le JSON)."""
    return {_key(*k): {"n": v["n"], "acts": v["acts"], "buckets": v["buckets"]} for k, v in counts.items()}


def links(db, gdb, base: dict, seat_f: dict) -> dict:
    """Pour chaque nœud du siège : le nœud de l'adversaire juste après chaque action (sa réponse) et juste avant
    (ce qu'il a fait pour t'amener là). Mesuré sur tous les joueurs du siège, ou sur le bot si la base est vide."""
    def run(d, f):
        where, params = S.build_where(f, "decisions")
        nxt = ("(SELECT d2.street||'|'||d2.line||'|'||d2.facing FROM decisions d2 WHERE d2.hand_id=decisions.hand_id "
               "AND d2.seq>decisions.seq AND d2.player<>decisions.player AND d2.street>0 AND d2.action<>'' ORDER BY d2.seq LIMIT 1)")
        prv = ("(SELECT d2.street||'|'||d2.line||'|'||d2.facing||'|'||d2.action FROM decisions d2 WHERE d2.hand_id=decisions.hand_id "
               "AND d2.seq<decisions.seq AND d2.player<>decisions.player AND d2.street>0 AND d2.action<>'' ORDER BY d2.seq DESC LIMIT 1)")
        sql = ("SELECT street, line, facing, action, %s AS nxt, %s AS prv, COUNT(*) AS n FROM decisions "
               "WHERE %s AND street>0 AND action<>'' GROUP BY 1,2,3,4,5,6" % (nxt, prv, where))
        return d.conn.execute(sql, params).fetchall()
    rows = list(run(db, dict(base, who="all", **seat_f)))
    if gdb is not None and sum(r["n"] for r in rows) < 3000:
        rows = rows + list(run(gdb, dict(seat_f, who="pool")))
    best_next: Dict[tuple, Dict[str, int]] = {}
    best_prev: Dict[str, Dict[str, int]] = {}
    for r in rows:
        k = _key(r["street"], r["line"], r["facing"])
        if r["nxt"]:
            bn = best_next.setdefault((k, r["action"]), {})
            bn[r["nxt"]] = bn.get(r["nxt"], 0) + r["n"]
        if r["prv"]:
            bp = best_prev.setdefault(k, {})
            bp[r["prv"]] = bp.get(r["prv"], 0) + r["n"]
    out: Dict[str, dict] = {}
    for (k, act), cand in best_next.items():
        out.setdefault(k, {"next": {}, "prev": None})["next"][act] = max(cand, key=cand.get)
    for k, cand in best_prev.items():
        out.setdefault(k, {"next": {}, "prev": None})["prev"] = max(cand, key=cand.get)
    return out


def _hero_total(db, base: dict, me: str = "hero") -> int:
    where, params = S.build_where(dict(base, **_me_f(me)), "hand_players")
    r = db.conn.execute("SELECT COUNT(*) AS n FROM hand_players WHERE %s AND n_dealt>=3" % where, params).fetchone()
    return r["n"] or 0


def _seat_hands(db, base: dict, wf: dict) -> Dict[tuple, int]:
    """Mains par siège {(pot, position, position d'en face, rôle): n} : pots à deux au flop, sans limp, comme les onglets."""
    where, params = S.build_where(dict(base, n_flop=2, no_limp="yes", **wf), "decisions")
    sql = ("SELECT pot_type, position, opp_pos, is_pfa, is_opener, COUNT(DISTINCT hand_id) AS n FROM decisions "
           "WHERE %s AND street=1 AND action<>'' AND pot_type IN ('SRP','3BP') GROUP BY 1,2,3,4,5" % where)
    out: Dict[tuple, int] = {}
    for r in db.conn.execute(sql, params).fetchall():
        role = "pfr" if r["is_pfa"] else "pfc"
        if r["pot_type"] == "3BP" and role == "pfc" and not r["is_opener"]:
            continue
        k = (r["pot_type"], r["position"], r["opp_pos"], role)
        out[k] = out.get(k, 0) + r["n"]
    return out


def summary(db, gdb, base: dict, pop: str = "reg", me: str = "hero", opp_key: Optional[str] = None) -> dict:
    """Liste des onglets et matchups avec tes mains (ou celles du joueur analysé) et celles des regs en face.
    opp_key = l'adversaire que tu exploites (alias, groupe…) : ses mains dans le siège d'en face de chaque matchup."""
    def grouped(wf: dict) -> Dict[tuple, int]:
        return _seat_hands(db, base, wf)
    hero, regs = grouped(_me_f(me)), grouped(_pop_f(pop, me))
    oppc = grouped({"who": player_who(opp_key, pop)}) if opp_key else None
    gok = gdb is not None and gto_variant_ok(db, base)
    tabs = []
    for tab in TABS:
        groups = []
        for gi, g in enumerate(tab["groups"]):
            ms = []
            for pos, opp in g["matchups"]:
                mm = {"pot": tab["pot"], "pos": pos, "opp": opp, "role": g["role"]}
                line, approx = line_of(mm)
                comps = components(mm)
                ms.append({"id": matchup_id(tab["id"], gi, pos, opp), "label": "%s vs %s" % (plabel(pos), plabel(opp)),
                           "group": len(comps) > 1,
                           "hero": sum(hero.get((tab["pot"], p, o, g["role"]), 0) for p, o in comps),
                           "regs": sum(regs.get((tab["pot"], o, p, flip(g["role"])), 0) for p, o in comps),
                           "opp": sum(oppc.get((tab["pot"], o, p, flip(g["role"])), 0) for p, o in comps) if oppc is not None else None,
                           "gto": None if not (line and gok) else ("≈" if approx else "ok")})
            groups.append({"title": g["title"], "role": g["role"], "ip": g["ip"], "matchups": ms})
        tabs.append({"id": tab["id"], "label": tab["label"], "pot": tab["pot"], "groups": groups})
    return {"tabs": tabs, "gto_loaded": bool(gdb), "gto_variant_ok": gto_variant_ok(db, base), "variants": _db_variants(db)}


# ---------------------------------------------------------------------------- composition des ranges (segments de la méthode)
def _comp_rows(d, f: dict, node: str, bucket: Optional[str], limit: Optional[int]) -> List[tuple]:
    street, line, facing = node.split("|")
    where, params = S.build_where(f, "decisions")
    cond = " AND street=? AND line=? AND facing=?"
    p = [int(street), line, facing]
    if bucket:
        if facing == "none":
            cond += " AND size_bucket=?"
        elif facing == "raise" and S.own_bet_before(line):
            cond += " AND own_size_bucket=?"
        else:
            cond += " AND facing_bucket=?"
        p.append(bucket)
    k = 1
    if limit:
        n = d.conn.execute("SELECT COUNT(*) AS n FROM decisions WHERE %s%s" % (where, cond), list(params) + p).fetchone()["n"]
        k = max(1, -(-n // limit))
    sql = ("SELECT action, (SELECT board FROM hands WHERE hands.hand_id=decisions.hand_id) AS board, "
           "(SELECT COALESCE(cards,'')||'|'||COALESCE(saw_sd,0) FROM hand_players hp WHERE hp.hand_id=decisions.hand_id AND hp.player=decisions.player) AS hc "
           "FROM decisions WHERE %s%s AND id %% %d = 0" % (where, cond, k))
    return [(r["action"], r["board"] or "", r["hc"] or "|0") for r in d.conn.execute(sql, list(params) + p).fetchall()]


def _segments(rows: List[tuple], street: int, only_sd: bool = False) -> Dict[str, Dict[str, int]]:
    from .handeval import segment
    nb = {1: 3, 2: 4, 3: 5}[street]
    out: Dict[str, Dict[str, int]] = {}
    for act, board, hc in rows:
        cards, sd = hc.rsplit("|", 1)
        hole = cards.split()
        bd = board.split()[:nb]
        if len(hole) != 2 or len(bd) < nb or (only_sd and sd != "1"):
            continue
        seg = segment(hole, bd)
        if seg:
            a = out.setdefault(act, {})
            a[seg] = a.get(seg, 0) + 1
    return out


def composition(db, gdb, base: dict, mid: str, side: str, node: str, bucket: Optional[str] = None, pop: str = "reg") -> dict:
    """Ce que contient chaque action à un nœud, par segment de main. Toi : toutes tes mains (cartes connues).
    Regs : seulement les mains montrées (biais : surtout des mains allées au showdown). Bot : toutes les mains,
    plus la même chose limitée aux mains allées au showdown pour comparer à armes égales avec les regs."""
    from .handeval import SEGMENTS, SEGMENT_LABEL
    m = find(mid)
    if not m:
        return {"error": "matchup inconnu"}
    line, approx = line_of(m)
    street = int(node.split("|")[0])
    if side == "opp":
        f = dict(base, who=pop, **seat(m["pot"], m["opp"], m["pos"], flip(m["role"])))
        role = flip(m["role"])
    else:
        f = dict(base, who="hero", **seat(m["pot"], m["pos"], m["opp"], m["role"]))
        role = m["role"]
    rows = _comp_rows(db, f, node, bucket, None)
    out = {"segments": SEGMENTS, "labels": SEGMENT_LABEL, "side": side, "street": street,
           "a": _segments(rows, street), "a_sd": _segments(rows, street, only_sd=True)}
    if gdb is not None and line and gto_variant_ok(db, base):
        grows = _comp_rows(gdb, dict(gto_seat(line, role), who="pool"), node, bucket, 12000)
        out["g"] = _segments(grows, street)
        out["g_sd"] = _segments(grows, street, only_sd=True)
        out["gto_line"] = "%s vs %s" % (plabel(line[1]), plabel(line[2]))
        out["gto_approx"] = approx
    return out


# ---------------------------------------------------------------------------- ta range par type de main à un nœud
# Méthode, point 10 : la fréquence ne fixe pas la best response, la composition si. Tes cartes sont toutes connues, celles
# du bot aussi : à chaque nœud, ce que tu fais avec chaque type de main (segments de la méthode) contre ce que fait la GTO.
_SEG_CACHE: Dict[str, dict] = {}
_SEG_LOCK = threading.Lock()


def _act_key(action: str, bucket: Optional[str], facing: str) -> str:
    return action + (":" + bucket if action == "bet" and facing == "none" and bucket else "")


def _seg_counts(d, f: dict, node: str, limit: Optional[int] = None) -> Tuple[Dict[str, Dict[str, int]], int]:
    """{action (bet:S, bet:L… check, fold, call, raise): {segment: n}} au nœud ; échantillon régulier si limit (retourne k)."""
    from .handeval import segment
    street, line, facing = node.split("|")
    st = int(street)
    where, params = S.build_where(f, "decisions")
    cond = " AND street=? AND line=? AND facing=? AND action<>''"
    p = list(params) + [st, line, facing]
    k = 1
    if limit:
        n = d.conn.execute("SELECT COUNT(*) AS n FROM decisions WHERE %s%s" % (where, cond), p).fetchone()["n"] or 0
        k = max(1, -(-n // limit))
    sql = ("SELECT d.action, d.size_bucket, h.board, hp.cards FROM (SELECT hand_id, player, action, size_bucket FROM decisions "
           "WHERE %s%s AND id %% %d = 0) d JOIN hands h ON h.hand_id=d.hand_id "
           "JOIN hand_players hp ON hp.hand_id=d.hand_id AND hp.player=d.player" % (where, cond, k))
    nb = {1: 3, 2: 4, 3: 5}[st]
    out: Dict[str, Dict[str, int]] = {}
    for r in d.conn.execute(sql, p).fetchall():
        hole = (r["cards"] or "").split()
        bd = (r["board"] or "").split()[:nb]
        if len(hole) != 2 or len(bd) < nb:
            continue
        seg = segment(hole, bd)
        if not seg:
            continue
        a = out.setdefault(_act_key(r["action"], r["size_bucket"], facing), {})
        a[seg] = a.get(seg, 0) + 1
    return out, k


def _bot_seg(gdb, line: tuple, role: str, node: str) -> Tuple[Dict[str, Dict[str, int]], int]:
    """Composition du bot à un nœud, gardée sur disque (la base du bot ne change pas)."""
    with _SEG_LOCK:
        return _bot_seg_locked(gdb, line, role, node)


def warm_seg_cache(gdb, min_n: int = 1000) -> int:
    """Calcule d'avance la composition du bot aux nœuds bet / check fréquents (une seule fois : gardée sur disque)."""
    done = 0
    for (pot, pos, opp, role), nodes in _bot_batch(gdb).items():
        line = (pot, pos, opp) if role == "pfr" else (pot, opp, pos)
        if line not in GTO_LINES:
            continue
        for (st, ln, fc), nd in sorted(nodes.items(), key=lambda kv: -kv[1]["n"]):
            if fc == "none" and nd["n"] >= min_n:
                _bot_seg(gdb, line, role, _key(st, ln, fc))
                done += 1
    return done


def _bot_seg_locked(gdb, line: tuple, role: str, node: str) -> Tuple[Dict[str, Dict[str, int]], int]:
    import json
    import os
    path = getattr(gdb, "path", "") or ""
    try:
        sti = os.stat(path)
        sig = "%d-%d" % (sti.st_size, int(sti.st_mtime))
    except OSError:
        sig = "?"
    cache_path = os.path.join(os.path.dirname(path), "gto_seg_cache.json") if path else ""
    c = _SEG_CACHE.get(cache_path)
    if c is None or c.get("sig") != sig:
        c = {"sig": sig, "data": {}}
        if cache_path and os.path.exists(cache_path):
            try:
                with open(cache_path, encoding="utf-8") as fh:
                    raw = json.load(fh)
                if raw.get("sig") == sig:
                    c = raw
            except (OSError, ValueError):
                pass
        _SEG_CACHE[cache_path] = c
    key = "|".join(line) + "|" + role + "|" + node
    hit = c["data"].get(key)
    if hit is None:
        cnt, k = _seg_counts(gdb, dict(gto_seat(line, role), who="pool"), node, 20000)
        hit = {"c": cnt, "k": k}
        c["data"][key] = hit
        if cache_path:
            try:
                with open(cache_path + ".tmp", "w", encoding="utf-8") as fh:
                    json.dump(c, fh)
                os.replace(cache_path + ".tmp", cache_path)
            except OSError:
                pass
    return hit["c"], hit["k"]


# ---------------------------------------------------------------------------- coût de ton écart vs GTO (v0.4.40)
# noah (25/11) : « Le coût de ton écart. C'est ce qui corrige le silence de l'app et l'ampleur. » Tes cartes sont connues :
# à chaque nœud, ta fréquence par segment de main contre la GTO, et le prix de ton surplus d'après la table livrée avec
# l'app (pokerapp/gto_costs.json, regrets GTO lus une fois sur les sims Pio : voir gtocost.py). Sans gain mesuré chez lui,
# un coût solide est un leak chiffré (niveau « cout ») ; avec un gain, le coût fixe jusqu'où aller (ampleur).
COST_MIN_BB100 = 0.03     # leak chiffré : au moins 0,03 bb/100 au plancher (un nœud du turn joué 1 000 fois sur 250 000 mains,
                          # à 1 % du pot par spot, pèse ≈ 0,04 bb/100 : à 0,10, l'app resterait muette) — à calibrer sur la table…
COST_MIN_POT = 0.005      # … et au moins 0,5 % du pot par occurrence (la preuve : tu déplaces des mains qui perdent vraiment)
COST_N_VERIF = 100        # occurrences du nœud : « à vérifier » dès 100, « sûr » dès 300 (net) ; en dessous, « à tester »
COST_N_SUR = 300


def _seg_counts_bk(d, f: dict, node: str) -> Dict[Optional[str], Dict[str, Dict[str, int]]]:
    """Tes mains au nœud : {sizing de la ligne (face à un bet : celui affronté ; face à un raise : ton bet relancé ;
    sinon None) : {action (check, bet:S…, fold, call, raise) : {segment : n}}}."""
    from .handeval import segment
    street, line, facing = node.split("|")
    st = int(street)
    where, params = S.build_where(f, "decisions")
    cond = " AND street=? AND line=? AND facing=? AND action<>''"
    p = list(params) + [st, line, facing]
    sql = ("SELECT d.action, d.size_bucket, d.facing_bucket, d.own_size_bucket, h.board, hp.cards FROM (SELECT hand_id, player, action, "
           "size_bucket, facing_bucket, own_size_bucket FROM decisions WHERE %s%s) d JOIN hands h ON h.hand_id=d.hand_id "
           "JOIN hand_players hp ON hp.hand_id=d.hand_id AND hp.player=d.player" % (where, cond))
    nb = {1: 3, 2: 4, 3: 5}[st]
    raise_own = facing == "raise" and S.own_bet_before(line)
    out: Dict[Optional[str], Dict[str, Dict[str, int]]] = {}
    for r in d.conn.execute(sql, p).fetchall():
        hole = (r["cards"] or "").split()
        bd = (r["board"] or "").split()[:nb]
        if len(hole) != 2 or len(bd) < nb:
            continue
        seg = segment(hole, bd)
        if not seg:
            continue
        bk = r["facing_bucket"] if facing == "bet" else (r["own_size_bucket"] if raise_own else None)
        a = out.setdefault(bk or None, {}).setdefault(_act_key(r["action"], r["size_bucket"], facing), {})
        a[seg] = a.get(seg, 0) + 1
    return out


def node_cost_for(db, base: dict, m: dict, nd: dict, me: str = "hero") -> Dict[Optional[str], dict]:
    """Coût de ta façon de jouer le nœud nd du matchup m contre la GTO : {sizing ou None (tout le nœud) : coût}.
    Matchup groupé : chaque ligne GTO avec ses positions, pondérée par tes occurrences. Toi seulement (cartes connues)."""
    from . import gtocost as GC
    if (me or "hero") != "hero" or not GC.available():
        return {}
    key = _key(nd["street"], nd["line"], nd["facing"])
    per_bk: Dict[Optional[str], List[Tuple[float, dict]]] = {}
    approx = False
    for x in lines_of(m):
        if not GC.has_node(x["line"], m["role"], key):
            continue                                   # nœud absent de la table : pas de requête
        pos = "+".join(sorted({p for p, _o in x["comps"]}))
        opp = "+".join(sorted({o for _p, o in x["comps"]}))
        f = dict(base, who="hero", **seat(m["pot"], pos, opp, m["role"]))
        cnt = _seg_counts_bk(db, f, key)
        for bk, counts in cnt.items():
            ent, info = GC.node_entry(x["line"], m["role"], key, bk if nd["facing"] != "none" else None)
            c = GC.node_cost(ent, counts, nd["street"]) if ent else None
            if not c:
                continue
            c["approx"] = bool(info.get("approx") or x["approx"] or info.get("bucket_approx"))
            c["pio_line"] = info.get("pio_line")
            c["ent"] = ent
            approx = approx or c["approx"]
            per_bk.setdefault(bk if nd["facing"] != "none" else None, []).append((c["n"], c))
    out: Dict[Optional[str], dict] = {}
    for bk, parts in per_bk.items():
        out[bk] = parts[0][1] if len(parts) == 1 else dict(GC.combine(parts), approx=True, segs={}, ent=parts[0][1]["ent"])
    if nd["facing"] != "none" and out and None not in out:
        allp = [(c["n"], c) for c in out.values()]
        out[None] = dict(GC.combine(allp), approx=approx, segs={}, ent=None)
    return out


def _cost_acts(c: dict, nd: dict, act: str, bucket: Optional[str]) -> List[str]:
    """Les actions de la table que concerne ta stat (ton bet à un sizing, tous tes bets, ton check, ton fold…)."""
    from . import gtocost as GC
    acts = list(c.get("acts") or {})
    if nd["facing"] == "none":
        if act == "bet" and bucket:
            a = GC.map_action("bet:" + bucket, acts)
            return [a] if a else []
        if act == "bet":
            return [a for a in acts if a.startswith("bet:")]
        return ["check"] if "check" in acts else []
    return [act] if act in acts else []


def cost_item(cm: Dict[Optional[str], dict], nd: dict, act: str, bucket: Optional[str], gap: float, n: int, hero_total: int) -> Optional[dict]:
    """Le coût de l'écart d'une de tes stats : ton surplus dans l'action (tu la joues plus que la GTO), ou dans les autres
    (tu la joues moins : tes mains sont allées ailleurs). Au plancher (les mains les moins chères d'abord) et au hasard."""
    c = cm.get(bucket if nd["facing"] != "none" else None) if cm else None
    if not c or not hero_total:
        return None
    mine = _cost_acts(c, nd, act, bucket)
    if not mine:
        return None
    sel = mine if gap > 0 else [a for a in c["acts"] if a not in mine]
    fl = sum(c["acts"][a]["floor"] for a in sel if a in c["acts"])
    rd = sum(c["acts"][a]["rand"] for a in sel if a in c["acts"])
    if gap <= 0:
        # tu la joues moins : ton surplus ailleurs se partage entre les actions qui manquent, selon ce qui manque à chacune
        dt = sum((c["acts"][a].get("deficit") or 0.0) for a in c["acts"])
        dm = sum((c["acts"][a].get("deficit") or 0.0) for a in mine)
        q = (dm / dt) if dt > 1e-9 else 1.0
        fl, rd = fl * q, rd * q
    pot = nd.get("pot_a") or 0.0
    k = 100.0 * n / hero_total
    return {"pot_frac": round(fl, 5), "rand_frac": round(rd, 5), "bb": round(fl * pot, 4), "bb100": round(k * fl * pot, 4),
            "bb100_rand": round(k * rd * pot, 4), "node_bb100": round(k * c["floor"] * pot, 4), "n": c["n"],
            "approx": bool(c.get("approx")), "non_mesure": round(c.get("non_mesure") or 0.0, 3), "acts": sel}


def _cost_json(c: dict) -> dict:
    """Un coût de nœud pour l'interface (sans le nœud de la table) : arrondis, courbes des segments de l'ampleur."""
    out = {k: (round(v, 5) if isinstance(v, float) else v) for k, v in c.items() if k not in ("ent", "segs", "acts")}
    out["acts"] = {a: {k: round(v, 5) for k, v in x.items()} for a, x in (c.get("acts") or {}).items()}
    out["segs"] = c.get("segs") or {}
    return out


def matchup_costs(db, base: dict, mid: str, me: str = "hero") -> dict:
    """Le coût de ton écart à chaque nœud du matchup que la table connaît : {nœud : {sizing ou "" : coût}} (app.js s'en
    sert comme gaps() : leaks chiffrés, ampleur). Toi seulement : tes cartes sont connues, pas celles d'un adversaire."""
    from . import gtocost as GC
    m = find(mid)
    if not m:
        return {"available": False, "error": "matchup inconnu"}
    if (me or "hero") != "hero":
        return {"available": False, "subject": True}
    if not GC.available():
        return {"available": False}
    keys = set()
    for x in lines_of(m):
        keys |= set(GC.node_keys(x["line"], m["role"]))
    nodes = {}
    for key in sorted(keys):
        st, ln, fc = key.split("|")
        cm = node_cost_for(db, base, m, {"street": int(st), "line": ln, "facing": fc}, me)
        if cm:
            nodes[key] = {(bk or ""): _cost_json(c) for bk, c in cm.items()}
    return {"available": True, "nodes": nodes, "min": {"bb100": COST_MIN_BB100, "pot": COST_MIN_POT, "n_verif": COST_N_VERIF, "n_sur": COST_N_SUR}}


def _costs_on() -> bool:
    from . import gtocost as GC
    return GC.available()


def cost_level(ci: Optional[dict], n: int, verdict: Optional[str]) -> Optional[str]:
    """Un coût qui suffit à un ordre (« reviens vers la GTO ») : au moins COST_MIN_BB100 et COST_MIN_POT au plancher.
    Preuve : « sur » dès 300 occurrences nettes, « verif » dès 100, « thin » en dessous (à tester, le sample manque)."""
    if not ci or ci["bb100"] < COST_MIN_BB100 or ci["pot_frac"] < COST_MIN_POT:
        return None
    if n >= COST_N_SUR and verdict == "net":
        return "sur"
    return "verif" if n >= COST_N_VERIF else "thin"


# ---------------------------------------------------------------------------- réalisation d'équité (mesurée sur le bot)
# Retour de noah (22/11) : une line de bluff ne se chiffre pas « écart de fold × (pot + bet) » comme si tes airs n'avaient
# plus rien après le call. Quand il call, tes airs gardent de l'équité (backdoors, barrels, river) : ils récupèrent une
# part du pot. Et après ton check, ils réalisent une part du pot si on les laisse voir la suite. Mesuré sur les mains du
# bot (cartes connues, résultat final), nœud par nœud, par type de main, en fraction du pot du nœud :
#   · bet:<sizing> = ce que la suite de la main rend après ton bet payé (mise du nœud comprise : E_c) ;
#   · check = ce que vaut la main après ton check (E_x), sa réponse comprise.
REAL_VERSION = 1
REAL_MIN_N = 40           # mains du bot par case pour s'en servir
_REAL: Dict[str, dict] = {}
_REAL_LOCK = threading.Lock()


def _real_compute(gdb) -> dict:
    from .handeval import segment
    data: Dict[str, dict] = {}
    nb_of = {1: 3, 2: 4, 3: 5}
    for line in sorted(GTO_LINES):
        for role in ("pfr", "pfc"):
            where, params = S.build_where(dict(gto_seat(line, role), who="pool"), "decisions")
            sql = ("SELECT d.hand_id, d.street, d.line, d.facing, d.action, d.size_bucket, d.pot_before_bb, d.invested_before_bb, "
                   "d.amount_bb, hp.net_bb, hp.cards, hp.saw_sd, h.board FROM (SELECT hand_id, player, seq, street, line, facing, action, "
                   "size_bucket, pot_before_bb, invested_before_bb, amount_bb FROM decisions WHERE %s AND street>0 AND action<>'') d "
                   "JOIN hands h ON h.hand_id=d.hand_id JOIN hand_players hp ON hp.hand_id=d.hand_id AND hp.player=d.player "
                   "ORDER BY d.hand_id, d.seq" % where)
            acc: Dict[str, Dict[str, Dict[str, list]]] = {}

            def flush(decs):
                for i, d in enumerate(decs):
                    if d["facing"] != "none" or d["action"] not in ("bet", "check") or not d["pot_before_bb"]:
                        continue
                    hole = (d["cards"] or "").split()
                    bd = (d["board"] or "").split()[:nb_of.get(d["street"], 5)]
                    if len(hole) != 2 or len(bd) < 3:
                        continue
                    sg = segment(hole, bd)
                    if not sg:
                        continue
                    P = d["pot_before_bb"]
                    base_v = (d["net_bb"] or 0.0) + (d["invested_before_bb"] or 0.0)     # ce que la main rapporte à partir de ce nœud
                    if d["action"] == "check":
                        k, v = "check", base_v / P
                    else:
                        nxt = decs[i + 1] if i + 1 < len(decs) else None
                        if nxt is not None and nxt["street"] == d["street"]:
                            continue                                   # il a raise
                        if nxt is None and not d["saw_sd"]:
                            continue                                   # il a fold
                        k, v = "bet:" + (d["size_bucket"] or "M"), (base_v + (d["amount_bb"] or 0.0)) / P
                    cell = acc.setdefault(_key(d["street"], d["line"], "none"), {}).setdefault(k, {})
                    for g in (sg, "all"):
                        x = cell.setdefault(g, [0.0, 0])
                        x[0] += v
                        x[1] += 1
            cur, decs = None, []
            for r in gdb.conn.execute(sql, params):
                if r["hand_id"] != cur:
                    if decs:
                        flush(decs)
                    cur, decs = r["hand_id"], []
                decs.append(r)
            if decs:
                flush(decs)
            data["|".join(line) + "|" + role] = {nk: {a: {g: [round(x[0] / x[1], 4), x[1]] for g, x in cell.items()} for a, cell in v.items()}
                                                 for nk, v in acc.items()}
    return data


def _real_sig(gdb) -> Tuple[str, str, str]:
    import os
    path = getattr(gdb, "path", "") or ""
    try:
        sti = os.stat(path)
        sig = "%d-%d-v%d" % (sti.st_size, int(sti.st_mtime), REAL_VERSION)
    except OSError:
        sig = "?"
    return path, sig, (os.path.join(os.path.dirname(path), "gto_real_cache.json") if path else "")


def _real_load(gdb) -> Optional[dict]:
    """La table déjà en mémoire ou sur disque (sans la calculer)."""
    import json
    import os
    path, sig, cache = _real_sig(gdb)
    hit = _REAL.get(path)
    if hit and hit.get("sig") == sig:
        return hit["data"]
    if cache and os.path.exists(cache):
        try:
            with open(cache, encoding="utf-8") as fh:
                raw = json.load(fh)
            if raw.get("sig") == sig:
                _REAL[path] = raw
                return raw["data"]
        except (OSError, ValueError):
            pass
    return None


def real_ready(gdb) -> bool:
    return gdb is not None and _real_load(gdb) is not None


def real_table(gdb, wait: bool = True) -> dict:
    """La table de réalisation du bot, calculée une fois (quelques minutes) puis gardée sur disque.
    wait=False : ce qui est déjà prêt, sinon rien (l'interface n'attend jamais le calcul de fond)."""
    import json
    import os
    if gdb is None:
        return {}
    hit = _real_load(gdb)
    if hit is not None or not wait:
        return hit or {}
    with _REAL_LOCK:
        hit = _real_load(gdb)
        if hit is not None:
            return hit
        path, sig, cache = _real_sig(gdb)
        data = _real_compute(gdb)
        raw = {"sig": sig, "data": data}
        if cache:
            try:
                with open(cache + ".tmp", "w", encoding="utf-8") as fh:
                    json.dump(raw, fh)
                os.replace(cache + ".tmp", cache)
            except OSError:
                pass
        _REAL[path] = raw
        return data


def real_for(gdb, m: dict, side_role: Optional[str] = None, seg: str = "air") -> Dict[str, dict]:
    """Réalisation de tes airs à chaque nœud bet / check de ton siège : {nœud: {"bet:S": frac, …, "check": frac}}.
    Matchup groupé ou ligne voisine : les lignes du bot mélangées, pondérées par leurs mains."""
    T = real_table(gdb, wait=False)
    if not T:
        return {}
    role = side_role or m["role"]
    acc: Dict[str, Dict[str, list]] = {}
    for ln in lines_of(m):
        line = ln["line"]
        tab = T.get("|".join(line) + "|" + role) or {}
        for nk, acts in tab.items():
            for a, cell in acts.items():
                x = cell.get(seg)
                if not x or x[1] < REAL_MIN_N:
                    continue
                y = acc.setdefault(nk, {}).setdefault(a, [0.0, 0])
                y[0] += x[0] * x[1]
                y[1] += x[1]
    return {nk: {a: round(y[0] / y[1], 4) for a, y in acts.items()} for nk, acts in acc.items()}


# Marge GTO de tes airs au premier nœud du flop : EV(bet à ce sizing) − EV(check) dans la GTO, en fraction du pot, moyenne
# pondérée des flops. Source : PioSOLVER, sims P3B (79 flops par ligne, catégorie « air »), relevé du 22/11/2026.
# Lecture : ≈ 0 = la GTO mélange, tes airs sont indifférents entre bet et check ; très négatif = la GTO ne bet presque
# jamais ici (donk de l'opener) : un bluff doit d'abord rattraper cette marge. Clé : (pot, 3-bettor, opener) → rôle.
GTO_MARGIN: Dict[tuple, Dict[str, Dict[str, float]]] = {
    ("3BP", "BTN", "CO"): {"pfr": {"S": 0.0085, "L": 0.0085, "XL": -0.0036}, "pfc": {"S": -0.0624}},
    ("3BP", "CO", "UTG"): {"pfr": {"S": 0.0055, "L": 0.0085, "XL": -0.0036}, "pfc": {"S": -0.0570}},
    ("3BP", "SB", "BTN"): {"pfr": {"S": 0.0086, "L": 0.0062, "XL": 0.0029}, "pfc": {"S": -0.0038, "L": -0.0143, "XL": -0.0433}},
    ("3BP", "SB", "HJ"): {"pfr": {"S": 0.0010, "L": 0.0038, "XL": -0.0048}, "pfc": {"S": -0.0062, "L": -0.0248, "XL": -0.0571}},
    ("3BP", "BB", "BTN"): {"pfr": {"S": -0.0033, "L": -0.0069, "XL": -0.0110}, "pfc": {"S": 0.0, "L": -0.0147, "XL": -0.0396}},
    ("3BP", "BB", "SB"): {"pfr": {"S": 0.0, "L": -0.0033, "XL": -0.0206}, "pfc": {"S": -0.0250}},
}


def margin_for(m: dict) -> Dict[str, Dict[str, float]]:
    """Marge GTO de tes airs par sizing, aux nœuds où elle est connue ({nœud: {sizing: fraction du pot}}).
    Matchup groupé ou ligne voisine : moyenne des lignes. Sizing sans mesure Pio : 1/2 pot = moyenne du 1/3 et du 3/4 ;
    plus gros que le plus gros mesuré = sa marge (une borne : la GTO ne le joue pas)."""
    acc: Dict[str, list] = {}
    for ln in lines_of(m):
        t = (GTO_MARGIN.get(tuple(ln["line"])) or {}).get(m["role"])
        if not t:
            return {}
        full = dict(t)
        if "M" not in full:
            full["M"] = (t["S"] + t["L"]) / 2 if "L" in t else t["S"]
        for b, prev in (("L", "M"), ("XL", "L"), ("OB", "XL")):
            if b not in full:
                full[b] = full[prev]
        for b, v in full.items():
            acc.setdefault(b, []).append(v)
    return {"1||none": {b: round(sum(v) / len(v), 4) for b, v in acc.items()}} if acc else {}


def attach_real(tree: List[dict], R: Dict[str, dict], M: Optional[Dict[str, dict]] = None) -> List[dict]:
    """Pose la réalisation de tes airs sur les nœuds bet / check de ton arbre (lue par les lines, ici et dans l'app)."""
    for nd in tree or []:
        if nd.get("facing") == "none":
            k = _key(nd["street"], nd["line"], "none")
            r = R.get(k)
            if r:
                nd["real"] = r
            if M and M.get(k):
                nd["mg"] = M[k]
    return tree


def range_comp(db, gdb, base: dict, mid: str, node: str, me: str = "hero") -> dict:
    """Ta range à un nœud de ton siège, par segment et par action (bet par sizing), contre le bot GTO dans le même siège
    (matchup groupé : lignes du bot pondérées comme dans les tableaux)."""
    from .handeval import SEGMENTS, SEGMENT_LABEL
    m = find(mid)
    if not m:
        return {"error": "matchup inconnu"}
    if (me or "hero") != "hero":     # ses cartes ne sont connues qu'au showdown : sa range serait biaisée
        return {"error": "cartes inconnues", "subject": True}
    f = dict(base, who="hero", **seat(m["pot"], m["pos"], m["opp"], m["role"]))
    a, _k = _seg_counts(db, f, node)
    out = {"node": node, "segments": SEGMENTS, "labels": SEGMENT_LABEL, "a": a, "g": None}
    ls = lines_of(m)
    if gdb is None or not ls or not gto_variant_ok(db, base):
        return out
    parts = []
    for x in ls:
        w = sum(_hands(db, dict(base, who="hero", **seat(m["pot"], p, o, m["role"]))) for p, o in x["comps"]) if len(ls) > 1 else 1
        kk = (id(gdb), x["line"], m["role"])
        if kk not in _BOT_HANDS:
            _BOT_HANDS[kk] = _hands(gdb, dict(gto_seat(x["line"], m["role"]), who="pool")) or 1
        parts.append((x, w))
    tot = sum(w for _, w in parts) or 0
    g: Dict[str, Dict[str, float]] = {}
    for x, w in parts:
        share = (w / tot) if tot else 1.0 / len(parts)
        cnt, k = _bot_seg(gdb, x["line"], m["role"], node)
        mult = k * share * 50000.0 / _BOT_HANDS[(id(gdb), x["line"], m["role"])]
        for ak, segs in cnt.items():
            ga = g.setdefault(ak, {})
            for sg, n in segs.items():
                ga[sg] = ga.get(sg, 0.0) + n * mult
    out["g"] = g
    out["gto_line"] = " / ".join("%s vs %s" % (plabel(x["line"][1]), plabel(x["line"][2])) for x in ls)
    return out


# ---------------------------------------------------------------------------- mains à revoir pour une stat
def spot_hands(db, base: dict, mid: str, side: str, node: str, action: Optional[str] = None, bucket: Optional[str] = None,
               pop: str = "reg", order: str = "recent", limit: int = 10, offset: int = 0, shown: bool = False, player: Optional[str] = None,
               me: str = "hero") -> dict:
    """Quelques mains d'un nœud du matchup : tes décisions (side hero) ou celles des regs d'en face (side opp), avec les
    cartes connues, le board, les actions des deux joueurs rue par rue et le résultat."""
    m = find(mid)
    if not m:
        return {"error": "matchup inconnu"}
    if side == "opp":
        f = dict(base, **_pop_f(player_who(player, pop), me), **seat(m["pot"], m["opp"], m["pos"], flip(m["role"])))
    else:
        f = dict(base, **_me_f(me), **seat(m["pot"], m["pos"], m["opp"], m["role"]))
    street, line, facing = node.split("|")
    where, params = S.build_where(f, "decisions")
    cond = " AND street=? AND line=? AND facing=?"
    p: list = [int(street), line, facing]
    if side == "hero" and player:   # tes mains contre ce joueur (ou cette personne, ce groupe, les fish) seulement
        from .players import member_clause
        mc = member_clause(player_who(player, pop), "hp.site", "hp.player")
        if mc:
            cond += (" AND EXISTS (SELECT 1 FROM hand_players hp WHERE hp.hand_id=decisions.hand_id AND hp.position=decisions.opp_pos "
                     "AND %s)" % mc[0])
            p.extend(mc[1])
    if bucket:
        if facing == "none":
            cond += " AND size_bucket=?"
        elif facing == "raise" and S.own_bet_before(line):
            cond += " AND own_size_bucket=?"
        else:
            cond += " AND facing_bucket=?"
        p.append(bucket)
    if action:
        cond += " AND action=?"
        p.append(action)
    if shown:   # côté regs : ses cartes connues ; côté toi : celles de ton adversaire
        cond += (" AND EXISTS (SELECT 1 FROM hand_players hp WHERE hp.hand_id=decisions.hand_id AND hp.player%sdecisions.player "
                 "AND COALESCE(hp.cards,'')<>'')" % ("=" if side == "opp" else "<>"))
    total = db.conn.execute("SELECT COUNT(*) AS n FROM decisions WHERE %s%s" % (where, cond), list(params) + p).fetchone()["n"]
    order_sql = {"pot": "pot_before_bb DESC", "random": "RANDOM()"}.get(order, "ts DESC")
    rows = db.conn.execute("SELECT hand_id, player, action, amount_bb, size, size_bucket, facing_bucket, pot_before_bb, seq FROM decisions "
                           "WHERE %s%s ORDER BY %s LIMIT ? OFFSET ?" % (where, cond, order_sql),
                           list(params) + p + [int(limit), int(offset)]).fetchall()
    out = []
    for r in rows:
        hs = hand_summary(db, r["hand_id"], r["player"])
        if hs:
            hs.update({"action": r["action"], "amount_bb": r["amount_bb"], "pot_bb": r["pot_before_bb"], "seq": r["seq"]})   # seq : la décision, pour le replayer
            out.append(hs)
    return {"total": total, "hands": out, "side": side, "node": node, "action": action, "bucket": bucket}


def hand_summary(db, hid: str, player: str) -> Optional[dict]:
    """Une main en bref : board, cartes connues, actions postflop des joueurs, résultat ; « me » = le joueur lu."""
    h = db.conn.execute("SELECT site, ts, board, bb FROM hands WHERE hand_id=?", (hid,)).fetchone()
    if not h:
        return None
    acts = db.conn.execute("SELECT player, position, street, action, amount_bb, size, pot_before_bb, is_hero FROM decisions "
                           "WHERE hand_id=? AND street>0 AND action<>'' ORDER BY seq", (hid,)).fetchall()
    names = {a["player"] for a in acts}
    players = {x["player"]: dict(x) for x in db.conn.execute(
        "SELECT player, position, is_hero, cards, net_bb, saw_sd FROM hand_players WHERE hand_id=?", (hid,)).fetchall() if x["player"] in names}
    return {"hand_id": hid, "site": h["site"], "ts": h["ts"], "board": h["board"] or "", "player": player,
            "players": list(players.values()),
            "actions": [{"pos": a["position"], "street": a["street"], "action": a["action"], "amount_bb": a["amount_bb"],
                         "size": a["size"], "pot_bb": a["pot_before_bb"], "is_hero": a["is_hero"], "me": a["player"] == player} for a in acts]}


# ---------------------------------------------------------------------------- écarts notables vs GTO, tous matchups
NOTABLE_GAP = 0.05      # écart notable : déviation nette ou tendance d'au moins 5 pts…
NOTABLE_BB100 = 0.05    # … qui pèse au moins 0,05 bb/100 sur tes mains
MAJOR_BB100 = 0.25      # gros écart (badge du menu) : net et au moins 0,25 bb/100
_BOT_BATCH: Dict[tuple, dict] = {}


def _batch(d, base: dict, who: str) -> Dict[tuple, dict]:
    """Comptages par nœud de tous les matchups en un seul passage : {(pot, position, opp_pos, rôle): nœuds}."""
    where, params = S.build_where(dict(base, who=who, n_flop=2, no_limp="yes"), "decisions")
    sql = ("SELECT pot_type, position, opp_pos, is_pfa, is_opener, pfa_in_hand, street, line, facing, action, size_bucket, "
           "facing_bucket, own_size_bucket, COUNT(*) AS n, SUM(pot_before_bb) AS pot FROM decisions WHERE %s AND street>0 "
           "AND action<>'' AND facing IN ('none','bet','raise') AND pot_type IN ('SRP','3BP') "
           "GROUP BY 1,2,3,4,5,6,7,8,9,10,11,12,13" % where)
    out: Dict[tuple, dict] = {}
    for r in d.conn.execute(sql, params).fetchall():
        if r["is_pfa"]:
            role = "pfr"
        elif r["pfa_in_hand"]:
            if r["pot_type"] == "3BP" and not r["is_opener"]:
                continue
            role = "pfc"
        else:
            continue
        nodes = out.setdefault((r["pot_type"], r["position"], r["opp_pos"], role), {})
        key = (r["street"], r["line"] or "", r["facing"] or "")
        nd = nodes.setdefault(key, {"n": 0, "acts": {}, "buckets": {}, "pot": 0.0})
        nd["n"] += r["n"]
        nd["pot"] += r["pot"] or 0.0
        act = r["action"]
        nd["acts"][act] = nd["acts"].get(act, 0) + r["n"]
        if key[2] == "none":
            bucket = r["size_bucket"]
        elif key[2] == "raise" and S.own_bet_before(key[1]):
            bucket = r["own_size_bucket"]
        else:
            bucket = r["facing_bucket"]
        if bucket:
            b = nd["buckets"].setdefault(bucket, {"n": 0, "acts": {}})
            b["acts"][act] = b["acts"].get(act, 0) + r["n"]
            if key[2] != "none" or act in ("bet", "raise"):
                b["n"] += r["n"]
    return out


_BATCH_LOCK = threading.Lock()


def _bot_batch(gdb) -> Dict[tuple, dict]:
    """Comptages du bot par matchup, calculés une fois puis gardés sur disque (la base du bot ne change pas)."""
    with _BATCH_LOCK:                            # le calcul de fond (ta range) et les écarts peuvent le demander en même temps
        return _bot_batch_locked(gdb)


def _bot_batch_locked(gdb) -> Dict[tuple, dict]:
    import json
    import os
    path = getattr(gdb, "path", "") or ""
    try:
        st = os.stat(path)
        sig = "%d-%d" % (st.st_size, int(st.st_mtime))
    except OSError:
        sig = "?"
    k = (path, sig)
    if k in _BOT_BATCH:
        return _BOT_BATCH[k]
    cache = os.path.join(os.path.dirname(path), "gto_batch_cache.json") if path else ""
    data = None
    if cache and os.path.exists(cache):
        try:
            with open(cache, encoding="utf-8") as fh:
                raw = json.load(fh)
            if raw.get("sig") == sig:
                data = {tuple(json.loads(kk)): {tuple(json.loads(nk)): nv for nk, nv in v.items()} for kk, v in raw["data"].items()}
        except (OSError, ValueError, KeyError):
            data = None
    if data is None:
        data = _batch(gdb, {}, "pool")
        if cache:
            try:
                with open(cache, "w", encoding="utf-8") as fh:
                    json.dump({"sig": sig, "data": {json.dumps(list(kk)): {json.dumps(list(nk)): nv for nk, nv in v.items()} for kk, v in data.items()}}, fh)
            except OSError:
                pass
    _BOT_BATCH.clear()
    _BOT_BATCH[k] = data
    return data


def _sum_counts(parts: List[dict]) -> dict:
    return _mix([(p, 1.0) for p in parts if p])


def _hands_root(nodes: dict) -> float:
    """Nombre de mains d'un siège ≈ décisions au premier nœud du flop (ligne vide)."""
    return sum(nd["n"] for (st, ln, fc), nd in nodes.items() if st == 1 and ln == "" and fc in ("none", "bet"))


def level_of(cls: Optional[str], rec: int, pio_st: Optional[str] = None, proof: Optional[str] = None) -> str:
    """Le niveau de preuve d'un de tes écarts vs GTO. Règle de l'app : pas d'ordre sans preuve.
      · pio   : établi au solver (nodelock) : même sens ou sens inverse de la stratégie calculée, sous toutes les
                hypothèses de composition. Seul niveau qui donne un ordre et qui compte comme leak ou bon écart ;
      · test  : une raison mesurée chez lui (sa fréquence dévie de la GTO, ou la line chiffrée par l'app) : à tester,
                c'est une estimation ;
      · watch : simple écart vs GTO, rien de mesuré chez lui ne le justifie ni ne le punit : à surveiller, pas un leak.
    v0.4.40 : gaps() passe un « watch » en « cout » (leak chiffré) quand le coût de ton écart contre la GTO est solide
    (cost_level) : ordre « reviens vers la GTO », avec le coût au plancher en bb/100."""
    if pio_st in ("same", "opp"):
        return "pio"
    if proof == "sur" and SUR_ORDRE:
        return "pio"            # le banc d'essai l'a validé : un écart sûr vaut un calcul (pas encore : SUR_ORDRE)
    return "test" if rec else "watch"


# v0.5.3 — garde-fou du catalogue : un calcul au solver a été fait contre les écarts d'un pool précis. Il ne donne un ordre
# sur une base que si les regs de CETTE base dévient de la même façon aux nœuds verrouillés (même sens, taille comparable).
FIT_MIN_N = 30          # occasions des regs de la base au nœud verrouillé
FIT_MIN_DEV = 0.05      # un verrou compte s'il impose au moins 5 pts d'écart à la GTO (fold, call, raise, check)
FIT_SHARE = 0.5         # l'écart mesuré doit faire au moins la moitié de l'écart imposé
_FIT_ACT = {"f": "fold", "c": "call", "r": "raise", "x": "check"}
_FIT_BK = {"b33": ("S",), "b66": ("M", "L"), "b100": ("XL", "OB"), "b200": ("XL", "OB")}


def _fit_cell(nd: dict, bk: Optional[str], k: str):
    """(fréquence mesurée, fréquence GTO, occasions) des regs de la base pour une action de verrou, ou None."""
    def one(c):
        c = _ef(c)
        if not c or not c.get("a") or not c.get("g"):
            return None
        a, g = c["a"], c["g"]
        if a.get("pct") is None or g.get("pct") is None:
            return None
        return a["pct"], g["pct"], a.get("n") or 0
    if k in _FIT_ACT:
        act = _FIT_ACT[k]
        if bk:
            want = [b for b, v in (("S", "S"), ("M", "L"), ("L", "L"), ("XL", "XL"), ("OB", "XL")) if v == bk or b == bk]
            got = [one(r["cells"].get(act)) for r in nd.get("rows") or [] if r["bucket"] in want]
            got = [x for x in got if x and x[2] > 0]
            if not got:
                return None
            n = sum(x[2] for x in got)
            return sum(x[0] * x[2] for x in got) / n, sum(x[1] * x[2] for x in got) / n, n
        return one(next((c for c in nd.get("cols") or [] if c["action"] == act), None))
    if k in _FIT_BK:        # part d'un sizing parmi les décisions du nœud
        got = [one(r["cells"].get("bet")) for r in nd.get("rows") or [] if r["bucket"] in _FIT_BK[k]]
        got = [x for x in got if x]
        if not got:
            return None
        return sum(x[0] for x in got), sum(x[1] for x in got), max(x[2] for x in got)
    return None


def pio_fit(pent: dict, On: Dict[str, dict]) -> Optional[dict]:
    """Les regs de la base dévient-ils comme les verrous du calcul ? ok seulement si chaque verrou qui impose un écart
    est retrouvé : même sens, au moins la moitié de la taille, sur 30 occasions ou plus."""
    if not pent or not pent.get("available"):
        return None
    checks, ok, seen = [], True, set()
    for lk in pent.get("locks") or []:
        g, c = lk.get("gto") or {}, lk.get("cible") or {}
        nd = On.get(lk.get("key"))
        for k in g:
            if k not in _FIT_ACT:
                continue          # la répartition entre sizings n'est pas vérifiée : les classes de sizing de l'app et de l'arbre du solver ne se recouvrent pas
            dv = (c.get(k, g[k]) or 0.0) - (g[k] or 0.0)
            if abs(dv) < FIT_MIN_DEV:
                continue
            # un même nœud de l'app pour plusieurs chemins du solver (turn après bet 1/3 ou 2/3) : vérifié une fois
            tag = (lk.get("key"), lk.get("bk"), k, dv > 0)
            if tag in seen:
                continue
            seen.add(tag)
            m = _fit_cell(nd, lk.get("bk"), k) if nd else None
            item = {"name": lk.get("name"), "act": k, "impose": round(dv, 4)}
            if not m:
                item.update(ok=False, why="pas_mesure")
            else:
                pm, gm, n = m
                item.update(mesure=round(pm - gm, 4), n=int(n))
                if n < FIT_MIN_N:
                    item.update(ok=False, why="peu")
                elif (pm - gm) * dv <= 0:
                    item.update(ok=False, why="sens")
                elif abs(pm - gm) < max(0.03, FIT_SHARE * abs(dv)):
                    item.update(ok=False, why="petit")
                else:
                    item.update(ok=True)
            ok = ok and item["ok"]
            checks.append(item)
    return {"ok": ok and bool(checks), "n": len(checks), "bad": [x for x in checks if not x["ok"]], "checks": checks}


def recap_of(items: List[dict]) -> List[dict]:
    """Le récap des leaks (accueil, menu, sessions, coach) : les écarts de fréquence globale seulement.
    Sans tes écarts de sizing (ton bet en 1/3, 3/4… : ils restent dans « Tes leaks » du matchup), et face à un bet,
    une seule ligne par décision (le sizing affronté le plus lourd). items est déjà classé du plus lourd au plus léger.
    v0.4.41 : un leak de sizing ÉTABLI (Pio, ou coût contre la GTO) reste au récap : c'est un ordre, et il peut dire
    autre chose que la fréquence globale (SRP BTN* vs BB : c-bet plus souvent, ça paie ; mais en 2/3, pas en 1/3)."""
    seen, out = set(), []
    for x in items:
        sized = x.get("facing") == "none" and x.get("bucket")
        if sized and not (x.get("cls") == "bad" and x.get("lvl") in ("pio", "cout")):
            continue
        k = (x.get("mid"), x.get("node"), x.get("action")) + ((x.get("bucket"),) if sized else ())
        if k in seen:
            continue
        seen.add(k)
        out.append(x)
    return out


def gaps(db, gdb, base: dict, pop: str = "reg", me: str = "hero") -> dict:
    """Tes écarts notables vs GTO dans chaque matchup (nets ou tendances, ≥ 5 pts), chiffrés comme « Tes leaks ».
    me = toi, ou le joueur analysé à ta place (ses écarts, jugés contre les regs qui lui font face)."""
    if gdb is None or not gto_variant_ok(db, base):
        return {"available": False, "matchups": {}, "tabs": {}, "top": []}
    from . import piocat          # import local : piocat lit les matchups de ce module
    me = me or "hero"
    pio_fits: Dict[str, Optional[dict]] = {}
    pb = dict(base, not_who=me) if me != "hero" else base
    # v0.5 : résultats du simulateur (dossier de la base GTO), sans filtre de site ni de variante seulement
    sim_dir = None
    if pop == "reg" and not {k: v for k, v in (base or {}).items() if v not in (None, "", "all")}:
        gp = getattr(gdb, "path", "") or ""
        if gp and SIMUL.load_results(os.path.dirname(gp)) is not None:
            sim_dir = os.path.dirname(gp)
    hero = _batch(db, base, me)
    regs = _batch(db, pb, pop)
    regs_h = _batch(db, dict(pb, **_vs_f(me, True)), pop)     # ses réponses face à toi…
    regs_o = _batch(db, dict(pb, **_vs_f(me, False)), pop)    # … et face aux autres : s'adapte-t-il à toi ?
    bot = _bot_batch(gdb)
    hero_total = _hero_total(db, base, me)
    res_m: Dict[str, dict] = {}
    all_gaps: List[dict] = []
    for tab in TABS:
        for gi, g in enumerate(tab["groups"]):
            for pos, opp in g["matchups"]:
                m = {"pot": tab["pot"], "pos": pos, "opp": opp, "role": g["role"]}
                ls = lines_of(m)
                if not ls:
                    continue
                comps = components(m)
                A = _sum_counts([hero.get((tab["pot"], p, o, g["role"])) for p, o in comps])
                if not A:
                    continue
                parts = []
                for x in ls:
                    pfr, pfc = x["line"][1], x["line"][2]
                    gk = (tab["pot"], pfr, pfc, "pfr") if g["role"] == "pfr" else (tab["pot"], pfc, pfr, "pfc")
                    gn = bot.get(gk)
                    if not gn:
                        continue
                    w = sum(_hands_root(hero.get((tab["pot"], p, o, g["role"])) or {}) for p, o in x["comps"])
                    parts.append((gn, w, _hands_root(gn) or 1.0))
                if not parts:
                    continue
                tot = sum(w for _, w, _ in parts) or 0
                G = _mix([(gn, ((w / tot) if tot else 1.0 / len(parts)) * 50000.0 / hn) for gn, w, hn in parts])
                tree = attach_real(build_tree(A, None, G), real_for(gdb, m), margin_for(m))
                # siège d'en face (regs vs bot) : pour juger si ton écart est un bon exploit ou un leak
                orole = flip(g["role"])
                Ao = _sum_counts([regs.get((tab["pot"], o, p, orole)) for p, o in comps])
                oparts = []
                for x in ls:
                    pfr, pfc = x["line"][1], x["line"][2]
                    gk = (tab["pot"], pfr, pfc, "pfr") if orole == "pfr" else (tab["pot"], pfc, pfr, "pfc")
                    gn = bot.get(gk)
                    if gn:
                        w = sum(_hands_root(regs.get((tab["pot"], o, p, orole)) or {}) for p, o in x["comps"])
                        oparts.append((gn, w, _hands_root(gn) or 1.0))
                otot = sum(w for _, w, _ in oparts) or 0
                Go = _mix([(gn, ((w / otot) if otot else 1.0 / len(oparts)) * 50000.0 / hn) for gn, w, hn in oparts]) if oparts else None
                Hn = {_key(n["street"], n["line"], n["facing"]): n for n in tree}
                Aoh = _sum_counts([regs_h.get((tab["pot"], o, p, orole)) for p, o in comps])
                Aoo = _sum_counts([regs_o.get((tab["pot"], o, p, orole)) for p, o in comps])
                On = {_key(n["street"], n["line"], n["facing"]): n for n in build_tree(Ao, None, Go, min_a=15, VH=Aoh, VO=Aoo)} if Ao else {}
                mid = matchup_id(tab["id"], gi, pos, opp)
                pent = piocat.entry(mid) if (me == "hero" and pop == "reg") else {}
                if pent.get("available"):
                    pfit = pio_fit(pent, On)
                    pio_fits[mid] = pfit
                    if pfit and not pfit["ok"]:
                        pent = dict(pent, sig=False, fit=pfit)     # calcul fait contre un autre pool : pas d'ordre ici
                found = []
                costs: Dict[str, dict] = {}                # coût de ton écart par nœud (v0.4.40), calculé au besoin
                for nd in tree:
                    by_sizing = nd["facing"] != "none" and nd["rows"]
                    own = nd["facing"] == "none"

                    def push(act, cell, ref, v, bucket, n, nd=nd, pent=pent, m=m):
                        if not v or v.get("verdict") not in ("net", "tendance") or v.get("gap") is None or abs(v["gap"]) < NOTABLE_GAP:
                            return
                        if own and bucket and not (ref and (ref.get("pct") or 0) >= 0.02):
                            return                             # sizing que le bot ne joue jamais : pas de référence
                        bb100 = 100.0 * (n / hero_total if hero_total else 0) * abs(v["gap"]) * (nd["pot_a"] or 0)
                        if bb100 < NOTABLE_BB100:
                            return
                        nk = _key(nd["street"], nd["line"], nd["facing"])
                        if me == "hero" and nk not in costs:
                            try:
                                costs[nk] = node_cost_for(db, base, m, nd, me)
                            except Exception:   # noqa: BLE001 — un coût manquant ne doit pas casser la liste
                                costs[nk] = {}
                            nd["cost"] = costs[nk] or None
                        try:
                            jd, proof = judge_levels(Hn, On, bool(g["ip"]), nd, act, bucket)
                        except Exception:   # noqa: BLE001 — un verdict manquant ne doit pas casser la liste
                            jd, proof = {"cls": None, "rec": 0}, None
                        # un calcul au solver prime sur l'estimation : même sens que la stratégie calculée = bon exploit, sens inverse = leak
                        pj = piocat.judge_hero(pent, _key(nd["street"], nd["line"], nd["facing"]), act, bucket, v["gap"], cell.get("pct")) if (pent.get("available") and pent.get("sig")) else None
                        lvl = level_of(jd.get("cls"), jd.get("rec") or 0, pj["st"] if pj else None, proof)
                        if pj and pj["st"] in ("same", "opp"):
                            jd = {"cls": "ok" if pj["st"] == "same" else "bad", "rec": 0 if pj["st"] == "same" else (-1 if v["gap"] > 0 else 1)}
                        # v0.4.40 : le coût de ton écart contre la GTO (tes mains, table livrée). Sans raison mesurée chez lui
                        # (« à surveiller »), un coût solide est un leak chiffré : reviens vers la GTO
                        ci = cost_item(costs.get(nk) or {}, nd, act, bucket, v["gap"], n, hero_total) if me == "hero" else None
                        if ci and jd.get("mag"):
                            ci["mag"] = jd["mag"]
                        if lvl == "watch" and not jd.get("sizing_only"):
                            cl = cost_level(ci, n, v.get("verdict"))
                            if cl:
                                jd = {"cls": "bad", "rec": -1 if v["gap"] > 0 else 1}
                                lvl, proof = ("cout", cl) if cl in ("verif", "sur") else ("test", "thin")
                                ci["order"] = True
                        if jd.get("sizing_only"):
                            return                             # le problème est le sizing : les lignes par sizing le disent
                        # v0.5 : le simulateur chiffre ton écart contre tes regs ; sous 0,05 bb/100 même au pire, il est « sans enjeu »
                        sv = None
                        if sim_dir and me == "hero" and lvl in ("test", "watch"):
                            try:
                                sv = SIMUL.gap_verdict(sim_dir, mid, {"node": _key(nd["street"], nd["line"], nd["facing"]), "action": act,
                                                                     "bucket": bucket, "pct": cell["pct"], "gto": ref["pct"] if ref else None})
                            except Exception:   # noqa: BLE001 — un résultat manquant ne doit pas casser la liste
                                sv = None
                            if sv and sv["level"] == "sans_enjeu":
                                lvl, proof = "sans", None
                        found.append({"tab": tab["id"], "mid": mid, "label": "%s vs %s" % (plabel(pos), plabel(opp)), "pot_type": tab["pot"],
                                      "role": g["role"], "ip": g["ip"], "street": nd["street"], "line": nd["line"], "facing": nd["facing"],
                                      "node": _key(nd["street"], nd["line"], nd["facing"]), "action": act, "bucket": bucket,
                                      "letter": nd["line"] + S.ACTION_LETTER[act], "pct": cell["pct"], "gto": ref["pct"] if ref else None,
                                      "gap": v["gap"], "z": v["z"], "n": n, "verdict": v["verdict"], "bb100": bb100,
                                      "major": v["verdict"] == "net" and bb100 >= MAJOR_BB100, "cls": jd["cls"], "rec": jd["rec"], "lvl": lvl,
                                      "proof": proof if lvl in ("test", "cout") else None, "cost": ci,
                                      "pio": ({"gto": pj["gto"], "lo": pj["lo"], "hi": pj["hi"]} if lvl == "pio" else None),
                                      "sim": sv, "group": len(comps) > 1, "comps": comps, "gi": gi})
                    if not by_sizing:
                        for c in nd["cols"]:
                            if own and c["action"] == "check":
                                continue                       # le check est le complément du bet
                            if not own and c["action"] == "call":
                                continue                       # le call se lit avec le fold et le raise
                            push(c["action"], c["a"], c["g"], c["va"], None, nd["n_a"])
                    ov = {c["action"]: (c["va"] or {}).get("gap") for c in nd["cols"]}
                    for r in nd["rows"]:
                        for act, cc in r["cells"].items():
                            if not own and act == "call":
                                continue
                            g0, g1 = ov.get(act), (cc["va"] or {}).get("gap")
                            if own and g0 is not None and g1 is not None and abs(g0 - g1) < 0.01:
                                continue                       # un seul sizing : même écart que l'Overall
                            push(act, cc["a"], cc["g"], cc["va"], r["bucket"], nd["n_a"] if own else cc["n_a"])
                found.sort(key=lambda x: -x["bb100"])
                # leaks : établis au solver (nodelock), ou chiffrés au solver (coût de ton écart, sans gain mesuré chez lui)
                leaks = [x for x in found if x["cls"] == "bad" and x["lvl"] in ("pio", "cout")]
                res_m[mid] = {"n": len(found), "net": sum(1 for x in found if x["verdict"] == "net"), "major": sum(1 for x in found if x["major"]),
                              "leaks": len(leaks), "major_leaks": sum(1 for x in leaks if x["major"]),
                              "good": sum(1 for x in found if x["cls"] == "ok" and x["lvl"] == "pio"),
                              "test": sum(1 for x in found if x["lvl"] == "test"), "watch": sum(1 for x in found if x["lvl"] == "watch"),
                              "cout": sum(1 for x in found if x["lvl"] == "cout"), "sans": sum(1 for x in found if x["lvl"] == "sans"),
                              "all": [{"node": x["node"], "action": x["action"], "bucket": x["bucket"], "cls": x["cls"], "rec": x["rec"], "lvl": x["lvl"], "proof": x.get("proof"),
                                       "pct": x["pct"], "gto": x["gto"], "n": x["n"], "verdict": x["verdict"], "bb100": x["bb100"], "cost": x.get("cost"),
                                       "sim": x.get("sim")} for x in found],
                              "top": found[:5], "bb100": sum(x["bb100"] for x in found)}
                all_gaps.extend(found)
    # classement global : un matchup seul n'est pas répété quand son groupe montre le même écart
    sig_group = set()
    for x in all_gaps:
        if x["group"]:
            for p, o in x["comps"]:
                sig_group.add((x["tab"], x["gi"], p, o, x["node"], x["action"], x["bucket"], x["gap"] > 0))
    top = [x for x in all_gaps if x["group"] or not any(
        (x["tab"], x["gi"], p, o, x["node"], x["action"], x["bucket"], x["gap"] > 0) in sig_group for p, o in x["comps"])]
    top.sort(key=lambda x: -x["bb100"])
    tabs: Dict[str, int] = {}
    for x in top:
        if x["major"] and x["cls"] == "bad" and x["lvl"] in ("pio", "cout"):
            tabs[x["tab"]] = tabs.get(x["tab"], 0) + 1
    leak_specs = [dict(x, pot=x["pot_type"], comps=list(x["comps"])) for x in all_gaps if x.get("cls") == "bad" and x.get("lvl") in ("pio", "cout")]
    for x in all_gaps:
        x.pop("comps", None)
    recap = recap_of(top)
    # leaks et bons écarts = établis au solver ; leaks chiffrés = coût de ton écart contre la GTO (v0.4.40) ; le reste est
    # rangé par niveau de preuve (à tester, à surveiller)
    leaks = [x for x in recap if x["cls"] == "bad" and x["lvl"] in ("pio", "cout")]
    good = [x for x in recap if x["cls"] == "ok" and x["lvl"] == "pio"]
    test = [x for x in recap if x["lvl"] == "test"]
    watch = [x for x in recap if x["lvl"] == "watch"]
    cout = [x for x in recap if x["lvl"] == "cout"]
    sans = [x for x in recap if x["lvl"] == "sans"]      # v0.5 : chiffrés par le simulateur, sous 0,05 bb/100 même au pire
    # accueil (et pastilles du menu) : par onglet et par niveau, le nombre d'écarts, ce qu'ils pèsent, et les plus gros
    by_tab: Dict[str, dict] = {}
    dec_w: Dict[tuple, float] = {}     # v0.4.41 : une décision pèse une fois (ton c-bet : fréquence globale et leaks de sizing)
    for x in recap:
        b = by_tab.setdefault(x["tab"], {"leaks": 0, "good": 0, "bb100_leaks": 0.0, "bb100_good": 0.0, "top_leaks": [], "top_good": [],
                                         "pio": 0, "test": 0, "watch": 0, "cout": 0, "bb100_pio": 0.0, "bb100_test": 0.0, "bb100_watch": 0.0,
                                         "bb100_cout": 0.0, "top_pio": [], "top_test": [], "top_watch": [], "top_cout": [],
                                         "sans": 0, "bb100_sans": 0.0, "top_sans": []})
        ks = [x["lvl"]] + ([("leaks" if x["cls"] == "bad" else "good")] if x["lvl"] in ("pio", "cout") and x["cls"] in ("bad", "ok") else [])
        for k in ks:
            b[k] += 1
            # un leak chiffré pèse son coût au plancher (bb/100 contre la GTO), pas l'écart × le pot
            w = x["cost"]["bb100"] if (k == "cout" and x.get("cost")) else x["bb100"]
            dk = (x["tab"], k, x.get("mid"), x.get("node"), x.get("action"))
            if w > dec_w.get(dk, 0.0):
                b["bb100_" + k] += w - dec_w.get(dk, 0.0)
                dec_w[dk] = w
            if len(b["top_" + k]) < 3:
                b["top_" + k].append(x)
    return {"available": True, "matchups": res_m, "tabs": tabs, "top": top[:15], "leaks": leaks[:10], "good": good[:8], "test": test[:12],
            "cout": sorted(cout, key=lambda x: -(x["cost"] or {}).get("bb100", 0.0))[:12], "n_cout": len(cout),
            "n_leaks": len(leaks), "n_good": len(good), "n_pio": len([x for x in recap if x["lvl"] == "pio" and x["cls"] in ("bad", "ok")]),
            "n_leaks_pio": len([x for x in recap if x["lvl"] == "pio" and x["cls"] == "bad"]),
            "n_test": len(test), "n_watch": len(watch), "n_sans": len(sans), "simul": bool(sim_dir), "costs_available": _costs_on(),
            "hero_total": hero_total, "leak_specs": leak_specs, "by_tab": by_tab, "pio_fit": pio_fits}


# ---------------------------------------------------------------------------- leak finding d'un adversaire
OPP_MIN_BB100 = 0.05    # comme les cartes « Exploits chiffrés » : en dessous, petit écart (replié)


def _opp_devs(tree: List[dict], reach) -> List[dict]:
    """Port de collectDev (app.js, côté adversaire) : ses déviations nettes ou tendances vs GTO, nœud par nœud.
    Face à un bet, elles se lisent sizing par sizing (méthode, étape 6) ; l'Overall ne sert que sans sizing renseigné."""
    out = []
    for nd in tree:
        def push(act, cell, ref, v, bucket, n, e, nd=nd):
            # s'il ne joue pas pareil contre toi et contre les autres, c'est sa réponse face à toi qui compte (méthode 1 bis.6)
            eff = bool(e and e.get("src") == "toi" and e.get("a") and e.get("va"))
            if eff:
                cell, ref, v = e["a"], e.get("g"), e["va"]
            if not v or v.get("verdict") not in ("net", "tendance") or v.get("gap") is None or not cell:
                return
            bb100 = 100.0 * reach(n) * abs(v["gap"]) * (nd["pot_a"] or 0)
            ee = None
            if e:
                h, o = e.get("h") or {}, e.get("o") or {}
                ee = {"src": e.get("src"), "h": {"pct": h.get("pct"), "n": h.get("n") or 0}, "o": {"pct": o.get("pct"), "n": o.get("n") or 0}}
            out.append({"street": nd["street"], "line": nd["line"], "facing": nd["facing"], "row_kind": nd["row_kind"],
                        "node": _key(nd["street"], nd["line"], nd["facing"]), "action": act, "bucket": bucket,
                        "pct": cell["pct"], "gto": ref["pct"] if ref else None, "gap": v["gap"], "z": v["z"], "n": (cell.get("n") or 0) if eff else n,
                        "verdict": v["verdict"], "bb100": bb100, "e": ee, "eff": eff, "pot": nd["pot_a"]})
        by_sizing = nd["facing"] != "none" and nd["rows"]
        if not by_sizing:
            for c in nd["cols"]:
                push(c["action"], c["a"], c["g"], c["va"], None, nd["n_a"], c.get("e"))
        for r in nd["rows"]:
            for act, cc in r["cells"].items():
                push(act, cc["a"], cc["g"], cc["va"], r["bucket"], nd["n_a"] if nd["facing"] == "none" else cc["n_a"], cc.get("e"))
    return out


def _opp_keep(x: dict) -> bool:
    """Un leak de la liste : pas le check d'un nœud bet / check (complément du bet), pas le call face à un bet (il se
    lit avec le fold et le raise), pas un sizing que la GTO ne joue jamais (pas de référence : lis ses showdowns)."""
    if x["facing"] == "none" and x["action"] == "check":
        return False
    if x["facing"] != "none" and x["action"] == "call":
        return False
    if x["facing"] == "none" and x["bucket"] and x["action"] in ("bet", "raise") and (x["gto"] is None or x["gto"] < 0.02):
        return False
    return True


def opp_gaps(db, gdb, base: dict, who: str, pop: str = "reg") -> dict:
    """Leak finding d'un adversaire (alias, groupe, ★, pseudo, fish, ou les regs) : dans chaque matchup, ses décisions
    dans le siège d'en face du tien (la vue « Ton adversaire ») contre la GTO du bot dans ce siège. Même règle que les
    cartes « Exploits chiffrés » : écarts nets ou tendances (≥ 3 pts), sizing par sizing face à un bet, chiffrés en
    bb/100 de tes mains (ordre de grandeur : ta part de mains dans le matchup × sa fréquence du nœud × écart × pot),
    avec sa réponse face à toi et face aux autres (cellule effective, méthode 1 bis.6)."""
    if gdb is None or not gto_variant_ok(db, base):
        return {"available": False, "who": who, "items": [], "small": 0, "matchups": {}, "by_tab": {}}
    his = _batch(db, base, who)
    hero = _batch(db, base, "hero")                             # ton arbre : chaque leak est lu avec ta décision liée
    his_h = _batch(db, dict(base, hero_in_hand="yes"), who)     # face à toi…
    his_o = _batch(db, dict(base, hero_in_hand="no"), who)      # … et face aux autres : s'adapte-t-il à toi ?
    bot = _bot_batch(gdb)
    hseat = _seat_hands(db, base, {"who": "hero"})
    oseat = _seat_hands(db, base, {"who": who})
    oseat_h = _seat_hands(db, base, {"who": who, "hero_in_hand": "yes"})
    hero_total = _hero_total(db, base, "hero")
    res_m: Dict[str, dict] = {}
    found_all: List[dict] = []
    for tab in TABS:
        for gi, g in enumerate(tab["groups"]):
            orole, oip = flip(g["role"]), not g["ip"]
            for pos, opp in g["matchups"]:
                m = {"pot": tab["pot"], "pos": pos, "opp": opp, "role": g["role"]}
                ls = lines_of(m)
                comps = components(m)
                his_m = sum(oseat.get((tab["pot"], o, p, orole), 0) for p, o in comps)
                if not ls or not his_m:
                    continue
                Ao = _sum_counts([his.get((tab["pot"], o, p, orole)) for p, o in comps])
                if not Ao:
                    continue
                oparts = []
                for x in ls:
                    pfr, pfc = x["line"][1], x["line"][2]
                    gk = (tab["pot"], pfr, pfc, "pfr") if orole == "pfr" else (tab["pot"], pfc, pfr, "pfc")
                    gn = bot.get(gk)
                    if gn:
                        w = sum(oseat.get((tab["pot"], o, p, orole), 0) for p, o in x["comps"])
                        oparts.append((gn, w, _hands_root(gn) or 1.0))
                if not oparts:
                    continue
                otot = sum(w for _, w, _ in oparts) or 0
                Go = _mix([(gn, ((w / otot) if otot else 1.0 / len(oparts)) * 50000.0 / hn) for gn, w, hn in oparts])
                Aoh = _sum_counts([his_h.get((tab["pot"], o, p, orole)) for p, o in comps])
                Aoo = _sum_counts([his_o.get((tab["pot"], o, p, orole)) for p, o in comps])
                tree = build_tree(Ao, None, Go, min_a=15, VH=Aoh, VO=Aoo)
                hero_m = sum(hseat.get((tab["pot"], p, o, g["role"]), 0) for p, o in comps)
                share = (hero_m / hero_total) if hero_total else 0.0

                def reach(n, his_m=his_m, share=share):
                    return (n / his_m if his_m else 0.0) * share
                mid = matchup_id(tab["id"], gi, pos, opp)
                devs = [x for x in _opp_devs(tree, reach) if _opp_keep(x)]
                # décision bet / check avec un seul sizing : l'écart du sizing répète celui de l'Overall
                devs = [x for x in devs if not (x["bucket"] and x["facing"] == "none" and any(
                    y is not x and not y["bucket"] and y["node"] == x["node"] and y["action"] == x["action"] and abs(y["gap"] - x["gap"]) < 0.01 for y in devs))]
                for x in devs:
                    x.update({"tab": tab["id"], "mid": mid, "gi": gi, "label": "%s vs %s" % (plabel(pos), plabel(opp)), "pot_type": tab["pot"],
                              "role": orole, "ip": oip, "hero_role": g["role"], "hero_ip": g["ip"], "group": len(comps) > 1, "comps": comps})
                devs.sort(key=lambda x: -x["bb100"])
                big = [x for x in devs if x["bb100"] >= OPP_MIN_BB100]
                # lecture de chaque leak sur toute la line (méthode, étape 4) : ta décision liée, le reste de la line
                if big:
                    Hn: Dict[str, dict] = {}
                    A = _sum_counts([hero.get((tab["pot"], p, o, g["role"])) for p, o in comps])
                    hparts = []
                    for x in ls:
                        pfr, pfc = x["line"][1], x["line"][2]
                        gn = bot.get((tab["pot"], pfr, pfc, "pfr") if g["role"] == "pfr" else (tab["pot"], pfc, pfr, "pfc"))
                        if gn:
                            w = sum(_hands_root(hero.get((tab["pot"], p, o, g["role"])) or {}) for p, o in x["comps"])
                            hparts.append((gn, w, _hands_root(gn) or 1.0))
                    if A and hparts:
                        htot = sum(w for _, w, _ in hparts) or 0
                        Gh = _mix([(gn, ((w / htot) if htot else 1.0 / len(hparts)) * 50000.0 / hn) for gn, w, hn in hparts])
                        Hn = {_key(n["street"], n["line"], n["facing"]): n for n in attach_real(build_tree(A, None, Gh), real_for(gdb, m), margin_for(m))}
                    On = {_key(n["street"], n["line"], n["facing"]): n for n in tree}
                    plans: Dict[str, Optional[dict]] = {}
                    for x in big:
                        try:
                            x["read"] = _opp_read(Hn, On, oip, x, plans)
                        except Exception:   # noqa: BLE001 — une lecture manquante ne doit pas casser la liste
                            x["read"] = None
                res_m[mid] = {"n": len(big), "net": sum(1 for x in big if x["verdict"] == "net"), "small": len(devs) - len(big),
                              "hands": his_m, "vs_hero": sum(oseat_h.get((tab["pot"], o, p, orole), 0) for p, o in comps),
                              "hero_hands": hero_m, "bb100": sum(x["bb100"] for x in big),
                              "all": [{"node": x["node"], "action": x["action"], "bucket": x["bucket"]} for x in big]}
                found_all.extend(devs)
    # liste : un matchup seul n'est pas répété quand son groupe (BTN + CO…) montre le même écart, dans le même sens
    sig_group = set()
    for x in found_all:
        if x["group"]:
            for p, o in x["comps"]:
                sig_group.add((x["tab"], x["gi"], p, o, x["node"], x["action"], x["bucket"], x["gap"] > 0))
    top = [x for x in found_all if x["group"] or not any(
        (x["tab"], x["gi"], p, o, x["node"], x["action"], x["bucket"], x["gap"] > 0) in sig_group for p, o in x["comps"])]
    for x in found_all:
        x.pop("comps", None)
    top.sort(key=lambda x: -x["bb100"])
    items = [x for x in top if x["bb100"] >= OPP_MIN_BB100]
    by_tab: Dict[str, dict] = {}
    for x in items:
        b = by_tab.setdefault(x["tab"], {"n": 0, "net": 0, "bb100": 0.0})
        b["n"] += 1
        b["net"] += 1 if x["verdict"] == "net" else 0
        b["bb100"] += x["bb100"]
    tot = {"hands": sum(oseat.values()), "vs_hero": sum(oseat_h.values())}
    return {"available": True, "who": who, "items": items, "small": len(top) - len(items), "matchups": res_m, "by_tab": by_tab,
            "hero_total": hero_total, "spot_hands": tot}


# ---------------------------------------------------------------------------- verdict d'un écart (même logique que le pop-up)
# Port Python de analyzeStat / exploitLines / defTarget / finalVerdict (app.js) : un écart est un bon exploit (ok) si les
# déviations des regs d'en face le justifient, un leak (bad) sinon.
BFRAC = {"S": 0.33, "M": 0.5, "L": 0.75, "XL": 1.0, "OB": 1.5}


def _sigdir(v) -> int:
    if v and v.get("verdict") in ("net", "tendance") and v.get("gap") is not None:
        return 1 if v["gap"] > 0 else -1
    return 0


def _is_sig(v) -> bool:
    return bool(v and v.get("verdict") in ("net", "tendance") and v.get("gap") is not None)


# v0.4.39 (option B, moteur sans sims) : la preuve d'un écart des regs. n = occurrences minimales de son nœud ; net = écart
# net exigé (|z| ≥ 3), sinon net ou tendance. Réglé par le banc d'essai contre Pio (tools/bench_pio.py).
EV = {"n": 15, "net": False, "gap": 0.0, "big": None}
# niveaux de preuve sans Pio (noah, 25/11 : « ça me va ») : sûr = ≥ 300 occ. et écart net (|z| ≥ 3, ≥ 7 pts) ; à vérifier =
# ≥ 100 occ. (net ou tendance), ou moins de 100 occ. avec un écart ≥ 15 pts ; en dessous, pas de conclusion. Maillon faible :
# un conseil est aussi sûr que la plus petite preuve dont il a besoin (on le rejuge avec les seules preuves du niveau).
EV_SUR = {"n": 300, "net": True, "gap": 0.07, "big": None}
EV_VERIF = {"n": 100, "net": False, "gap": 0.0, "big": 0.15}
EV_THIN = {"n": 15, "net": False, "gap": 0.0, "big": None}
# un conseil « sûr » devient un ordre seulement quand le banc d'essai contre Pio atteint le seuil validé par noah
SUR_ORDRE = False
_EVT = threading.local()          # réglage de preuve du calcul en cours (par fil : le serveur est multi-fils)


class _EvLevel:
    """with _EvLevel(EV_SUR) as h : rejuge avec ces seules preuves ; h.hits = preuves retenues pendant le calcul."""
    def __init__(self, ev):
        self.ev, self.hits = ev, 0

    def __enter__(self):
        self.prev = getattr(_EVT, "cur", None)
        _EVT.cur = self
        return self

    def __exit__(self, *a):
        _EVT.cur = self.prev
# mécanismes : m1 = sa composition se lit sur sa fréquence totale (il bet plus = plus faible ; il bet moins ou change de sizing
# = rien de mesurable, hypothèse « en proportion ») ; m2 = s'il attaque ton check plus que la GTO, check plus (toutes tes mains)
MECH = {"m1": True, "m2": True, "why": False, "shift": True, "freq": False, "cost": True}
# cost (v0.4.40, noah 25/11) : l'ampleur d'un exploit bet / check se fixe au coût de ton écart. Tes airs en plus vont au
# bet (ou au check) tant que ce que son écart rapporte par main (la line chiffrée par _node_plan) dépasse le regret GTO de
# la main suivante (courbe de la table livrée, gtocost.room). Au-delà : assez loin (tiens), ou trop loin (reviens un peu).
# freq (noah, 25/11) : sa fréquence de bet ne dit pas avec quelles mains il bet. « Il bet plus que la GTO, donc plus de
# bluffs » est faux pour le pool : il ne bluffe pas autant que la GTO. Sur ses showdowns (copie de la base de noah), ses
# c-bets et ses probes en plus sont surtout des mains moyennes, ses 3/4 pot surtout de la value (HJ* c-bet 3/4 : top paire
# et mieux 68 %, GTO 34 %). Sans composition mesurée, sa fréquence ne donne donc aucun sens à ta défense (od = 0) ni de gain
# aux bluff-catchers. L'hypothèse « en proportion » de Pio fait la même erreur : un calcul qui ne repose que sur elle n'est
# pas un ordre (piocat.COMPO_OK).
ATT_MIN = 0.05


def _ev(c) -> bool:
    """Un écart des regs qui compte comme preuve : significatif, assez d'occurrences (EV)."""
    if not c or not c.get("a") or not _is_sig(c.get("va")):
        return False
    lv = getattr(_EVT, "cur", None)
    ev = lv.ev if lv else EV
    n, gap = c["a"].get("n") or 0, abs(c["va"]["gap"])
    if n < 15 or gap < (ev.get("gap") or 0.0):
        return False
    ok = (n >= ev["n"] and ((not ev["net"]) or c["va"].get("verdict") == "net")) or (bool(ev.get("big")) and gap >= ev["big"])
    if ok and lv:
        lv.hits += 1
    return ok


def judge_levels(H, O, hero_ip, nd, action, bucket) -> Tuple[dict, Optional[str]]:
    """Le conseil de l'app et sa preuve, au maillon faible (noah, 25/11) :
      · verif : conseil avec les preuves d'au moins 100 occ. (ou un écart ≥ 15 pts) → « à vérifier » ;
      · sur   : le même conseil tient avec les seules preuves ≥ 300 occ. nettes (≥ 7 pts) → « sûr » ;
      · thin  : conseil seulement avec des preuves de moins de 100 occ. → « à tester », le sample manque ;
      · None  : pas de conseil."""
    with _EvLevel(EV_VERIF):
        jd = judge(H, O, hero_ip, nd, action, bucket)
    if jd.get("rec"):
        with _EvLevel(EV_SUR) as h:
            js = judge(H, O, hero_ip, nd, action, bucket)
        return jd, ("sur" if (js.get("rec") == jd["rec"] and h.hits) else "verif")
    with _EvLevel(EV_THIN):
        jt = judge(H, O, hero_ip, nd, action, bucket)
    if jt.get("rec"):
        return jt, "thin"
    return jd, None


def _opp_street(h: str, hero_ip: bool, last: bool, facing: str) -> str:
    o, i, out, turn = "", 0, False, ("O" if hero_ip else "H")
    for _ in range(12):
        if turn == "H":
            if i >= len(h):
                return o
            c = h[i]
            i += 1
            if c in "CF":
                return o
            if c in "BR":
                out = True
            elif c == "X" and hero_ip:
                return o
            turn = "O"
        else:
            if i < len(h):
                n = h[i]
                if n in "CFR":
                    o += "R" if out else "B"
                    out = True
                else:
                    o += "X"
            elif last:
                if facing in ("bet", "raise"):
                    o += "R" if out else "B"
                elif hero_ip:
                    o += "X"
                return o
            else:
                o += "C" if out else "X"
                return o
            turn = "H"
    return o


def _cols(nd) -> Dict[str, dict]:
    return {c["action"]: c for c in nd["cols"]}


def _row(nd, bucket):
    return next((r for r in nd["rows"] if r["bucket"] == bucket), None) if bucket else None


def _main_bucket(nd, act):
    best, bv = None, 0
    for r in (nd or {}).get("rows", []):
        c = r["cells"].get(act)
        v = (c["a"]["k"] or 0) if c and c.get("a") else 0
        if v > bv:
            best, bv = r["bucket"], v
    return best


def _main_facing(nd):
    best, bv = None, 0
    for r in (nd or {}).get("rows", []):
        v = max([c.get("n_a", 0) or 0 for c in r["cells"].values()] + [0])
        if v > bv:
            best, bv = r["bucket"], v
    return best


def _freq_of(on, act) -> float:
    c = _ef(_cols(on).get(act))
    if c and c.get("a") and (c["a"]["n"] or 0) >= 15:
        return c["a"]["pct"] or 0.0
    return (c["g"]["pct"] or 0.0) if c and c.get("g") else 0.0


def _shrink(c, st) -> float:
    """Garde-fou d'occurrences (méthode, 13/11) : un écart mesuré sur n occasions ne compte que n ÷ (n + k),
    k = 11 au flop, 36 au turn et à la river."""
    n = ((c or {}).get("a") or {}).get("n") or 0
    k = 11 if st == 1 else K_FAR
    return n / (n + k) if n else 0.0


def _read_response(onF, P, only, strict: bool = False, real: Optional[dict] = None):
    """Sa réponse à ton bet, sizing par sizing (cellules effectives : face à toi s'il s'adapte à toi).
    strict : seulement les sizings mesurés (pas de repli sur l'Overall).
    real : la réalisation de tes airs à ce nœud (mesurée sur le bot). Un fold de plus te rapporte le pot ; un call de plus
    te coûte ta mise, mais tes airs récupèrent ensuite une part du pot (backdoors, barrels, river) : l'écart de fold vaut
    donc (pot + bet − ce qu'ils récupèrent), pas (pot + bet). Chaque écart passe par le garde-fou d'occurrences."""
    opts = []
    rows = [r for r in onF["rows"] if (not only or r["bucket"] == only) and r["cells"].get("fold") and r["cells"]["fold"].get("a") and (r["cells"]["fold"]["a"]["n"] or 0) >= 20]
    st = onF.get("street") or 1

    def take(bk, cf, cc, n):
        cf, cc = _ef(cf), _ef(cc)
        f = BFRAC.get(bk, 0.66)
        B = f * P
        pot = P + B
        ec = ((real or {}).get("bet:" + bk) or 0.0) * P
        opts.append({"bk": bk, "B": B, "pot": pot, "n": n, "pcall": (cc["a"]["pct"] or 0) if cc and cc.get("a") else 0, "ec": ec,
                     "bluff": cf["va"]["gap"] * _shrink(cf, st) * (pot - ec) if cf and _ev(cf) else 0.0,
                     "value": cc["va"]["gap"] * _shrink(cc, st) * B if cc and _ev(cc) else 0.0})
    for r in rows:
        take(r["bucket"], r["cells"].get("fold"), r["cells"].get("call"), r["cells"]["fold"]["a"]["n"])
    if not opts and not strict:
        cs = _cols(onF)
        cf, cc = cs.get("fold"), cs.get("call")
        if cf and cf.get("a") and (cf["a"]["n"] or 0) >= 15:
            take(only or _main_facing(onF) or "M", cf, cc, cf["a"]["n"])
    return opts


def _real_chk(hn) -> float:
    """Ce que valent tes airs après ton check à ce nœud, en bb (mesuré sur le bot) ; 0 si inconnu."""
    r = (hn or {}).get("real") or {}
    return (r.get("check") or 0.0) * (hn.get("pot_a") or 0.0) if r.get("check") is not None else 0.0


def _real_term(on, s) -> float:
    """À son nœud juste après ton check : s'il bet plus que la GTO, tes airs foldent plus souvent et perdent ce qu'ils
    auraient réalisé ; s'il bet moins, ils le réalisent plus souvent. Écart vs GTO = −(son bet − GTO) × valeur de tes airs
    quand il check (≈ leur valeur après ton check ÷ son check GTO). Écart net ou tendance seulement, avec le garde-fou."""
    vx = s.get("vx") or 0.0
    cb = _ef(_cols(on).get("bet"))
    if not vx or not cb or not cb.get("a") or not cb.get("g") or not _ev(cb) or (cb["a"]["n"] or 0) < 15:
        return 0.0
    g, x, n = cb["g"]["pct"] or 0.0, cb["a"]["pct"] or 0.0, cb["a"]["n"]
    xs = g + (x - g) * n / (n + (11 if s["st"] == 1 else K_FAR))
    return -(xs - g) * vx / max(0.3, 1 - g)


def _exploit_lines(H, O, hero_ip, nd, bucket, kind) -> Optional[dict]:
    if nd["facing"] == "raise":
        return None
    if kind in ("aggr", "plan", "check") and nd["facing"] != "none":
        return None                              # comme app.js : un raise face à son bet n'a pas de lines ici
    if kind == "def" and nd["facing"] != "bet":
        return None
    hl = (nd["line"] or "").split("-")
    if len(hl) != nd["street"]:
        return None
    ol = [_opp_street(h, hero_ip, i == len(hl) - 1, nd["facing"]) for i, h in enumerate(hl)]

    def key(st, lines, facing):
        return "%d|%s|%s" % (st, "-".join(lines), facing)

    # reach = part du temps où tu arrives ici (comme dans app.js : une branche sous 1 % n'est pas suivie)
    def nxt(s, depth, reach=1.0):
        if s["st"] >= 3:
            return 0.0
        ns = dict(s, st=s["st"] + 1, hl=s["hl"] + [""], ol=s["ol"] + [""], toAct="O" if hero_ip else "H", facing="none")
        return walk(ns, depth + 1, reach)

    def bet_option(s, depth, only=None, strict=False, reach=1.0):
        onF = O.get(key(s["st"], s["ol"], "bet"))
        if not onF:
            return 0.0
        hn = H.get(key(s["st"], s["hl"], s["facing"]))
        P = hn["pot_a"] if hn and hn.get("pot_a") else (onF["pot_a"] / (1 + BFRAC.get(_main_facing(onF), 0.5)) if onF.get("pot_a") else None)
        if not P:
            return 0.0
        opts = _read_response(onF, P, only, strict, (hn or {}).get("real"))
        if not opts:
            return 0.0
        best_b = max(opts, key=lambda o: o["bluff"])
        use = best_b if best_b["bluff"] > 0 else next((o for o in opts if o["bk"] == (only or _main_bucket(hn, "bet"))), opts[0])
        hl2, ol2 = list(s["hl"]), list(s["ol"])
        hl2[s["st"] - 1] += "B"
        ol2[s["st"] - 1] += "C"
        after = nxt(dict(s, hl=hl2, ol=ol2, vx=0.0), depth, reach * use["pcall"]) if depth < 10 and use["pcall"] > 0.02 else 0.0
        return use["bluff"] + use["pcall"] * after

    def walk(s, depth, reach=1.0):
        if depth > 12 or reach < 0.01:
            return 0.0
        if s["toAct"] == "H":
            if s["facing"] == "none":
                hl2 = list(s["hl"])
                hl2[s["st"] - 1] += "X"
                c = dict(s, hl=hl2, vx=_real_chk(H.get(key(s["st"], s["hl"], s["facing"]))))
                dv_c = nxt(c, depth, reach) if hero_ip else walk(dict(c, toAct="O"), depth + 1, reach)
                return max(dv_c, bet_option(s, depth, reach=reach))
            hl2 = list(s["hl"])
            hl2[s["st"] - 1] += "C"
            return max(0.0, nxt(dict(s, hl=hl2), depth, reach))
        on = O.get(key(s["st"], s["ol"], s["facing"]))
        if not on:
            return 0.0
        pB, pX = _freq_of(on, "bet"), _freq_of(on, "check")
        tot = (pB + pX) or 1.0
        dv = _real_term(on, s)
        if pX > 0:
            ol2 = list(s["ol"])
            ol2[s["st"] - 1] += "X"
            x = dict(s, ol=ol2, vx=0.0)
            dv += (pX / tot) * (nxt(x, depth, reach * pX / tot) if not hero_ip else walk(dict(x, toAct="H"), depth + 1, reach * pX / tot))
        if pB > 0:
            ol2 = list(s["ol"])
            ol2[s["st"] - 1] += "B"
            dv += (pB / tot) * walk(dict(s, ol=ol2, toAct="H", facing="bet", vx=0.0), depth + 1, reach * pB / tot)
        return dv

    s0 = {"st": nd["street"], "hl": hl, "ol": ol, "toAct": "H", "facing": nd["facing"]}
    out = {"pot": nd.get("pot_a")}
    if kind == "def":
        hl2 = list(hl)
        hl2[nd["street"] - 1] += "C"
        out["dAir"] = max(0.0, nxt(dict(s0, hl=hl2), 0))
        bk = bucket or _main_facing(nd) or "M"
        f = BFRAC.get(bk, 0.5)
        out["B"] = nd["pot_a"] * f / (1 + f) if nd.get("pot_a") else None
        out["R"], out["facts"] = _line_facts(O, nd["street"], ol, bucket)   # le reste de la line après ton call
    else:
        def do_chk():
            hl2 = list(hl)
            hl2[nd["street"] - 1] += "X"
            c = dict(s0, hl=hl2, vx=_real_chk(nd))
            return nxt(c, 0) if hero_ip else walk(dict(c, toAct="O"), 1)
        if kind == "plan":
            # tes airs à ce nœud : ce que rapporte chaque sizing mesuré (line complète) et le check, en écart vs GTO
            onF0 = O.get(key(nd["street"], ol, "bet"))
            P0 = nd.get("pot_a")
            bets, vals, mg = {}, {}, {}
            mgn = nd.get("mg") or {}

            def put(bk, dv):
                # marge GTO du bet contre le check à ce sizing (Pio), en bb : ajoutée à l'écart de la line de bet
                mg[bk] = (mgn.get(bk) or 0.0) * P0
                bets[bk] = dv + mg[bk]
            if onF0 and P0:
                for o in _read_response(onF0, P0, None, strict=True, real=nd.get("real")):
                    put(o["bk"], bet_option(s0, 0, o["bk"], strict=True))
                    vals[o["bk"]] = o["value"]
                if not bets:                       # aucun sizing mesuré : sa réponse tous sizings, à ton sizing habituel
                    bk = _main_bucket(nd, "bet") or "M"
                    opts = _read_response(onF0, P0, bk, real=nd.get("real"))
                    if opts:
                        put(bk, bet_option(s0, 0, bk))
                        vals[bk] = opts[0]["value"]
            out.update(chk=do_chk(), bets=bets, vals=vals, mg=mg)
            return out
        bet = bet_option(s0, 0, bucket if kind == "aggr" else None)
        chk = do_chk()
        out["dEV"] = bet - chk if kind == "aggr" else chk - bet
    return out


K_FAR = 36              # occurrences qui pèsent autant que l'a priori GTO, au turn et à la river (méthode, garde-fous)


def _line_facts(O, st, ol, bucket):
    """Le reste de la line après ton call face à son bet (port de lineFacts, app.js) : son bet à la street suivante, sa
    river après check-check, sa river après son barrel payé, son fold face à ton raise. R = réalisation de tes calls les
    plus faibles : produit, sur le chemin check-check, de (1 − son bet) / (1 − bet GTO), là où son écart est net ou tendance.
    Garde-fou d'occurrences (méthode, règle du 13/11) : sa fréquence est d'abord rapprochée de la GTO,
    GTO + (mesure − GTO) × n ÷ (n + 36) au turn et à la river."""
    base = "-".join(ol)

    def fact(key, act, path):
        on = O.get(key)
        c = _ef(_cols(on).get(act)) if on else None
        if not c or not c.get("a") or c["a"].get("pct") is None or (c["a"].get("n") or 0) < 15:
            return None                           # moins de 15 occasions : pas encore mesuré
        return {"key": key, "act": act, "path": path, "x": c["a"]["pct"], "g": c["g"]["pct"] if c.get("g") else None,
                "n": c["a"].get("n") or 0, "d": _sigdir(c.get("va")) if _ev(c) else 0, "src": c.get("src") or "tous"}
    nxt = fact("%d|%s-|none" % (st + 1, base), "bet", "next") if st < 3 else None
    rx = fact("3|%s-X-|none" % base, "bet", "riverX") if st == 1 else None
    rb = fact("3|%s-B-|none" % base, "bet", "riverB") if st == 1 else None
    xr = None
    onr = O.get("%d|%s|raise" % (st, base))
    if onr:
        rr = None
        if bucket:
            rr = next((r for r in onr["rows"] if r["bucket"] == bucket and r["cells"].get("fold") and (r["cells"]["fold"].get("a") or {}).get("n", 0) >= 15), None)
        c = _ef(rr["cells"]["fold"] if rr else _cols(onr).get("fold"))
        if c and c.get("a") and c["a"].get("pct") is not None and (c["a"].get("n") or 0) >= 15:
            v = c.get("va")
            xr = {"key": "%d|%s|raise" % (st, base), "act": "fold", "path": "xr", "x": c["a"]["pct"], "g": c["g"]["pct"] if c.get("g") else None,
                  "n": c["a"].get("n") or 0, "d": _sigdir(v) if _ev(c) else 0, "src": c.get("src") or "tous", "bucket": bucket if rr else None,
                  "ev": v["gap"] * onr["pot_a"] if (_ev(c) and onr.get("pot_a")) else 0.0}
    R = 1.0
    for f in (nxt, rx):
        if f and f["d"] and f["g"] is not None:
            xs = f["g"] + (f["x"] - f["g"]) * f["n"] / (f["n"] + K_FAR)
            R *= (1 - xs) / (1 - min(0.9, f["g"]))
    return max(0.0, min(3.0, R)), {"next": nxt, "riverX": rx, "riverB": rb, "xr": xr}


def _def_target(X, nd, bucket, od, reason):
    cs = _cols(nd)
    r = _row(nd, bucket)
    fc = r["cells"].get("fold") if r else cs.get("fold")
    gF = fc["g"]["pct"] if fc and fc.get("g") else None
    hF = fc["a"]["pct"] if fc and fc.get("a") else None
    if not gF or hF is None or not X.get("B") or not X.get("pot"):
        return None
    B = X["B"]
    P = max(0.01, X["pot"] - B)
    bg = B / (P + 2 * B)
    dBC = 0.0
    if od and reason and reason.get("regs") is not None and reason.get("gto"):
        x, g = reason["regs"], reason["gto"]
        br = (bg * g + 0.5 * (x - g)) / x if x > g else max(0.0, bg * g - 0.5 * (g - x)) / max(x, 1e-6)
        dBC = br * (P + B) - (1 - br) * B
    dAir = X.get("dAir") or 0.0
    R = X.get("R")
    R = 1.0 if R is None else R
    mid = R * (B + dBC) - B          # ta main marginale : dBC à l'abattage, si elle y arrive (R, le reste de la line)
    a = -B + dAir
    b = (mid + B - dAir) / gF
    T = max(0.0, min(1.0, (-a / b) if b > 0 else (1.0 if a < 0 else 0.0)))
    return {"gF": gF, "hF": hF, "T": T, "dBC": dBC, "dAir": dAir, "R": R, "dReal": mid - dBC, "B": B, "pot": X["pot"]}


def _node_plan(H, O, hero_ip, nd) -> Optional[dict]:
    """Plan unique d'un nœud bet / check (facing none) : les lines sont liées entre elles, le check est le complément du
    bet. Tes airs vont là où ils rapportent le plus vs GTO (chaque sizing mesuré, ou le check et la suite) ; chaque sizing
    où tu dévies est jugé : justifié (ok), à corriger (bad : rien ne le justifie, ou dans le mauvais sens), à faire (lead).
    Même logique que nodePlan() dans app.js."""
    X = _exploit_lines(H, O, hero_ip, nd, None, "plan")
    if not X:
        return None
    pot = nd.get("pot_a") or 0.0
    thr = max(0.1, 0.02 * pot)
    # un sizing que la GTO ne joue jamais à ce nœud n'a pas de référence : il ne justifie rien
    never = {r["bucket"] for r in nd["rows"] if (r["cells"].get("bet") or {}).get("g") and r["cells"]["bet"]["g"].get("pct") is not None
             and r["cells"]["bet"]["g"]["pct"] < 0.02}
    vx = X["chk"]
    bets = {b: v for b, v in X["bets"].items() if b not in never}
    vals = {b: v for b, v in X["vals"].items() if b not in never}
    best = max(bets, key=bets.get) if bets else None
    air = 0
    if best is not None and bets[best] - vx >= thr:
        air = 1
    elif bets and vx - max(bets.values()) >= thr:
        air = -1
    rec_b: Dict[str, int] = {}
    for b in set(bets) | set(vals):
        r = 0
        if b in bets and bets[b] - vx >= thr:
            r = 1
        elif b in bets and vx - bets[b] >= thr:
            r = -1
        # v0.4.39 (point 2) : les sizings se comparent aussi entre eux. Un sizing dont la line rapporte nettement moins
        # que le meilleur (≥ le seuil) perd ses bets au profit du meilleur, même s'il fait mieux que le check (Pio, SRP
        # BTN* vs BB : il fold trop face au 2/3, le 1/3 passe de 35 % à 0 % et le 3/4 de 12 % à 81 %)
        if MECH.get("shift") and b in bets and best is not None and b != best and bets[best] - bets[b] >= thr:
            r = -1
        if vals.get(b, 0.0) >= thr:
            r = 1
        rec_b[b] = r
    st: Dict[str, dict] = {}
    for r in nd["rows"]:
        cell = r["cells"].get("bet")
        if not cell:
            continue
        v = cell.get("va") or {}
        d = _sigdir(v)
        rb = rec_b.get(r["bucket"], 0)
        s = ("ok" if rb == d else "bad") if d else ("lead" if rb else "eq")
        st[r["bucket"]] = {"d": d, "dev": (v.get("gap") or 0.0) if d else 0.0, "rec": rb, "s": s, "never": r["bucket"] in never}
    J = sum(abs(x["dev"]) for x in st.values() if x["s"] == "ok")
    U = sum(abs(x["dev"]) for x in st.values() if x["s"] == "bad")
    bc = _cols(nd).get("bet")
    dtot = _sigdir(bc.get("va")) if bc else 0
    if not st:                                   # pas de sizing renseigné : le bet tous sizings contre le check
        rec = air
        cls = ("ok" if rec == dtot else "bad") if (rec and dtot) else ("lead" if rec else ("bad" if dtot else "eq"))
    elif dtot:
        if U > J:
            net = sum(x["dev"] for x in st.values() if x["s"] == "bad")
            # la correction nette est petite devant les écarts : le problème est le sizing, pas la fréquence
            rec, cls = ((-1 if net > 0 else 1) if abs(net) >= U / 2 else 0), "bad"
            # v0.4.39 : sans raison mesurée chez lui (aucun sizing où il justifie l'autre sens), « reviens vers la GTO »
            # n'est pas un exploit : pas de sens conseillé, l'écart est seulement à surveiller
            if MECH.get("why", True) and not any(x["rec"] for x in st.values() if x["s"] == "bad") and not air:
                rec = 0
            # point 2 : un sizing à jouer plus et un autre à jouer moins, c'est un déplacement de sizing ; sans ampleur
            # chiffrée, le sens de ta fréquence totale n'est pas connu (Pio, SRP BTN* vs BB : c-bet 80 % → 81 %, mais
            # 1/3 59 % → 0 % et 3/4 7 % → 81 %) : pas de sens pour le total, les lignes par sizing le disent
            if MECH.get("shift") and any(x["rec"] == 1 for x in st.values() if not x["never"]) and any(x["rec"] == -1 for x in st.values() if not x["never"]):
                rec = 0
        else:
            rec, cls = dtot, "ok"
    elif U >= 0.05:
        rec, cls = 0, "bad"                      # fréquence globale juste, mais le mauvais sizing
    elif air:
        rec, cls = air, "lead"
    else:
        rec, cls = 0, "eq"
    att, ainfo = _attack_after_check(O, hero_ip, nd) if MECH["m2"] else (0.0, None)
    if att >= ATT_MIN:
        # m2 : il attaque ton check plus que la GTO (probe, stab, delay c-bet, c-bet) : check plus. Constat Pio, 4 cas sur
        # 4, dont 2 sous les trois hypothèses de composition (P3B BTN vs BB, P3B SB vs BB) ; les 2 cas SRP ne reposent que sur
        # l'hypothèse « en proportion ». Ne pas en conclure que ses attaques en plus sont des bluffs (MECH « freq »).
        rec_b = {b: -1 for b in rec_b} or rec_b
        for b, x in st.items():
            x["rec"] = -1
            x["s"] = ("ok" if x["d"] == -1 else "bad") if x["d"] else "lead"
        rec = -1
        cls = ("ok" if dtot == -1 else "bad") if dtot else "lead"
        J = sum(abs(x["dev"]) for x in st.values() if x["s"] == "ok")
        U = sum(abs(x["dev"]) for x in st.values() if x["s"] == "bad")
    return {"thr": thr, "vx": vx, "bets": bets, "vals": vals, "mg": X.get("mg") or {}, "best": best, "air": air, "rec_b": rec_b, "st": st,
            "J": J, "U": U, "dtot": dtot, "rec": rec, "cls": cls, "att": ainfo, "sizing_only": bool(st) and bool(dtot) and cls == "bad" and rec == 0}


MAG_SEGS = ("air", "weak_draw")      # tes bluffs : la line de _node_plan est chiffrée pour un air
MAG_DZ = 0.05                         # zone morte (comme le banc d'essai) : à 5 pts de la cible, tu y es


def _magnitude(P: dict, nd: dict) -> Optional[dict]:
    """Jusqu'où aller (v0.4.40) : la cible de tes airs pour l'action que conseille le plan (bet au meilleur sizing, ou
    check), là où le regret GTO de la main suivante égale ce que son écart rapporte par main (gain, fraction du pot).
    rec : +P["rec"] (continue), 0 (tu y es), −P["rec"] (trop loin : reviens un peu). None sans coût lisible."""
    from . import gtocost as GC
    c = (nd.get("cost") or {}).get(None)
    pot = nd.get("pot_a") or 0.0
    if not c or not c.get("segs") or not P or not P.get("rec") or not pot or not P.get("bets"):
        return None
    acts = list(c.get("acts") or {})
    if P["rec"] > 0:
        if not P.get("best"):
            return None
        a = GC.map_action("bet:" + P["best"], acts)
        gain = (P["bets"][P["best"]] - P["vx"]) / pot
    else:
        a = "check" if "check" in acts else None
        gain = (P["vx"] - max(P["bets"].values())) / pot
    if not a or gain <= 0:
        return None
    num = den = 0.0
    segs = {}
    for sg in MAG_SEGS:
        x = c["segs"].get(sg)
        if not x or a not in x.get("acts", {}) or not (x.get("h") or {}).get(a):
            continue
        u, g = x["acts"][a]["toi"], x["acts"][a]["gto"]
        t = min(1.0, g + GC.room(x["h"][a], gain))
        num += x["part"] * (t - u)
        den += x["part"]
        segs[sg] = {"toi": u, "gto": g, "cible": round(t, 4), "n": x["n"]}
    if den <= 0:
        return None
    d = num / den
    rec = P["rec"] if d > MAG_DZ else (-P["rec"] if d < -MAG_DZ else 0)
    return {"rec": rec, "action": a, "gain": round(gain, 4), "d": round(d, 4), "segs": segs}


def _attack_after_check(O, hero_ip, nd):
    """Son bet juste après ton check (même street si tu es OOP, street suivante si tu es IP), rapproché de la GTO selon
    ses occurrences : (écart, détail) ; 0 sans preuve (EV)."""
    hl = (nd["line"] or "").split("-")
    st = nd["street"]
    if len(hl) != st:
        return 0.0, None
    ol = [_opp_street(h, hero_ip, i == len(hl) - 1, nd["facing"]) for i, h in enumerate(hl)]
    if hero_ip:
        nk = "%d|%s|none" % (st + 1, "-".join(ol + [""])) if st < 3 else None
    else:
        nk = "%d|%s|none" % (st, "-".join(ol))
    on = O.get(nk) if nk else None
    if not on:
        return 0.0, None
    c = _ef(_cols(on).get("bet"))
    if not c or not c.get("g") or not _ev(c):
        return 0.0, None
    g, x = c["g"]["pct"] or 0.0, c["a"]["pct"] or 0.0
    xs = g + (x - g) * _shrink(c, on.get("street") or st)
    return xs - g, {"key": nk, "x": x, "g": g, "n": c["a"]["n"], "xs": xs}


def judge(H, O, hero_ip, nd, action, bucket) -> dict:
    """Verdict d'une de tes stats : ok = ta déviation va dans le sens que justifient les regs, bad = leak.
    Nœud bet / check : un seul plan pour le nœud (_node_plan), le check en est le complément."""
    cs = _cols(nd)
    col = cs.get(action)
    if not col:
        return {"cls": None, "rec": 0}
    if nd["facing"] == "none" and action in ("bet", "check"):
        P = _node_plan(H, O, hero_ip, nd)
        if P:
            # v0.4.40 : l'ampleur au coût de ton écart. Le plan donne le sens, la courbe des regrets dit si tu es déjà
            # assez loin (tiens) ou trop loin (reviens un peu) pour tes airs
            mg = _magnitude(P, nd) if MECH.get("cost") else None
            rec_n, cls_n = P["rec"], P["cls"]
            # v0.4.41 : « tu y es, tiens » (tes airs ont déjà atteint la cible, dans le sens du plan) reste un bon écart
            # à tester : le sens du plan est gardé, ce n'est pas un silence (avant : rec 0, donc « pas d'ordre »)
            hold = bool(mg) and mg["rec"] == 0 and P["rec"] != 0 and P["dtot"] == P["rec"]
            if hold:
                cls_n = "ok"
            elif mg and mg["rec"] != P["rec"]:
                rec_n = mg["rec"]
                hd = P["dtot"]
                cls_n = "ok" if rec_n == 0 and hd == P["rec"] else ("bad" if (rec_n and hd == -rec_n) else cls_n)
            extra = {"mag": mg} if mg else {}
            if action == "check":
                return dict({"cls": cls_n, "rec": -rec_n}, **extra)
            if bucket:
                x = P["st"].get(bucket)
                r_b = x["rec"] if x else 0
                if mg and not hold and x and r_b == P["rec"] and P["rec"] > 0 and bucket == P.get("best"):     # le sizing du plan
                    r_b = mg["rec"]
                return dict({"cls": (x["s"] if x else "eq") if r_b == (x["rec"] if x else 0) else cls_n, "rec": r_b}, **extra)
            return dict({"cls": cls_n, "rec": rec_n, "sizing_only": P["sizing_only"]}, **extra)
    r = _row(nd, bucket)
    cell = (r["cells"].get(action) or {}) if r else col
    kind = "check" if action == "check" else ("def" if action in ("call", "fold") else "aggr")
    hd = _sigdir(cell.get("va"))
    st, hl = nd["street"], (nd["line"] or "").split("-")
    ol = [_opp_street(h, hero_ip, i == len(hl) - 1, nd["facing"]) for i, h in enumerate(hl)]
    od, reason = 0, None
    if kind == "def":
        fcol = cs.get("fold")
        fcell = (r["cells"].get("fold") if r else fcol) if fcol else None
        hd = _sigdir(fcell.get("va") if fcell else None)
        cur = ol[-1] if ol else ""
        if cur and cur[-1] in "BR":
            prv_act = "bet" if cur[-1] == "B" else "raise"
            pol = ol[:-1] + [cur[:-1]]
            prv = O.get("%d|%s|%s" % (st, "-".join(pol), "none" if cur[-1] == "B" else ("bet" if "B" not in cur[:-1] and "R" not in cur[:-1] else "raise")))
            if prv:
                pc = _cols(prv).get(prv_act)
                pr = (_row(prv, bucket) or {"cells": {}})["cells"].get(prv_act) if (r and pc) else None
                # m1 : sa range de bet se lit sur sa fréquence totale. Il bet plus : il ajoute des mains de sa range de check,
                # plus faibles. Il bet moins, ou il déplace ses bets d'un sizing à l'autre : rien de mesurable sur sa force.
                src = _ef(pc if MECH["m1"] else (pr or pc))
                if src:
                    od = _sigdir(src.get("va")) if _ev(src) else 0
                    if MECH["m1"] and od < 0:
                        od = 0
                    if not MECH.get("freq"):
                        od = 0          # sa fréquence de bet ne dit pas avec quelles mains (MECH « freq »)
                    reason = {"regs": src["a"]["pct"] if src.get("a") else None, "gto": src["g"]["pct"] if src.get("g") else None}
    else:
        if action in ("bet", "raise"):
            nk = "%d|%s|%s" % (st, "-".join(ol), "bet" if action == "bet" else "raise")
        elif hero_ip:
            nk = "%d|%s|none" % (st + 1, "-".join(ol + [""])) if st < 3 else None
        else:
            nk = "%d|%s|none" % (st, "-".join(ol))
        nx = O.get(nk) if nk else None
        if nx:
            want = "bet" if kind == "check" else "fold"
            oc = _cols(nx).get(want)
            orow = (_row(nx, bucket) or {"cells": {}})["cells"].get(want) if (r and nx["facing"] != "none") else None
            src = _ef(orow or oc)
            if src:
                od = _sigdir(src.get("va")) if _ev(src) else 0
                reason = {"regs": src["a"]["pct"] if src.get("a") else None, "gto": src["g"]["pct"] if src.get("g") else None}
    X = _exploit_lines(H, O, hero_ip, nd, bucket, kind)
    thr = max(0.1, 0.02 * X["pot"]) if X and X.get("pot") else 0.1
    rec_imm = -od if kind == "def" else od
    rec_line = (1 if X["dEV"] > 0 else -1) if (kind != "def" and X and X.get("dEV") is not None and abs(X["dEV"]) >= thr) else 0
    if kind == "def":
        dT = _def_target(X, nd, bucket, od, reason) if X else None
        if dT:
            rec = -1 if dT["T"] < dT["gF"] - 0.02 else (1 if dT["T"] > dT["gF"] + 0.02 else 0)
        else:
            rec = rec_imm
    elif kind == "check":
        rec = rec_imm or rec_line
    else:
        rec = rec_line or rec_imm
    if rec and hd == rec:
        cls = "ok"
    elif rec and hd == -rec:
        cls = "bad"
    elif rec:
        cls = "lead"
    elif hd:
        cls = "bad"
    else:
        cls = "eq"
    return {"cls": cls, "rec": rec}


# ---------------------------------------------------------------------------- son écart lu sur toute la line
# Port de cellFact / respFact / betFact / heroTarget / oppRead (app.js). Méthode, étape 4 (arbre vers l'avant) : un de ses
# écarts ne se lit pas sur une seule street. On retrouve ta décision liée, puis on mesure le reste de la line :
#  · def   : son bet → ta cible de fold avec la réalisation (R) ; ses barrels, sa river, son fold face à ton raise ;
#  · bet   : sa réponse à ton bet → ce que rapporte la line complète avec un air à ce sizing contre le check (_node_plan),
#            puis s'il call : son fold face à ton barrel, son bet si tu check ; après son raise payé : son bet ;
#  · raise : sa réponse à ton raise → son bet juste avant (sa range), puis s'il call : son fold face à ton barrel ;
#  · check : son check → sa réponse à ton bet derrière lui.
# Les chiffres seulement : le texte est écrit par readText (app.js), le même pour les cartes d'un matchup et le leak finding.
def _cell_fact(c0, key, **extra):
    c = _ef(c0)
    if not c or not c.get("a") or c["a"].get("pct") is None:
        return None
    v = c.get("va") or {}
    out = {"key": key, "x": c["a"]["pct"], "g": c["g"]["pct"] if c.get("g") else None, "n": c["a"].get("n") or 0,
           "d": _sigdir(c.get("va")), "gap": v.get("gap"), "src": c.get("src") or "tous"}
    out.update(extra)
    return out


def _resp_fact(on, act, bucket=None, prefer=0):
    """Sa réponse face à un bet, lue par sizing (méthode, étape 6) : au sizing demandé, sinon le sizing net ou tendance le
    plus marqué (prefer : dans ce sens d'abord), sinon le plus fréquent ; l'Overall seulement sans sizing renseigné."""
    if not on:
        return None
    key = _key(on["street"], on["line"], on["facing"])
    if bucket:
        r = _row(on, bucket)
        f = _cell_fact(r["cells"].get(act), key, bk=bucket) if r else None
        if f and f["n"] >= 15:
            return f
    cands = [f for f in (_cell_fact(r["cells"].get(act), key, bk=r["bucket"]) for r in on["rows"]) if f and f["n"] >= 20]

    def rank(f):
        return (-abs(f["gap"] or 0.0), -f["n"], f["bk"])
    sig = [f for f in cands if f["d"]]
    pref = [f for f in sig if f["d"] == prefer] if prefer else []
    if pref:
        return sorted(pref, key=rank)[0]
    if sig:
        return sorted(sig, key=rank)[0]
    if cands:
        return sorted(cands, key=lambda f: (-f["n"], f["bk"]))[0]
    f = _cell_fact(_cols(on).get(act), key, bk=None)
    return f if (f and f["n"] >= 15) else None


def _bet_fact(on):
    if not on:
        return None
    f = _cell_fact(_cols(on).get("bet"), _key(on["street"], on["line"], on["facing"]), bk=None)
    return f if (f and f["n"] >= 15) else None


def _hero_target(st: int, line: str, facing: str, act: str, his_ip: bool) -> Optional[dict]:
    """Ta décision liée à son écart, retrouvée par les lignes : son bet → ta réponse à son bet ; sa réponse à ton bet →
    ton bet ; sa réponse à ton raise → ton raise ; son check → ton bet derrière lui."""
    segs = (line or "").split("-")
    if len(segs) != st:
        return None
    hl = [_opp_street(sg, his_ip, i == len(segs) - 1, facing) for i, sg in enumerate(segs)]
    last = hl[st - 1] if hl else ""
    if facing == "none":
        if act in ("bet", "raise"):
            return {"t": "def", "hk": "%d|%s|bet" % (st, "-".join(hl)), "ha": "fold"}
        if act != "check":
            return None
        if not his_ip:
            return {"t": "check", "hk": "%d|%s|none" % (st, "-".join(hl)), "ha": "bet"}
        return {"t": "check", "hk": "%d|%s-|none" % (st + 1, "-".join(hl)), "ha": "bet"} if st < 3 else None
    cut = "-".join(hl[:-1] + [last[:-1]])
    if facing == "bet" and last.endswith("B"):
        return {"t": "bet", "hk": "%d|%s|none" % (st, cut), "ha": "bet"}
    if facing == "raise" and last.endswith("R"):
        return {"t": "raise", "hk": "%d|%s|%s" % (st, cut, "raise" if ("B" in last[:-1] or "R" in last[:-1]) else "bet"), "ha": "raise"}
    return None


def _opp_read(H: dict, O: dict, his_ip: bool, x: dict, plans: Optional[dict] = None) -> Optional[dict]:
    """La lecture complète d'un de ses écarts (x : street, line, facing, node, action, bucket, gap, row_kind)."""
    st, line, facing, act, b = x["street"], x.get("line") or "", x["facing"], x["action"], x.get("bucket") or None
    nkey = x.get("node") or _key(st, line, facing)
    nd = O.get(nkey)
    tg = _hero_target(st, line, facing, act, his_ip)
    if not nd or not tg:
        return None
    hn = H.get(tg["hk"])
    segs = line.split("-")

    def with_last(c):
        return segs[:-1] + [segs[-1] + c]

    def next_keys(ol):
        base = "-".join(ol)
        return "%d|%s-|none" % (st + 1, base), "%d|%s%s" % (st + 1, base, "-|bet" if his_ip else "-X|bet")

    def own(a, bucket):
        r = _row(nd, bucket) if bucket else None
        return _cell_fact(r["cells"].get(a) if r else _cols(nd).get(a), nkey, bk=bucket if r else None)

    rd = {"t": tg["t"], "hk": tg["hk"], "ha": tg["ha"], "hb": None, "st": st, "act": act, "up": (x.get("gap") or 0) > 0}
    if tg["t"] == "def":
        bet = own(act, b)
        row = _row(hn, b) if (hn and b) else None
        if row and not ((row["cells"].get("fold") or {}).get("a") or {}).get("n"):
            row = None                            # tu n'as pas encore affronté ce sizing : pas de cible chiffrée
        usable = bool(hn) and (not b or bool(row)) and bool(bet)
        rd["hb"] = b if row else None
        rd["bet"] = bet
        d = X = None
        if usable:
            X = _exploit_lines(H, O, not his_ip, hn, b if row else None, "def")
            d = _def_target(X, hn, b if row else None, bet["d"] if MECH.get("freq") else 0, {"regs": bet["x"], "gto": bet["g"]}) if X else None
        if d:
            rd.update(facts=X["facts"], R=d["R"], gF=d["gF"], hF=d["hF"], T=d["T"], dReal=d["dReal"], dBC=d["dBC"], dAir=d["dAir"],
                      B=d["B"], pot=d["pot"], rec=-1 if d["T"] < d["gF"] - 0.02 else (1 if d["T"] > d["gF"] + 0.02 else 0))
        else:
            if X and X.get("facts"):
                rd["facts"], rd["R"] = X["facts"], X["R"]
            else:
                rd["R"], rd["facts"] = _line_facts(O, st, with_last("B"), b)
            rd.update(T=None, gF=None, hF=None, dAir=0, rec=(-bet["d"] if (bet and MECH.get("freq")) else 0))
        return rd
    rd["hb"] = b
    rd["resp"] = {"fold": own("fold", b), "call": own("call", b), "raise": own("raise", b)}
    if tg["t"] == "bet":
        P = None
        if hn:
            if plans is not None and tg["hk"] in plans:
                P = plans[tg["hk"]]
            else:
                try:
                    P = _node_plan(H, O, not his_ip, hn)
                except Exception:   # noqa: BLE001 — un plan manquant ne doit pas casser la liste
                    P = None
                if plans is not None:
                    plans[tg["hk"]] = P
        # le plan ne vaut pour cet écart que s'il lit la même case : le sizing mesuré (≥ 20 occ., comme _read_response),
        # ou sa réponse tous sizings quand aucun sizing n'est renseigné à son nœud
        ks = list(P["bets"]) if P else []
        row_b = _row(nd, b) if b else None
        row_n = (((row_b or {}).get("cells") or {}).get("fold") or {}).get("a", {}).get("n") or 0
        pb = (b if (b and b in P["bets"] and row_n >= 20) else (ks[0] if (not b and not nd["rows"] and len(ks) == 1) else None)) if P else None
        rd["plan"] = None
        if pb:
            f = rd["resp"]["fold"]
            pot = (hn.get("pot_a") or 0.0) * (1 + BFRAC.get(pb, 0.66))
            imm = f["gap"] * pot if (f and f["d"]) else 0.0
            mgb = (P.get("mg") or {}).get(pb) or 0.0
            rd["plan"] = {"bk": pb, "dv": P["bets"][pb], "vx": P["vx"], "thr": P["thr"], "imm": imm, "mg": mgb, "rest": P["bets"][pb] - imm - mgb,
                          "val": P["vals"].get(pb) or 0.0, "best": P["best"], "bestDv": P["bets"][P["best"]] if P["best"] else None, "air": P["air"]}
        if st < 3:
            first, bar = next_keys(with_last("C"))
            rfirst, _rbar = next_keys(with_last("R"))
            # au flop, s'il call : la river après check-check au turn (ton bluff retardé), et après ton second barrel payé
            base_c = "-".join(with_last("C"))
            kriv = "3|%s%s" % (base_c, "-X-|bet" if his_ip else "-X-X|bet") if st == 1 else None
            ktri = "3|%s%s" % (base_c, "-C-|bet" if his_ip else "-XC-X|bet") if st == 1 else None
            # si tu checkes ici au lieu de bet : son fold face à ton bet à la street suivante (il a check lui aussi)
            kchk = "%d|%s" % (st + 1, ("-".join(with_last("X")) + "-|bet") if his_ip else ("-".join(segs) + "-X|bet"))
            rd["facts"] = {"barF": _resp_fact(O.get(bar), "fold", None, 1), "after": _bet_fact(O.get(first)),
                           "triF": _resp_fact(O.get(ktri), "fold", None, 1) if ktri else None,
                           "rivF": _resp_fact(O.get(kriv), "fold", None, 1) if kriv else None,
                           "chkF": _resp_fact(O.get(kchk), "fold", None, 1), "xrNext": _bet_fact(O.get(rfirst))}
        else:
            rd["facts"] = {"barF": None, "after": None, "triF": None, "rivF": None, "chkF": None, "xrNext": None}
        return rd
    if tg["t"] == "raise":
        f = rd["resp"]["fold"]
        rd["ev"] = f["gap"] * nd["pot_a"] if (f and f["d"] and nd.get("pot_a")) else 0.0
        last_seg = segs[-1]
        pk = "%d|%s|none" % (st, "-".join(segs[:-1] + [last_seg[:-1]])) if (nd.get("row_kind") == "own" and last_seg.endswith("B")) else None
        pn = O.get(pk) if pk else None
        pr = _row(pn, b) if (pn and b) else None
        rd["bet"] = _cell_fact(pr["cells"].get("bet") if pr else _cols(pn).get("bet"), pk, bk=b if pr else None) if pn else None
        if st < 3:
            first, bar = next_keys(with_last("C"))
            rd["facts"] = {"barF": _resp_fact(O.get(bar), "fold", None, 1), "after": _bet_fact(O.get(first))}
        else:
            rd["facts"] = {"barF": None, "after": None}
        return rd
    olx = "-".join(with_last("X"))
    kb = ("%d|%s-|bet" % (st + 1, olx) if st < 3 else None) if his_ip else "%d|%s|bet" % (st, olx)
    on = O.get(kb) if kb else None
    rd["hb"] = None
    rd["facts"] = {"foldB": _resp_fact(on, "fold", None, 1), "raiseB": _resp_fact(on, "raise", None, 0)}
    return rd


# ---------------------------------------------------------------------------- vue par joueur
def matchup_players(db, base: dict, mid: str, pop: str = "reg", limit: int = 40) -> dict:
    """Le menu « Adversaire » d'un matchup : tes groupes, tes joueurs sauvegardés (★), puis les regs assis en face de toi,
    par nombre de mains dans ce siège. Les pseudos d'une même personne (Aliases) ne font qu'une entrée."""
    m = find(mid)
    if not m:
        return {"error": "matchup inconnu"}
    mirror = seat(m["pot"], m["opp"], m["pos"], flip(m["role"]))

    def counts(who, by_player=True, lim=None):
        f = dict(base, who=who, **mirror)
        where, params = S.build_where(f, "decisions")
        sql = ("SELECT %sCOUNT(DISTINCT hand_id) AS n, COUNT(DISTINCT CASE WHEN hero_in_hand=1 THEN hand_id END) AS vs FROM decisions "
               "WHERE %s AND street=1 AND action<>''%s" % ("player, site, " if by_player else "", where, " GROUP BY player, site ORDER BY n DESC" if by_player else ""))
        if lim:
            sql += " LIMIT %d" % int(lim)
        return db.conn.execute(sql, params).fetchall()

    alias = {(r["site"], r["player"]): r["person_id"] for r in db.conn.execute("SELECT site, player, person_id FROM person_alias").fetchall()}
    pers = {r["id"]: dict(r) for r in db.conn.execute("SELECT id, name, saved FROM persons").fetchall()}
    npseudo: Dict[int, int] = {}
    for pid in alias.values():
        npseudo[pid] = npseudo.get(pid, 0) + 1
    tot = {(r["site"], r["player"]): r["hands"] for r in db.conn.execute("SELECT site, player, hands FROM player_cat").fetchall()}
    entries: Dict[str, dict] = {}

    def add(r, saved_list=False):
        k = (r["site"], r["player"])
        pid = alias.get(k)
        if pid and pid in pers:
            key = "person:%d" % pid
            lbl = pers[pid]["name"] + ((" (%d pseudos)" % npseudo[pid]) if npseudo.get(pid, 1) > 1 else "")
            saved = bool(pers[pid]["saved"])
        else:
            if is_anonymous(r["player"]):
                return
            key, lbl, saved = r["player"], r["player"], False
        e = entries.setdefault(key, {"key": key, "player": key, "label": lbl, "hands": 0, "vs_hero": 0, "total": 0, "saved": saved})
        e["hands"] += r["n"]
        e["vs_hero"] += r["vs"] or 0
        e["total"] += tot.get(k, 0)

    for r in counts(pop, lim=int(limit) + 60):
        add(r)
    for r in counts("saved"):             # tes joueurs sauvegardés, même s'ils ne sont pas dans les regs
        add(r)
    rows = sorted(entries.values(), key=lambda x: -x["hands"])
    saved = [x for x in rows if x["saved"]]
    others = [x for x in rows if not x["saved"]][:int(limit)]
    groups = []
    for g in db.conn.execute("SELECT id, name FROM pgroups ORDER BY name COLLATE NOCASE").fetchall():
        r = counts("group:%d" % g["id"], by_player=False)[0]
        groups.append({"key": "group:%d" % g["id"], "label": g["name"], "hands": r["n"], "vs_hero": r["vs"] or 0})
    return {"players": saved + others, "groups": groups}


def is_anonymous(name: str) -> bool:
    """Sièges anonymes (tables Incognito de Winamax…) : un même nom couvre plusieurs joueurs."""
    from .players import is_anonymous as _anon
    return _anon(name)


def player_who(player: Optional[str], pop: str) -> str:
    """Filtre de population d'un choix « Adversaire » : une personne (alias), un de tes groupes, un pseudo, sinon pop."""
    if not player:
        return pop
    if player.startswith(("person:", "group:", "players:")) or player in ("saved", "fish", "reg"):
        return player
    return "players:" + player


# ---------------------------------------------------------------------------- mains à revoir (jour, session)
def decision_role(r) -> Optional[str]:
    """Rôle préflop d'une décision postflop : pfr, pfc (caller de l'open, ou opener qui call le 3-bet), sinon None."""
    if r["is_pfa"]:
        return "pfr"
    if r["pfa_in_hand"] and not (r["pot_type"] == "3BP" and not r["is_opener"]):
        return "pfc"
    return None


def decision_bucket(r) -> Optional[str]:
    """Sizing qui range la décision : le sien (bet / check), celui de ton bet raisé, ou celui du bet que tu affrontes."""
    if r["facing"] == "none":
        return r["size_bucket"]
    if r["facing"] == "raise" and S.own_bet_before(r["line"]):
        return r["own_size_bucket"]
    return r["facing_bucket"]


def leak_index(g: dict, review: bool = True) -> Dict[tuple, list]:
    """Tes leaks par siège et nœud : {(pot, ta position, la sienne, rôle, nœud): [leaks]}. Une paire de positions couverte
    par un matchup groupé est lue dans le groupe (plus de mains, verdict plus sûr). review : sans les « pas assez de ce
    sizing » (presque toutes tes mains du nœud, trop large pour une revue de mains)."""
    grouped = set()
    for tab in TABS:
        for gi, grp in enumerate(tab["groups"]):
            for pos, opp in grp["matchups"]:
                if "+" in pos or "+" in opp:
                    for p, o in components({"pos": pos, "opp": opp}):
                        grouped.add((tab["id"], gi, p, o))
    by_seat: Dict[tuple, list] = {}
    for sp in g.get("leak_specs") or []:
        if review and sp["gap"] < 0 and sp["bucket"] and sp["facing"] == "none":
            continue
        for p, o in sp["comps"]:
            if not sp["group"] and (sp["tab"], sp["gi"], p, o) in grouped:
                continue
            by_seat.setdefault((sp["pot"], p, o, sp["role"], sp["node"]), []).append(sp)
    return by_seat


def leak_hit(sp: dict, action: str, bk: Optional[str], facing: str) -> bool:
    """La décision va dans le sens du leak : tu fais trop une action → tu l'as faite ; pas assez → tu as fait autre chose."""
    if sp["gap"] > 0:
        return action == sp["action"] and (not sp["bucket"] or bk == sp["bucket"])
    return action != sp["action"] and (facing == "none" or not sp["bucket"] or bk == sp["bucket"])


HERO_ROWS_SQL = ("SELECT hand_id, ts, player, seq, pot_type, position, opp_pos, is_pfa, is_opener, pfa_in_hand, street, line, facing, action, "
                 "size_bucket, facing_bucket, own_size_bucket, pot_before_bb FROM decisions WHERE %s AND street>0 AND action<>'' "
                 "AND pot_type IN ('SRP','3BP')")


def leak_hands(db, base: dict, t0: str, t1: str, g: dict, limit: int = 40) -> dict:
    """Tes mains jouées entre t0 et t1 (inclus) dans un spot où tu as un leak, dans le sens du leak ; plus gros pots d'abord."""
    by_seat = leak_index(g)
    w2, p2 = S.build_where(dict(base, who="hero", n_flop=2, no_limp="yes"), "decisions")
    rows = db.conn.execute((HERO_ROWS_SQL % w2) + " AND ts>=? AND ts<=?", list(p2) + [t0, t1]).fetchall()
    hits: Dict[str, dict] = {}
    for r in rows:
        role = decision_role(r)
        if not role:
            continue
        node = _key(r["street"], r["line"], r["facing"])
        cand = by_seat.get((r["pot_type"], r["position"], r["opp_pos"], role, node))
        if not cand:
            continue
        bk = decision_bucket(r)
        for sp in cand:
            if not leak_hit(sp, r["action"], bk, r["facing"]):
                continue
            h = hits.setdefault(r["hand_id"], {"hand_id": r["hand_id"], "player": r["player"], "pot": 0.0, "leaks": {}, "seq": r["seq"]})
            h["pot"] = max(h["pot"], r["pot_before_bb"] or 0.0)
            h["seq"] = min(h["seq"], r["seq"])
            k = (sp["tab"], sp["node"], sp["action"], sp["bucket"])
            if k not in h["leaks"] or (sp["group"] and not h["leaks"][k]["group"]):
                h["leaks"][k] = sp
    ranked = sorted(hits.values(), key=lambda x: -x["pot"])
    out = []
    for h in ranked[:limit]:
        hs = hand_summary(db, h["hand_id"], h["player"])
        if not hs:
            continue
        # un tag par nœud (le plus lourd), trois au plus
        per_node: Dict[str, dict] = {}
        for sp in h["leaks"].values():
            if sp["node"] not in per_node or sp["bb100"] > per_node[sp["node"]]["bb100"]:
                per_node[sp["node"]] = sp
        keep = sorted(per_node.values(), key=lambda x: -x["bb100"])[:3]
        hs["leaks"] = [{x: sp[x] for x in ("tab", "mid", "label", "pot_type", "role", "ip", "street", "line", "facing", "node", "action", "bucket",
                                           "letter", "pct", "gto", "gap", "verdict", "bb100", "cls", "rec")} for sp in keep]
        hs["seq"] = h["seq"]
        out.append(hs)
    return {"total": len(ranked), "hands": out}

