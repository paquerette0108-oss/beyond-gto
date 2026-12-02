"""Catalogue des exploits calculés au solver (nodelock) : par matchup de P3B, le gain mesuré et la stratégie qui
exploite les écarts établis des regs. Le fichier pio_catalog.json est produit par tools/build_pio_catalog.py ; il ne
contient que des agrégats (fréquences moyennes par type de main, gains en bb), aucune range."""
import json
import re
import os
from typing import Dict, List, Optional

from . import spots as SP

_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "pio_catalog.json")
_CACHE: Dict[str, object] = {}
ORDER = ("p", "w", "s")                 # hypothèses de composition : en proportion, mains faibles d'abord, mains fortes d'abord
SIG = 1.5                               # exploit établi : le plus petit gain (moyenne des flops) ≥ 1,5 × la précision du solver
EST = 0.05                              # un ordre demande au moins 5 pts de changement sous chaque hypothèse
OVER = 0.05                             # au-delà de l'exploit calculé : plus de 5 pts plus loin que lui
MOVE = 0.03                             # un changement de fréquence compte à partir de 3 pts
ACT = {"check": ("x",), "fold": ("f",), "call": ("c",), "raise": ("r",)}
BET = {"S": "b33", "M": "b66", "L": "b66", "XL": "b100", "OB": "b100"}
BKG = {"S": "S", "M": "L", "L": "L", "XL": "XL", "OB": "XL"}


def load(path: Optional[str] = None) -> dict:
    p = path or _PATH
    try:
        mt = os.path.getmtime(p)
    except OSError:
        return {"entries": {}}
    if _CACHE.get("key") != (p, mt):
        try:
            with open(p, encoding="utf-8") as f:
                _CACHE["data"] = json.load(f)
        except (OSError, ValueError):
            _CACHE["data"] = {"entries": {}}
        _CACHE["key"] = (p, mt)
    return _CACHE["data"]   # type: ignore[return-value]


def _gain(run: dict) -> Optional[dict]:
    g = run.get("gain") or {}
    return g.get("turn") or g.get("flop")


def entry(mid: str, path: Optional[str] = None) -> dict:
    """L'entrée d'un matchup : le calcul principal (composition en proportion), la fourchette de gain entre les
    hypothèses de composition, et si le gain dépasse la précision du solver. Un groupe (BTN + CO…) prend le calcul
    d'un de ses matchups, signalé par « approx »."""
    cat = load(path)
    ents = cat.get("entries") or {}
    e, approx = ents.get(mid), None
    if e is None:
        # un groupe (BTN + CO…) prend le calcul d'un de ses matchups, et un matchup seul celui de son groupe : « approx »
        m = SP.find(mid)
        if m:
            mine = set(SP.components(m))
            for x in ents.values():
                mx = SP.find(x["mid"])
                if mx and mx.get("pot") == m.get("pot") and mx.get("role") == m.get("role") and x["mid"].split(":")[0] == mid.split(":")[0] \
                        and mine & set(SP.components(mx)):
                    e, approx = x, x.get("label")
                    break
    if e is None:
        return {"available": False}
    runs = e.get("runs") or {}
    main = next((runs[k] for k in ORDER if k in runs), None)
    if not main:
        return {"available": False}
    gs = {k: _gain(r) for k, r in runs.items() if _gain(r)}
    means = [g["mean"] for g in gs.values()]
    mg = _gain(main) or {"mean": 0.0, "min": 0.0, "max": 0.0}
    # les autres hypothèses de composition, nœud par nœud : « alt » = les fréquences d'exploit de chacune
    hero = []
    for n in main.get("hero") or []:
        n = dict(n, alt=[], cats=[dict(c, alt=[]) for c in n.get("cats") or []])
        for k in ORDER:
            r = runs.get(k)
            if r is None or r is main:
                continue
            m = next((x for x in r.get("hero") or [] if (x.get("key"), x.get("bk"), x.get("path")) == (n.get("key"), n.get("bk"), n.get("path"))), None)
            if m is None:
                continue
            n["alt"].append(m.get("exp") or {})
            by = {c["cat"]: c for c in m.get("cats") or []}
            for c in n["cats"]:
                if c["cat"] in by:
                    c["alt"].append(by[c["cat"]].get("exp") or {})
        hero.append(n)
    lo = min(means) if means else 0.0
    # v0.4.39 (noah, 25/11) : le pool ne bluffe pas autant que la GTO. Un calcul où il bet ou raise plus que la GTO, sous la
    # seule hypothèse « en proportion » (ses bets en plus pris dans tout le reste de sa range, donc des bluffs), ne prouve
    # rien : compo_ok faux. flop_ok : la phase « verrous du flop » n'a pas ce défaut (un résultat qu'elle donne déjà tient).
    more = main.get("more")
    if more is None:
        more = any((k.startswith("b") or k == "r") and (lk.get("cible") or {}).get(k, 0.0) - v >= 0.02
                   for lk in main.get("locks") or [] for k, v in (lk.get("gto") or {}).items())
    compo_ok = len(runs) >= 3 or not more
    flop_ok = main.get("more_flop") is False
    return {"available": True, "compo_ok": compo_ok, "flop_ok": flop_ok, "mid": e["mid"], "label": e.get("label"), "approx": approx, "sim": e.get("sim"), "date": cat.get("date"), "flops": main.get("flops"),
            "flops_prevus": main.get("flops_prevus") or main.get("flops"), "partiel": main.get("partiel"), "manquants": main.get("manquants") or [],
            "prec": main.get("prec") or 0.1, "depth": "turn" if "turn" in (main.get("gain") or {}) else "flop",
            "gain": mg, "gain_flop": (main.get("gain") or {}).get("flop"), "lo": min(means) if means else 0.0, "hi": max(means) if means else 0.0,
            "compos": {k: {"compo": runs[k].get("compo"), "gain": gs.get(k)} for k in ORDER if k in runs},
            "sig": lo >= SIG * (main.get("prec") or 0.1), "locks": [lk for lk in (main.get("locks") or []) if not str(lk.get("source") or "").startswith("amont figé")], "hero": hero, "reg": main.get("reg") or []}


def _keys(n: dict, action: str, bucket: Optional[str]) -> List[str]:
    g = n.get("gto") or {}
    if action == "bet":
        ks = [BET[bucket]] if bucket in BET else [k for k in g if k.startswith("b")]
    else:
        ks = list(ACT.get(action, ()))
    return ks if ks and any(k in g for k in ks) else []


def _delta(n: dict, action: str, bucket: Optional[str]) -> Optional[dict]:
    """Changement GTO → exploit d'une action, sous chaque hypothèse de composition. « st » : move (toutes bougent
    d'au moins 3 pts dans le même sens ; d = la plus petite), flat (aucune ne bouge), compo (elles ne s'accordent pas)."""
    ks = _keys(n, action, bucket)
    if not ks:
        return None
    g = sum((n.get("gto") or {}).get(k, 0.0) for k in ks)
    xs = [sum(x.get(k, 0.0) for k in ks) for x in [n.get("exp") or {}] + list(n.get("alt") or [])]
    ds = [x - g for x in xs]
    if all(abs(d) < MOVE for d in ds):
        st = "flat"
    elif all(abs(d) >= MOVE for d in ds) and (all(d > 0 for d in ds) or all(d < 0 for d in ds)):
        st = "move"
    else:
        st = "compo"
    return {"st": st, "d": min(ds, key=abs) if st == "move" else ds[0], "gto": g, "exp": xs[0], "lo": min(xs), "hi": max(xs)}


def hero_node(e: dict, key: str, bucket: Optional[str] = None, facing_bucket: bool = False) -> Optional[dict]:
    """Ton nœud dans le calcul : par sa clé, et par le sizing affronté quand tu fais face à un bet."""
    ns = [n for n in e.get("hero") or [] if n.get("key") == key]
    if not ns:
        return None
    if ns[0].get("bk"):
        if not bucket:
            return None
        ns = [n for n in ns if n["bk"] == BKG.get(bucket)]
        if not ns:
            return None
    return ns[0] if len(ns) == 1 else _merge(ns)


def _merge(ns: List[dict]) -> dict:
    """v0.4.39 : plusieurs chemins Pio mènent au même nœud de l'app (ex. son second barrel 2/3 après ton call de son
    c-bet 1/3 ou de son c-bet 2/3). Ta fréquence mélange les deux : on la juge sur leur moyenne pondérée par la fréquence
    de chaque chemin (« w », posé par build_pio_catalog). Chaque chemin compte aussi comme une hypothèse de plus
    (« alt », recalée sur la GTO moyenne) : le sens n'est établi que s'ils vont tous dans le même sens."""
    ws = [float(n.get("w") or 0.0) for n in ns]
    if not any(ws):
        ws = [1.0] * len(ns)
    tw = sum(ws)
    def mix(dicts):
        ks = []
        for d in dicts:
            ks += [k for k in d if k not in ks]
        return {k: sum(w * d.get(k, 0.0) for w, d in zip(ws, dicts)) / tw for k in ks}
    g = mix([n.get("gto") or {} for n in ns])
    x = mix([n.get("exp") or {} for n in ns])
    xf = mix([n.get("exp_f") or {} for n in ns]) if all(n.get("exp_f") for n in ns) else None
    alt = []
    for n in ns:                                 # chaque chemin : son écart à sa propre GTO, rapporté à la GTO moyenne
        gn, xn = n.get("gto") or {}, n.get("exp") or {}
        alt.append({k: g.get(k, 0.0) + xn.get(k, 0.0) - gn.get(k, 0.0) for k in set(g) | set(xn)})
        for a in n.get("alt") or []:
            alt.append({k: g.get(k, 0.0) + a.get(k, 0.0) - gn.get(k, 0.0) for k in set(g) | set(a)})
    names = [n.get("name") or "" for n in ns]
    base = re.sub(r" \(après bet [^)]*\)$", "", names[0])
    return dict(ns[0], gto=g, exp=x, exp_f=xf, alt=alt, cats=[], name=base, paths=[{"name": nm, "w": round(w / tw, 3), "gto": n.get("gto"), "exp": n.get("exp")}
                                                                        for nm, w, n in zip(names, ws, ns)])


def _n_of(src) -> Optional[int]:
    """v0.4.39 : nombre d'occurrences d'un écart des regs, lu dans la source du verrou (« …, n 56) »)."""
    m = re.search(r"\bn\s*([\d\s\u202f\u00a0]+)", str(src or ""))
    if not m:
        return None
    digits = re.sub(r"\D", "", m.group(1))
    return int(digits) if digits else None


def arguments(e: dict, key: str, action: str, bucket: Optional[str], hero_pct: Optional[float] = None) -> List[str]:
    """Les arguments chiffrés d'un exploit établi au solver, dans l'ordre : ce que font les regs (mesuré), la réponse
    calculée à ta décision, par type de main, le gain, la solidité, et où tu en es."""
    n = hero_node(e, key, bucket)
    m = _delta(n, action, bucket if (n and n.get("bk") is None) else None) if n else None
    if not m:
        return []
    pc = lambda v: "%d %%" % round(100 * v)   # noqa: E731
    lab = {"x": "check", "f": "fold", "c": "call", "r": "raise", "b33": "bet 1/3 pot", "b66": "bet 2/3 pot", "b100": "bet pot"}
    out = []
    for lk in e.get("locks") or []:
        mv = ["%s %s → %s" % (lab.get(k, k), pc(lk["gto"][k]), pc((lk.get("cible") or {}).get(k, 0.0))) for k in lk["gto"] if abs((lk.get("cible") or {}).get(k, 0.0) - lk["gto"][k]) >= 0.02]
        nocc = _n_of(lk.get("source"))
        out.append("Ce que font les regs · %s : %s (mesuré : %s)%s" % (lk["name"], " ; ".join(mv) or "fréquences GTO", lk.get("source") or "—",
                                                             " · à confirmer (%d occ., moins de 100)" % nocc if nocc is not None and nocc < 100 else ""))
    rng = ("%s à %s" % (pc(m["lo"]), pc(m["hi"]))) if m["hi"] - m["lo"] >= 0.05 else pc(m["exp"])
    out.append("Ta meilleure réponse calculée · %s : %s GTO %s → %s" % (n.get("name"), action, pc(m["gto"]), rng))
    if n.get("paths"):                           # v0.4.39 : plusieurs chemins Pio pour ce nœud de l'app
        parts = []
        for p in n["paths"]:
            d = _delta({"gto": p.get("gto") or {}, "exp": p.get("exp") or {}}, action, bucket if n.get("bk") is None else None)
            lbl = re.sub(r"^.*\(après ", "après ", p.get("name") or "").rstrip(")")
            parts.append("%s (%s)%s" % (lbl, pc(p["w"]), (" : %s → %s" % (pc(d["gto"]), pc(d["exp"]))) if d else ""))
        out.append("Chemins : %d chemins mènent ici, pondérés par leur fréquence : %s" % (len(n["paths"]), " ; ".join(parts)))
    g = e.get("gain") or {}
    multi = len(e.get("compos") or {}) > 1
    out.append("Gain : %+.2f bb par spot arrivé au flop%s (selon le flop : %+.2f à %+.2f ; %d flops ; précision ± %.2f bb)" % (
        e.get("lo", g.get("mean", 0.0)), (" à %+.2f" % e["hi"]) if multi and e["hi"] - e["lo"] >= 0.05 else "", g.get("min", 0.0), g.get("max", 0.0), e.get("flops") or 0, e.get("prec") or 0.1))
    out.append(("Solidité : même sens sous les %d hypothèses de composition calculées" % len(e["compos"]) if multi
                else "Solidité : une seule hypothèse calculée (il dévie avec les mêmes mains qu'à la GTO, en proportion)")
               + (" ; même sens sur les %d chemins" % len(n["paths"]) if n.get("paths") and m["st"] == "move" else ""))
    if e.get("approx"):
        out.append("Limite : calcul fait sur %s, appliqué à ce groupe de positions" % e["approx"].split(" · ")[-1])
    elif e.get("sim") and "+" in str(e.get("mid") or ""):
        out.append("Limite : calcul fait avec les ranges de la sim %s, appliqué à tout le groupe de positions" % e["sim"])
    if hero_pct is not None:
        out.append("Toi : %s" % pc(hero_pct))
    return [x.replace(".", ",") if x.startswith("Gain") else x for x in out]



def judge_hero(e: dict, key: str, action: str, bucket: Optional[str], hero_gap: float, hero_pct: Optional[float] = None) -> Optional[dict]:
    """Ton écart vs GTO comparé à la stratégie d'exploit calculée : même sens (same), sens inverse (opp), le calcul
    reste à la GTO (gto), ou le sens dépend des mains avec lesquelles il dévie (compo). None : nœud non calculé."""
    n = hero_node(e, key, bucket)
    if n is None:
        return None
    m = _delta(n, action, bucket if n.get("bk") is None else None)
    if m is None:
        return None
    st = "gto" if m["st"] == "flat" else "compo" if m["st"] == "compo" else ("same" if (m["d"] > 0) == (hero_gap > 0) else "opp")
    if st in ("same", "opp") and abs(m["d"]) < EST:
        st = "small"                    # le calcul bouge de 3 à 5 pts : trop peu pour établir un ordre
    # même sens, mais au-delà de l'exploit calculé de plus de 5 pts : l'excès n'est pas établi (over)
    if st == "same" and hero_pct is not None and ((m["d"] > 0 and hero_pct > m["hi"] + OVER) or (m["d"] < 0 and hero_pct < m["lo"] - OVER)):
        st = "over"
    if st in ("same", "opp", "over") and not e.get("compo_ok", True):
        # le sens ne repose que sur l'hypothèse « en proportion » d'un verrou où il bet plus : établi seulement si la phase
        # « verrous du flop », sans ce défaut, donne déjà le même sens (≥ 5 pts)
        mf = _delta({"gto": n.get("gto") or {}, "exp": n.get("exp_f") or {}}, action, bucket if n.get("bk") is None else None) if n.get("exp_f") else None
        if not (e.get("flop_ok") and mf and mf["st"] == "move" and (mf["d"] > 0) == (m["d"] > 0) and abs(mf["d"]) >= EST):
            st = "proportion"
    return {"st": st, "d": m["d"], "lo": m["lo"], "hi": m["hi"], "gto": m["gto"], "exp": m["exp"], "node": n.get("name")}
