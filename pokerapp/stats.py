"""Moteur de statistiques : définitions des stats, filtres, agrégation, tests statistiques.

Chaque stat = une opportunité (filtre SQL) et un succès (filtre SQL) sur la table
`decisions` (une ligne par décision) ou `hand_players` (une ligne par joueur et par main).
La règle de conclusion est celle du projet : 30 occasions de chaque côté pour conclure,
|z| ≥ 3 = écart net, |z| ≥ 2 = tendance, 15-29 occasions = tendance au mieux,
moins de 15 = rien.
"""
from __future__ import annotations

import math
from typing import Dict, List, Optional, Tuple

MIN_CONCLUDE = 30
MIN_TREND = 15
Z_NET = 3.0
Z_TREND = 2.0

# seuil d'équilibre (fréquence de fold nécessaire pour qu'un bluff soit rentable) par taille de mise
BREAKEVEN_FOLD = {"S": 0.25, "M": 0.33, "L": 0.43, "XL": 0.50, "OB": 0.60}
BUCKET_LABEL = {"S": "1/3 pot (≤ 40 %)", "M": "1/2 pot (41-60 %)", "L": "3/4 pot (61-85 %)", "XL": "pot (86-120 %)", "OB": "overbet (> 120 %)"}


class Stat:
    def __init__(self, code, label, street, group, opp, succ, table="decisions", desc="", higher="aggressif",
                 per_hand=False, short=None):
        self.code, self.label, self.street, self.group = code, label, street, group
        self.opp, self.succ, self.table, self.desc, self.higher = opp, succ, table, desc, higher
        self.per_hand = per_hand
        self.short = short or label

    def to_dict(self):
        en = EN.get(self.code, (self.label, self.short, self.desc))
        return {"code": self.code, "label": self.label, "short": self.short, "street": self.street,
                "group": self.group, "desc": self.desc, "higher": self.higher,
                "label_en": en[0], "short_en": en[1], "desc_en": en[2], "group_en": GROUP_EN.get(self.group, self.group)}


D = "decisions"
H = "hand_players"

EN = {
    "fold_vs_raise_flop": ("Fold when c-bet is raised", "Fold vs raise c-bet", "Preflop aggressor c-bet the flop and faces a raise"),
    "checkraise_turn": ("Check-raise turn", "Check-raise turn", "Raise on the turn after checking"),
    "fold_vs_raise_turn": ("Fold to a turn raise", "Fold vs turn raise", "Bet the turn and faces a raise"),
    "vpip": ("VPIP", "VPIP", "Voluntarily puts money in preflop (blinds excluded)"),
    "pfr": ("PFR", "PFR", "Raises preflop at least once"),
    "limp": ("Limp", "Limp", "Calls the big blind in an unraised pot"),
    "rfi": ("Raise first in (RFI)", "RFI", "Opens the pot with a raise when nobody entered"),
    "steal": ("Steal (CO, BTN, SB)", "Steal", "Raises first in from cutoff, button or small blind"),
    "iso": ("Raise vs limp", "Iso-raise", "Raises over one or more limpers"),
    "fold_vs_open": ("Fold vs open", "Fold vs open", "Facing a single raise, no 3-bet"),
    "call_open": ("Call the open", "Call open", "Calls a raise (cold call or blind defence)"),
    "threebet": ("3-bet", "3-bet", "Raises over a raise"),
    "squeeze": ("Squeeze", "Squeeze", "3-bets when the raise was already called"),
    "fold_bb_steal": ("BB: fold vs steal", "BB fold vs steal", "Big blind facing a CO, BTN or SB raise"),
    "threebet_bb_steal": ("BB: 3-bet vs steal", "BB 3-bet vs steal", ""),
    "fold_sb_steal": ("SB: fold vs steal", "SB fold vs steal", ""),
    "fold_vs_3bet": ("Fold vs 3-bet", "Fold vs 3-bet", "The opener facing a 3-bet"),
    "call_3bet": ("Call the 3-bet", "Call 3-bet", ""),
    "fourbet": ("4-bet", "4-bet", "The opener re-raises the 3-bet"),
    "fold_vs_4bet": ("Fold vs 4-bet", "Fold vs 4-bet", "The 3-bettor facing a 4-bet"),
    "cbet_flop": ("Flop c-bet", "C-bet flop", "The preflop aggressor bets the flop when nobody has bet"),
    "fold_vs_cbet_flop": ("Fold vs flop c-bet", "Fold vs c-bet", "Facing the first flop bet, made by the preflop aggressor"),
    "call_cbet_flop": ("Call flop c-bet", "Call c-bet", ""),
    "raise_cbet_flop": ("Raise flop c-bet", "Raise c-bet", ""),
    "stab_flop": ("Bet after aggressor checks", "Stab vs check", "Bets after the preflop aggressor checked (stab)"),
    "donk_flop": ("Donk bet flop", "Donk flop", "Bets before the preflop aggressor has acted"),
    "checkraise_flop": ("Check-raise flop", "Check-raise flop", "Raises after checking"),
    "fold_vs_bet_flop": ("Fold vs flop bet", "Fold vs flop bet", "Any first flop bet, whoever bets"),
    "barrel_turn": ("Turn c-bet (2nd barrel)", "2nd barrel", "After a called flop c-bet, bets the turn again"),
    "fold_vs_barrel_turn": ("Fold vs 2nd barrel", "Fold vs barrel", ""),
    "delayed_cbet": ("Delayed c-bet (turn)", "Delayed c-bet", "The preflop aggressor checked the flop and bets the turn"),
    "probe_turn": ("Probe bet turn", "Probe turn", "Bets the turn after a checked-through flop"),
    "fold_vs_bet_turn": ("Fold vs turn bet", "Fold vs turn bet", ""),
    "bet_river": ("River bet", "River bet", "Bets when nobody has bet the river yet"),
    "triple_barrel": ("3rd barrel", "3rd barrel", "Bets the river after betting flop and turn"),
    "fold_vs_bet_river": ("Fold vs river bet", "Fold vs river bet", ""),
    "call_bet_river": ("Call river bet", "Call river bet", ""),
    "raise_river": ("Raise river", "Raise river", ""),
    "fold_vs_triple": ("Fold vs 3rd barrel", "Fold vs 3rd barrel", ""),
    "wtsd": ("Went to showdown (WTSD)", "WTSD", "Among hands where the flop was seen"),
    "wsd": ("Won at showdown (W$SD)", "W$SD", ""),
    "wwsf": ("Won when saw flop (WWSF)", "WWSF", ""),
    "river_bluff": ("Called river bets lost at showdown", "River bluffs called", "Approximation of the bluff share in called river bets"),
    "afq": ("Postflop aggression (AFq)", "AFq", "Share of bets and raises among postflop actions (checks excluded)"),
}
GROUP_EN = {"Préflop · global": "Preflop · overall", "Préflop · pot non ouvert": "Preflop · unopened pot",
            "Préflop · face à un open": "Preflop · facing a raise", "Préflop · blindes": "Preflop · blinds",
            "Préflop · face à un 3-bet": "Preflop · facing a 3-bet", "Flop · agresseur préflop": "Flop · preflop aggressor",
            "Flop · face au c-bet": "Flop · facing the c-bet", "Flop · sans c-bet": "Flop · no c-bet",
            "Flop · face à un bet": "Flop · facing a bet", "Turn · agresseur préflop": "Turn · preflop aggressor",
            "Turn · face à un bet": "Turn · facing a bet", "Turn · sans c-bet": "Turn · no c-bet", "River": "River",
            "Showdown": "Showdown", "Postflop · global": "Postflop · overall"}

STATS: List[Stat] = [
    # ---- préflop, par main --------------------------------------------------
    Stat("vpip", "VPIP", "preflop", "Préflop · global", "1", "vpip=1", H, "Met volontairement des chips préflop (hors blindes)", per_hand=True),
    Stat("pfr", "PFR", "preflop", "Préflop · global", "1", "pfr=1", H, "Raise préflop au moins une fois", per_hand=True),
    Stat("limp", "Limp", "preflop", "Préflop · pot non ouvert", "street=0 AND facing IN ('unopened','limped') AND position<>'BB'",
         "action='call'", D, "Limp : complète la BB dans un pot non ouvert", higher="passif"),
    Stat("rfi", "Open raise (RFI)", "preflop", "Préflop · pot non ouvert", "street=0 AND facing='unopened' AND position<>'BB'",
         "action='raise'", D, "Open raise quand personne n'est entré dans le pot", short="RFI"),
    Stat("steal", "Steal (CO, BTN, SB)", "preflop", "Préflop · pot non ouvert",
         "street=0 AND facing='unopened' AND position IN ('CO','BTN','SB')", "action='raise'", D,
         "Open raise depuis le CO, le BTN ou la SB", short="Steal"),
    Stat("iso", "Iso-raise", "preflop", "Préflop · pot non ouvert", "street=0 AND facing='limped'", "action='raise'", D,
         "Iso-raise face à un ou plusieurs limpers", short="Iso-raise"),
    # ---- préflop, face à une relance ---------------------------------------
    Stat("fold_vs_open", "Fold vs open", "preflop", "Préflop · face à un open", "street=0 AND facing='open'",
         "action='fold'", D, "Face à un open, sans 3-bet", higher="passif"),
    Stat("call_open", "Call vs open", "preflop", "Préflop · face à un open", "street=0 AND facing='open'",
         "action='call'", D, "Call un open (cold call ou défense de blinde)", higher="passif"),
    Stat("threebet", "3-bet", "preflop", "Préflop · face à un open", "street=0 AND facing='open'", "action='raise'", D,
         "3-bet face à un open"),
    Stat("squeeze", "Squeeze", "preflop", "Préflop · face à un open", "street=0 AND facing='open' AND n_callers>=1",
         "action='raise'", D, "3-bet quand l'open a déjà été callé"),
    Stat("fold_bb_steal", "BB : fold vs steal", "preflop", "Préflop · blindes",
         "street=0 AND facing='open' AND position='BB' AND raiser_pos IN ('CO','BTN','SB') AND n_callers=0",
         "action='fold'", D, "BB face à un open du CO, du BTN ou de la SB", higher="passif"),
    Stat("threebet_bb_steal", "BB : 3-bet vs steal", "preflop", "Préflop · blindes",
         "street=0 AND facing='open' AND position='BB' AND raiser_pos IN ('CO','BTN','SB') AND n_callers=0",
         "action='raise'", D, ""),
    Stat("fold_sb_steal", "SB : fold vs steal", "preflop", "Préflop · blindes",
         "street=0 AND facing='open' AND position='SB' AND raiser_pos IN ('CO','BTN') AND n_callers=0",
         "action='fold'", D, "", higher="passif"),
    # ---- préflop, face à un 3-bet ------------------------------------------
    Stat("fold_vs_3bet", "Fold vs 3-bet", "preflop", "Préflop · face à un 3-bet", "street=0 AND facing='3bet' AND is_opener=1",
         "action='fold'", D, "L'openeur face à un 3-bet", higher="passif"),
    Stat("call_3bet", "Call 3-bet", "preflop", "Préflop · face à un 3-bet", "street=0 AND facing='3bet' AND is_opener=1",
         "action='call'", D, "", higher="passif"),
    Stat("fourbet", "4-bet", "preflop", "Préflop · face à un 3-bet", "street=0 AND facing='3bet' AND is_opener=1",
         "action='raise'", D, "L'openeur 4-bet"),
    Stat("fold_vs_4bet", "Fold vs 4-bet", "preflop", "Préflop · face à un 3-bet", "street=0 AND facing='4bet+' AND is_3bettor=1",
         "action='fold'", D, "Le 3-betteur face à un 4-bet", higher="passif"),
    # ---- flop ----------------------------------------------------------------
    Stat("cbet_flop", "C-bet flop", "flop", "Flop · agresseur préflop", "street=1 AND is_pfa=1 AND facing='none'",
         "action='bet'", D, "L'agresseur préflop bet le flop quand personne n'a bet"),
    Stat("fold_vs_cbet_flop", "Fold vs c-bet flop", "flop", "Flop · face au c-bet",
         "street=1 AND facing='bet' AND flop_cbet_happened=1 AND is_pfa=0", "action='fold'", D,
         "Face au premier bet du flop, fait par l'agresseur préflop", higher="passif"),
    Stat("call_cbet_flop", "Call c-bet flop", "flop", "Flop · face au c-bet",
         "street=1 AND facing='bet' AND flop_cbet_happened=1 AND is_pfa=0", "action='call'", D, "", higher="passif"),
    Stat("raise_cbet_flop", "Raise c-bet flop", "flop", "Flop · face au c-bet",
         "street=1 AND facing='bet' AND flop_cbet_happened=1 AND is_pfa=0", "action='raise'", D, ""),
    Stat("stab_flop", "Stab flop", "flop", "Flop · sans c-bet",
         "street=1 AND is_pfa=0 AND facing='none' AND pfa_checked=1", "action='bet'", D,
         "Bet après le check de l'agresseur préflop (stab)", short="Stab vs check"),
    Stat("donk_flop", "Donk bet flop", "flop", "Flop · sans c-bet",
         "street=1 AND is_pfa=0 AND facing='none' AND pfa_checked=0 AND pfa_in_hand=1", "action='bet'", D,
         "Bet avant que l'agresseur préflop ait parlé"),
    Stat("checkraise_flop", "Check-raise flop", "flop", "Flop · face à un bet",
         "street=1 AND facing='bet' AND checked_before=1", "action='raise'", D, "Raise après avoir check"),
    Stat("fold_vs_bet_flop", "Fold vs bet flop", "flop", "Flop · face à un bet", "street=1 AND facing='bet'",
         "action='fold'", D, "Premier bet du flop, quel que soit le joueur qui bet", higher="passif"),
    Stat("fold_vs_raise_flop", "Fold vs raise après c-bet", "flop", "Flop · agresseur préflop",
         "street=1 AND is_pfa=1 AND facing='raise' AND flop_cbet_happened=1", "action='fold'", D,
         "L'agresseur préflop a c-bet le flop et se fait raise", higher="passif", short="Fold vs raise c-bet"),
    # ---- turn ----------------------------------------------------------------
    Stat("barrel_turn", "Second barrel turn", "turn", "Turn · agresseur préflop",
         "street=2 AND is_pfa=1 AND facing='none' AND flop_cbet_happened=1", "action='bet'", D,
         "Après un c-bet flop callé, bet à nouveau le turn", short="Second barrel"),
    Stat("fold_vs_barrel_turn", "Fold vs second barrel", "turn", "Turn · face à un bet",
         "street=2 AND facing='bet' AND turn_barrel_happened=1 AND is_pfa=0", "action='fold'", D, "", higher="passif"),
    Stat("delayed_cbet", "Delayed c-bet turn", "turn", "Turn · agresseur préflop",
         "street=2 AND is_pfa=1 AND facing='none' AND flop_checked_through=1", "action='bet'", D,
         "L'agresseur préflop a check le flop et bet le turn"),
    Stat("probe_turn", "Probe bet turn", "turn", "Turn · sans c-bet",
         "street=2 AND is_pfa=0 AND facing='none' AND flop_checked_through=1 AND pfa_in_hand=1", "action='bet'", D,
         "Bet le turn après un flop check-check (probe)"),
    Stat("fold_vs_bet_turn", "Fold vs bet turn", "turn", "Turn · face à un bet", "street=2 AND facing='bet'",
         "action='fold'", D, "", higher="passif"),
    Stat("checkraise_turn", "Check-raise turn", "turn", "Turn · face à un bet", "street=2 AND facing='bet' AND checked_before=1",
         "action='raise'", D, "Raise au turn après avoir check"),
    Stat("fold_vs_raise_turn", "Fold vs raise turn", "turn", "Turn · face à un bet", "street=2 AND facing='raise'",
         "action='fold'", D, "A bet le turn et se fait raise", higher="passif"),
    # ---- river ---------------------------------------------------------------
    Stat("bet_river", "Bet river", "river", "River", "street=3 AND facing='none'", "action='bet'", D,
         "Bet quand personne n'a encore bet la river"),
    Stat("triple_barrel", "Triple barrel", "river", "River", "street=3 AND is_pfa=1 AND facing='none' AND turn_barrel_happened=1",
         "action='bet'", D, "Bet la river après avoir bet flop et turn"),
    Stat("fold_vs_bet_river", "Fold vs bet river", "river", "River", "street=3 AND facing='bet'", "action='fold'", D,
         "", higher="passif"),
    Stat("call_bet_river", "Call vs bet river", "river", "River", "street=3 AND facing='bet'", "action='call'", D,
         "", higher="passif"),
    Stat("raise_river", "Raise river", "river", "River", "street=3 AND facing='bet'", "action='raise'", D, ""),
    Stat("fold_vs_triple", "Fold vs triple barrel", "river", "River",
         "street=3 AND facing='bet' AND turn_barrel_happened=1 AND aggr_is_pfa=1 AND is_pfa=0", "action='fold'", D, "", higher="passif"),
    # ---- showdown, par main ---------------------------------------------------
    Stat("wtsd", "Va au showdown (WTSD)", "showdown", "Showdown", "saw_flop=1", "saw_sd=1", H,
         "Parmi les mains où le flop est vu", per_hand=True, higher="passif", short="WTSD"),
    Stat("wsd", "Gagne au showdown (W$SD)", "showdown", "Showdown", "saw_sd=1", "won_sd=1", H, "", per_hand=True,
         higher="neutre", short="W$SD"),
    Stat("wwsf", "Gagne après avoir vu le flop (WWSF)", "showdown", "Showdown", "saw_flop=1", "won=1", H, "", per_hand=True,
         higher="neutre", short="WWSF"),
    Stat("river_bluff", "Bets river callés, perdus au showdown", "showdown", "Showdown", "river_bet_called=1",
         "river_bet_called_won=0", H, "Approximation de la part de bluffs dans les bets river callés", per_hand=True,
         higher="neutre", short="Bluffs river callés"),
    Stat("afq", "Agressivité postflop (AFq)", "postflop", "Postflop · global",
         "street>0 AND action IN ('bet','raise','call','fold')", "action IN ('bet','raise')", D,
         "Part des bets et raises dans les actions postflop (hors checks)", short="AFq"),
]
STAT_BY_CODE: Dict[str, Stat] = {s.code: s for s in STATS}

# stats dont la répartition par taille de mise est pertinente (face à une mise)
SIZE_SPLIT_STATS = {"fold_vs_cbet_flop", "fold_vs_bet_flop", "fold_vs_barrel_turn", "fold_vs_bet_turn",
                    "fold_vs_bet_river", "fold_vs_triple", "call_cbet_flop"}
# stats de mise dont on veut la taille choisie
BET_SIZE_STATS = {"cbet_flop", "barrel_turn", "bet_river", "triple_barrel", "stab_flop", "probe_turn", "delayed_cbet"}

POSITIONS = ["UTG", "HJ", "CO", "BTN", "SB", "BB"]


# ---------------------------------------------------------------------------
# Filtres
# ---------------------------------------------------------------------------

def build_where(filters: dict, table: str) -> Tuple[str, list]:
    """Construit la clause WHERE commune (site, variante, qui, position, joueurs, période...)."""
    f = filters or {}
    cl, params = [], []
    if f.get("site") and f["site"] != "all":
        cl.append("site=?")
        params.append(f["site"])
    if f.get("variant") and f["variant"] != "all":
        cl.append("variant=?")
        params.append(f["variant"])
    who = f.get("who", "hero")
    if who == "hero":
        cl.append("is_hero=1")
    elif who == "pool":
        cl.append("is_hero=0")
    elif who in ("reg", "fish", "other", "unknown", "excluded", "selection", "saved") or who.startswith("person:") or who.startswith("group:"):
        from .players import population_sql
        cl.append("is_hero=0")
        cl.append(population_sql(who))
    elif who and who.startswith("player:"):
        cl.append("player=?")
        params.append(who.split(":", 1)[1])
    elif who and who.startswith("players:"):
        names = [x for x in who.split(":", 1)[1].split("|") if x]
        cl.append("player IN (%s)" % ",".join("?" * len(names)))
        params.extend(names)
    # le joueur analysé à ta place (alias, groupe, ★…) : sorti de la population comparée, et ses adversaires lus face à lui
    nw = f.get("not_who")
    if nw and nw != "hero":
        from .players import member_clause
        mc = member_clause(nw)
        if mc:
            cl.append("NOT (%s)" % mc[0])
            params.extend(mc[1])
    vw = f.get("vs_who")
    if vw and vw != "hero" and f.get("vs") in ("yes", "no"):
        from .players import member_clause
        inner = member_clause(vw, "hp_.site", "hp_.player")
        if inner:
            # pot à deux au flop : l'autre joueur du flop est (ou n'est pas) le joueur analysé
            cl.append("hand_id %s (SELECT hp_.hand_id FROM hand_players hp_ WHERE hp_.saw_flop=1 AND %s)" % ("IN" if f["vs"] == "yes" else "NOT IN", inner[0]))
            params.extend(inner[1])
            own = member_clause(vw)
            cl.append("NOT (%s)" % own[0])
            params.extend(own[1])
    pos = f.get("position")
    if pos and pos != "all":
        if isinstance(pos, str):
            pos = [p.strip() for p in pos.split(",") if p.strip()]
        cl.append("position IN (%s)" % ",".join("?" * len(pos)))
        params.extend(pos)
    if f.get("from_ts"):
        cl.append("ts>=?")
        params.append(f["from_ts"])
    if f.get("to_ts"):
        cl.append("ts<=?")
        params.append(f["to_ts"])
    if f.get("hero_in_hand") in ("yes", "no"):
        cl.append("hero_in_hand=%d" % (1 if f["hero_in_hand"] == "yes" else 0))
    if table == "decisions":
        na = f.get("n_active")
        if na == "hu":
            cl.append("n_active=2")
        elif na == "3":
            cl.append("n_active=3")
        elif na == "4+":
            cl.append("n_active>=4")
        elif na == "mw":
            cl.append("n_active>=3")
        vh = f.get("vs_hero")
        if vh == "yes":
            cl.append("facing_by_hero=1")
        elif vh == "no":
            cl.append("facing_by_hero=0")
        if f.get("facing_bucket"):
            cl.append("facing_bucket=?")
            params.append(f["facing_bucket"])
        if f.get("size_bucket"):
            cl.append("size_bucket=?")
            params.append(f["size_bucket"])
        ip = f.get("in_position")
        if ip in ("yes", "no"):
            cl.append("in_position=%d" % (1 if ip == "yes" else 0))
        if f.get("pot_type") and f["pot_type"] != "all":
            cl.append("pot_type=?")
            params.append(f["pot_type"])
        if f.get("opp_pos"):
            op = f["opp_pos"]
            op = [x.strip() for x in op.split(",") if x.strip()] if isinstance(op, str) else list(op)
            cl.append("opp_pos IN (%s)" % ",".join("?" * len(op)))
            params.extend(op)
        if f.get("n_flop"):
            cl.append("n_flop=?")
            params.append(int(f["n_flop"]))
        if f.get("no_limp") == "yes":
            cl.append("n_limpers=0")
        if f.get("opener") == "yes":
            cl.append("is_opener=1")
        role = f.get("role")
        if role == "pfr":
            cl.append("is_pfa=1")
        elif role == "pfc":
            cl.append("is_pfa=0 AND pfa_in_hand=1")
        if f.get("n_dealt"):
            nd = f["n_dealt"]
            if nd == "2":
                cl.append("n_dealt=2")
            elif nd == "3":
                cl.append("n_dealt=3")
            elif nd == "4+":
                cl.append("n_dealt>=4")
            elif nd == "5+":
                cl.append("n_dealt>=5")
    else:
        if f.get("n_dealt"):
            nd = f["n_dealt"]
            if nd == "2":
                cl.append("n_dealt=2")
            elif nd == "3":
                cl.append("n_dealt=3")
            elif nd == "4+":
                cl.append("n_dealt>=4")
            elif nd == "5+":
                cl.append("n_dealt>=5")
    # Par défaut, les tables en tête-à-tête (2 joueurs distribués) sont exclues : elles faussent
    # toutes les fréquences (VPIP, PFR, c-bet…). include_hu=1 les garde, n_dealt=2 ne garde qu'elles.
    if not f.get("n_dealt") and not f.get("include_hu"):
        cl.append("n_dealt>=3")
    return (" AND ".join(cl) if cl else "1"), params


# ---------------------------------------------------------------------------
# Tests et verdicts
# ---------------------------------------------------------------------------

def ztest(k1: int, n1: int, k2: int, n2: int) -> Optional[float]:
    """z de comparaison de deux proportions (test bilatéral, proportion poolée)."""
    if n1 <= 0 or n2 <= 0:
        return None
    p1, p2 = k1 / n1, k2 / n2
    p = (k1 + k2) / (n1 + n2)
    se = math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2))
    if se == 0:
        return 0.0
    return (p1 - p2) / se


def ztest_one(k: int, n: int, p0: float) -> Optional[float]:
    """z d'une proportion observée contre une valeur de référence p0."""
    if n <= 0 or p0 <= 0 or p0 >= 1:
        return None
    se = math.sqrt(p0 * (1 - p0) / n)
    return (k / n - p0) / se


def verdict(n1: int, n2: Optional[int], z: Optional[float]) -> str:
    """'net' | 'tendance' | 'aucun' | 'insuffisant' selon la règle 30 / 15-29 / < 15."""
    nmin = n1 if n2 is None else min(n1, n2)
    if z is None or nmin < MIN_TREND:
        return "insuffisant"
    az = abs(z)
    if nmin >= MIN_CONCLUDE:
        if az >= Z_NET:
            return "net"
        if az >= Z_TREND:
            return "tendance"
        return "aucun"
    # 15-29 occasions : tendance au mieux
    if az >= Z_TREND:
        return "tendance"
    return "aucun"


def wilson(k: int, n: int, z: float = 1.96) -> Tuple[float, float]:
    if n == 0:
        return (0.0, 1.0)
    p = k / n
    den = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / den
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return (max(0.0, centre - half), min(1.0, centre + half))


# ---------------------------------------------------------------------------
# Calculs
# ---------------------------------------------------------------------------

_CACHE: Dict[tuple, dict] = {}
_CACHE_MAX = 4000


def _cache_key(db, filters: dict, table: str) -> tuple:
    return (id(db), db.version, table, tuple(sorted((k, str(v)) for k, v in (filters or {}).items())))


def compute_many(db, filters: dict, table: str) -> Dict[str, dict]:
    """Toutes les stats d'une table pour une population, en UNE requête (un seul parcours de la table)."""
    key = _cache_key(db, filters, table)
    hit = _CACHE.get(key)
    if hit is not None:
        return hit
    stats = [s for s in STATS if s.table == table]
    where, params = build_where(filters, table)
    exprs = []
    for s in stats:
        exprs.append("SUM(CASE WHEN (%s) THEN 1 ELSE 0 END)" % s.opp)
        exprs.append("SUM(CASE WHEN (%s) AND (%s) THEN 1 ELSE 0 END)" % (s.opp, s.succ))
    sql = "SELECT %s FROM %s WHERE %s" % (", ".join(exprs), table, where)
    row = db.conn.execute(sql, params).fetchone()
    out = {}
    for i, s in enumerate(stats):
        n = int(row[2 * i] or 0)
        k = int(row[2 * i + 1] or 0)
        lo, hi = wilson(k, n)
        out[s.code] = {"code": s.code, "n": n, "k": k, "pct": (k / n if n else None), "lo": lo, "hi": hi}
    if len(_CACHE) > _CACHE_MAX:
        _CACHE.clear()
    _CACHE[key] = out
    return out


def compute_stat(db, stat: Stat, filters: dict) -> dict:
    return dict(compute_many(db, filters, stat.table)[stat.code])


def compute_all(db, filters: dict, codes: Optional[List[str]] = None) -> List[dict]:
    out = []
    by_table = {t: compute_many(db, filters, t) for t in (D, H)}
    for s in STATS:
        if codes and s.code not in codes:
            continue
        r = dict(by_table[s.table][s.code])
        r.update(s.to_dict())
        out.append(r)
    return out


def compare(db, stat: Stat, fa: dict, fb: dict, label_a="A", label_b="B", gto: Optional[dict] = None) -> dict:
    a = compute_stat(db, stat, fa)
    b = compute_stat(db, stat, fb)
    z = ztest(a["k"], a["n"], b["k"], b["n"])
    v = verdict(a["n"], b["n"], z)
    r = {"code": stat.code, "label": stat.label, "short": stat.short, "street": stat.street, "group": stat.group,
         "desc": stat.desc, "higher": stat.higher,
         "a": a, "b": b, "label_a": label_a, "label_b": label_b, "z": z, "verdict": v,
         "diff": (a["pct"] - b["pct"]) if (a["pct"] is not None and b["pct"] is not None) else None}
    g = (gto or {}).get(stat.code)
    if g and g.get("pct") is not None:
        zg = ztest_one(a["k"], a["n"], g["pct"])
        r["gto"] = {"pct": g["pct"], "n_sims": g.get("n_sims"), "lines": g.get("lines"), "z": zg, "verdict": verdict(a["n"], None, zg),
                    "diff": (a["pct"] - g["pct"]) if a["pct"] is not None else None}
    return r


def compare_all(db, fa: dict, fb: dict, label_a="A", label_b="B", codes=None, gto: Optional[dict] = None) -> List[dict]:
    return [compare(db, s, fa, fb, label_a, label_b, gto) for s in STATS if not codes or s.code in codes]


def by_bucket(db, stat: Stat, filters: dict, column: str = "facing_bucket") -> List[dict]:
    """Répartition d'une stat par taille de mise (face à une mise : facing_bucket ; mise : size_bucket)."""
    out = []
    for b in ("S", "M", "L", "XL", "OB"):
        f = dict(filters)
        f[column] = b
        r = compute_stat(db, stat, f)
        r["bucket"] = b
        r["bucket_label"] = BUCKET_LABEL[b]
        r["breakeven"] = BREAKEVEN_FOLD.get(b) if stat.code.startswith("fold") else None
        if r["breakeven"] and r["n"]:
            z = ztest_one(r["k"], r["n"], r["breakeven"])
            r["z_vs_breakeven"] = z
            r["verdict_vs_breakeven"] = verdict(r["n"], None, z)
        out.append(r)
    return out


def bet_sizes(db, stat: Stat, filters: dict) -> List[dict]:
    """Pour une stat de mise : répartition des tailles choisies parmi les mises effectuées."""
    where, params = build_where(filters, "decisions")
    sql = ("SELECT size_bucket AS bucket, COUNT(*) AS n FROM decisions WHERE %s AND (%s) AND (%s) "
           "GROUP BY size_bucket" % (where, stat.opp, stat.succ))
    rows = db.conn.execute(sql, params).fetchall()
    tot = sum(r["n"] for r in rows) or 1
    out = []
    for b in ("S", "M", "L", "XL", "OB"):
        n = next((r["n"] for r in rows if r["bucket"] == b), 0)
        out.append({"bucket": b, "bucket_label": BUCKET_LABEL[b], "n": n, "share": n / tot})
    return out


def by_position(db, stat: Stat, filters: dict) -> List[dict]:
    out = []
    for p in POSITIONS:
        f = dict(filters)
        f["position"] = [p]
        r = compute_stat(db, stat, f)
        r["position"] = p
        out.append(r)
    return out


def pool_players(db, filters: dict, min_hands: int = 100) -> List[dict]:
    """Les adversaires les plus rencontrés avec leurs stats de base (depuis les mains du hero)."""
    where, params = build_where(dict(filters, who="pool"), "hand_players")
    sql = ("SELECT player, site, COUNT(*) AS hands, ROUND(100.0*AVG(vpip),1) AS vpip, ROUND(100.0*AVG(pfr),1) AS pfr, "
           "ROUND(100.0*AVG(threebet),1) AS threebet, ROUND(SUM(net_bb)/COUNT(*)*100,1) AS bb100, "
           "ROUND(100.0*SUM(saw_sd)/MAX(1,SUM(saw_flop)),1) AS wtsd "
           "FROM hand_players WHERE %s GROUP BY player, site HAVING COUNT(*)>=? ORDER BY hands DESC LIMIT 200" % where)
    return [dict(r) for r in db.conn.execute(sql, params + [min_hands]).fetchall()]


# ---------------------------------------------------------------------------
# Sections « à la tracker » : pot (2BP = SRP, 3BP, 4BP+) × position (IP/OOP) × rôle (PFR/PFC) × rue
# ---------------------------------------------------------------------------

POT_LABEL = {"SRP": "2BP", "3BP": "3BP", "4BP+": "4BP+"}


def _sec(sid, label, codes, label_en=None, **filters):
    return {"id": sid, "label": label, "label_en": label_en or label, "codes": [c if isinstance(c, tuple) else (c, None, None) for c in codes],
            "filters": filters}


def build_sections() -> List[dict]:
    secs = [
        _sec("general", "Général", ["vpip", "pfr", "threebet", "fold_vs_3bet", "wtsd", "wsd", "wwsf", "afq"], "General"),
        _sec("preflop", "Préflop", ["rfi", "steal", "iso", "limp", "fold_vs_open", "call_open", "threebet", "squeeze",
                                     "fold_bb_steal", "threebet_bb_steal", "fold_sb_steal", "fold_vs_3bet", "call_3bet",
                                     "fourbet", "fold_vs_4bet"], "Preflop"),
    ]
    for pot in ("SRP", "3BP", "4BP+"):
        P = POT_LABEL[pot]
        if pot == "4BP+":
            # pots 4-bet : trop rares pour séparer flop et turn
            secs += [
                _sec("%s_ip_pfr" % pot, "%s IP PFR" % P,
                     ["cbet_flop", "fold_vs_raise_flop", "barrel_turn", "delayed_cbet", "fold_vs_bet_turn"],
                     pot_type=pot, in_position="yes", role="pfr"),
                _sec("%s_ip_pfc" % pot, "%s IP PFC" % P,
                     ["fold_vs_cbet_flop", "call_cbet_flop", "raise_cbet_flop", "stab_flop", "fold_vs_barrel_turn", "probe_turn"],
                     pot_type=pot, in_position="yes", role="pfc"),
                _sec("%s_oop_pfr" % pot, "%s OOP PFR" % P,
                     ["cbet_flop", "fold_vs_bet_flop", "checkraise_flop", "barrel_turn", "delayed_cbet", "fold_vs_bet_turn"],
                     pot_type=pot, in_position="no", role="pfr"),
                _sec("%s_oop_pfc" % pot, "%s OOP PFC" % P,
                     ["donk_flop", "fold_vs_cbet_flop", "call_cbet_flop", "raise_cbet_flop", "probe_turn", "fold_vs_barrel_turn"],
                     pot_type=pot, in_position="no", role="pfc"),
                _sec("%s_river" % pot, "%s River" % P,
                     ["bet_river", "triple_barrel", "fold_vs_bet_river", "call_bet_river", "raise_river", "fold_vs_triple"], pot_type=pot),
            ]
            continue
        secs += [
            _sec("%s_ip_pfr_flop" % pot, "%s IP PFR · Flop" % P,
                 ["cbet_flop", "fold_vs_raise_flop", ("fold_vs_bet_flop", "Fold vs donk bet", "Fold vs donk bet")],
                 pot_type=pot, in_position="yes", role="pfr"),
            _sec("%s_ip_pfr_turn" % pot, "%s IP PFR · Turn" % P,
                 ["barrel_turn", "delayed_cbet", ("fold_vs_bet_turn", "Fold vs lead / probe", "Fold vs lead / probe"),
                  "fold_vs_raise_turn"], pot_type=pot, in_position="yes", role="pfr"),
            _sec("%s_ip_pfc" % pot, "%s IP PFC" % P,
                 ["fold_vs_cbet_flop", "call_cbet_flop", "raise_cbet_flop", ("stab_flop", "Stab (bet vs check)", "Stab (bet vs check)"),
                  "fold_vs_barrel_turn", ("fold_vs_bet_turn", "Fold vs bet turn (delayed c-bet compris)", "Fold vs turn bet (incl. delayed c-bet)"),
                  ("probe_turn", "Float bet après check-check", "Float bet after check-check")],
                 pot_type=pot, in_position="yes", role="pfc"),
            _sec("%s_oop_pfr_flop" % pot, "%s OOP PFR · Flop" % P,
                 ["cbet_flop", ("fold_vs_bet_flop", "Check-fold vs stab", "Check-fold vs stab"),
                  ("checkraise_flop", "Check-raise vs stab", "Check-raise vs stab"), "fold_vs_raise_flop"],
                 pot_type=pot, in_position="no", role="pfr"),
            _sec("%s_oop_pfr_turn" % pot, "%s OOP PFR · Turn" % P,
                 ["barrel_turn", "delayed_cbet", ("fold_vs_bet_turn", "Check-fold vs bet turn", "Check-fold vs turn bet"),
                  "checkraise_turn", "fold_vs_raise_turn"], pot_type=pot, in_position="no", role="pfr"),
            _sec("%s_oop_pfc" % pot, "%s OOP PFC" % P,
                 ["donk_flop", "fold_vs_cbet_flop", "call_cbet_flop", ("raise_cbet_flop", "Check-raise vs c-bet", "Check-raise vs c-bet"),
                  "probe_turn", "fold_vs_barrel_turn", ("fold_vs_bet_turn", "Fold vs bet turn", "Fold vs turn bet"), "checkraise_turn"],
                 pot_type=pot, in_position="no", role="pfc"),
            _sec("%s_ip_river" % pot, "%s IP PFR/PFC · River" % P,
                 ["bet_river", "triple_barrel", "fold_vs_bet_river", "call_bet_river", "raise_river", "fold_vs_triple", "river_bluff"],
                 pot_type=pot, in_position="yes"),
            _sec("%s_oop_river" % pot, "%s OOP PFR/PFC · River" % P,
                 ["bet_river", "triple_barrel", "fold_vs_bet_river", "call_bet_river", "raise_river", "fold_vs_triple", "river_bluff"],
                 pot_type=pot, in_position="no"),
        ]
    secs.append(_sec("limp", "Pots limpés", ["cbet_flop", "stab_flop", "fold_vs_bet_flop", "bet_river", "fold_vs_bet_river"],
                     "Limped pots", pot_type="LIMP"))
    return secs


SECTIONS = build_sections()
SECTION_BY_ID = {s["id"]: s for s in SECTIONS}




# ---------------------------------------------------------------------------
# Arbre de lignes d'un spot (façon « stat checker ») : pour chaque nœud (rue, ligne d'actions
# déjà jouées, situation face à une mise ou non), la fréquence de chaque action, globale et
# par taille de mise.
# ---------------------------------------------------------------------------

ACTION_LETTER = {"bet": "B", "check": "X", "call": "C", "raise": "R", "fold": "F"}
LETTER_ORDER = {"B": 0, "X": 1, "F": 0, "C": 1, "R": 2}
BUCKETS = ("S", "M", "L", "XL", "OB")
BUCKET_LABEL = {"S": "1/3 pot (≤ 40 %)", "M": "1/2 pot (41-60 %)", "L": "3/4 pot (61-85 %)", "XL": "pot (86-120 %)", "OB": "overbet (> 120 %)"}
SECTION_STREET = {"flop": 1, "turn": 2, "river": 3}


def _spot_counts(db, filters: dict) -> dict:
    where, params = build_where(filters, "decisions")
    sql = ("SELECT street, line, facing, action, size_bucket, facing_bucket, own_size_bucket, COUNT(*) AS n FROM decisions "
           "WHERE %s AND street>0 AND action<>'' AND facing IN ('none','bet','raise') GROUP BY 1,2,3,4,5,6,7" % where)
    nodes: dict = {}
    for r in db.conn.execute(sql, params).fetchall():
        key = (r["street"], r["line"] or "", r["facing"] or "")
        nd = nodes.setdefault(key, {"n": 0, "acts": {}, "buckets": {}})
        nd["n"] += r["n"]
        act = r["action"]
        nd["acts"][act] = nd["acts"].get(act, 0) + r["n"]
        if key[2] == "none":
            bucket = r["size_bucket"]                       # répartition de tes tailles de mise
        elif key[2] == "raise" and own_bet_before(key[1]):
            bucket = r["own_size_bucket"]                   # ta mise relancée : lignes par taille de TA mise
        else:
            bucket = r["facing_bucket"]                     # face à une mise : lignes par taille de la mise adverse
        if bucket:
            b = nd["buckets"].setdefault(bucket, {"n": 0, "acts": {}})
            b["acts"][act] = b["acts"].get(act, 0) + r["n"]
            if key[2] != "none" or act in ("bet", "raise"):
                b["n"] += r["n"]
    return nodes


def own_bet_before(line: str) -> bool:
    """La dernière action du joueur sur la street en cours est un bet ou un raise."""
    seg = (line or "").split("-")[-1]
    return seg.endswith("B") or seg.endswith("R")


def _cell(k: int, n: int) -> dict:
    return {"k": k, "n": n, "pct": (k / n) if n else None}



# ---------------------------------------------------------------------------
# Matrices préflop façon tracker : open par position, défense face à l'open (position vs
# position de l'ouvreur), défense face au 3-bet (ouvreur vs 3-betteur), réaction face à un limp.
# ---------------------------------------------------------------------------

PF_POS = ["UTG", "HJ", "CO", "BTN", "SB", "BB"]


def _pf_counts(db, filters: dict) -> list:
    where, params = build_where(filters, "decisions")
    sql = ("SELECT position, raiser_pos, facing, n_callers, n_limpers, is_opener, action, COUNT(*) AS n FROM decisions "
           "WHERE %s AND street=0 AND action<>'' GROUP BY 1,2,3,4,5,6,7" % where)
    return [dict(r) for r in db.conn.execute(sql, params).fetchall()]


def _agg(rows, pred, keyf):
    out: dict = {}
    for r in rows:
        if not pred(r):
            continue
        k = keyf(r)
        d = out.setdefault(k, {"n": 0, "acts": {}})
        d["n"] += r["n"]
        d["acts"][r["action"]] = d["acts"].get(r["action"], 0) + r["n"]
    return out


def _matrix(h: dict, p: dict, row_keys, actions, label):
    rows = []
    for k in row_keys:
        hd, pd = h.get(k, {"n": 0, "acts": {}}), p.get(k, {"n": 0, "acts": {}})
        if hd["n"] == 0 and pd["n"] == 0:
            continue
        cells = []
        for a in actions:
            z = ztest(hd["acts"].get(a, 0), hd["n"], pd["acts"].get(a, 0), pd["n"])
            cells.append({"action": a, "hero": _cell(hd["acts"].get(a, 0), hd["n"]), "pop": _cell(pd["acts"].get(a, 0), pd["n"]),
                          "z": z, "verdict": verdict(hd["n"], pd["n"], z)})
        rows.append({"key": k if isinstance(k, str) else " vs ".join(k), "label": label(k), "n_hero": hd["n"], "n_pop": pd["n"], "cells": cells})
    return rows


def preflop_matrix(db, base: dict, pop: str, who_a: str = "hero") -> dict:
    hero = _pf_counts(db, dict(base, who=who_a))
    # le joueur analysé à ta place (alias, groupe, ★…) est sorti des regs comparés
    pf = dict(base, who=pop, not_who=who_a) if (who_a.startswith(("person:", "group:", "players:")) or who_a == "saved") else dict(base, who=pop)
    popr = [] if pop == "gto" else _pf_counts(db, pf)   # GTO préflop : à brancher (pas de sim préflop)
    pos_order = {p: i for i, p in enumerate(PF_POS)}
    # 1) open : premier à parler, personne n'est entré
    pred_open = lambda r: r["facing"] == "unopened"
    ho, po = _agg(hero, pred_open, lambda r: r["position"]), _agg(popr, pred_open, lambda r: r["position"])
    open_rows = _matrix(ho, po, [p for p in PF_POS if p != "BB"], ["raise"], lambda k: k)
    # 2) défense face à un open sans caller devant
    pred_def = lambda r: r["facing"] == "open" and r["n_callers"] == 0 and r["n_limpers"] == 0 and r["raiser_pos"]
    keyf = lambda r: (r["position"], r["raiser_pos"])
    hd, pd = _agg(hero, pred_def, keyf), _agg(popr, pred_def, keyf)
    pairs = sorted(set(hd) | set(pd), key=lambda k: (-pos_order.get(k[0], -1), pos_order.get(k[1], 9)))
    # l'ouvreur parle forcément avant le défenseur préflop : on écarte les paires impossibles (SB vs BB, BTN vs SB…)
    pairs = [k for k in pairs if k[0] in pos_order and k[1] in pos_order and pos_order[k[1]] < pos_order[k[0]]]
    def_rows = _matrix(hd, pd, pairs, ["fold", "call", "raise"], lambda k: "%s vs %s" % k)
    # 3) l'ouvreur face au 3-bet
    pred_3b = lambda r: r["facing"] == "3bet" and r["is_opener"] == 1 and r["n_limpers"] == 0 and r["raiser_pos"]
    # regroupé par position de l'ouvreur et position relative du 3-betteur (IP / OOP postflop),
    # sinon les échantillons par paire de positions sont trop petits
    post_order = {p: i for i, p in enumerate(["SB", "BB", "UTG", "HJ", "CO", "BTN"])}

    def key3(r):
        ip = post_order.get(r["raiser_pos"], 0) > post_order.get(r["position"], 0)
        return (r["position"], "IP" if ip else "OOP")

    h3, p3 = _agg(hero, pred_3b, key3), _agg(popr, pred_3b, key3)
    pairs3 = [(p, side) for p in PF_POS for side in ("IP", "OOP") if (p, side) in h3 or (p, side) in p3]
    v3_rows = _matrix(h3, p3, pairs3, ["fold", "call", "raise"], lambda k: "%s vs 3-bet %s" % k)
    # 4) face à un ou plusieurs limpers (pot non relancé)
    pred_limp = lambda r: r["facing"] == "limped"
    hl, pl = _agg(hero, pred_limp, lambda r: r["position"]), _agg(popr, pred_limp, lambda r: r["position"])
    limp_rows = _matrix(hl, pl, PF_POS, ["raise", "call", "check", "fold"], lambda k: k)
    # 5) après avoir ouvert et pris un call : rien (postflop) ; face au 4-bet
    pred_4b = lambda r: r["facing"] == "4bet+" and r["n_limpers"] == 0 and r["raiser_pos"]
    h4, p4 = _agg(hero, pred_4b, lambda r: r["position"]), _agg(popr, pred_4b, lambda r: r["position"])
    v4_rows = _matrix(h4, p4, PF_POS, ["fold", "call", "raise"], lambda k: k)
    return {"open": open_rows, "defense": def_rows, "vs3bet": v3_rows, "vs_limp": limp_rows, "vs4bet": v4_rows}
