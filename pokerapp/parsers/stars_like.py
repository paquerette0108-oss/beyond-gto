"""Parseur du format PokerStars et de ses dérivés (GGPoker, et la plupart des rooms qui
exportent « à la PokerStars »)."""
from __future__ import annotations

import re
from typing import List, Optional, Tuple

from ..model import Hand
from .builder import HandBuilder
from .common import parse_amount, parse_cards, split_hands, to_utc_iso, variant_from_text

HEADER_RE = re.compile(
    r"^(?P<site>PokerStars|Poker|GGPoker|GG Poker|Natural8|PartyPoker|partypoker|Unibet|Betclic|PMU)?\s*"
    r"(?P<kind>Zoom |Home Game |Rush & Cash |Rush and Cash |Tournament |Spin & Go |Spin&Go )?Hand #(?P<id>[A-Za-z0-9\-]+):\s*"
    r"(?P<tourney>Tournament #\d+,[^\n]*?)?\s*(?P<variant>[^\(\n]+?)\s*\((?P<stakes>[^)]*)\)\s*-\s*"
    r"(?P<date>\d{4}/\d{2}/\d{2} \d{1,2}:\d{2}:\d{2})\s*(?P<tz>[A-Z]{2,5})?",
    re.M)
TABLE_RE = re.compile(r"^Table '(?P<table>[^']*)' (?P<max>\d+)-max(?: \([^)]*\))? Seat #(?P<btn>\d+) is the button", re.M)
SEAT_RE = re.compile(r"^Seat (?P<seat>\d+): (?P<name>.+?) \((?P<stack>[^)]*?) in chips\)(?P<out> is sitting out)?\s*$", re.M)
SECTION_RE = re.compile(r"^\*\*\* (?P<name>[A-Z\- ]+?) \*\*\*(?P<rest>.*)$")
DEALT_RE = re.compile(r"^Dealt to (?P<name>.+?)(?: \[(?P<cards>[^\]]+)\])?\s*$")
ACTION_RE = re.compile(
    r"^(?P<name>.+?): (?P<act>posts small blind|posts big blind|posts the ante|posts small & big blinds|posts dead blind|posts|"
    r"folds|checks|calls|bets|raises|shows|mucks hand|doesn't show hand|sits out|is sitting out)(?P<rest>.*)$")
COLLECT_RE = re.compile(r"^(?P<name>.+?) collected (?P<amt>[^\s]+) from (?:the )?(?:main |side )?pot")
UNCALLED_RE = re.compile(r"^Uncalled bet \((?P<amt>[^)]+)\) returned to (?P<name>.+)$")
SUMMARY_SEAT_RE = re.compile(r"^Seat (?P<seat>\d+): (?P<name>.+?)(?: \((?P<pos>small blind|big blind|button)\))? (?P<rest>(?:showed|mucked) \[(?P<cards>[^\]]+)\].*|.*)$")
TOTAL_RE = re.compile(r"^Total pot (?P<pot>[^|]+?)\s*\|\s*Rake (?P<rake>[^|\n]+)")
AMT_RE = re.compile(r"(\d[\d,]*(?:\.\d+)?)")


def _amounts(s: str) -> List[float]:
    return [parse_amount(m) for m in AMT_RE.findall(s)]


def detect_site(text: str) -> str:
    head = text[:4000]
    if "PokerStars" in head:
        return "pokerstars"
    if re.search(r"^Poker Hand #(HD|RC|TM|SG|MT|RM|OM)", head, re.M) or "GGPoker" in head or "Natural8" in head:
        return "ggpoker"
    if "partypoker" in head.lower():
        return "partypoker"
    return "stars_like"


def parse_file_text(text: str, site: Optional[str] = None) -> Tuple[List[Hand], List[str]]:
    site = site or detect_site(text)
    hands, warnings = [], []
    for block in split_hands(text, HEADER_RE):
        try:
            h, w = parse_block(block, site)
            if h is not None:
                hands.append(h)
            warnings.extend(w)
        except Exception as e:
            warnings.append("main illisible : %s" % e)
    return hands, warnings


def parse_block(block: str, site: str) -> Tuple[Optional[Hand], List[str]]:
    m = HEADER_RE.search(block)
    if not m:
        return None, ["en-tête absent"]
    kind = (m.group("kind") or "").strip().lower()
    is_tourney = bool(m.group("tourney")) or "tournament" in kind or "spin" in kind
    stakes = m.group("stakes")
    amts = _amounts(stakes)
    sb, bb, ante = 0.0, 0.0, 0.0
    if len(amts) >= 3:
        sb, bb, ante = amts[0], amts[1], amts[2]
    elif len(amts) == 2:
        sb, bb = amts
    elif len(amts) == 1:
        bb = amts[0]
    currency = "EUR" if "€" in stakes or "EUR" in stakes else ("USD" if "$" in stakes or "USD" in stakes else "chips")
    ts, tz = to_utc_iso(m.group("date"), m.group("tz") or ("UTC" if site == "ggpoker" else "local"))
    hand = Hand(hand_id="%s-%s" % (site, m.group("id")), site=site, variant=variant_from_text(m.group("variant")),
                game="tournament" if is_tourney else "cash", currency=currency, sb=sb, bb=bb, ante=ante,
                ts=ts, tz=tz, raw=block)
    tm = TABLE_RE.search(block)
    if tm:
        hand.table = tm.group("table")
        hand.max_seats = int(tm.group("max"))
        hand.button_seat = int(tm.group("btn"))
    b = HandBuilder(hand)

    section = "header"
    hero_cards = None
    board_done = False
    for line in block.split("\n"):
        line = line.strip()
        if not line:
            continue
        sm = SECTION_RE.match(line)
        if sm:
            name = sm.group("name").strip()
            rest = sm.group("rest")
            if name == "HOLE CARDS":
                section = "preflop"
                b.new_street("preflop")
            elif name in ("FLOP", "FIRST FLOP"):
                section = "flop"
                b.new_street("flop", parse_cards(rest))
            elif name in ("TURN", "FIRST TURN"):
                section = "turn"
                b.new_street("turn", parse_cards(rest))
            elif name in ("RIVER", "FIRST RIVER"):
                section = "river"
                b.new_street("river", parse_cards(rest))
            elif name.startswith("SECOND") or name.startswith("THIRD"):
                section = "rit"          # run it twice : on ignore les boards suivants
            elif name.startswith("SHOW"):
                section = "showdown"
            elif name == "SUMMARY":
                section = "summary"
            continue
        if section == "header":
            sm2 = SEAT_RE.match(line)
            if sm2:
                b.add_player(int(sm2.group("seat")), sm2.group("name"), parse_amount(sm2.group("stack")),
                             dealt=not sm2.group("out"))
                continue
            # blindes postées avant *** HOLE CARDS ***
        if section == "rit":
            continue
        if section == "summary":
            tm2 = TOTAL_RE.match(line)
            if tm2:
                hand.pot_total = parse_amount(tm2.group("pot"))
                hand.rake = parse_amount(tm2.group("rake"))
                continue
            if line.startswith("Board ") or line.startswith("Board["):
                cards = parse_cards(line)
                if cards and len(cards) >= len(hand.board) and not board_done:
                    hand.board = cards
                continue
            if line.startswith("FIRST Board") or line.startswith("SECOND Board"):
                board_done = True
                continue
            ssm = SUMMARY_SEAT_RE.match(line)
            if ssm and ssm.group("cards"):
                b.set_cards(ssm.group("name"), parse_cards(ssm.group("cards")))
            continue
        um = UNCALLED_RE.match(line)
        if um:
            b.uncalled_return(um.group("name"), parse_amount(um.group("amt")))
            continue
        cm = COLLECT_RE.match(line)
        if cm:
            b.collect(cm.group("name"), parse_amount(cm.group("amt")))
            continue
        dm = DEALT_RE.match(line)
        if dm:
            if dm.group("cards"):
                cards = parse_cards(dm.group("cards"))
                if section == "preflop" and hero_cards is None:
                    hero_cards = cards
                    b.set_hero(dm.group("name"), cards)
                else:
                    b.set_cards(dm.group("name"), cards)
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
        elif act == "posts the ante":
            b.post(name, "post_ante", nums[0] if nums else ante, allin)
        elif act == "posts small & big blinds":
            # la petite blinde est morte, la grosse compte comme mise
            total = nums[0] if nums else sb + bb
            b.post(name, "post_dead", max(total - bb, 0.0), False)
            b.post(name, "post_bb", bb, allin)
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
        elif act == "shows":
            cards = parse_cards(rest.split("(")[0])
            b.set_cards(name, cards)
            p = b.player(name)
            if p:
                p.showed = True
        elif act in ("sits out", "is sitting out"):
            p = b.player(name)
            if p and section == "header":
                p.dealt = False
    if hero_cards:
        hand.variant = variant_from_text(m.group("variant"), len(hero_cards))
    acted = {a.player for a in hand.actions}
    for p in hand.players:
        if p.name not in acted and not p.is_hero:
            p.dealt = False
    h = b.finish()
    return h, b.warnings
