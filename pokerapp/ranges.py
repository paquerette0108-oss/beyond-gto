"""Ranges préflop 13×13 : les fréquences réelles du hero (et du pool, sur les mains vues au
showdown) par position et par situation, et les ranges des sims GTO quand elles existent.
"""
from __future__ import annotations

from typing import Dict, List

RANKS = "AKQJT98765432"

SITUATIONS = {
    "rfi": ("Open raise (RFI)", "street=0 AND facing='unopened'"),
    "vs_limp": ("Vs limp", "street=0 AND facing='limped'"),
    "vs_open": ("Vs open", "street=0 AND facing='open'"),
    "vs_3bet": ("Openeur vs 3-bet", "street=0 AND facing='3bet' AND is_opener=1"),
}


def grid_labels() -> List[List[str]]:
    g = []
    for i, r1 in enumerate(RANKS):
        row = []
        for j, r2 in enumerate(RANKS):
            if i == j:
                row.append(r1 + r2)
            elif i < j:
                row.append(r1 + r2 + "s")
            else:
                row.append(r2 + r1 + "o")
        g.append(row)
    return g


def hero_range(db, site: str, position: str, situation: str, variant: str = "all", who: str = "hero") -> dict:
    """Pour chaque classe de main : nombre d'occasions et fréquence de chaque action."""
    cond = SITUATIONS.get(situation, SITUATIONS["rfi"])[1]
    cl, params = [cond], []
    if site and site != "all":
        cl.append("d.site=?")
        params.append(site)
    if variant and variant != "all":
        cl.append("d.variant=?")
        params.append(variant)
    if position and position != "all":
        cl.append("d.position=?")
        params.append(position)
    cl.append("d.is_hero=%d" % (1 if who == "hero" else 0))
    cl.append("hp.hand_class<>''")
    cl.append("d.n_dealt>=3")  # pas de tête-à-tête dans les ranges
    sql = ("SELECT hp.hand_class AS hc, d.action AS action, COUNT(*) AS n FROM decisions d "
           "JOIN hand_players hp ON hp.hand_id=d.hand_id AND hp.player=d.player WHERE %s GROUP BY 1,2" % " AND ".join(cl))
    rows = db.conn.execute(sql, params).fetchall()
    cells: Dict[str, dict] = {}
    for r in rows:
        c = cells.setdefault(r["hc"], {"n": 0, "raise": 0, "call": 0, "fold": 0, "check": 0})
        c["n"] += r["n"]
        c[r["action"]] = c.get(r["action"], 0) + r["n"]
    total = sum(c["n"] for c in cells.values())
    return {"situation": situation, "label": SITUATIONS.get(situation, SITUATIONS["rfi"])[0], "position": position,
            "site": site, "who": who, "cells": cells, "n": total, "grid": grid_labels()}

