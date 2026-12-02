"""Parseur du format iPoker (XML) : partypoker.fr, Betclic, Unibet.fr, PMU… (réseau iPoker).

Un fichier contient un ou plusieurs blocs <root> (Hand2Note les concatène), chacun avec un
<general> de session (mise, pseudo du hero, table) et des <game> (une main).

Codes d'action observés (sum = montant) :
  0 fold · 1 petite blinde · 2 grosse blinde · 3 call (montant ajouté) · 4 check · 5 bet (montant)
  23 relance (montant TOTAL sur la rue) · 7 all-in (montant ajouté) · 15 ante · 8 blinde morte
Le fichier ne note pas la mise non suivie rendue : on la déduit (plus haute mise de la dernière
rue d'action, si elle n'est égalée par personne).
"""
from __future__ import annotations

import re
from typing import List, Optional, Tuple

from ..model import Hand
from .builder import HandBuilder
from .common import parse_amount, variant_from_text

SITE = "ipoker"
ROOT_RE = re.compile(r"<root>(.*?)</root>", re.S)
GAME_RE = re.compile(r"<game gamecode=\"(?P<code>[^\"]+)\">(?P<body>.*?)</game>", re.S)
TAG_RE = re.compile(r"<(?P<tag>\w+)>(?P<val>[^<]*)</(?P=tag)>")
PLAYER_RE = re.compile(r"<player (?P<attrs>[^>]*?)/>")
ATTR_RE = re.compile(r"(?P<k>\w+)=\"(?P<v>[^\"]*)\"")
ROUND_RE = re.compile(r"<round no=\"(?P<no>\d+)\">(?P<body>.*?)</round>", re.S)
EVENT_RE = re.compile(r"<(?P<kind>action|cards) (?P<attrs>[^>]*?)(?:/>|>(?P<text>[^<]*)</cards>)")
SUIT = {"C": "c", "D": "d", "H": "h", "S": "s"}


def _attrs(s: str) -> dict:
    return {m.group("k"): m.group("v") for m in ATTR_RE.finditer(s)}


def _cards(text: str) -> List[str]:
    out = []
    for tok in text.split():
        if tok == "X" or len(tok) < 2 or tok[0] not in SUIT:
            continue
        rank = tok[1:].replace("10", "T")
        out.append(rank + SUIT[tok[0]])
    return out


def parse_file_text(text: str) -> Tuple[List[Hand], List[str]]:
    hands, warnings = [], []
    text = text.replace("\r\n", "\n")
    roots = ROOT_RE.findall(text) or [text]
    for root in roots:
        gen_end = root.find("<game ")
        general = {m.group("tag"): m.group("val").strip() for m in TAG_RE.finditer(root[:gen_end] if gen_end > 0 else root)}
        for gm in GAME_RE.finditer(root):
            try:
                h, w = parse_game(gm.group("code"), gm.group("body"), general)
                if h is not None:
                    hands.append(h)
                warnings.extend(w)
            except Exception as e:  # une main illisible ne bloque pas le fichier
                warnings.append("main %s illisible : %s" % (gm.group("code"), e))
    return hands, warnings


def parse_game(code: str, body: str, general: dict) -> Tuple[Optional[Hand], List[str]]:
    gametype = general.get("gametype", "")
    sb = parse_amount(general.get("smallblind", "0"))
    bb = parse_amount(general.get("bigblind", "0"))
    m = re.search(r"<startdate>([^<]+)</startdate>", body)
    ts = (m.group(1).strip() if m else general.get("startdate", "")).replace(" ", "T")
    currency = general.get("currency") or general.get("tablecurrency") or ""
    is_tourney = "tournament" in gametype.lower() or general.get("tournamentcode") is not None
    hand = Hand(hand_id="%s-%s" % (SITE, code), site=SITE, variant=variant_from_text(gametype),
                game="tournament" if is_tourney else "cash", currency=currency, sb=sb, bb=bb,
                ts=ts, tz="local", raw="<game gamecode=\"%s\">%s</game>" % (code, body))
    hand.table = general.get("tablename", "")
    try:
        hand.max_seats = int(general.get("tablesize") or 6)
    except ValueError:
        hand.max_seats = 6
    b = HandBuilder(hand)
    rake = 0.0
    wins = {}
    for pm in PLAYER_RE.finditer(body):
        a = _attrs(pm.group("attrs"))
        name = a.get("name", "")
        seat = int(a.get("seat", "0") or 0)
        b.add_player(seat, name, parse_amount(a.get("chips", "0")))
        if a.get("dealer") == "1":
            hand.button_seat = seat
        rake += parse_amount(a.get("rakeamount", "0"))
        w = parse_amount(a.get("win", "0"))
        if w:
            wins[name] = w
    hero = general.get("nickname", "")
    dealt = set()
    hero_cards = None
    street_of = {0: "preflop", 1: "preflop", 2: "flop", 3: "turn", 4: "river"}
    def settle():
        """Mise non suivie rendue (jamais écrite dans le XML) : seule mise la plus haute de la rue."""
        si = b.street_invested
        if not si:
            return
        top = max(si.values())
        leaders = [n for n, v in si.items() if abs(v - top) < 1e-9]
        if len(leaders) == 1 and top > 0:
            others = [v for n, v in si.items() if n != leaders[0]]
            second = max(others) if others else 0.0
            if top - second > 1e-9:
                b.uncalled_return(leaders[0], top - second)

    for rm in ROUND_RE.finditer(body):
        no = int(rm.group("no"))
        street = street_of.get(no, "river")
        if street != b.street:
            settle()
        b.new_street(street)
        board_add = []
        for em in EVENT_RE.finditer(rm.group("body")):
            a = _attrs(em.group("attrs"))
            if em.group("kind") == "cards":
                ctype = a.get("type", "")
                cards = _cards(em.group("text") or "")
                if ctype == "Pocket":
                    dealt.add(a.get("player", ""))
                    if cards:
                        b.set_cards(a["player"], cards)
                        if a["player"] == hero:
                            hero_cards = cards
                else:
                    board_add.extend(cards)
                continue
            name = a.get("player", "")
            amt = parse_amount(a.get("sum", "0"))
            t = a.get("type", "")
            if t == "1":
                b.post(name, "post_sb", amt)
            elif t == "2":
                b.post(name, "post_bb", amt)
            elif t == "15":
                b.post(name, "post_ante", amt)
            elif t in ("8", "9"):
                b.post(name, "post_dead", amt)
            elif t == "0":
                b.fold(name)
            elif t == "4":
                b.check(name)
            elif t == "3":
                b.call(name, amt)
            elif t == "5":
                b.bet(name, amt)
            elif t == "23":
                b.raise_to(name, amt)
            elif t == "7":
                # all-in : montant ajouté ; relance si ça dépasse ce qu'il y a à suivre
                b.ensure_player(name)
                prev = b.street_invested[name]
                to_call = max(b.street_invested.values()) - prev if b.street_invested else 0.0
                if amt > to_call + 1e-9:
                    b.raise_to(name, prev + amt, allin=True)
                elif to_call > 0 and max(b.street_invested.values()) > 0 and prev == 0 and amt == 0:
                    b.fold(name)
                else:
                    b.call(name, amt, allin=True) if to_call > 0 or amt > 0 else b.bet(name, amt, allin=True)
            # autres codes (sit out, etc.) : ignorés
        if board_add:
            if no == 2:
                hand.board = board_add
            else:
                hand.board = hand.board + board_add
    settle()
    for name, w in wins.items():
        b.collect(name, w)
    hand.rake = round(rake, 4)
    if hero:
        p = b.player(hero)
        if p:
            p.is_hero = True
    for p in hand.players:
        if p.name not in dealt:
            p.dealt = False
    if hero_cards:
        hand.variant = variant_from_text(gametype, len(hero_cards))
    for p in hand.players:
        if p.hole_cards and not p.is_hero:
            p.showed = True
    h = b.finish()
    return h, b.warnings
