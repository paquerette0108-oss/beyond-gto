"""Construction d'une main à partir d'événements normalisés.

Les parseurs ne font que reconnaître les lignes ; le HandBuilder tient la comptabilité
(mises par rue, montants ajoutés, uncalled bet, gains) pour que tous les sites aboutissent
au même modèle. En fin de main, `finish()` calcule le net de chaque joueur et vérifie
la conservation de l'argent (somme des nets + rake ≈ 0).
"""
from __future__ import annotations

from collections import defaultdict
from typing import Dict, Optional

from ..model import Action, Hand, Player


class HandBuilder:
    def __init__(self, hand: Hand):
        self.hand = hand
        self.street = "preflop"
        self.street_invested: Dict[str, float] = defaultdict(float)   # joueur -> mise sur la rue en cours
        self.invested: Dict[str, float] = defaultdict(float)          # joueur -> total mis dans la main
        self.collected: Dict[str, float] = defaultdict(float)
        self.uncalled: Dict[str, float] = defaultdict(float)
        self.order = 0
        self.warnings = []

    # --- joueurs ----------------------------------------------------------
    def add_player(self, seat: int, name: str, stack: float, dealt: bool = True) -> Player:
        p = Player(seat=seat, name=name, stack=stack, dealt=dealt)
        self.hand.players.append(p)
        return p

    def player(self, name: str) -> Optional[Player]:
        return self.hand.player(name)

    def ensure_player(self, name: str) -> Player:
        p = self.player(name)
        if p is None:
            self.warnings.append("joueur inconnu dans les actions : %s" % name)
            p = self.add_player(seat=99, name=name, stack=0.0)
        return p

    def set_hero(self, name: str, cards) -> None:
        p = self.ensure_player(name)
        p.is_hero = True
        p.hole_cards = list(cards) if cards else p.hole_cards

    def set_cards(self, name: str, cards) -> None:
        if not cards:
            return
        p = self.ensure_player(name)
        p.hole_cards = list(cards)

    # --- rues -------------------------------------------------------------
    def new_street(self, street: str, board=None) -> None:
        if street != self.street:
            self.street_invested = defaultdict(float)
        self.street = street
        if board is not None:
            self.hand.board = list(board)

    # --- actions ----------------------------------------------------------
    def _add(self, name: str, kind: str, amount: float, to_amount: float, allin: bool) -> Action:
        self.order += 1
        a = Action(street=self.street, player=name, kind=kind, amount=amount, to_amount=to_amount,
                   allin=allin, order=self.order)
        self.hand.actions.append(a)
        return a

    def post(self, name: str, kind: str, amount: float, allin: bool = False) -> None:
        """kind : post_sb, post_bb, post_ante, post_dead. Les antes ne comptent pas comme mise de rue."""
        self.ensure_player(name)
        self.invested[name] += amount
        if kind in ("post_sb", "post_bb"):
            self.street_invested[name] += amount
        elif kind == "post_dead":
            # blinde morte : va au pot sans compter comme mise à égaliser
            pass
        self._add(name, kind, amount, self.street_invested[name], allin)

    def fold(self, name: str) -> None:
        self.ensure_player(name)
        self._add(name, "fold", 0.0, self.street_invested[name], False)

    def check(self, name: str) -> None:
        self.ensure_player(name)
        self._add(name, "check", 0.0, self.street_invested[name], False)

    def call(self, name: str, amount: float, allin: bool = False) -> None:
        self.ensure_player(name)
        self.street_invested[name] += amount
        self.invested[name] += amount
        self._add(name, "call", amount, self.street_invested[name], allin)

    def bet(self, name: str, amount: float, allin: bool = False) -> None:
        self.ensure_player(name)
        self.street_invested[name] += amount
        self.invested[name] += amount
        self._add(name, "bet", amount, self.street_invested[name], allin)

    def raise_to(self, name: str, to_amount: float, allin: bool = False, added: Optional[float] = None) -> None:
        """Relance à `to_amount` (total sur la rue). `added` sert quand la room donne le montant ajouté."""
        self.ensure_player(name)
        prev = self.street_invested[name]
        if to_amount <= 0 and added is not None:
            to_amount = prev + added
        add = to_amount - prev
        if add < 0:
            self.warnings.append("relance incohérente pour %s (%.2f -> %.2f)" % (name, prev, to_amount))
            add = 0.0
        self.street_invested[name] = to_amount
        self.invested[name] += add
        self._add(name, "raise", add, to_amount, allin)

    def uncalled_return(self, name: str, amount: float) -> None:
        self.ensure_player(name)
        self.uncalled[name] += amount
        self.invested[name] -= amount
        self.street_invested[name] -= amount

    def collect(self, name: str, amount: float) -> None:
        self.ensure_player(name)
        self.collected[name] += amount

    # --- fin de main ------------------------------------------------------
    def finish(self) -> Hand:
        h = self.hand
        for p in h.players:
            p.invested = round(self.invested.get(p.name, 0.0), 4)
            p.collected = round(self.collected.get(p.name, 0.0), 4)
            p.net = round(p.collected - p.invested, 4)
        if not h.pot_total:
            h.pot_total = round(sum(self.invested.values()), 4)
        balance = sum(p.net for p in h.players) + h.rake
        tol = max(0.02, 0.01 * h.pot_total)
        if abs(balance) > tol:
            self.warnings.append("argent non conservé : somme des nets + rake = %.2f" % balance)
        h.assign_positions()
        return h
