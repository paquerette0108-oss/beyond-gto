"""Parseur de l'export Betclic.fr (nouveau client, « ExportHH », texte).

Bloc par main : *** HEADER *** (Site, Game Type, Blinds, Total Pot, Rake, Date & Time UTC),
*** PLAYERS *** (Seat n: nom (€stack) [BTN SB Hero]), *** HOLE CARDS *** (nom: [cartes]),
rues avec actions horodatées « hh:mm:ss - nom: Raises to €70.00 », *** SHOWDOWN ***,
*** SUMMARY *** (« nom wins main pot of €X », part non suivie comprise).
"""
from __future__ import annotations

import re
from typing import List, Optional, Tuple

from ..model import Hand
from .builder import HandBuilder
from .common import parse_amount, parse_cards, split_hands, to_utc_iso, variant_from_text

SITE = "betclic"
HEADER_RE = re.compile(r"^\*\*\* HEADER \*\*\*$", re.M)
FIELD_RE = re.compile(r"^(?P<key>[A-Za-z &]+): (?P<val>.*)$")
SEAT_RE = re.compile(r"^Seat (?P<seat>\d+): (?P<name>.+?) \((?P<stack>[^)]*)\)(?: \[(?P<tags>[^\]]*)\])?\s*$")
SECTION_RE = re.compile(r"^\*\*\* (?P<name>[A-Z \-]+?) \*\*\*(?P<rest>.*)$")
ACTION_RE = re.compile(
    r"^(?:\d{2}:\d{2}:\d{2} - )?(?P<name>.+?): (?P<act>Posts SB|Posts BB|Posts ante|Posts dead|Posts|Raises to|Calls|Bets|Checks|Folds|Sits out|Sits in|Disconnected|Reconnected|Shows|Mucks)(?P<rest>.*)$")
CARDS_RE = re.compile(r"^(?P<name>.+?): \[(?P<cards>[^\]]+)\]\s*$")
WINS_RE = re.compile(r"^(?P<name>.+?) wins (?:main|side) pot(?: \d+)? of (?P<amt>.+)$")
SHOWS_RE = re.compile(r"^(?P<name>.+?) shows \[(?P<cards>[^\]]+)\]")
AMT_RE = re.compile(r"€?(\d[\d,]*(?:\.\d+)?)")


def _amounts(s: str) -> List[float]:
    return [parse_amount(x) for x in AMT_RE.findall(s)]


def parse_file_text(text: str) -> Tuple[List[Hand], List[str]]:
    hands, warnings = [], []
    for block in split_hands(text, HEADER_RE):
        try:
            h, w = parse_block(block)
            if h is not None:
                hands.append(h)
            warnings.extend(w)
        except Exception as e:
            warnings.append("main illisible : %s" % e)
    return hands, warnings


def parse_block(block: str) -> Tuple[Optional[Hand], List[str]]:
    lines = [ln.strip() for ln in block.split("\n")]
    fields = {}
    section = "header"
    for ln in lines[1:]:
        if ln.startswith("***"):
            break
        fm = FIELD_RE.match(ln)
        if fm:
            fields[fm.group("key").strip()] = fm.group("val").strip()
    hid = fields.get("Hand ID")
    if not hid:
        return None, ["en-tête sans Hand ID"]
    blinds = _amounts(fields.get("Blinds", ""))
    sb, bb = (blinds[0], blinds[1]) if len(blinds) >= 2 else (0.0, blinds[0] if blinds else 0.0)
    dm = re.match(r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})(?: \((\w+)\))?", fields.get("Date & Time", ""))
    ts, tz = to_utc_iso(dm.group(1), dm.group(2) or "UTC") if dm else ("", "UTC")
    gtype = fields.get("Game Type", "") + " " + fields.get("Game Name", "")
    is_cash = "cash" in fields.get("Game Mode", "cash").lower()
    currency = "EUR" if "€" in block else ("USD" if "$" in block else "chips")
    hand = Hand(hand_id="%s-%s" % (SITE, hid), site=SITE, variant=variant_from_text(gtype),
                game="cash" if is_cash else "tournament", currency=currency, sb=sb, bb=bb, ts=ts, tz=tz, raw=block)
    hand.table = fields.get("Game Name", "") + " " + fields.get("Table ID", "")[-6:]
    mm = re.search(r"(\d+) ?max", fields.get("Game Name", ""), re.I)
    hand.max_seats = int(mm.group(1)) if mm else 6
    hand.pot_total = parse_amount(fields.get("Total Pot", "0"))
    hand.rake = parse_amount(fields.get("Rake", "0"))
    b = HandBuilder(hand)
    hero = None
    n_cards = None
    dealt = set()
    for ln in lines:
        if not ln:
            continue
        sm = SECTION_RE.match(ln)
        if sm:
            name = sm.group("name").strip()
            rest = sm.group("rest")
            if name == "PLAYERS":
                section = "players"
            elif name == "HOLE CARDS":
                section = "hole"
            elif name == "PRE-FLOP":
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
            elif name == "SHOWDOWN":
                section = "showdown"
            elif name == "SUMMARY":
                section = "summary"
            else:
                section = name.lower()
            continue
        if section == "players":
            s2 = SEAT_RE.match(ln)
            if s2:
                b.add_player(int(s2.group("seat")), s2.group("name"), parse_amount(s2.group("stack")))
                tags = (s2.group("tags") or "").split()
                if "BTN" in tags:
                    hand.button_seat = int(s2.group("seat"))
                if "Hero" in tags:
                    hero = s2.group("name")
            continue
        if section == "hole":
            cm = CARDS_RE.match(ln)
            if cm:
                cards = parse_cards(cm.group("cards"))
                b.set_cards(cm.group("name"), cards)
                dealt.add(cm.group("name"))
                if cm.group("name") == hero:
                    n_cards = len(cards)
            continue
        if section == "showdown":
            shm = SHOWS_RE.match(ln)
            if shm:
                b.set_cards(shm.group("name"), parse_cards(shm.group("cards")))
                p = b.player(shm.group("name"))
                if p:
                    p.showed = True
            continue
        if section == "summary":
            wm = WINS_RE.match(ln)
            if wm:
                b.collect(wm.group("name"), parse_amount(wm.group("amt")))
            continue
        am = ACTION_RE.match(ln)
        if not am:
            continue
        name, act, rest = am.group("name"), am.group("act"), am.group("rest")
        allin = "all-in" in rest
        nums = _amounts(rest)
        if act == "Posts SB":
            b.post(name, "post_sb", nums[0] if nums else sb, allin)
        elif act == "Posts BB":
            b.post(name, "post_bb", nums[0] if nums else bb, allin)
        elif act == "Posts ante":
            b.post(name, "post_ante", nums[0] if nums else 0.0, allin)
        elif act in ("Posts dead", "Posts"):
            b.post(name, "post_dead", nums[0] if nums else 0.0, allin)
        elif act == "Folds":
            b.fold(name)
        elif act == "Checks":
            b.check(name)
        elif act == "Calls":
            b.call(name, nums[0] if nums else 0.0, allin)
        elif act == "Bets":
            b.bet(name, nums[0] if nums else 0.0, allin)
        elif act == "Raises to":
            b.raise_to(name, nums[0] if nums else 0.0, allin)
        # Sits out / in, Disconnected, Reconnected : rien
    if hero:
        p = b.player(hero)
        if p:
            p.is_hero = True
    acted = {a.player for a in hand.actions}
    for p in hand.players:
        if p.name not in acted and p.name not in dealt:
            p.dealt = False
        if p.hole_cards and not p.is_hero:
            p.showed = True
    if n_cards:
        hand.variant = variant_from_text(gtype, n_cards)
    # Betclic ne note pas la part non suivie rendue après un all-in plus petit : on la déduit
    # de ce qui manque entre les mises et les gains + rake, et on la rend au plus gros miseur de la rue.
    diff = sum(b.invested.values()) - hand.rake - sum(b.collected.values())
    if diff > 0.011 and b.invested:
        top = max(b.invested, key=lambda n: b.invested[n])
        b.uncalled_return(top, round(diff, 2))
    h = b.finish()
    return h, b.warnings
