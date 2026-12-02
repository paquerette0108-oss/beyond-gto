"""Outils du coach : ce que Claude peut interroger. Chaque outil renvoie des chiffres calculés
par le moteur de stats, avec les tailles d'échantillon ; Claude ne calcule rien lui-même.
"""
from __future__ import annotations

import json
from typing import Any, List, Optional

from .. import ranges as R
from .. import stats as S
from . import spot_tools as ST

FILTER_PROPS = {
    "site": {"type": "string", "description": "Site (winamax, ggpoker, pokerstars…) ou 'all'."},
    "variant": {"type": "string", "description": "Variante (NLHE, PLO4, PLO5) ou 'all'."},
    "position": {"type": "string", "description": "Position(s) séparées par des virgules : UTG,HJ,CO,BTN,SB,BB."},
    "n_active": {"type": "string", "enum": ["all", "hu", "3", "4+"], "description": "Joueurs encore dans le coup au moment de la décision : hu = heads-up (2), mw = multiway (3+). Ne jamais mélanger HU et multiway."},
    "n_dealt": {"type": "string", "enum": ["all", "2", "3", "4+", "5+"], "description": "Joueurs ayant reçu des cartes (taille de table effective)."},
    "facing_bucket": {"type": "string", "enum": ["S", "M", "L", "XL", "OB"], "description": "Sizing subi : S = 1/3 pot (≤ 40 %), M = 1/2 pot (41-60), L = 3/4 pot (61-85), XL = pot (86-120), OB = overbet (> 120 %)."},
    "in_position": {"type": "string", "enum": ["yes", "no"]},
    "vs_hero": {"type": "string", "enum": ["any", "yes", "no"], "description": "Pour le pool : décisions prises face à une action du hero (yes) ou non (no)."},
    "from_ts": {"type": "string", "description": "Début de période, ISO (2026-06-01)."},
    "to_ts": {"type": "string", "description": "Fin de période, ISO."},
}

TOOLS = [
    {"name": "stats", "description": "Toutes les stats (ou une sélection) du hero ou du pool sur un site, avec n et %.",
     "input_schema": {"type": "object", "properties": dict(FILTER_PROPS, **{
         "who": {"type": "string", "enum": ["hero", "pool", "reg", "fish", "other", "selection"], "description": "hero = le joueur ; reg / fish / other = ses adversaires par catégorie ; pool = tous ; selection = joueurs cochés par l'utilisateur."},
         "codes": {"type": "array", "items": {"type": "string"}, "description": "Codes de stats (ex. vpip, pfr, threebet, cbet_flop, fold_vs_cbet_flop). Vide = toutes."}}),
                      "required": ["who", "site"]}},
    {"name": "compare", "description": "Compare deux populations stat par stat avec z et verdict (net / tendance / aucun / insuffisant).",
     "input_schema": {"type": "object", "properties": dict(FILTER_PROPS, **{
         "mode": {"type": "string", "enum": ["hero_vs_pop", "hero_site_vs_site", "pop_site_vs_site", "reg_vs_fish"]},
         "pop": {"type": "string", "enum": ["pool", "reg", "fish", "other", "selection"], "description": "Population de référence (regs par défaut)."},
         "site_b": {"type": "string", "description": "Second site pour les modes site_vs_site."},
         "codes": {"type": "array", "items": {"type": "string"}}}),
                      "required": ["mode", "site"]}},
    {"name": "stat_detail", "description": "Détail d'une stat : par sizing subi (split=size), par position (split=position) ou sizings choisis (split=bet_size).",
     "input_schema": {"type": "object", "properties": dict(FILTER_PROPS, **{
         "code": {"type": "string"}, "who": {"type": "string", "enum": ["hero", "pool"]},
         "split": {"type": "string", "enum": ["size", "position", "bet_size"]}}),
                      "required": ["code", "who", "site", "split"]}},
    {"name": "players", "description": "Adversaires d'un site avec leur catégorie (reg / fish / other / unknown), leurs stats de base et le nombre de mains ; ou le détail d'un joueur.",
     "input_schema": {"type": "object", "properties": {"site": {"type": "string"}, "category": {"type": "string", "enum": ["reg", "fish", "other", "unknown", "all"]}, "min_hands": {"type": "integer", "default": 50}, "player": {"type": "string"}}, "required": ["site"]}},
    {"name": "hands", "description": "Liste de mains du hero filtrées (spot, action, taille du pot), pour illustrer ou revoir. Renvoie l'id, le résumé et le résultat.",
     "input_schema": {"type": "object", "properties": {
         "site": {"type": "string"}, "position": {"type": "string"}, "street": {"type": "integer", "description": "0 préflop, 1 flop, 2 turn, 3 river"},
         "facing": {"type": "string", "description": "unopened, limped, open, 3bet, 4bet+ (préflop) ; none, bet, raise (postflop)"},
         "action": {"type": "string", "enum": ["fold", "check", "call", "bet", "raise"]},
         "n_active": {"type": "string", "enum": ["all", "hu", "3", "4+"]},
         "min_pot_bb": {"type": "number"}, "order": {"type": "string", "enum": ["recent", "biggest_loss", "biggest_win", "biggest_pot"]},
         "limit": {"type": "integer", "default": 10}}, "required": ["site"]}},
    {"name": "hand", "description": "Une main complète (historique brut, positions, décisions du hero) et son évaluation GTO quand elle existe.",
     "input_schema": {"type": "object", "properties": {"hand_id": {"type": "string"}}, "required": ["hand_id"]}},
    {"name": "opponents", "description": "Les adversaires les plus rencontrés avec leurs stats de base (depuis les mains du hero uniquement).",
     "input_schema": {"type": "object", "properties": {"site": {"type": "string"}, "min_hands": {"type": "integer", "default": 100}, "player": {"type": "string", "description": "Un pseudo précis pour ses stats détaillées."}}, "required": ["site"]}},
    {"name": "ranges", "description": "Range préflop réelle (fréquence par main sur la grille 13×13) du hero ou du pool pour une position et une situation.",
     "input_schema": {"type": "object", "properties": {"site": {"type": "string"}, "position": {"type": "string"}, "situation": {"type": "string", "enum": ["rfi", "vs_limp", "vs_open", "vs_3bet"]}, "who": {"type": "string", "enum": ["hero", "pool"]}}, "required": ["site", "position", "situation"]}},
]


SITE = {"type": "string", "description": "Site (winamax, betclic, unibet, pokerstars, ipoker) ou 'all' (défaut)."}
POT = {"type": "string", "enum": ["SRP", "P3B"], "description": "Type de pot : SRP (open + call) ou P3B (pot 3-bet)."}
TAB = {"type": "string", "enum": ["srp_ip", "bb_def", "srp_oop", "bvb", "p3b_oop", "p3b_ip"],
       "description": "Onglet de l'app : srp_ip (tu open, la BB call), bb_def (Défense BB), srp_oop (tu open, un joueur IP call), bvb, p3b_oop, p3b_ip."}
SPOT_TOOLS = [
    {"name": "mes_leaks", "description": "Vue d'ensemble de tes leaks et de tes bons écarts vs GTO, onglet par onglet (SRP IP, Défense BB, SRP OOP, BvB, P3B OOP, P3B IP), "
                                         "avec le sens conseillé et leur poids en bb/100 : les mêmes que l'Accueil de l'app.",
     "input_schema": {"type": "object", "properties": {"site": SITE, "tab": TAB}}},
    {"name": "matchup", "description": "Un spot complet de l'app, nœud par nœud (flop, turn, river) : toi | regs dans ton siège | GTO du bot, avec n et verdicts ; "
                                       "tes leaks et bons écarts du spot ; les leaks des regs d'en face reliés à ta décision et au reste de la line. "
                                       "Donne pot + hero + villain (positions LJ, HJ, CO, BTN, SB, BB ; BTN* = BTN + CO, HJ* = LJ + HJ). "
                                       "Exemple : P3B BTN vs CO = tu es BTN et tu 3-bet l'open du CO. Si plusieurs lectures existent, l'outil les liste.",
     "input_schema": {"type": "object", "properties": {
         "pot": POT, "hero": {"type": "string", "description": "Ta position."}, "villain": {"type": "string", "description": "Sa position."},
         "role": {"type": "string", "enum": ["pfr", "pfc"], "description": "pfr = tu as open (SRP) ou 3-bet (P3B) ; pfc = tu as call l'open ou le 3-bet."},
         "id": {"type": "string", "description": "Id exact d'un matchup (renvoyé par l'outil quand il y a plusieurs lectures)."},
         "street": {"type": "integer", "enum": [1, 2, 3], "description": "Limiter à une street (1 flop, 2 turn, 3 river)."},
         "min_n": {"type": "integer", "description": "Occasions minimum de toi pour lister un nœud (défaut 15)."},
         "who": {"type": "string", "description": "Adversaires lus en face : reg (défaut), fish, ou un pseudo."},
         "site": SITE}}},
    {"name": "exploits", "description": "Les leaks des regs (ou des fish, ou d'un joueur précis) vs GTO dans tous les spots, chacun relié à ta décision "
                                        "(cible de fold, sizing conseillé avec tes airs) et au reste de la line : de quoi construire tes exploits.",
     "input_schema": {"type": "object", "properties": {
         "who": {"type": "string", "description": "reg (défaut), fish, ou le pseudo d'un joueur."}, "tab": TAB,
         "limit": {"type": "integer", "description": "Nombre de leaks (défaut 10, max 20)."}, "site": SITE}}},
    {"name": "preflop", "description": "Préflop de l'app : tes fréquences vs regs vs GTO (tes ranges GTO importées, sinon l'estimation de l'app) par situation ; "
                                       "avec kind + key, les mains qui s'écartent le plus de la GTO main par main.",
     "input_schema": {"type": "object", "properties": {
         "kind": {"type": "string", "enum": ["open", "defense", "vs3bet", "vs4bet", "vs_limp"]},
         "key": {"type": "string", "description": "Ligne : open « BTN » ; defense « BB vs BTN » ; vs3bet « BTN vs IP » ou « BTN vs OOP » ; vs4bet « BB » (ta position de 3-bettor) ; vs_limp « BB »."},
         "site": SITE}}},
    {"name": "results", "description": "Tes résultats (cash) : bb/100 all-in EV ± IC 95 % au total, par site, par limite, par position ; variance (downswing, "
                                       "écart-type) ; rake ; et les tranches (horaires, jours, tables, joueurs à la table, sessions) qui sortent de la marge.",
     "input_schema": {"type": "object", "properties": {"site": SITE, "stakes": {"type": "string", "description": "Limites en bb, séparées par des virgules (ex. 4,6 = NL400 et NL600)."}}}},
]
TOOLS = SPOT_TOOLS + TOOLS


def _filters(args: dict, who: Optional[str] = None) -> dict:
    f = {k: args[k] for k in FILTER_PROPS if args.get(k) not in (None, "", "all")}
    if who:
        f["who"] = who
    if args.get("site"):
        f["site"] = args["site"]
    return f


def _pct(x):
    return None if x is None else round(100 * x, 1)


def _row(r: dict) -> dict:
    return {"code": r["code"], "label": r["label"], "pct": _pct(r["pct"]), "n": r["n"], "k": r["k"]}


class ToolRunner:
    def __init__(self, db, gto=None, refs=None, api=None):
        self.db = db
        self.gto = gto
        self.refs = refs   # callable renvoyant les références GTO (dict code -> {pct, n_sims})
        self.api = api     # (route, paramètres) -> réponse de l'app : les outils des écrans lisent les mêmes chiffres que l'interface

    def _spot(self, fn, a):
        if not self.api:
            return {"error": "outil indisponible hors de l'application"}
        return fn(self.api, a)

    def t_mes_leaks(self, a):
        return self._spot(ST.overview, a)

    def t_matchup(self, a):
        return self._spot(ST.matchup, a)

    def t_exploits(self, a):
        return self._spot(ST.exploits, a)

    def t_preflop(self, a):
        return self._spot(ST.preflop, a)

    def t_results(self, a):
        return self._spot(ST.results, a)

    def run(self, name: str, args: dict) -> Any:
        fn = getattr(self, "t_" + name, None)
        if not fn:
            return {"error": "outil inconnu : %s" % name}
        try:
            return fn(args or {})
        except Exception as e:  # l'erreur est renvoyée au modèle, pas levée
            return {"error": "%s : %s" % (type(e).__name__, e)}

    # --- outils -------------------------------------------------------------
    def t_stats(self, a):
        f = _filters(a, a.get("who", "hero"))
        rows = S.compute_all(self.db, f, a.get("codes") or None)
        return {"filters": f, "rule": "30 occasions pour conclure, 15-29 tendance au mieux, < 15 rien",
                "stats": [_row(r) for r in rows]}

    def t_compare(self, a):
        mode = a["mode"]
        site, site_b = a["site"], a.get("site_b")
        base = _filters(a)
        codes = a.get("codes") or None
        pop = a.get("pop") or "reg"
        refs = self.refs() if self.refs else None
        if mode in ("hero_vs_pop", "hero_vs_pool"):
            rows = S.compare_all(self.db, dict(base, who="hero"), dict(base, who=pop), "hero", pop, codes, gto=refs)
        elif mode == "reg_vs_fish":
            rows = S.compare_all(self.db, dict(base, who="reg"), dict(base, who="fish"), "reg", "fish", codes, gto=refs)
        elif mode == "hero_site_vs_site":
            if not site_b:
                return {"error": "site_b requis"}
            rows = S.compare_all(self.db, dict(base, who="hero"), dict(base, site=site_b, who="hero"), site, site_b, codes, gto=refs)
        else:
            if not site_b:
                return {"error": "site_b requis"}
            rows = S.compare_all(self.db, dict(base, who=pop), dict(base, site=site_b, who=pop), site, site_b, codes, gto=refs)
        out = []
        for r in rows:
            row = {"code": r["code"], "label": r["label"], r["label_a"]: {"pct": _pct(r["a"]["pct"]), "n": r["a"]["n"]},
                   r["label_b"]: {"pct": _pct(r["b"]["pct"]), "n": r["b"]["n"]},
                   "z": round(r["z"], 2) if r["z"] is not None else None, "verdict": r["verdict"]}
            if r.get("gto"):
                g = r["gto"]
                row["gto"] = {"pct": _pct(g["pct"]), "n_sims": g.get("n_sims"), "verdict_hero_vs_gto": g["verdict"],
                              "note": "référence GTO = moyenne des flops solvés, pots raisés HU"}
            out.append(row)
        return {"mode": mode, "pop": pop, "filters": base, "rows": out}

    def t_stat_detail(self, a):
        stat = S.STAT_BY_CODE.get(a["code"])
        if not stat:
            return {"error": "stat inconnue ; codes : %s" % ", ".join(S.STAT_BY_CODE)}
        f = _filters(a, a.get("who", "hero"))
        split = a.get("split", "size")
        if split == "size":
            rows = S.by_bucket(self.db, stat, f)
            return {"stat": stat.label, "split": "sizing subi", "rows": [
                {"bucket": r["bucket_label"], "pct": _pct(r["pct"]), "n": r["n"], "breakeven": _pct(r.get("breakeven")),
                 "verdict_vs_breakeven": r.get("verdict_vs_breakeven")} for r in rows]}
        if split == "position":
            rows = S.by_position(self.db, stat, f)
            return {"stat": stat.label, "split": "position", "rows": [{"position": r["position"], "pct": _pct(r["pct"]), "n": r["n"]} for r in rows]}
        rows = S.bet_sizes(self.db, stat, f)
        return {"stat": stat.label, "split": "sizings choisis", "rows": [{"bucket": r["bucket_label"], "share": _pct(r["share"]), "n": r["n"]} for r in rows]}

    def t_hands(self, a):
        cl, params = ["d.is_hero=1"], []
        if a.get("site") and a["site"] != "all":
            cl.append("d.site=?")
            params.append(a["site"])
        if a.get("position"):
            cl.append("d.position=?")
            params.append(a["position"])
        if a.get("street") is not None:
            cl.append("d.street=?")
            params.append(int(a["street"]))
        if a.get("facing"):
            cl.append("d.facing=?")
            params.append(a["facing"])
        if a.get("action"):
            cl.append("d.action=?")
            params.append(a["action"])
        na = a.get("n_active")
        if na == "hu":
            cl.append("d.n_active=2")
        elif na == "3":
            cl.append("d.n_active=3")
        elif na == "4+":
            cl.append("d.n_active>=4")
        if a.get("min_pot_bb"):
            cl.append("d.pot_before_bb>=?")
            params.append(float(a["min_pot_bb"]))
        order = {"recent": "h.ts DESC", "biggest_loss": "h.hero_net_bb ASC", "biggest_win": "h.hero_net_bb DESC",
                 "biggest_pot": "h.pot_total/h.bb DESC"}.get(a.get("order") or "recent", "h.ts DESC")
        sql = ("SELECT DISTINCT h.hand_id, h.ts, h.site, h.board, h.hero_cards, h.hero_net_bb, h.pot_total/h.bb AS pot_bb, "
               "d.position, d.street, d.facing, d.action, d.gto_status, d.gto_freq, d.gto_ev_loss "
               "FROM decisions d JOIN hands h ON h.hand_id=d.hand_id WHERE %s ORDER BY %s LIMIT %d" % (
                   " AND ".join(cl), order, int(a.get("limit") or 10)))
        rows = self.db.query(sql, params)
        for r in rows:
            r["pot_bb"] = round(r["pot_bb"] or 0, 1)
        return {"hands": rows}

    def t_hand(self, a):
        h = self.db.hand(a["hand_id"])
        if not h:
            return {"error": "main inconnue"}
        hero = next((p for p in h["players"] if p.get("is_hero")), None)
        out = {"hand_id": h["hand_id"], "site": h["site"], "board": h["board"], "hero": hero["name"] if hero else None,
               "hero_cards": hero.get("hole_cards") if hero else None, "hero_position": hero.get("position") if hero else None,
               "hero_net_bb": round(hero["net"] / h["bb"], 2) if (hero and h.get("bb")) else None,
               "players": [{"name": p["name"], "position": p["position"], "stack_bb": round(p["stack"] / h["bb"], 1), "cards": p.get("hole_cards")} for p in h["players"] if p.get("dealt", True)],
               "raw": h["raw"][:4000],
               "hero_decisions": [{"street": d["street"], "facing": d["facing"], "action": d["action"], "amount_bb": d["amount_bb"],
                                   "pot_before_bb": d["pot_before_bb"], "size_pct": _pct(d["size"]) if d["size"] is not None else None,
                                   "gto_status": d["gto_status"], "gto_freq": _pct(d["gto_freq"]), "gto_best": d["gto_best"],
                                   "gto_ev_loss_bb": d["gto_ev_loss"]} for d in h["decisions"] if d["is_hero"]]}
        return out

    def t_players(self, a):
        from .. import players as P
        site = a["site"]
        if a.get("player"):
            return self.t_opponents(a)
        rows = P.players(self.db, site, "all", int(a.get("min_hands") or 50))
        cat = a.get("category") or "all"
        if cat != "all":
            rows = [r for r in rows if r["cat"] == cat]
        return {"site": site, "summary": P.summary(self.db, site), "players": rows[:60]}

    def t_opponents(self, a):
        site = a["site"]
        if a.get("player"):
            f = {"site": site, "who": "player:" + a["player"]}
            rows = S.compute_all(self.db, f)
            n = self.db.query("SELECT COUNT(*) AS n FROM hand_players WHERE player=? AND (site=? OR ?='all')", (a["player"], site, site))
            return {"player": a["player"], "hands": n[0]["n"] if n else 0, "stats": [_row(r) for r in rows]}
        return {"players": S.pool_players(self.db, {"site": site}, int(a.get("min_hands") or 100))[:40]}

    def t_ranges(self, a):
        r = R.hero_range(self.db, a["site"], a["position"], a["situation"], who=a.get("who", "hero"))
        cells = []
        for hc, c in sorted(r["cells"].items(), key=lambda kv: -kv[1]["n"]):
            n = c["n"]
            cells.append({"hand": hc, "n": n, "raise_pct": _pct(c["raise"] / n), "call_pct": _pct(c["call"] / n), "fold_pct": _pct(c["fold"] / n)})
        return {"situation": r["label"], "position": a["position"], "who": a.get("who", "hero"), "n": r["n"], "hands": cells[:80]}


def tools_schema() -> List[dict]:
    return TOOLS


def compact(obj: Any, limit: int = 24000) -> str:
    s = json.dumps(obj, ensure_ascii=False, default=str)
    if len(s) > limit:
        s = s[:limit] + "… [tronqué]"
    return s
