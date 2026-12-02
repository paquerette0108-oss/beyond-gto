"""Parseur du format Unibet (texte, anonyme : « pseudo[Unibet_xxxx] »).

Particularités : « Dealt in X » = cartes distribuées non visibles, « Dealt to X [..] » = cartes
connues (hero, ou adversaire montré au showdown, écrit avant le préflop) ; « X wins N » inclut la
part non suivie rendue ; le résumé donne « bet N and won M, net result ».
Le hero est le joueur « Dealt to » dans le plus grand nombre de mains du fichier.
"""
from __future__ import annotations

import re
from collections import Counter
from typing import List, Optional, Tuple

from ..model import Hand
from .builder import HandBuilder
from .common import parse_amount, parse_cards, split_hands, to_utc_iso, variant_from_text

SITE = "unibet"
HEADER_RE = re.compile(
    r"^Unibet Hand #(?P<id>\d+) - (?P<stakes>[^-]+?) - (?P<variant>[^-]+?) - (?P<tz>[A-Z]{2,5}) (?P<time>\d{2}:\d{2}:\d{2}) (?P<date>\d{4}/\d{2}/\d{2})",
    re.M)
TABLE_RE = re.compile(r"^Table \"(?P<table>[^\"]*)\" (?P<max>\d+)-max", re.M)
SEAT_RE = re.compile(r"^Seat (?P<seat>\d+): (?P<name>.+?) \((?P<stack>[^)]*)\)\s*$")
SECTION_RE = re.compile(r"^\*\*\* (?P<name>[A-Za-z ]+?) \*\*\*(?P<rest>.*)$")
DEALT_RE = re.compile(r"^Dealt to (?P<name>.+) \[(?P<cards>[^\[\]]+)\]\s*$")
ACTION_RE = re.compile(
    r"^(?P<name>.+?) (?P<act>has the button|posts small blind|posts big blind|posts ante|posts dead blind|posts|folds|checks|calls|bets|raises|wins|shows|mucks|does not show|sits out)(?P<rest>.*)$")
AMT_RE = re.compile(r"€?(\d[\d,]*(?:\.\d+)?)")
TOTAL_RE = re.compile(r"^Total pot (?P<pot>\S+)(?: Rake (?P<rake>\S+))?")


def _amounts(s: str) -> List[float]:
    return [parse_amount(x) for x in AMT_RE.findall(s)]


def _name_part(line: str, act: str) -> Tuple[str, str]:
    """Coupe « nom[Unibet_x] action reste » au DERNIER mot d'action (les pseudos peuvent contenir des espaces)."""
    i = line.rfind(" " + act)
    return line[:i], line[i + len(act) + 1:]


def parse_file_text(text: str) -> Tuple[List[Hand], List[str]]:
    hands, warnings, dealt_counts = [], [], Counter()
    for block in split_hands(text, HEADER_RE):
        try:
            h, w, dealt_to = parse_block(block)
            if h is not None:
                hands.append(h)
                dealt_counts.update(dealt_to)
            warnings.extend(w)
        except Exception as e:
            warnings.append("main illisible : %s" % e)
    if hands and dealt_counts:
        hero = dealt_counts.most_common(1)[0][0]
        for h in hands:
            for p in h.players:
                p.is_hero = p.name == hero
                if p.hole_cards and not p.is_hero:
                    p.showed = True
    return hands, warnings


def parse_block(block: str) -> Tuple[Optional[Hand], List[str], List[str]]:
    m = HEADER_RE.search(block)
    if not m:
        return None, ["en-tête absent"], []
    amts = _amounts(m.group("stakes"))
    sb, bb = (amts[0], amts[1]) if len(amts) >= 2 else (0.0, amts[0] if amts else 0.0)
    ts, tz = to_utc_iso("%s %s" % (m.group("date"), m.group("time")), m.group("tz"))
    currency = "EUR" if "€" in block else ("USD" if "$" in block else "chips")
    hand = Hand(hand_id="%s-%s" % (SITE, m.group("id")), site=SITE, variant=variant_from_text(m.group("variant")),
                game="cash", currency=currency, sb=sb, bb=bb, ts=ts, tz=tz, raw=block)
    tm = TABLE_RE.search(block)
    if tm:
        hand.table = tm.group("table")
        hand.max_seats = int(tm.group("max"))
    b = HandBuilder(hand)
    section = "header"
    dealt_to = []
    n_cards = None
    for line in block.split("\n"):
        line = line.strip()
        if not line:
            continue
        sm = SECTION_RE.match(line)
        if sm:
            name = sm.group("name").strip().lower()
            rest = sm.group("rest")
            if name == "seated players":
                section = "seats"
            elif name == "blinds and button":
                section = "blinds"
                b.new_street("preflop")
            elif name == "hole cards":
                section = "hole"
            elif name == "preflop":
                section = "preflop"
                b.new_street("preflop")
            elif name == "flop":
                section = "flop"
                b.new_street("flop", parse_cards(rest))
            elif name == "turn":
                section = "turn"
                b.new_street("turn", parse_cards(rest))
            elif name == "river":
                section = "river"
                b.new_street("river", parse_cards(rest))
            elif name == "showdown":
                section = "showdown"
            elif name == "summary":
                section = "summary"
            continue
        if section == "seats":
            s2 = SEAT_RE.match(line)
            if s2:
                b.add_player(int(s2.group("seat")), s2.group("name"), parse_amount(s2.group("stack")))
            continue
        if section == "summary":
            t2 = TOTAL_RE.match(line)
            if t2:
                hand.pot_total = parse_amount(t2.group("pot"))
                hand.rake = parse_amount(t2.group("rake") or "0")
            continue
        if section == "hole":
            dm = DEALT_RE.match(line)
            if dm:
                cards = parse_cards(dm.group("cards"))
                b.set_cards(dm.group("name"), cards)
                dealt_to.append(dm.group("name"))
                n_cards = n_cards or len(cards)
            continue
        if line.startswith("Uncalled bet returned to "):
            i = line.rfind(":")
            nums = _amounts(line[i + 1:])
            if nums:
                b.uncalled_return(line[len("Uncalled bet returned to "):i], nums[0])
            continue
        am = ACTION_RE.match(line)
        if not am:
            continue
        act = am.group("act")
        name, rest = _name_part(line, act)
        allin = "all-in" in rest
        nums = _amounts(rest)
        if act == "has the button":
            p = b.player(name)
            if p:
                hand.button_seat = p.seat
        elif act == "posts small blind":
            b.post(name, "post_sb", nums[0] if nums else sb, allin)
        elif act == "posts big blind":
            b.post(name, "post_bb", nums[0] if nums else bb, allin)
        elif act == "posts ante":
            b.post(name, "post_ante", nums[0] if nums else 0.0, allin)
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
            if len(nums) >= 2:
                b.raise_to(name, nums[1], allin)
            elif nums:
                b.raise_to(name, 0.0, allin, added=nums[0])
        elif act == "wins":
            b.collect(name, nums[0] if nums else 0.0)
        elif act == "shows":
            cards = parse_cards(rest.split("]")[0]) if "[" in rest else []
            b.set_cards(name, cards)
            p = b.player(name)
            if p:
                p.showed = True
    if n_cards:
        hand.variant = variant_from_text(m.group("variant"), n_cards)
    acted = {a.player for a in hand.actions}
    for p in hand.players:
        if p.name not in acted and p.name not in dealt_to:
            p.dealt = False
    h = b.finish()
    return h, b.warnings, dealt_to
