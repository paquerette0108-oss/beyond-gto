"""Cartes, isomorphisme des couleurs et combos.

Deux flops sont équivalents si l'un s'obtient de l'autre par une permutation des couleurs
(Kd Kh 3d ≡ Ks Kc 3s). Le `flop_key` est la forme canonique ; `suit_map` donne la
permutation qui envoie un flop réel sur le flop d'une sim, à appliquer ensuite aux cartes
du hero et aux cartes turn/river.
"""
from __future__ import annotations

import itertools
from typing import Dict, List, Optional

RANKS = "23456789TJQKA"
SUITS = "cdhs"
RANK_VAL = {r: i for i, r in enumerate(RANKS)}


def norm(c: str) -> str:
    c = c.strip()
    if c.startswith("10"):
        c = "T" + c[2:]
    return c[0].upper() + c[1].lower()


def split_cards(s: str) -> List[str]:
    s = s.replace(",", " ").replace("[", " ").replace("]", " ")
    out = []
    tok = s.split()
    if len(tok) == 1 and len(tok[0]) % 2 == 0 and len(tok[0]) > 2:
        t = tok[0]
        return [norm(t[i:i + 2]) for i in range(0, len(t), 2)]
    for t in tok:
        if len(t) >= 2:
            out.append(norm(t))
    return out


def _canon_string(cards: List[str], perm: Dict[str, str]) -> str:
    mapped = sorted((RANK_VAL[c[0]], perm[c[1]]) for c in cards)
    mapped.sort(key=lambda x: (-x[0], x[1]))
    return "".join(RANKS[v] + s for v, s in mapped)


def flop_key(cards) -> str:
    """Forme canonique d'un board (3 à 5 cartes) sous permutation des couleurs."""
    if isinstance(cards, str):
        cards = split_cards(cards)
    best = None
    for p in itertools.permutations(SUITS):
        perm = dict(zip(SUITS, p))
        s = _canon_string(cards, perm)
        if best is None or s < best:
            best = s
    return best or ""


def suit_map(from_cards: List[str], to_cards: List[str]) -> Optional[Dict[str, str]]:
    """Permutation des couleurs qui envoie from_cards (flop réel) sur to_cards (flop de la sim), ou None."""
    if len(from_cards) != len(to_cards):
        return None
    target = sorted(to_cards)
    for p in itertools.permutations(SUITS):
        perm = dict(zip(SUITS, p))
        mapped = sorted(c[0] + perm[c[1]] for c in from_cards)
        if mapped == target:
            return perm
    return None


def apply_map(cards: List[str], perm: Dict[str, str]) -> List[str]:
    return [c[0] + perm.get(c[1], c[1]) for c in cards]


def combo_index(hand_order: List[str], cards: List[str]) -> Optional[int]:
    """Index d'un combo (2 cartes) dans l'ordre des mains de Pio, quel que soit l'ordre des cartes."""
    if len(cards) != 2:
        return None
    a, b = cards
    for cand in (a + b, b + a):
        try:
            return hand_order.index(cand)
        except ValueError:
            continue
    low = [h.lower() for h in hand_order]
    for cand in (a + b, b + a):
        if cand.lower() in low:
            return low.index(cand.lower())
    return None


def hand_class(cards: List[str]) -> str:
    order = "AKQJT98765432"
    a, b = cards
    if order.index(a[0]) > order.index(b[0]):
        a, b = b, a
    if a[0] == b[0]:
        return a[0] + b[0]
    return a[0] + b[0] + ("s" if a[1] == b[1] else "o")


