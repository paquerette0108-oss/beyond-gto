"""Évaluateur de mains : Hold'em (5 meilleures parmi 7) et Omaha (exactement 2 cartes privatives + 3 du board).

Catégories renvoyées (du plus faible au plus fort) : high, pair, two_pair, trips, straight, flush, full, quads, straight_flush.
"""
from __future__ import annotations

from itertools import combinations
from typing import Iterable, List, Tuple

RANKS = {r: i for i, r in enumerate("23456789TJQKA", start=2)}
CATS = ["high", "pair", "two_pair", "trips", "straight", "flush", "full", "quads", "straight_flush"]


def _parse(card: str) -> Tuple[int, str]:
    return RANKS[card[0].upper()], card[1].lower()


def rank5(cards: List[Tuple[int, str]]) -> Tuple[int, List[int]]:
    """(catégorie 0-8, kickers décroissants) pour exactement 5 cartes."""
    ranks = sorted((c[0] for c in cards), reverse=True)
    suits = [c[1] for c in cards]
    flush = len(set(suits)) == 1
    uniq = sorted(set(ranks), reverse=True)
    straight_high = 0
    if len(uniq) == 5:
        if uniq[0] - uniq[4] == 4:
            straight_high = uniq[0]
        elif uniq == [14, 5, 4, 3, 2]:
            straight_high = 5
    counts = sorted(((ranks.count(r), r) for r in uniq), reverse=True)
    if straight_high and flush:
        return 8, [straight_high]
    if counts[0][0] == 4:
        return 7, [counts[0][1], counts[1][1]]
    if counts[0][0] == 3 and counts[1][0] == 2:
        return 6, [counts[0][1], counts[1][1]]
    if flush:
        return 5, ranks
    if straight_high:
        return 4, [straight_high]
    if counts[0][0] == 3:
        return 3, [counts[0][1]] + [r for r in ranks if r != counts[0][1]]
    if counts[0][0] == 2 and counts[1][0] == 2:
        return 2, [counts[0][1], counts[1][1], counts[2][1]]
    if counts[0][0] == 2:
        return 1, [counts[0][1]] + [r for r in ranks if r != counts[0][1]]
    return 0, ranks


def best_hand(hole: Iterable[str], board: Iterable[str], omaha: bool = False) -> Tuple[int, List[int]]:
    h = [_parse(c) for c in hole]
    b = [_parse(c) for c in board]
    best = (-1, [])
    if omaha:
        for hh in combinations(h, 2):
            for bb in combinations(b, 3):
                r = rank5(list(hh) + list(bb))
                if r > best:
                    best = r
    else:
        for combo in combinations(h + b, 5):
            r = rank5(list(combo))
            if r > best:
                best = r
    return best


def category(hole: Iterable[str], board: Iterable[str], omaha: bool = False) -> str:
    if len(list(board)) < 3:
        return ""
    cat, _ = best_hand(hole, board, omaha)
    return CATS[cat]


def pair_kind(hole: Iterable[str], board: Iterable[str], omaha: bool = False) -> str:
    """Pour une paire : top / middle / under (paire plus basse que la plus haute carte du board) ; sinon ''."""
    cat, kick = best_hand(hole, board, omaha)
    if cat != 1:
        return ""
    bmax = max(_parse(c)[0] for c in board)
    p = kick[0]
    if p > bmax:
        return "overpair"
    if p == bmax:
        return "top_pair"
    return "weak_pair"


# ---------------------------------------------------------------------------- catégories de main (segments de la méthode)
SEGMENTS = ["value", "top", "draw", "sdv", "weak_draw", "air"]
SEGMENT_LABEL = {
    "value": "Value forte (2 paires+, set, couleur, quinte)",
    "top": "Top pair / overpair",
    "draw": "Gros tirage (FD, OESD, combo)",
    "sdv": "Showdown value (paire moyenne ou basse)",
    "weak_draw": "Petit tirage (gutshot, backdoor)",
    "air": "Airs",
}


def _straight_in(ranks: set) -> List[int]:
    """Hauteurs des quintes présentes dans un ensemble de rangs (l'as compte aussi pour 1)."""
    rs = set(ranks)
    if 14 in rs:
        rs.add(1)
    out = []
    for hi in range(5, 15):
        if all(r in rs for r in range(hi - 4, hi + 1)):
            out.append(hi)
    return out


def _straight_outs(hole_r: List[int], board_r: List[int]) -> int:
    """Nombre de rangs qui complètent une quinte utilisant au moins une carte privative (2 = OESD / double gutter)."""
    allr = set(hole_r) | set(board_r)
    if _straight_in(allr):
        return 0
    n = 0
    for r in range(2, 15):
        if r in allr:
            continue
        s = allr | {r}
        for hi in _straight_in(s):
            window = set(range(hi - 4, hi + 1))
            hr = set(hole_r) | ({1} if 14 in hole_r else set())
            if window & hr:
                n += 1
                break
    return n


def _omaha_straight(hole_r: List[int], board_r: List[int]) -> bool:
    """Quinte en Omaha : exactement 2 rangs de la main et 3 du board."""
    hs = set(hole_r) | ({1} if 14 in hole_r else set())
    bs = set(board_r) | ({1} if 14 in board_r else set())
    for hi in range(5, 15):
        w = set(range(hi - 4, hi + 1))
        bin_ = w & bs
        if len(bin_) < 3:
            continue
        for bb in combinations(sorted(bin_), 3):
            if (w - set(bb)) <= hs:
                return True
    return False


def _omaha_straight_outs(hole_r: List[int], board_r: List[int]) -> int:
    """Nombre de rangs qui donnent une quinte Omaha (2 = OESD, 3 et plus = wrap)."""
    if _omaha_straight(hole_r, board_r):
        return 0
    return sum(1 for r in range(2, 15) if r not in board_r and _omaha_straight(hole_r, board_r + [r]))


def _segment_omaha(hole: List[str], board: List[str]) -> str:
    """Mêmes segments qu'en NLHE, avec la règle Omaha (2 cartes de la main + 3 du board)."""
    h = [_parse(c) for c in hole]
    b = [_parse(c) for c in board]
    cat, _kick = best_hand(hole, board, omaha=True)
    bcounts: dict = {}
    for r, _s in b:
        bcounts[r] = bcounts.get(r, 0) + 1
    paired = any(c >= 2 for c in bcounts.values())
    bmax = max(bcounts)
    hole_r = [r for r, _ in h]
    bcat = rank5(b)[0] if len(b) == 5 else (7 if max(bcounts.values()) >= 4 else 3 if max(bcounts.values()) >= 3 else 2 if sum(1 for c in bcounts.values() if c >= 2) >= 2 else 1 if paired else 0)
    # paire faite avec la main : paire servie, ou carte de la main sur une carte non appariée du board
    own = [r for r in set(hole_r) if hole_r.count(r) >= 2 or bcounts.get(r) == 1]
    p = max(own) if own else 0
    if cat >= 3:
        made = "value" if cat > bcat else ("sdv" if cat >= 4 else "air")
    elif cat == 2 and not paired:
        made = "value"                                 # deux paires avec deux cartes de la main
    elif cat in (1, 2) and p:
        made = "top" if p >= bmax else "sdv"
    else:
        made = "air"                                   # la paire est celle du board
    if made in ("value", "top") or len(board) == 5:
        return made
    hs = [s for _, s in h]
    bsu = [s for _, s in b]
    fd = any(hs.count(s) >= 2 and bsu.count(s) == 2 for s in set(hs))
    bdfd = len(board) == 3 and not fd and any(hs.count(s) >= 2 and bsu.count(s) == 1 for s in set(hs))
    so = _omaha_straight_outs(hole_r, [r for r, _ in b])
    if fd or so >= 2:
        return "draw"
    if made == "sdv":
        return "sdv"
    if so == 1 or bdfd:
        return "weak_draw"
    return "air"


def segment(hole: List[str], board: List[str]) -> str:
    """Segment d'une main sur un board (3 à 5 cartes) : value, top, draw, sdv, weak_draw, air.
    2 cartes = NLHE ; 4 à 6 cartes = Omaha (PLO4, PLO5, PLO6)."""
    if len(board) < 3:
        return ""
    if 4 <= len(hole) <= 6:
        return _segment_omaha(hole, board)
    if len(hole) != 2:
        return ""
    h = [_parse(c) for c in hole]
    b = [_parse(c) for c in board]
    cat, kick = best_hand(hole, board)
    bcounts: dict = {}
    for r, _s in b:
        bcounts[r] = bcounts.get(r, 0) + 1
    board_pairs = sorted((r for r, c in bcounts.items() if c >= 2), reverse=True)
    bmax_single = max((r for r, c in bcounts.items()), default=0)
    hole_r = [r for r, _ in h]
    # catégorie du board seul : si la main ne l'améliore pas, elle « joue le board »
    bcat = rank5(b + b[:5 - len(b)])[0] if len(b) == 5 else (3 if max(bcounts.values()) >= 3 else (1 if board_pairs else 0))
    made = ""
    if cat >= 3 and cat > bcat:
        made = "value"
    elif cat >= 3:
        made = "air"                                   # il joue le board
    elif cat == 2 and not board_pairs:
        made = "value"                                 # vraies deux paires
    elif cat == 2 or (cat == 1 and not board_pairs):
        # une paire qui vient de la main (deux paires dont une au board = une paire)
        pair_r = [r for r in set(hole_r) if (hole_r.count(r) == 2) or r in bcounts]
        p = max(pair_r) if pair_r else 0
        made = "top" if p >= bmax_single and p > 0 else ("sdv" if p else "air")
    else:
        made = "air"
    if made in ("value", "top") or len(board) == 5:
        return made
    # tirages (flop et turn)
    suits = [s for _, s in h] + [s for _, s in b]
    fd = any(suits.count(s) >= 4 and any(hs == s for _, hs in h) for s in set(suits))
    bdfd = len(board) == 3 and any(suits.count(s) == 3 and sum(1 for _, hs in h if hs == s) >= 1 for s in set(suits)) and not fd
    so = _straight_outs(hole_r, [r for r, _ in b])
    if fd or so >= 2:
        return "draw"
    if made == "sdv":
        return "sdv"
    if so == 1 or bdfd:
        return "weak_draw"
    return "air"


def equity_hu(h1: List[str], h2: List[str], board: List[str], samples: int = 300) -> float:
    """Équité de h1 contre h2 sur les fins de board possibles (3 ou 4 cartes connues). Hold'em : toutes les fins.
    Omaha (4 à 6 cartes) : toutes les fins au turn, un tirage fixe de `samples` fins au flop (même résultat à chaque appel)."""
    import random
    from itertools import combinations as _comb
    omaha = len(h1) >= 4
    deck = [r + s for r in "23456789TJQKA" for s in "cdhs"]
    used = set(h1) | set(h2) | set(board)
    rest = [c for c in deck if c not in used]
    need = 5 - len(board)
    runs = list(_comb(rest, need))
    if omaha and len(runs) > samples:
        runs = random.Random(" ".join(sorted(h1) + ["|"] + sorted(h2) + ["|"] + list(board))).sample(runs, samples)
    win = tie = tot = 0
    for add in runs:
        bd = list(board) + list(add)
        a, b2 = best_hand(h1, bd, omaha), best_hand(h2, bd, omaha)
        tot += 1
        if a > b2:
            win += 1
        elif a == b2:
            tie += 1
    return (win + tie / 2.0) / tot if tot else 0.5
