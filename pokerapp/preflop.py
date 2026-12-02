"""Préflop : les ranges derrière chaque stat (clic sur une case) et la GTO du bot (v0.4.22).

La base du bot n'a pas de « sim préflop » : le bot ne joue que des lignes imposées (BTN open, la BB call ; la SB 3-bet,
le BTN call…). Mais chaque fichier dit avec quelles mains il joue la ligne. La part d'une classe de mains (AKs, 76s…)
dans le fichier, rapportée à son nombre de combos, est proportionnelle à la fréquence avec laquelle il la joue ainsi
(l'action de l'autre joueur ne dépend pas de ses cartes). On met à l'échelle sur les classes toujours jouées (≈ 100 %) :
on retrouve la range, et son total donne la fréquence GTO (open BTN ≈ 40 %…).

C'est une estimation, écrite « ≈ » partout : elle suppose qu'au moins quelques classes sont jouées à 100 % dans la
ligne (vrai pour un open, un call de BB, un 3-bet), et elle est bruitée sur les mains rares (± quelques points, effet
des cartes bloquées compris).

Ce qu'on en tire, chaque chiffre venant d'un seul fichier :
  • open par position (fichiers SRP) ;
  • call de la BB face à l'open (fichiers SRP) ;
  • 3-bet face à l'open (fichiers 3B).
Ce qu'on n'en tire pas : un fold (les fichiers SRP et 3B sont des sims séparées, leurs ranges ne s'additionnent pas main
par main : JTs y fait plus de 100 %), ni la fréquence de call face au 3-bet (il faudrait la range d'open de la même
sim) — pour ce spot on montre seulement la forme de la range de call. Pas de 4-bet, pas de cold call hors BB, pas de
limp : le bot ne joue pas ces lignes.

v0.4.25 : les ranges GTO Wizard de noah (data/gtow_preflop.json, relevées sur son compte : usage personnel, jamais dans
le paquet de l'app) passent avant l'estimation du bot quand elles existent. Fréquences globales exactes ; grille main par
main lue sur ses captures. Elles couvrent l'open, la défense face à un open (toutes les paires), le limp de la SB, l'ouvreur
face au 3-bet et le 3-betteur face au 4-bet.
"""
from __future__ import annotations

import json
import os
from typing import Dict, List, Optional

from . import stats as S
from .ranges import grid_labels

MIN_LINE_HANDS = 5000          # un fichier plus court ne donne pas une range lisible
_CACHE: Dict[str, dict] = {}
POST_ORDER = {p: i for i, p in enumerate(["SB", "BB", "UTG", "HJ", "CO", "BTN"])}


def combos(hc: str) -> int:
    return 6 if len(hc) == 2 else (4 if hc.endswith("s") else 12)



def weights(counts: Dict[str, int]) -> dict:
    """Comptes par classe de main → poids (0 à 1) et part de la range dans toutes les mains.
    Échelle : la médiane des densités proches du maximum (les classes jouées à 100 %)."""
    dens = {hc: n / combos(hc) for hc, n in counts.items() if n > 0}
    if not dens:
        return {"w": {}, "pct": None, "n": 0}
    mx = max(dens.values())
    top = sorted(d for d in dens.values() if d >= 0.85 * mx)
    scale = top[len(top) // 2]
    # au-dessus de 88 % de l'échelle, l'écart n'est que du bruit : la classe est jouée à 100 %
    w = {hc: (1.0 if d / scale >= 0.88 else round(d / scale, 3)) for hc, d in dens.items()}
    pct = sum(w[hc] * combos(hc) for hc in w) / 1326.0
    return {"w": w, "pct": round(pct, 4), "n": sum(counts.values())}


def gto_ranges(gdb) -> dict:
    """Les ranges préflop du bot, par ligne. Gardé en mémoire et sur disque (gto_pf_cache.json) tant que sa base ne change pas."""
    if gdb is None:
        return {"available": False}
    path = getattr(gdb, "path", "") or ""
    try:
        sti = os.stat(path)
        sig = "%d-%d" % (sti.st_size, int(sti.st_mtime))
    except OSError:
        sig = "?"
    hit = _CACHE.get(path)
    if hit and hit.get("sig") == sig:
        return hit
    cache_path = os.path.join(os.path.dirname(path), "gto_pf_cache.json") if path else ""
    if cache_path and os.path.exists(cache_path):
        try:
            with open(cache_path, encoding="utf-8") as fh:
                raw = json.load(fh)
            if raw.get("sig") == sig and raw.get("v") == 2:
                _CACHE[path] = raw
                return raw
        except (OSError, ValueError):
            pass
    out = _derive(gdb)
    out.update(sig=sig, v=2)
    _CACHE[path] = out
    if cache_path:
        try:
            with open(cache_path, "w", encoding="utf-8") as fh:
                json.dump(out, fh)
        except OSError:
            pass
    return out


def _derive(gdb) -> dict:
    rows = gdb.conn.execute(
        "SELECT h.file AS file, hp.position AS pos, hp.pfr AS pfr, hp.threebet AS tb, hp.hand_class AS hc, COUNT(*) AS n "
        "FROM hand_players hp JOIN hands h ON h.hand_id=hp.hand_id WHERE hp.hand_class<>'' AND hp.vpip=1 GROUP BY 1, 2, 3, 4, 5").fetchall()
    files: Dict[str, Dict[tuple, Dict[str, int]]] = {}
    for r in rows:
        role = "3bet" if r["tb"] else ("open" if r["pfr"] else "call")
        files.setdefault(r["file"] or "", {}).setdefault((role, r["pos"]), {})[r["hc"]] = r["n"]
    out = {"available": True, "open": {}, "call": {}, "3bet": {}, "call3b": {}, "lines": []}
    for f, roles in sorted(files.items()):
        seats = {role: pos for (role, pos) in roles}
        sizes = {role: sum(c.values()) for (role, _), c in roles.items()}
        if not sizes or max(sizes.values()) < MIN_LINE_HANDS:
            continue
        if "3bet" in seats and "open" in seats:           # pot 3-bet : l'openeur call le 3-bet
            op, tb = seats["open"], seats["3bet"]
            out["3bet"]["%s|%s" % (tb, op)] = dict(weights(roles[("3bet", tb)]), file=f)
            out["call3b"]["%s|%s" % (op, tb)] = dict(weights(roles[("open", op)]), file=f)
            out["lines"].append({"file": f, "kind": "3B", "opener": op, "other": tb, "n": sizes["open"]})
        elif "open" in seats and "call" in seats:          # pot simple : open, call
            op, ca = seats["open"], seats["call"]
            out["open"][op] = dict(weights(roles[("open", op)]), file=f)
            out["call"]["%s|%s" % (ca, op)] = dict(weights(roles[("call", ca)]), file=f)
            out["lines"].append({"file": f, "kind": "SRP", "opener": op, "other": ca, "n": sizes["open"]})
    return out


def _side(opener: str, threebettor: str) -> str:
    """IP : le 3-betteur a la position sur l'openeur après le flop ; OOP : 3-bet des blindes."""
    return "IP" if POST_ORDER.get(threebettor, 0) > POST_ORDER.get(opener, 0) else "OOP"


def gto_matrix(g: dict) -> dict:
    """Les fréquences GTO (≈) rangées comme les tableaux du préflop : {tableau: {clé de ligne: {action: {pct, file}}}}."""
    out = {"available": bool(g.get("available")), "open": {}, "defense": {}}
    if not g.get("available"):
        return out
    for pos, x in g["open"].items():
        out["open"][pos] = {"raise": {"pct": x["pct"], "file": x["file"], "n": x["n"]}}
    for key in set(g["call"]) | set(g["3bet"]):
        pos, rz = key.split("|")
        d = {}
        c, t = g["call"].get(key), g["3bet"].get(key)
        if c:
            d["call"] = {"pct": c["pct"], "file": c["file"], "n": c["n"]}
        if t:
            d["raise"] = {"pct": t["pct"], "file": t["file"], "n": t["n"]}
        out["defense"]["%s vs %s" % (pos, rz)] = d
    return out


# ---------------------------------------------------------------------------
# Les ranges derrière une case : le joueur, les regs (mains montrées), la GTO
# ---------------------------------------------------------------------------

def _cond(kind: str, key: str) -> Optional[tuple]:
    """La condition SQL d'une ligne des tableaux préflop (mêmes règles que stats.preflop_matrix)."""
    parts = key.split(" vs ")
    if kind == "open":
        return "street=0 AND facing='unopened' AND position=?", [parts[0]], ["raise", "call", "fold"]
    if kind == "defense" and len(parts) == 2:
        return "street=0 AND facing='open' AND n_callers=0 AND n_limpers=0 AND position=? AND raiser_pos=?", parts, ["fold", "call", "raise"]
    if kind == "vs3bet" and len(parts) == 2:
        pos, side = parts
        ips = [p for p in POST_ORDER if POST_ORDER[p] > POST_ORDER.get(pos, 0)]
        oops = [p for p in POST_ORDER if POST_ORDER[p] < POST_ORDER.get(pos, 0)]
        rz = ips if side == "IP" else oops
        if not rz:
            return None
        return ("street=0 AND facing='3bet' AND is_opener=1 AND n_limpers=0 AND position=? AND raiser_pos IN (%s)" % ",".join("?" * len(rz)), [pos] + rz, ["fold", "call", "raise"])
    if kind == "vs_limp":
        return "street=0 AND facing='limped' AND position=?", [parts[0]], ["raise", "call", "check", "fold"]
    if kind == "vs4bet":
        return "street=0 AND facing='4bet+' AND n_limpers=0 AND raiser_pos<>'' AND position=?", [parts[0]], ["fold", "call", "raise"]
    return None


def _cells(db, filters: dict, cond: str, params: list) -> dict:
    where, wp = S.build_where(filters, "decisions")
    sql = ("SELECT hp.hand_class AS hc, x.action AS action, COUNT(*) AS n FROM "
           "(SELECT hand_id, player, action FROM decisions WHERE %s AND %s AND action<>'' AND n_dealt>=3) x "
           "JOIN hand_players hp ON hp.hand_id=x.hand_id AND hp.player=x.player WHERE hp.hand_class<>'' GROUP BY 1, 2" % (where, cond))
    cells: Dict[str, dict] = {}
    for r in db.conn.execute(sql, wp + params):
        c = cells.setdefault(r["hc"], {"n": 0})
        c["n"] += r["n"]
        c[r["action"]] = c.get(r["action"], 0) + r["n"]
    return cells


# ---------------------------------------------------------------------------
# GTO Wizard (fichier de l'utilisateur)
# ---------------------------------------------------------------------------
_GTOW: Dict[str, tuple] = {}


def gtow_load(data_dir: Optional[str]) -> Optional[dict]:
    """data/gtow_preflop.json, gardé en mémoire tant qu'il ne change pas."""
    if not data_dir:
        return None
    path = os.path.join(data_dir, "gtow_preflop.json")
    try:
        sti = os.stat(path)
    except OSError:
        return None
    sig = (sti.st_size, int(sti.st_mtime))
    hit = _GTOW.get(path)
    if hit and hit[0] == sig:
        return hit[1]
    try:
        with open(path, encoding="utf-8") as fh:
            g = json.load(fh)
        if not isinstance(g.get("spots"), list):
            return None
    except (OSError, ValueError):
        return None
    _GTOW[path] = (sig, g)
    return g


def _gtow_spots(g: dict, kind: str, key: str) -> List[dict]:
    """Les captures qui répondent à une ligne des tableaux (une, ou plusieurs à moyenner)."""
    parts = key.split(" vs ")
    sp = g.get("spots", [])
    if kind == "open":
        return [x for x in sp if x["kind"] == "open" and x["pos"] == parts[0]]
    if kind == "defense" and len(parts) == 2:
        return [x for x in sp if x["kind"] == "defense" and x["pos"] == parts[0] and x["vs"] == parts[1]]
    if kind == "vs3bet" and len(parts) == 2:        # « BTN vs OOP » : BTN face aux 3-bets des blindes
        return [x for x in sp if x["kind"] == "vs3bet" and x["pos"] == parts[0] and x["vs"] and _side(parts[0], x["vs"]) == parts[1]]
    if kind == "vs4bet":                            # « BB » : la BB a 3-bet, l'ouvreur 4-bet
        return [x for x in sp if x["kind"] == "vs4bet" and x["pos"] == parts[0]]
    if kind == "vs_limp":                           # seulement la BB face au limp de la SB
        return [x for x in sp if x["kind"] == "vs_limp" and x["pos"] == parts[0]]
    return []


def _gtow_freq(xs: List[dict]) -> Dict[str, float]:
    acts = set().union(*[set(x["freq"]) for x in xs]) - {"allin"}
    return {a: round(sum(x["freq"].get(a, 0.0) for x in xs) / len(xs) / 100.0, 4) for a in acts}


def gtow_matrix(g: dict) -> dict:
    """Les fréquences GTO Wizard rangées comme les tableaux du préflop (même forme que gto_matrix)."""
    out = {"available": True, "src": "gtow", "source": g.get("source", ""), "open": {}, "defense": {}, "vs3bet": {}, "vs4bet": {}, "vs_limp": {}}
    keys = {"open": set(), "defense": set(), "vs3bet": set(), "vs4bet": set(), "vs_limp": set()}
    for x in g.get("spots", []):
        if x["kind"] == "open":
            keys["open"].add(x["pos"])
        elif x["kind"] == "defense":
            keys["defense"].add("%s vs %s" % (x["pos"], x["vs"]))
        elif x["kind"] == "vs3bet" and x.get("vs"):
            keys["vs3bet"].add("%s vs %s" % (x["pos"], _side(x["pos"], x["vs"])))
        elif x["kind"] in ("vs4bet", "vs_limp"):
            keys[x["kind"]].add(x["pos"])
    for kind, ks in keys.items():
        for k in ks:
            xs = _gtow_spots(g, kind, k)
            if not xs:
                continue
            lbl = " + ".join(x["label"] for x in xs)
            # « ≈ » : moyenne de plusieurs spots, ou BB face au limp (GTO Wizard : limp de la SB seul ; la ligne de l'app : tous les limps)
            note = "limp de la SB seul" if kind == "vs_limp" else "moyenne" if len(xs) > 1 else ""
            out[kind][k] = {a: {"pct": v, "file": lbl, "avg": bool(note), "note": note, "src": "gtow"} for a, v in _gtow_freq(xs).items()}
    return out


def _gtow_grid(xs: List[dict]) -> Dict[str, dict]:
    """Une grille, ou la moyenne de plusieurs : poids de la range moyen, fréquences pondérées par la présence de la main."""
    out: Dict[str, dict] = {}
    for hc in set().union(*[set(x["grid"]) for x in xs]):
        cs = [x["grid"][hc] for x in xs if hc in x["grid"]]
        wsum = sum(c["w"] for c in cs)
        if wsum <= 0:
            continue
        d = {"_w": round(wsum / len(xs), 3)}
        for a in ("raise", "allin", "call", "check", "fold"):
            v = sum(c["w"] * c.get(a, 0.0) for c in cs) / wsum
            if v >= 0.005:
                d[a] = round(v, 3)
        out[hc] = d
    return out


def range_view(db, gdb, base: dict, pop: str, who_a: str, kind: str, key: str, data_dir: Optional[str] = None) -> dict:
    """Tout ce qu'il faut pour le pop-up d'une case : les mains du joueur, celles des regs, la range GTO de la ligne."""
    cd = _cond(kind, key)
    if not cd:
        return {"error": "ligne inconnue"}
    cond, params, actions = cd
    a = _cells(db, dict(base, who=who_a), cond, params)
    subject = who_a.startswith(("person:", "group:", "players:")) or who_a == "saved"
    pf = dict(base, who=pop, not_who=who_a) if subject else dict(base, who=pop)
    p = _cells(db, pf, cond, params)
    out = {"kind": kind, "key": key, "actions": actions, "grid": grid_labels(), "a": a, "pop": p,
           "a_full": who_a == "hero", "a_n": sum(c["n"] for c in a.values()), "pop_n": sum(c["n"] for c in p.values()), "gto": None}
    gw_ = gtow_load(data_dir) if gdb is not None or data_dir else None
    xs = _gtow_spots(gw_, kind, key) if gw_ else []
    if xs:
        fr = _gtow_freq(xs)
        out["gto"] = {"w": _gtow_grid(xs), "files": [x["label"] for x in xs], "pct": fr, "known": sorted(a for a in fr if a != "fold"), "src": "gtow",
                      "source": gw_.get("source", ""), "avg": len(xs) > 1 or kind == "vs_limp",
                      "note": "limp de la SB seul" if kind == "vs_limp" else "moyenne des spots" if len(xs) > 1 else ""}
        return out
    if gdb is None:
        return out
    g = gto_ranges(gdb)
    if not g.get("available"):
        return out
    parts = key.split(" vs ")
    gw: Dict[str, dict] = {}
    files: List[str] = []
    pct: Dict[str, float] = {}
    if kind == "open" and parts[0] in g["open"]:
        x = g["open"][parts[0]]
        gw = {hc: {"raise": w} for hc, w in x["w"].items()}
        files, pct = [x["file"]], {"raise": x["pct"]}
    elif kind == "defense" and len(parts) == 2:
        k = "%s|%s" % (parts[0], parts[1])
        c, t = g["call"].get(k), g["3bet"].get(k)
        for name, x in (("call", c), ("raise", t)):
            if not x:
                continue
            files.append(x["file"])
            pct[name] = x["pct"]
            for hc, w in x["w"].items():
                gw.setdefault(hc, {})[name] = w
    elif kind == "vs3bet" and len(parts) == 2:
        # la forme de la range de call du bot face au 3-bet (poids relatifs à ses calls les plus sûrs) : pas de fréquence
        op, side = parts
        lines = [x for k2, x in g["call3b"].items() if k2.split("|")[0] == op and _side(op, k2.split("|")[1]) == side]
        if lines:
            for hc in set().union(*[set(x["w"]) for x in lines]):
                gw[hc] = {"call": round(sum(x["w"].get(hc, 0.0) for x in lines) / len(lines), 3)}
            files = [x["file"] for x in lines]
            out["gto_shape"] = True
    if gw:
        out["gto"] = {"w": gw, "files": files, "pct": pct, "known": sorted(pct)}
    return out
