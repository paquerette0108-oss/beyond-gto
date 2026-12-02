"""Parseur des historiques Winamax (cash game et expresso/tournois, texte)."""
from __future__ import annotations

import re
from typing import List, Optional, Tuple

from ..model import Hand
from .builder import HandBuilder
from .common import parse_amount, parse_cards, split_hands, to_utc_iso, variant_from_text

HEADER_RE = re.compile(
    r"^Winamax Poker - (?P<game>CashGame|Tournament[^\n]*?|Expresso[^\n]*?|Sit&Go[^\n]*?|[^\n-]+?) - HandId: #(?P<id>[\d\-]+) - "
    r"(?P<variant>[^\(\n]+?) \((?P<stakes>[^)]*)\) - (?P<date>\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2}) ?(?P<tz>[A-Z]{2,5})?",
    re.M)
TABLE_RE = re.compile(r"^Table: '(?P<table>[^']*)' (?P<max>\d+)-max(?: \((?P<money>[^)]*)\))? Seat #(?P<btn>\d+) is the button", re.M)
SEAT_RE = re.compile(r"^Seat (?P<seat>\d+): (?P<name>.+?) \((?P<stack>[^)]*?)\)\s*$", re.M)
SECTION_RE = re.compile(r"^\*\*\* (?P<name>[A-Z\- /]+?) \*\*\*(?P<rest>.*)$")
DEALT_RE = re.compile(r"^Dealt to (?P<name>.+?) \[(?P<cards>[^\]]+)\]")
ACTION_RE = re.compile(
    r"^(?P<name>.+?) (?P<act>posts small blind|posts big blind|posts ante|posts dead blind|posts|denies|folds|checks|calls|bets|raises|collected|shows|mucks|doesn't show)"
    r"(?P<rest>.*)$")
AMT_RE = re.compile(r"(\d[\d\s]*(?:[.,]\d+)?)\s*(?:€|\$|£)?")
SUMMARY_SEAT_RE = re.compile(r"^Seat (?P<seat>\d+): (?P<name>.+?)(?: \((?P<pos>small blind|big blind|button|dealer)\))? (?P<rest>showed \[(?P<cards>[^\]]+)\].*|.*)$")
TOTAL_RE = re.compile(r"^Total pot (?P<pot>[^|]+?)\s*\|\s*(?:No rake|Rake) ?(?P<rake>[^\n]*)$")

SITE = "winamax"


def _amounts(s: str) -> List[float]:
    return [parse_amount(m) for m in AMT_RE.findall(s)]


def parse_file_text(text: str) -> Tuple[List[Hand], List[str]]:
    hands, warnings = [], []
    for block in split_hands(text, HEADER_RE):
        try:
            h, w = parse_block(block)
            if h is not None:
                hands.append(h)
            warnings.extend(w)
        except Exception as e:  # une main illisible ne doit pas bloquer le fichier
            warnings.append("main illisible : %s" % e)
    return hands, warnings


def parse_block(block: str) -> Tuple[Optional[Hand], List[str]]:
    m = HEADER_RE.search(block)
    if not m:
        return None, ["en-tête absent"]
    game = m.group("game")
    is_cash = game.startswith("CashGame")
    stakes = m.group("stakes")
    amts = _amounts(stakes)
    sb, bb, ante = 0.0, 0.0, 0.0
    if len(amts) >= 3:          # ante/sb/bb
        ante, sb, bb = amts[0], amts[1], amts[2]
    elif len(amts) == 2:
        sb, bb = amts
    elif len(amts) == 1:
        bb = amts[0]
    ts, tz = to_utc_iso(m.group("date"), m.group("tz") or "UTC")
    currency = "EUR" if "€" in block else ("USD" if "$" in block else "chips")
    hand = Hand(hand_id="%s-%s" % (SITE, m.group("id")), site=SITE, variant=variant_from_text(m.group("variant")),
                game="cash" if is_cash else "tournament", currency=currency, sb=sb, bb=bb, ante=ante,
                ts=ts, tz=tz, raw=block)
    tm = TABLE_RE.search(block)
    if tm:
        hand.table = tm.group("table")
        hand.max_seats = int(tm.group("max"))
        hand.button_seat = int(tm.group("btn"))
    b = HandBuilder(hand)

    lines = block.split("\n")
    section = "header"
    hero_cards = None
    for line in lines:
        line = line.strip()
        if not line:
            continue
        sm = SECTION_RE.match(line)
        if sm:
            name = sm.group("name").strip()
            rest = sm.group("rest")
            if name.startswith("ANTE") or name.startswith("BLINDS"):
                section = "blinds"
                b.new_street("preflop")
            elif name.startswith("PRE"):
                section = "preflop"
                b.new_street("preflop")
            elif name == "FLOP":
                section = "flop"
                b.new_street("flop", parse_cards(rest))
            elif name == "TURN":
                section = "turn"
                b.new_street("turn", parse_cards(rest))
            elif name == "RIVER":
                section = "river"
                b.new_street("river", parse_cards(rest))
            elif name.startswith("SHOW"):
                section = "showdown"
            elif name == "SUMMARY":
                section = "summary"
            continue
        if section == "header":
            sm2 = SEAT_RE.match(line)
            if sm2:
                b.add_player(int(sm2.group("seat")), sm2.group("name"), parse_amount(sm2.group("stack")))
            continue
        if section == "summary":
            tm2 = TOTAL_RE.match(line)
            if tm2:
                hand.pot_total = parse_amount(tm2.group("pot"))
                hand.rake = parse_amount(tm2.group("rake"))
                continue
            if line.startswith("Board:"):
                cards = parse_cards(line)
                if cards and len(cards) >= len(hand.board):
                    hand.board = cards
                continue
            ssm = SUMMARY_SEAT_RE.match(line)
            if ssm and ssm.group("cards"):
                b.set_cards(ssm.group("name"), parse_cards(ssm.group("cards")))
            continue
        dm = DEALT_RE.match(line)
        if dm:
            cards = parse_cards(dm.group("cards"))
            hero_cards = cards
            b.set_hero(dm.group("name"), cards)
            continue
        am = ACTION_RE.match(line)
        if not am:
            continue
        name, act, rest = am.group("name"), am.group("act"), am.group("rest")
        allin = "all-in" in rest
        nums = _amounts(rest)
        if act == "posts small blind":
            b.post(name, "post_sb", nums[0] if nums else sb, allin)
        elif act == "posts big blind":
            b.post(name, "post_bb", nums[0] if nums else bb, allin)
        elif act == "posts ante":
            b.post(name, "post_ante", nums[0] if nums else ante, allin)
        elif act in ("posts dead blind", "posts"):
            b.post(name, "post_dead", nums[0] if nums else 0.0, allin)
        elif act == "folds":
            b.fold(name)
        elif act == "checks":
            b.check(name)
        elif act == "calls":
            b.call(name, nums[0] if nums else 0.0, allin)
        elif act == "bets":
            b.bet(name, nums[0] if nums else 0.0, allin)
        elif act == "raises":
            # "raises 0.20€ to 0.30€" : montant ajouté puis total
            if len(nums) >= 2:
                b.raise_to(name, nums[1], allin)
            elif nums:
                b.raise_to(name, 0.0, allin, added=nums[0])
        elif act == "collected":
            b.collect(name, nums[0] if nums else 0.0)
        elif act == "shows":
            cards = parse_cards(rest.split("(")[0])
            b.set_cards(name, cards)
            p = b.player(name)
            if p:
                p.showed = True
        # mucks / doesn't show / denies : rien à faire

    # variante confirmée par le nombre de cartes du hero
    if hero_cards:
        hand.variant = variant_from_text(m.group("variant"), len(hero_cards))
    # joueurs sans cartes distribuées : Winamax ne liste que les joueurs à table ; on considère
    # qu'un joueur qui n'a ni blinde ni action préflop n'a pas reçu de cartes (sit out)
    acted = {a.player for a in hand.actions}
    for p in hand.players:
        if p.name not in acted and not p.is_hero:
            p.dealt = False
    h = b.finish()
    return h, b.warnings
