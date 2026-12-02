"""Modèle de données commun à toutes les rooms et toutes les variantes.

Une main = une table, un instant, des joueurs, un board et la liste ordonnée des actions.
Tous les montants sont dans la devise de la table (euros, dollars, chips) ; les stats
travaillent en big blinds (montant / bb).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import List, Optional

STREETS = ("preflop", "flop", "turn", "river")
STREET_IDX = {s: i for i, s in enumerate(STREETS)}

RANKS = "23456789TJQKA"
SUITS = "cdhs"


def norm_card(c: str) -> str:
    """'10h' -> 'Th', 'AS' -> 'As'."""
    c = c.strip()
    if c.startswith("10"):
        c = "T" + c[2:]
    if len(c) != 2:
        return c
    return c[0].upper() + c[1].lower()


def positions_for(n: int) -> List[str]:
    """Positions dans l'ordre d'action préflop pour n joueurs ayant reçu des cartes.

    6 : UTG HJ CO BTN SB BB · 5 : HJ CO BTN SB BB · 4 : CO BTN SB BB · 3 : BTN SB BB
    2 : BTN(SB) BB · 7+ : UTG, UTG+1, … puis LJ HJ CO BTN SB BB.
    """
    if n <= 0:
        return []
    if n == 2:
        return ["BTN", "BB"]
    late = ["BTN", "SB", "BB"]
    k = n - 3  # nombre de positions avant le bouton
    if k <= 0:
        return late
    if k <= 3:
        early = ["UTG", "HJ", "CO"][3 - k:]
    elif k == 4:
        early = ["UTG", "UTG+1", "HJ", "CO"]
    else:
        early = ["UTG"] + ["UTG+%d" % i for i in range(1, k - 3)] + ["LJ", "HJ", "CO"]
    return early + late


@dataclass
class Player:
    seat: int
    name: str
    stack: float
    is_hero: bool = False
    hole_cards: Optional[List[str]] = None
    position: str = ""
    net: float = 0.0            # gain net sur la main (gagné - investi)
    invested: float = 0.0       # total mis au milieu
    collected: float = 0.0
    dealt: bool = True          # a reçu des cartes (sinon sitting out)
    showed: bool = False        # a montré ses cartes au showdown


@dataclass
class Action:
    street: str                 # preflop / flop / turn / river
    player: str
    kind: str                   # post_sb, post_bb, post_ante, post_dead, fold, check, call, bet, raise
    amount: float = 0.0         # montant ajouté par cette action (call : montant payé ; raise : montant ajouté)
    to_amount: float = 0.0      # pour bet/raise : total misé par le joueur sur la rue après l'action
    allin: bool = False
    order: int = 0


@dataclass
class Hand:
    hand_id: str
    site: str                   # winamax, pokerstars, ggpoker, ...
    variant: str                # NLHE, PLO4, PLO5, PLO6, NLO8, ...
    game: str = "cash"
    currency: str = ""
    sb: float = 0.0
    bb: float = 0.0
    ante: float = 0.0
    max_seats: int = 6
    table: str = ""
    ts: str = ""                # ISO 8601, UTC quand la room le donne, sinon heure locale
    tz: str = "UTC"
    button_seat: int = 0
    players: List[Player] = field(default_factory=list)
    board: List[str] = field(default_factory=list)
    actions: List[Action] = field(default_factory=list)
    pot_total: float = 0.0
    rake: float = 0.0
    raw: str = ""

    # --- utilitaires -----------------------------------------------------
    @property
    def hero(self) -> Optional[Player]:
        for p in self.players:
            if p.is_hero:
                return p
        return None

    def player(self, name: str) -> Optional[Player]:
        for p in self.players:
            if p.name == name:
                return p
        return None

    def dealt_players(self) -> List[Player]:
        return [p for p in self.players if p.dealt]

    def assign_positions(self) -> None:
        """Attribue les positions à partir du bouton et de l'ordre des sièges."""
        dealt = sorted(self.dealt_players(), key=lambda p: p.seat)
        n = len(dealt)
        if n == 0:
            return
        seats = [p.seat for p in dealt]
        # premier joueur après le bouton = SB (ou BB en heads-up où le bouton est SB)
        if self.button_seat in seats:
            bi = seats.index(self.button_seat)
        else:
            # bouton sur un siège vide : le dernier siège avant le bouton
            bi = max((i for i, s in enumerate(seats) if s < self.button_seat), default=n - 1)
        order_from_btn = [dealt[(bi + i) % n] for i in range(n)]  # BTN, SB, BB, UTG...
        if n == 2:
            order_from_btn[0].position = "BTN"
            order_from_btn[1].position = "BB"
            return
        names = positions_for(n)  # UTG ... BTN SB BB (ordre d'action préflop)
        # ordre d'action préflop = UTG(après BB) ... BTN, SB, BB
        pre_order = order_from_btn[3:] + order_from_btn[:3]
        for p, pos in zip(pre_order, names):
            p.position = pos

    def to_dict(self) -> dict:
        return {
            "hand_id": self.hand_id, "site": self.site, "variant": self.variant, "game": self.game,
            "currency": self.currency, "sb": self.sb, "bb": self.bb, "ante": self.ante,
            "max_seats": self.max_seats, "table": self.table, "ts": self.ts, "tz": self.tz,
            "button_seat": self.button_seat, "board": self.board, "pot_total": self.pot_total,
            "rake": self.rake,
            "players": [p.__dict__ for p in self.players],
            "actions": [a.__dict__ for a in self.actions],
        }
