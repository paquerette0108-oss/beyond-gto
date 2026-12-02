"""Transforme une main en enregistrements de décision (une ligne par action à un point de
décision) et en lignes joueur-main. Toutes les stats de l'application sont des agrégats
de ces deux tables : aucune statistique n'est calculée ailleurs.
"""
from __future__ import annotations

from typing import Dict, List, Optional

from .model import Hand, STREET_IDX

POST_KINDS = ("post_sb", "post_bb", "post_ante", "post_dead")


def size_bucket(pct: Optional[float]) -> str:
    if pct is None:
        return ""
    if pct <= 0.40:
        return "S"       # ≤ 40 %
    if pct <= 0.60:
        return "M"       # 41-60 %
    if pct <= 0.85:
        return "L"       # 61-85 %
    if pct <= 1.20:
        return "XL"      # 86-120 %
    return "OB"          # overbet


def postflop_order(hand: Hand) -> List[str]:
    """Ordre d'action postflop : SB, BB, puis les autres, le bouton en dernier."""
    dealt = sorted(hand.dealt_players(), key=lambda p: p.seat)
    seats = [p.seat for p in dealt]
    n = len(dealt)
    if n == 0:
        return []
    if hand.button_seat in seats:
        bi = seats.index(hand.button_seat)
    else:
        bi = max((i for i, s in enumerate(seats) if s < hand.button_seat), default=n - 1)
    order = [dealt[(bi + 1 + i) % n].name for i in range(n)]  # SB d'abord ... BTN dernier
    return order


def derive(hand: Hand) -> Dict[str, list]:
    """Renvoie {'decisions': [...], 'players': [...]} sous forme de dicts prêts pour SQLite."""
    hero = hand.hero
    hero_name = hero.name if hero else None
    bb = hand.bb or 1.0
    dealt = [p for p in hand.dealt_players()]
    names_dealt = {p.name for p in dealt}
    pos = {p.name: p.position for p in dealt}
    n_dealt = len(dealt)
    post_order = postflop_order(hand)

    decisions: List[dict] = []
    pstate: Dict[str, dict] = {p.name: {
        "vpip": 0, "pfr": 0, "threebet": 0, "faced_open": 0, "limp": 0, "rfi": 0, "rfi_opp": 0,
        "saw_flop": 0, "saw_sd": 0, "won_sd": 0, "river_bet_called": 0, "river_bet_called_won": 0,
        "folded_street": "", "pf_first": "", "cbet_flop": 0, "allin": 0,
    } for p in dealt}

    active = set(names_dealt)
    pot = 0.0
    street_inv: Dict[str, float] = {n: 0.0 for n in names_dealt}
    # préflop
    raises = 0
    limpers = 0
    callers = 0
    last_raiser: Optional[str] = None
    raisers: List[str] = []
    pfa: Optional[str] = None
    # postflop
    cur_street = "preflop"
    street_bets = 0
    street_last_aggr: Optional[str] = None
    street_last_size: Optional[float] = None
    street_checked: set = set()
    street_acted: set = set()
    flop_cbet_by: Optional[str] = None
    flop_bet = False
    turn_bet = False
    turn_barrel_by: Optional[str] = None
    river_bets: List[tuple] = []   # (bettor, called_by)
    seq = 0
    flop_players: List[str] = []   # joueurs qui voient le flop (matchup quand ils sont deux)

    def n_active():
        return len(active)

    def in_position(name: str) -> int:
        order = [n for n in post_order if n in active]
        return 1 if order and order[-1] == name else 0

    # ligne d'actions postflop de chaque joueur, façon tracker : « B-BC » = flop bet, turn bet puis call
    LETTER = {"bet": "B", "raise": "R", "check": "X", "call": "C", "fold": "F"}
    pline: Dict[str, List[str]] = {n: [] for n in names_dealt}
    own_last_size: Dict[str, Optional[float]] = {n: None for n in names_dealt}
    total_inv: Dict[str, float] = {n: 0.0 for n in names_dealt}   # argent déjà engagé dans la main (blinds comprises)

    for a in hand.actions:
        if a.player not in names_dealt:
            continue
        if a.street != cur_street:
            # nouvelle rue
            cur_street = a.street
            if cur_street != "preflop":
                for n in pline:
                    pline[n].append("")
                for n in own_last_size:
                    own_last_size[n] = None
            for n in street_inv:
                street_inv[n] = 0.0
            street_bets = 0
            street_last_aggr = None
            street_last_size = None
            street_checked = set()
            street_acted = set()
            if cur_street == "flop":
                for n in active:
                    pstate[n]["saw_flop"] = 1
                flop_players[:] = sorted(active)
        if a.kind in POST_KINDS:
            pot += a.amount
            total_inv[a.player] = total_inv.get(a.player, 0.0) + a.amount
            if a.kind in ("post_sb", "post_bb"):
                street_inv[a.player] += a.amount
            continue
        name = a.player
        st = STREET_IDX.get(a.street, 0)
        pot_before = pot
        rec = {
            "hand_id": hand.hand_id, "site": hand.site, "variant": hand.variant, "ts": hand.ts,
            "player": name, "is_hero": 1 if name == hero_name else 0, "position": pos.get(name, ""),
            "n_dealt": n_dealt, "street": st, "seq": seq, "n_active": n_active(),
            "hero_in_hand": 1 if (hero_name in active and name != hero_name) else 0,
            "in_position": in_position(name) if st > 0 else 0,
            "facing": "", "facing_size": None, "facing_bucket": "", "facing_by_hero": 0,
            "n_limpers": limpers, "n_callers": callers, "raiser_pos": pos.get(last_raiser, "") if last_raiser else "",
            "is_pfa": 0, "is_opener": 0, "is_3bettor": 0, "checked_before": 0, "pfa_checked": 0, "first_to_act": 0,
            "flop_cbet_happened": 0, "turn_barrel_happened": 0, "flop_checked_through": 0,
            "pfa_in_hand": 1 if (pfa in active) else 0, "aggr_is_pfa": 0,
            "pot_type": ("LIMP" if raises == 0 else ("SRP" if raises == 1 else ("3BP" if raises == 2 else "4BP+"))) if st > 0 else "",
            "pfa_ip": (1 if (st > 0 and pfa and in_position(pfa)) else 0),
            "line": "-".join(pline[name]) if st > 0 else "",
            "invested_before_bb": round(total_inv.get(name, 0.0) / bb, 2),
            "own_size_bucket": size_bucket(own_last_size[name]) if (st > 0 and own_last_size[name] is not None) else "",
            "action": "", "amount": a.to_amount, "amount_bb": round(a.to_amount / bb, 2), "size": None,
            "size_bucket": "", "allin": 1 if a.allin else 0, "pot_before": round(pot_before, 4),
            "pot_before_bb": round(pot_before / bb, 2),
        }
        seq += 1
        if st == 0:
            if raises == 0:
                rec["facing"] = "unopened" if limpers == 0 else "limped"
            elif raises == 1:
                rec["facing"] = "open"
            elif raises == 2:
                rec["facing"] = "3bet"
            else:
                rec["facing"] = "4bet+"
            rec["facing_by_hero"] = 1 if (last_raiser == hero_name and name != hero_name) else 0
            rec["is_opener"] = 1 if (raisers and raisers[0] == name) else 0
            rec["is_3bettor"] = 1 if (len(raisers) >= 2 and raisers[1] == name) else 0
            if raises >= 1 and last_raiser:
                rec["facing_size"] = round(street_inv.get(last_raiser, 0.0) / bb, 2)   # taille de la relance en bb
        else:
            if street_bets == 0:
                rec["facing"] = "none"
            elif street_bets == 1:
                rec["facing"] = "bet"
            elif street_bets == 2:
                rec["facing"] = "raise"
            else:
                rec["facing"] = "3bet+"
            rec["facing_by_hero"] = 1 if (street_last_aggr == hero_name and name != hero_name) else 0
            rec["aggr_is_pfa"] = 1 if (street_last_aggr is not None and street_last_aggr == pfa) else 0
            rec["facing_size"] = street_last_size
            rec["facing_bucket"] = size_bucket(street_last_size) if street_last_size is not None else ""
            rec["is_pfa"] = 1 if name == pfa else 0
            rec["checked_before"] = 1 if name in street_checked else 0
            rec["pfa_checked"] = 1 if (pfa in street_checked and name != pfa) else 0
            rec["first_to_act"] = 1 if not street_acted else 0
            rec["flop_cbet_happened"] = 1 if flop_cbet_by else 0
            rec["turn_barrel_happened"] = 1 if turn_barrel_by else 0
            rec["flop_checked_through"] = 0 if flop_bet else 1
            rec["is_opener"] = 1 if (raisers and raisers[0] == name) else 0
            rec["is_3bettor"] = 1 if (len(raisers) >= 2 and raisers[1] == name) else 0

        kind = a.kind
        if kind == "fold":
            rec["action"] = "fold"
            active.discard(name)
            pstate[name]["folded_street"] = a.street
            if st == 3 and river_bets and river_bets[-1][0] != name:
                pass
        elif kind == "check":
            rec["action"] = "check"
            street_checked.add(name)
        elif kind == "call":
            rec["action"] = "call"
            pot += a.amount
            street_inv[name] += a.amount
            if st == 0:
                pstate[name]["vpip"] = 1
                if raises == 0:
                    limpers += 1
                    pstate[name]["limp"] = 1
                else:
                    callers += 1
                if not pstate[name]["pf_first"]:
                    pstate[name]["pf_first"] = "limp" if raises == 0 else ("call_open" if raises == 1 else "call_%s" % rec["facing"])
            else:
                if st == 3 and street_bets >= 1 and street_last_aggr:
                    river_bets.append((street_last_aggr, name))
        elif kind in ("bet", "raise"):
            rec["action"] = "bet" if (st > 0 and street_bets == 0) else "raise"
            added = a.amount
            if st == 0:
                rec["size"] = round(a.to_amount / bb, 2)      # taille en bb
                raises += 1
                callers = 0
                last_raiser = name
                raisers.append(name)
                pfa = name
                pstate[name]["vpip"] = 1
                pstate[name]["pfr"] = 1
                if raises == 2:
                    pstate[name]["threebet"] = 1
                if not pstate[name]["pf_first"]:
                    pstate[name]["pf_first"] = ("rfi" if limpers == 0 else "iso") if raises == 1 else ("3bet" if raises == 2 else "4bet+")
            else:
                call_amt = max(0.0, (street_inv.get(street_last_aggr, 0.0) if street_last_aggr else 0.0) - street_inv[name])
                base = pot_before + call_amt
                rec["size"] = round((added - call_amt) / base, 3) if base > 0 else None
                rec["size_bucket"] = size_bucket(rec["size"])
                street_bets += 1
                street_last_aggr = name
                street_last_size = rec["size"]
                if st == 1 and name == pfa and street_bets == 1 and not flop_cbet_by:
                    flop_cbet_by = name
                    pstate[name]["cbet_flop"] = 1
                if st == 1:
                    flop_bet = True
                if st == 2:
                    turn_bet = True
                    if name == pfa and flop_cbet_by == name and street_bets == 1:
                        turn_barrel_by = name
            pot += added
            street_inv[name] += added
            if a.allin:
                pstate[name]["allin"] = 1
        else:
            continue
        street_acted.add(name)
        total_inv[name] = total_inv.get(name, 0.0) + (a.amount or 0.0)
        if st > 0 and pline[name]:
            pline[name][-1] += LETTER.get(rec["action"], "")
            if rec["action"] in ("bet", "raise"):
                own_last_size[name] = rec["size"]
        decisions.append(rec)

    # matchup : nombre de joueurs au flop et, à deux, la position de l'adversaire (toutes les décisions de la main)
    n_flop = len(flop_players)
    for rec in decisions:
        rec["n_flop"] = n_flop
        rec["opp_pos"] = ""
        if n_flop == 2 and rec["player"] in flop_players:
            other = flop_players[0] if flop_players[1] == rec["player"] else flop_players[1]
            rec["opp_pos"] = pos.get(other, "")

    # showdown / résultats
    sd_players = [n for n in active] if len(active) > 1 else []
    for p in dealt:
        s = pstate[p.name]
        if p.name in sd_players:
            s["saw_sd"] = 1
            if p.collected > 0:
                s["won_sd"] = 1
    for bettor, caller in river_bets:
        s = pstate.get(bettor)
        if s is None:
            continue
        s["river_bet_called"] = 1
        if hand.player(bettor) and hand.player(bettor).collected > 0:
            s["river_bet_called_won"] = 1
    players = []
    for p in dealt:
        s = pstate[p.name]
        players.append({
            "hand_id": hand.hand_id, "site": hand.site, "variant": hand.variant, "ts": hand.ts,
            "player": p.name, "is_hero": 1 if p.name == hero_name else 0, "position": p.position,
            "n_dealt": n_dealt, "bb": bb, "stack_bb": round(p.stack / bb, 1),
            "net": p.net, "net_bb": round(p.net / bb, 3), "invested_bb": round(p.invested / bb, 3),
            "won": 1 if p.collected > 0 else 0,
            "vpip": s["vpip"], "pfr": s["pfr"], "threebet": s["threebet"], "limp": s["limp"],
            "pf_first": s["pf_first"], "saw_flop": s["saw_flop"], "saw_sd": s["saw_sd"], "won_sd": s["won_sd"],
            "cbet_flop": s["cbet_flop"], "river_bet_called": s["river_bet_called"],
            "river_bet_called_won": s["river_bet_called_won"], "allin": s["allin"],
            "folded_street": s["folded_street"],
            "cards": " ".join(p.hole_cards) if p.hole_cards else "",
            "hand_class": hand_class(p.hole_cards) if p.hole_cards and len(p.hole_cards) == 2 else "",
            "hero_in_hand": 1 if (hero_name and p.name != hero_name) else 0,
        })
    return {"decisions": decisions, "players": players}


RANK_ORDER = "AKQJT98765432"


def hand_class(cards) -> str:
    """['Ah','Kd'] -> 'AKo' ; ['Ah','Kh'] -> 'AKs' ; ['9c','9d'] -> '99'."""
    if not cards or len(cards) != 2:
        return ""
    a, b = cards
    ra, rb = a[0].upper(), b[0].upper()
    if RANK_ORDER.index(ra) > RANK_ORDER.index(rb):
        ra, rb = rb, ra
        a, b = b, a
    if ra == rb:
        return ra + rb
    return ra + rb + ("s" if a[1] == b[1] else "o")
