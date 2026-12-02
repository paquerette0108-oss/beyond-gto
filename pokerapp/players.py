"""Catégories de joueurs : regs, fish, autres, inconnus. Règle automatique + reclassement manuel +
sélection libre pour une analyse ciblée. Tout est calculé sur les mains du hero uniquement.
"""
from __future__ import annotations

from typing import Dict, List, Optional, Tuple

DEFAULT_RULES = {
    "min_hands": 50,       # en dessous : inconnu
    "fish_vpip": 0.40,     # fish si vpip ≥ 40 % ET vpip - pfr ≥ 15 pts
    "fish_gap": 0.15,
    "reg_vpip": 0.32,      # reg si vpip ≤ 32 % ET vpip - pfr ≤ 12 pts ET pfr ≥ 10 %
    "reg_gap": 0.12,
    "reg_pfr": 0.10,
    "reg_min_hands": 1000,  # reg = au moins 1 000 mains dans ta base (règle de noah) et pas un profil fish
    "exclude_anon": True,   # sièges anonymes (« Incognito N » de Winamax : plusieurs joueurs sous un nom) sortis des regs (méthode, 12/11)
}
CAT_VERSION = "0.4.17"     # règles de catégorie changées : recalcul au lancement
CATEGORIES = ("reg", "fish", "other", "unknown", "excluded")
LABELS_FR = {"reg": "Regs", "fish": "Fish", "other": "Autres", "unknown": "Inconnus", "excluded": "Exclus", "selection": "Sélection", "pool": "Tout le pool", "hero": "Toi", "gto": "GTO"}


def is_anonymous(name: str) -> bool:
    """Sièges anonymes (tables Incognito de Winamax…) : un même nom couvre plusieurs joueurs."""
    import re
    return bool(re.match(r"^(Incognito|Anonymous|Player|Joueur)\s*\d*$", (name or "").strip(), re.I))


_AGG: Dict[str, tuple] = {}


def opponent_agg(db) -> List[dict]:
    """Tous tes adversaires (pseudo × room) sur toutes tes mains : mains, mains à ta table, VPIP, PFR, 3-bet, showdowns,
    dernière main. C'est le gros calcul (≈ 3 s sur 250 000 mains) : gardé tant qu'aucune main n'arrive, donc un clic
    dans l'onglet Aliases (alias, catégorie, ★) ne le relance pas."""
    sig = (getattr(db, "data_gen", 0),) + tuple(db.conn.execute("SELECT COUNT(*), MAX(rowid) FROM hands").fetchone())
    hit = _AGG.get(db.path)
    if hit and hit[0] == sig:
        return hit[1]
    rows = [dict(r) for r in db.conn.execute(
        "SELECT site, player, COUNT(*) AS hands, SUM(hero_in_hand) AS vs_hero, AVG(vpip) AS vpip, AVG(pfr) AS pfr, "
        "AVG(threebet) AS threebet, SUM(saw_sd) AS sd, SUM(saw_flop) AS flop, MAX(ts) AS last "
        "FROM hand_players WHERE is_hero=0 AND n_dealt>=3 GROUP BY site, player").fetchall()]
    _AGG[db.path] = (sig, rows)
    return rows


def rules(db) -> dict:
    r = dict(DEFAULT_RULES)
    r.update(db.get_setting("player_rules") or {})
    return r


def classify(hands: int, vpip: float, pfr: float, r: dict) -> str:
    if hands < r["min_hands"]:
        return "unknown"
    gap = vpip - pfr
    if vpip >= r["fish_vpip"] and gap >= r["fish_gap"]:
        return "fish"
    if hands >= r.get("reg_min_hands", 1000):
        return "reg"
    return "other"


def refresh_categories(db) -> dict:
    """Recalcule la catégorie automatique de chaque adversaire ; la catégorie manuelle est conservée.
    Aliases : les pseudos d'une même personne sont classés ensemble, sur toutes leurs mains (≥ 1 000 mains au total → reg),
    sauf si tu l'as classée toi-même. Sièges anonymes exclus si tu l'as choisi."""
    r = rules(db)
    rows = opponent_agg(db)
    manual = {(m["site"], m["player"]): (m["manual_cat"], m["selected"], m["note"])
              for m in db.conn.execute("SELECT site, player, manual_cat, selected, note FROM player_cat").fetchall()}
    alias = {(a["site"], a["player"]): a["person_id"] for a in db.conn.execute("SELECT site, player, person_id FROM person_alias").fetchall()}
    pcat = {p["id"]: p["cat"] for p in db.conn.execute("SELECT id, cat FROM persons").fetchall()}
    agg: Dict[int, list] = {}
    for row in rows:
        pid = alias.get((row["site"], row["player"]))
        if pid:
            a = agg.setdefault(pid, [0, 0.0, 0.0])
            a[0] += row["hands"]
            a[1] += (row["vpip"] or 0) * row["hands"]
            a[2] += (row["pfr"] or 0) * row["hands"]
    p_auto = {pid: classify(a[0], a[1] / a[0], a[2] / a[0], r) for pid, a in agg.items() if a[0]}
    out = []
    counts: Dict[str, int] = {}
    for row in rows:
        auto = classify(row["hands"], row["vpip"] or 0, row["pfr"] or 0, r)
        if r.get("exclude_anon") and is_anonymous(row["player"]):
            auto = "excluded"
        mc, sel, note = manual.get((row["site"], row["player"]), (None, 0, None))
        pid = alias.get((row["site"], row["player"]))
        if pid:
            cat = pcat.get(pid) or (auto if auto == "excluded" else p_auto.get(pid, auto))
        else:
            cat = mc or auto
        counts[cat] = counts.get(cat, 0) + 1
        out.append((row["site"], row["player"], row["hands"], row["vpip"], row["pfr"], auto, mc, sel or 0, note, cat))
    db.conn.execute("DELETE FROM player_cat")
    db.conn.executemany("INSERT INTO player_cat VALUES (?,?,?,?,?,?,?,?,?,?)", out)
    db.conn.commit()
    db.touch()
    return {"players": len(out), "by_cat": counts}


def set_manual(db, site: str, player: str, category: Optional[str]) -> None:
    """category None = retour à l'automatique."""
    if category not in CATEGORIES and category is not None:
        raise ValueError("catégorie inconnue")
    row = db.conn.execute("SELECT auto_cat FROM player_cat WHERE site=? AND player=?", (site, player)).fetchone()
    if not row:
        return
    db.conn.execute("UPDATE player_cat SET manual_cat=?, cat=? WHERE site=? AND player=?",
                    (category, category or row["auto_cat"], site, player))
    db.conn.commit()
    db.touch()


def set_selected(db, site: str, player: str, selected: bool) -> None:
    db.conn.execute("UPDATE player_cat SET selected=? WHERE site=? AND player=?", (1 if selected else 0, site, player))
    db.conn.commit()
    db.touch()



def players(db, site: str, variant: str = "all", min_hands: int = 1, order: str = "hands", limit: int = 500) -> List[dict]:
    """Liste des adversaires avec catégorie, stats de base et résultat du hero contre eux."""
    cl, params = ["hp.is_hero=0", "hp.n_dealt>=3"], []
    if site and site != "all":
        cl.append("hp.site=?")
        params.append(site)
    if variant and variant != "all":
        cl.append("hp.variant=?")
        params.append(variant)
    order_sql = {"hands": "hands DESC", "vpip": "vpip DESC", "bb100": "bb100 DESC", "name": "hp.player"}.get(order, "hands DESC")
    sql = ("SELECT hp.player, hp.site, COUNT(*) AS hands, ROUND(100.0*AVG(hp.vpip),1) AS vpip, ROUND(100.0*AVG(hp.pfr),1) AS pfr, "
           "ROUND(100.0*AVG(hp.threebet),1) AS threebet, ROUND(SUM(hp.net_bb)/COUNT(*)*100,1) AS bb100, "
           "ROUND(100.0*SUM(hp.saw_sd)/MAX(1,SUM(hp.saw_flop)),1) AS wtsd, "
           "ROUND(100.0*SUM(hp.cbet_flop)/MAX(1,SUM(CASE WHEN hp.pfr=1 AND hp.saw_flop=1 THEN 1 ELSE 0 END)),1) AS cbet, "
           "pc.cat AS cat, pc.auto_cat AS auto_cat, pc.manual_cat AS manual_cat, pc.selected AS selected, pc.note AS note "
           "FROM hand_players hp LEFT JOIN player_cat pc ON pc.site=hp.site AND pc.player=hp.player "
           "WHERE %s GROUP BY hp.site, hp.player HAVING COUNT(*)>=? ORDER BY %s LIMIT %d" % (" AND ".join(cl), order_sql, int(limit)))
    rows = [dict(r) for r in db.conn.execute(sql, params + [min_hands]).fetchall()]
    # résultat du hero contre chaque joueur (mains où les deux ont vu le flop)
    return rows


def summary(db, site: str) -> dict:
    cl, params = [], []
    if site and site != "all":
        cl.append("site=?")
        params.append(site)
    where = (" WHERE " + " AND ".join(cl)) if cl else ""
    rows = db.conn.execute("SELECT cat, COUNT(*) AS players, SUM(hands) AS hands FROM player_cat%s GROUP BY cat" % where, params).fetchall()
    out = {c: {"players": 0, "hands": 0} for c in CATEGORIES}
    for r in rows:
        out[r["cat"]] = {"players": r["players"], "hands": r["hands"]}
    sel = db.conn.execute("SELECT COUNT(*) AS n FROM player_cat WHERE selected=1%s" % ((" AND " + " AND ".join(cl)) if cl else ""), params).fetchone()["n"]
    out["selection"] = {"players": sel}
    out["rules"] = rules(db)
    return out


def population_sql(who: str, alias: str = "") -> Optional[str]:
    """Clause SQL de filtrage de population sur une table ayant (site, player)."""
    col_site = (alias + ".site") if alias else "site"
    col_player = (alias + ".player") if alias else "player"
    if who in ("reg", "fish", "other", "unknown", "excluded"):
        return "(%s, %s) IN (SELECT site, player FROM player_cat WHERE cat='%s')" % (col_site, col_player, who)
    if who == "selection":
        return "(%s, %s) IN (SELECT site, player FROM player_cat WHERE selected=1)" % (col_site, col_player)
    sub = person_subquery(who)
    if sub:
        return "(%s, %s) IN (%s)" % (col_site, col_player, sub)
    return None


SUBJECT_CATS = ("fish",)    # catégories qu'on peut analyser à ta place (les regs restent la population comparée)


def valid_subject(who: Optional[str]) -> str:
    """Le joueur analysé à ta place : « hero » (toi), une personne (alias), un de tes groupes, tes ★, un pseudo, les fish."""
    import re
    w = (who or "").strip()
    if not w or w == "hero":
        return "hero"
    if re.match(r"^(person|group):\d+$", w) or w == "saved" or w in SUBJECT_CATS:
        return w
    if w.startswith("players:") and any(x for x in w.split(":", 1)[1].split("|")):
        return w
    return "hero"


def member_clause(who: str, col_site: str = "site", col_player: str = "player") -> Optional[Tuple[str, list]]:
    """Les pseudos d'un joueur analysé (personne, groupe, ★, pseudo, catégorie) en clause SQL sur (site, player)."""
    if not who or who == "hero":
        return None
    sub = person_subquery(who)
    if sub:
        return "(%s, %s) IN (%s)" % (col_site, col_player, sub), []
    if who in CATEGORIES:
        return "(%s, %s) IN (SELECT site, player FROM player_cat WHERE cat='%s')" % (col_site, col_player, who), []
    if who.startswith("players:"):
        names = [x for x in who.split(":", 1)[1].split("|") if x]
        if names:
            return "%s IN (%s)" % (col_player, ",".join("?" * len(names))), names
    return None


def person_subquery(who: str) -> Optional[str]:
    """Pseudos d'une personne (« person:ID »), d'un de tes groupes (« group:ID ») ou de tes joueurs sauvegardés (« saved »)."""
    try:
        if who.startswith("person:"):
            return "SELECT site, player FROM person_alias WHERE person_id=%d" % int(who.split(":", 1)[1])
        if who.startswith("group:"):
            return ("SELECT pa.site, pa.player FROM person_alias pa JOIN pgroup_members gm ON gm.person_id=pa.person_id "
                    "WHERE gm.group_id=%d" % int(who.split(":", 1)[1]))
    except ValueError:
        return "SELECT NULL, NULL WHERE 0"
    if who == "saved":
        return "SELECT pa.site, pa.player FROM person_alias pa JOIN persons p ON p.id=pa.person_id WHERE p.saved=1"
    return None
