"""Onglet Aliases : tes joueurs, rangés par toi.

- Une **personne** = un ou plusieurs pseudos (toutes rooms) : ses mains sont comptées ensemble (≥ 1 000 mains au total →
  reg) et on la choisit en une fois dans chaque spot (menu « Adversaire »).
- Tu peux **classer** une personne toi-même (reg, fish, autre, exclu) : ça change le pool des regs partout dans l'app.
- Tu peux la **sauvegarder** (★) avec une note, et créer tes **groupes** (regs Betclic, fish du soir…) qu'on retrouve aussi
  dans le menu « Adversaire » de chaque spot.
- Les sièges anonymes (« Incognito N » de Winamax : un nom pour plusieurs joueurs) peuvent être sortis des regs.
"""
from __future__ import annotations

import time
from typing import Dict, List, Optional, Tuple

from . import players as P
from . import stats as S

CHOOSABLE = ("reg", "fish", "other", "excluded")      # None = automatique


def _pairs(xs) -> List[Tuple[str, str]]:
    out = []
    for x in xs or []:
        if isinstance(x, (list, tuple)) and len(x) == 2 and x[0] and x[1]:
            out.append((str(x[0]), str(x[1])))
        elif isinstance(x, dict) and x.get("site") and x.get("player"):
            out.append((str(x["site"]), str(x["player"])))
    return out


# ---------------------------------------------------------------------------- lecture
def pseudo_rows(db) -> List[dict]:
    """Tous tes adversaires (pseudo × room) : mains, mains à ta table, VPIP, PFR, 3-bet, WTSD, dernière main."""
    rows = P.opponent_agg(db)        # gros calcul gardé en mémoire ; les jointures ci-dessous sont légères
    cats = {(r["site"], r["player"]): (r["auto_cat"], r["cat"]) for r in db.conn.execute("SELECT site, player, auto_cat, cat FROM player_cat").fetchall()}
    alias = {(r["site"], r["player"]): r["person_id"] for r in db.conn.execute("SELECT site, player, person_id FROM person_alias").fetchall()}
    out = []
    for r in rows:
        k = (r["site"], r["player"])
        auto, cat = cats.get(k, (None, None))
        out.append({"site": r["site"], "player": r["player"], "hands": r["hands"], "vs_hero": r["vs_hero"] or 0,
                    "vpip": r["vpip"], "pfr": r["pfr"], "threebet": r["threebet"],
                    "wtsd": (r["sd"] / r["flop"]) if r["flop"] else None, "last": r["last"],
                    "auto_cat": auto or "unknown", "cat": cat or auto or "unknown", "person_id": alias.get(k),
                    "anon": P.is_anonymous(r["player"])})
    return out


def persons(db, rows: Optional[List[dict]] = None) -> List[dict]:
    """Tes personnes (alias, joueurs classés, sauvegardés ou en groupe), avec leurs pseudos et leurs stats cumulées."""
    rows = rows if rows is not None else pseudo_rows(db)
    by_pid: Dict[int, List[dict]] = {}
    for r in rows:
        if r["person_id"]:
            by_pid.setdefault(r["person_id"], []).append(r)
    known = {(r["site"], r["player"]) for r in rows}
    groups: Dict[int, List[int]] = {}
    for g in db.conn.execute("SELECT group_id, person_id FROM pgroup_members").fetchall():
        groups.setdefault(g["person_id"], []).append(g["group_id"])
    out = []
    for p in db.conn.execute("SELECT id, name, cat, saved, note, created FROM persons ORDER BY name COLLATE NOCASE").fetchall():
        ps = sorted(by_pid.get(p["id"], []), key=lambda x: -x["hands"])
        # pseudos rattachés sans main au flop… ou à 3 joueurs et plus : gardés, comptés 0
        for a in db.conn.execute("SELECT site, player FROM person_alias WHERE person_id=?", (p["id"],)).fetchall():
            if (a["site"], a["player"]) not in known:
                ps.append({"site": a["site"], "player": a["player"], "hands": 0, "vs_hero": 0, "vpip": None, "pfr": None,
                           "threebet": None, "wtsd": None, "last": None, "auto_cat": "unknown", "cat": "unknown", "person_id": p["id"], "anon": False})
        n = sum(x["hands"] for x in ps)
        w = lambda k: (sum((x[k] or 0) * x["hands"] for x in ps if x[k] is not None) / n) if n else None   # noqa: E731
        cat = ps[0]["cat"] if ps else (p["cat"] or "unknown")
        out.append({"id": p["id"], "name": p["name"], "manual": p["cat"], "cat": cat, "saved": bool(p["saved"]), "note": p["note"] or "",
                    "pseudos": [{"site": x["site"], "player": x["player"], "hands": x["hands"]} for x in ps],
                    "hands": n, "vs_hero": sum(x["vs_hero"] for x in ps), "vpip": w("vpip"), "pfr": w("pfr"), "threebet": w("threebet"),
                    "last": max([x["last"] for x in ps if x["last"]] or [None]) if ps else None, "groups": groups.get(p["id"], [])})
    return out


def overview(db, rows: Optional[List[dict]] = None) -> dict:
    """Ce que montre l'onglet : tes catégories, tes personnes, tes groupes, tes comptes, les sièges anonymes, des suggestions."""
    rows = rows if rows is not None else pseudo_rows(db)
    pers = persons(db, rows)
    by_cat: Dict[str, dict] = {}
    for r in rows:
        c = by_cat.setdefault(r["cat"], {"players": 0, "hands": 0})
        c["players"] += 1
        c["hands"] += r["hands"]
    gmembers: Dict[int, List[int]] = {}
    for g in db.conn.execute("SELECT group_id, person_id FROM pgroup_members").fetchall():
        gmembers.setdefault(g["group_id"], []).append(g["person_id"])
    pmap = {p["id"]: p for p in pers}
    groups = []
    for g in db.conn.execute("SELECT id, name, note FROM pgroups ORDER BY name COLLATE NOCASE").fetchall():
        mem = [pmap[i] for i in gmembers.get(g["id"], []) if i in pmap]
        groups.append({"id": g["id"], "name": g["name"], "note": g["note"] or "", "members": [{"id": m["id"], "name": m["name"], "cat": m["cat"], "hands": m["hands"]} for m in mem],
                       "hands": sum(m["hands"] for m in mem)})
    hero = [{"site": r["site"], "player": r["player"], "hands": r["n"]} for r in db.conn.execute(
        "SELECT site, player, COUNT(*) AS n FROM hand_players WHERE is_hero=1 GROUP BY site, player ORDER BY n DESC").fetchall()]
    anon = [r for r in rows if r["anon"]]
    rl = P.rules(db)
    # ce que pèsent les sièges anonymes parmi les regs (qu'ils soient exclus ou non) : la règle, sans l'exclusion
    anon_reg = sum(r["hands"] for r in anon if P.classify(r["hands"], r["vpip"] or 0, r["pfr"] or 0, rl) == "reg")
    regs_hands = sum(r["hands"] for r in rows if r["cat"] == "reg" and not r["anon"]) + anon_reg
    # même pseudo sur plusieurs rooms, pas encore regroupé : sans doute la même personne
    same: Dict[str, List[dict]] = {}
    for r in rows:
        if r["hands"] >= 50 and not r["anon"]:
            same.setdefault(r["player"].strip().lower(), []).append(r)
    sugg = []
    for k, rs in same.items():
        sites = {x["site"] for x in rs}
        pids = {x["person_id"] for x in rs}
        if len(sites) >= 2 and (len(pids) > 1 or None in pids):
            sugg.append({"name": max(rs, key=lambda x: x["hands"])["player"], "hands": sum(x["hands"] for x in rs),
                         "pseudos": [{"site": x["site"], "player": x["player"], "hands": x["hands"]} for x in sorted(rs, key=lambda x: -x["hands"])]})
    sugg.sort(key=lambda x: -x["hands"])
    r = rl
    return {"by_cat": by_cat, "persons": pers, "groups": groups, "hero": hero,
            "anon": {"n": len(anon), "hands": sum(x["hands"] for x in anon), "reg_hands": anon_reg, "regs_hands": regs_hands,
                     "excluded": bool(r.get("exclude_anon")), "top": [{"site": x["site"], "player": x["player"], "hands": x["hands"], "cat": x["cat"]}
                                                                      for x in sorted(anon, key=lambda x: -x["hands"])[:12]]},
            "suggestions": sugg[:20], "rules": r}


STAT_KEYS = ("vpip", "pfr", "threebet", "wtsd")


def _rng(v) -> Optional[Tuple[Optional[float], Optional[float]]]:
    """« 40-70 », « 40- », « -15 » (en %) → (0.40, 0.70) ; vide → None."""
    t = str(v or "").replace(" ", "").replace(",", ".")
    if not t or "-" not in t:
        return None
    a, b = t.split("-", 1)
    try:
        lo = float(a) / 100.0 if a else None
        hi = float(b) / 100.0 if b else None
    except ValueError:
        return None
    return None if lo is None and hi is None else (lo, hi)


def search(rows: List[dict], pers: List[dict], q: str = "", site: str = "all", cat: str = "all", min_hands: int = 1,
           order: str = "hands", limit: int = 200, offset: int = 0, ranges: Optional[dict] = None) -> dict:
    """Liste filtrée des pseudos (recherche, room, catégorie, mains, plages de VPIP / PFR / 3-bet) ; tri par mains, nom,
    dernière main, ou par une stat dans les deux sens (« vpip » = du plus haut au plus bas, « vpip_asc » = l'inverse)."""
    rg = {k: _rng(v) for k, v in (ranges or {}).items() if k in STAT_KEYS}
    rg = {k: v for k, v in rg.items() if v}
    pname = {p["id"]: (p["name"], len(p["pseudos"]), p["saved"], p["manual"]) for p in pers}
    ql = (q or "").strip().lower()
    out = []
    for r in rows:
        if site and site != "all" and r["site"] != site:
            continue
        if r["hands"] < (min_hands or 1):
            continue
        if cat == "saved":
            if not (r["person_id"] and pname.get(r["person_id"], ("", 0, False, None))[2]):
                continue
        elif cat == "anon":
            if not r["anon"]:
                continue
        elif cat == "alias":
            if not (r["person_id"] and pname.get(r["person_id"], ("", 0))[1] >= 2):
                continue
        elif cat and cat != "all" and r["cat"] != cat:
            continue
        bad = False
        for k, (lo, hi) in rg.items():
            v = r.get(k)
            if v is None or (lo is not None and v < lo - 1e-9) or (hi is not None and v > hi + 1e-9):
                bad = True
                break
        if bad:
            continue
        nm = pname.get(r["person_id"]) if r["person_id"] else None
        if ql and ql not in r["player"].lower() and not (nm and ql in nm[0].lower()):
            continue
        out.append(dict(r, person=nm[0] if nm else None, n_pseudos=nm[1] if nm else 1, saved=bool(nm and nm[2]), manual=nm[3] if nm else None))
    stat, _, way = (order or "").partition("_")
    if stat in STAT_KEYS:
        # une stat inconnue (aucune main utile) reste en bas dans les deux sens
        sgn = 1.0 if way == "asc" else -1.0
        out.sort(key=lambda x: (x[stat] is None, sgn * (x[stat] or 0.0), -x["hands"]))
    else:
        key = {"name": lambda x: x["player"].lower(), "vs_hero": lambda x: -x["vs_hero"],
               "last": lambda x: -(x["last"] or 0)}.get(order, lambda x: -x["hands"])
        out.sort(key=key)
    return {"total": len(out), "rows": out[offset:offset + limit]}


FISH_TYPES = (("whale", "Whale", "VPIP ≥ 60 %"), ("agro", "Fish agressif", "PFR ≥ 25 %"), ("passif", "Fish passif", "PFR < 30 % de son VPIP"),
              ("std", "Fish", "le reste"))


def fish_type(vpip: Optional[float], pfr: Optional[float]) -> str:
    v, p = vpip or 0.0, pfr or 0.0
    if v >= 0.60:
        return "whale"
    if p >= 0.25:
        return "agro"
    if v > 0 and p / v < 0.30:
        return "passif"
    return "std"


def fish_overview(db, rows: Optional[List[dict]] = None, vs: Optional[dict] = None, limit: int = 300) -> dict:
    """Onglet Fish : qui sont tes fish (catégorie « fish » : règle VPIP / écart VPIP − PFR, ou ton classement dans Aliases),
    leurs stats face à celles des regs, leur type, et ton résultat dans les pots joués contre chacun."""
    rows = rows if rows is not None else pseudo_rows(db)

    def pack(xs):
        n = sum(x["hands"] for x in xs)
        w = lambda k: (sum((x[k] or 0) * x["hands"] for x in xs if x[k] is not None) / max(1, sum(x["hands"] for x in xs if x[k] is not None))) if xs else None   # noqa: E731
        return {"players": len(xs), "hands": n, "vs_hero": sum(x["vs_hero"] for x in xs), "vpip": w("vpip"), "pfr": w("pfr"), "threebet": w("threebet"), "wtsd": w("wtsd")}
    fish = [r for r in rows if r["cat"] == "fish" and not r["anon"]]
    regs = [r for r in rows if r["cat"] == "reg" and not r["anon"]]
    res = {}
    for x in ((vs or {}).get("players") or []):
        res[x["key"]] = x
    pname = {p["id"]: p["name"] for p in db.conn.execute("SELECT id, name FROM persons").fetchall()}
    out, types = [], {k: {"key": k, "label": lab, "rule": rule, "players": 0, "hands": 0, "vs_hero": 0} for k, lab, rule in FISH_TYPES}
    tot_pots, tot_net = 0, 0.0
    seen_keys = set()
    for r in sorted(fish, key=lambda x: (-x["vs_hero"], -x["hands"])):
        key = "person:%d" % r["person_id"] if r["person_id"] else "players:" + r["player"]
        t = fish_type(r["vpip"], r["pfr"])
        types[t]["players"] += 1
        types[t]["hands"] += r["hands"]
        types[t]["vs_hero"] += r["vs_hero"]
        v = res.get(key)
        if v and key not in seen_keys:
            tot_pots += v["pots"]
            tot_net += v["pot_net"]
        seen_keys.add(key)
        if len(out) < limit:
            out.append({"site": r["site"], "player": r["player"], "key": key, "person": pname.get(r["person_id"]) if r["person_id"] else None,
                        "hands": r["hands"], "vs_hero": r["vs_hero"], "vpip": r["vpip"], "pfr": r["pfr"], "threebet": r["threebet"], "wtsd": r["wtsd"],
                        "last": r["last"], "type": t, "manual": r["cat"] != r["auto_cat"],
                        "pots": v["pots"] if v else 0, "pot_net": v["pot_net"] if v else None, "pot_ci": v["pot_ci"] if v else None})
    return {"fish": pack(fish), "regs": pack(regs), "types": [types[k] for k, _l, _r in FISH_TYPES], "rows": out, "total": len(fish),
            "vs": {"pots": tot_pots, "net": round(tot_net, 1)}, "rules": P.rules(db) if hasattr(P, "rules") else None}



def subjects(db) -> dict:
    """Le menu « Joueur analysé » (barre de gauche) : toi, tes groupes, tes ★, tes alias (personnes à plusieurs pseudos),
    les fish. Léger : pas de comptage de mains."""
    groups = [{"key": "group:%d" % r["id"], "label": r["name"], "n": r["n"]} for r in db.conn.execute(
        "SELECT g.id, g.name, COUNT(m.person_id) AS n FROM pgroups g LEFT JOIN pgroup_members m ON m.group_id=g.id "
        "GROUP BY g.id ORDER BY g.name COLLATE NOCASE").fetchall()]
    pers = db.conn.execute("SELECT p.id, p.name, p.saved, COUNT(a.player) AS n FROM persons p LEFT JOIN person_alias a ON a.person_id=p.id "
                           "GROUP BY p.id ORDER BY p.name COLLATE NOCASE").fetchall()
    lbl = lambda r: r["name"] + ((" (%d pseudos)" % r["n"]) if r["n"] > 1 else "")   # noqa: E731
    return {"groups": groups,
            "saved": [{"key": "person:%d" % r["id"], "label": lbl(r)} for r in pers if r["saved"] and r["n"]],
            "aliases": [{"key": "person:%d" % r["id"], "label": lbl(r)} for r in pers if not r["saved"] and r["n"] > 1]}


# ---------------------------------------------------------------------------- écriture
def _person_of(db, site: str, player: str) -> Optional[int]:
    r = db.conn.execute("SELECT person_id FROM person_alias WHERE site=? AND player=?", (site, player)).fetchone()
    return r["person_id"] if r else None


def _new_person(db, name: str, **kw) -> int:
    cur = db.conn.execute("INSERT INTO persons(name, cat, saved, note, created) VALUES (?,?,?,?,?)",
                          (name.strip() or "?", kw.get("cat"), 1 if kw.get("saved") else 0, kw.get("note"), time.time()))
    return cur.lastrowid


def _ensure_person(db, site: str, player: str) -> int:
    pid = _person_of(db, site, player)
    if pid:
        return pid
    pid = _new_person(db, player)
    db.conn.execute("INSERT OR REPLACE INTO person_alias VALUES (?,?,?)", (site, player, pid))
    return pid


def _gc(db, pid: int) -> None:
    """Une personne sans pseudo disparaît ; une personne d'un seul pseudo qui n'apporte rien (ni catégorie, ni ★, ni note, ni groupe) aussi."""
    p = db.conn.execute("SELECT cat, saved, note FROM persons WHERE id=?", (pid,)).fetchone()
    if not p:
        return
    n = db.conn.execute("SELECT COUNT(*) AS n FROM person_alias WHERE person_id=?", (pid,)).fetchone()["n"]
    g = db.conn.execute("SELECT COUNT(*) AS n FROM pgroup_members WHERE person_id=?", (pid,)).fetchone()["n"]
    if n == 0 or (n == 1 and not p["cat"] and not p["saved"] and not (p["note"] or "").strip() and not g):
        db.conn.execute("DELETE FROM person_alias WHERE person_id=?", (pid,))
        db.conn.execute("DELETE FROM pgroup_members WHERE person_id=?", (pid,))
        db.conn.execute("DELETE FROM persons WHERE id=?", (pid,))


def _merge_into(db, target: int, pseudos: List[Tuple[str, str]]) -> None:
    """Rattache des pseudos à une personne ; les personnes qu'ils quittent lui cèdent leur ★, leur note, leurs groupes."""
    old = set()
    for site, player in pseudos:
        o = _person_of(db, site, player)
        if o and o != target:
            old.add(o)
        db.conn.execute("INSERT OR REPLACE INTO person_alias VALUES (?,?,?)", (site, player, target))
    t = db.conn.execute("SELECT cat, saved, note FROM persons WHERE id=?", (target,)).fetchone()
    for o in old:
        po = db.conn.execute("SELECT cat, saved, note FROM persons WHERE id=?", (o,)).fetchone()
        rest = db.conn.execute("SELECT COUNT(*) AS n FROM person_alias WHERE person_id=?", (o,)).fetchone()["n"]
        if po and rest == 0:
            notes = "\n".join(x for x in ((t["note"] or "").strip(), (po["note"] or "").strip()) if x)
            db.conn.execute("UPDATE persons SET cat=COALESCE(cat, ?), saved=MAX(saved, ?), note=? WHERE id=?",
                            (po["cat"], po["saved"] or 0, notes or None, target))
            db.conn.execute("INSERT OR IGNORE INTO pgroup_members SELECT group_id, ? FROM pgroup_members WHERE person_id=?", (target, o))
            t = db.conn.execute("SELECT cat, saved, note FROM persons WHERE id=?", (target,)).fetchone()
        _gc(db, o)


def migrate_legacy_manual(db) -> int:
    """Catégories manuelles d'avant la v0.4.17 (pseudo par pseudo) → personnes de l'onglet Aliases : une seule source pour
    ta catégorie, visible et modifiable dans Aliases. Renvoie le nombre de pseudos repris."""
    n = 0
    for r in db.conn.execute("SELECT site, player, manual_cat FROM player_cat WHERE manual_cat IS NOT NULL").fetchall():
        if r["manual_cat"] in CHOOSABLE:
            pid = _ensure_person(db, r["site"], r["player"])
            db.conn.execute("UPDATE persons SET cat=COALESCE(cat, ?) WHERE id=?", (r["manual_cat"], pid))
            n += 1
    db.conn.execute("UPDATE player_cat SET manual_cat=NULL WHERE manual_cat IS NOT NULL")
    db.conn.commit()
    return n


def act(db, body: dict) -> dict:
    """Une action de l'onglet. Renvoie {ok, recat} ; recat = les catégories doivent être recalculées."""
    b = body or {}
    op = b.get("op", "")
    recat = False
    out: dict = {"ok": True}
    if op == "person_create":                 # « même personne » : ces pseudos n'en font qu'un
        ps = _pairs(b.get("pseudos"))
        if not ps:
            return {"ok": False, "error": "aucun pseudo"}
        # on garde la personne existante la plus fournie (★, note, groupes), sinon une nouvelle
        cand = [x for x in (_person_of(db, s, p) for s, p in ps) if x]
        pid = cand[0] if cand else _new_person(db, b.get("name") or ps[0][1])
        if b.get("name"):
            db.conn.execute("UPDATE persons SET name=? WHERE id=?", (b["name"].strip() or ps[0][1], pid))
        _merge_into(db, pid, ps)
        out["id"] = pid
        recat = True
    elif op == "person_update":
        pid = int(b["id"])
        if "name" in b and (b["name"] or "").strip():
            db.conn.execute("UPDATE persons SET name=? WHERE id=?", (b["name"].strip(), pid))
        if "cat" in b:
            c = b["cat"] if b["cat"] in CHOOSABLE else None
            db.conn.execute("UPDATE persons SET cat=? WHERE id=?", (c, pid))
            recat = True
        if "saved" in b:
            db.conn.execute("UPDATE persons SET saved=? WHERE id=?", (1 if b["saved"] else 0, pid))
        if "note" in b:
            db.conn.execute("UPDATE persons SET note=? WHERE id=?", ((b["note"] or "").strip() or None, pid))
        _gc(db, pid)
    elif op == "person_add":
        pid = int(b["id"])
        _merge_into(db, pid, _pairs(b.get("pseudos")))
        recat = True
    elif op == "person_remove":               # ce pseudo n'est pas cette personne
        ps = _pairs([b.get("pseudo")])
        for site, player in ps:
            pid = _person_of(db, site, player)
            db.conn.execute("DELETE FROM person_alias WHERE site=? AND player=?", (site, player))
            if pid:
                _gc(db, pid)
        recat = True
    elif op == "person_delete":
        pid = int(b["id"])
        db.conn.execute("DELETE FROM person_alias WHERE person_id=?", (pid,))
        db.conn.execute("DELETE FROM pgroup_members WHERE person_id=?", (pid,))
        db.conn.execute("DELETE FROM persons WHERE id=?", (pid,))
        recat = True
    elif op == "pseudos_set":                  # sélection de pseudos : classer, sauvegarder, ajouter à un groupe
        ps = _pairs(b.get("pseudos"))
        pids = []
        for site, player in ps:
            pid = _ensure_person(db, site, player)
            if pid not in pids:
                pids.append(pid)
        for pid in pids:
            if "cat" in b:
                c = b["cat"] if b["cat"] in CHOOSABLE else None
                db.conn.execute("UPDATE persons SET cat=? WHERE id=?", (c, pid))
                recat = True
            if "saved" in b:
                db.conn.execute("UPDATE persons SET saved=? WHERE id=?", (1 if b["saved"] else 0, pid))
            if b.get("group"):
                db.conn.execute("INSERT OR IGNORE INTO pgroup_members VALUES (?,?)", (int(b["group"]), pid))
        for pid in pids:
            _gc(db, pid)
    elif op == "group_create":
        name = (b.get("name") or "").strip()
        if not name:
            return {"ok": False, "error": "nom vide"}
        cur = db.conn.execute("INSERT INTO pgroups(name, note, created) VALUES (?,?,?)", (name, (b.get("note") or "").strip() or None, time.time()))
        out["id"] = cur.lastrowid
        for site, player in _pairs(b.get("pseudos")):
            db.conn.execute("INSERT OR IGNORE INTO pgroup_members VALUES (?,?)", (out["id"], _ensure_person(db, site, player)))
    elif op == "group_update":
        gid = int(b["id"])
        if (b.get("name") or "").strip():
            db.conn.execute("UPDATE pgroups SET name=? WHERE id=?", (b["name"].strip(), gid))
        if "note" in b:
            db.conn.execute("UPDATE pgroups SET note=? WHERE id=?", ((b["note"] or "").strip() or None, gid))
    elif op == "group_delete":
        gid = int(b["id"])
        mem = [r["person_id"] for r in db.conn.execute("SELECT person_id FROM pgroup_members WHERE group_id=?", (gid,)).fetchall()]
        db.conn.execute("DELETE FROM pgroup_members WHERE group_id=?", (gid,))
        db.conn.execute("DELETE FROM pgroups WHERE id=?", (gid,))
        for pid in mem:
            _gc(db, pid)
    elif op == "group_remove":
        gid, pid = int(b["id"]), int(b["person"])
        db.conn.execute("DELETE FROM pgroup_members WHERE group_id=? AND person_id=?", (gid, pid))
        _gc(db, pid)
    elif op == "anon":                         # sièges anonymes dans les regs, ou pas
        r = P.rules(db)
        r["exclude_anon"] = bool(b.get("exclude"))
        db.set_setting("player_rules", {k: v for k, v in r.items() if k in P.DEFAULT_RULES})
        recat = True
    else:
        return {"ok": False, "error": "action inconnue"}
    db.conn.commit()
    out["recat"] = recat
    return out


# ---------------------------------------------------------------------------- où le retrouver dans tes spots
def player_spots(db, base: dict, who: str, limit: int = 12) -> List[dict]:
    """Les matchups où ce joueur (personne, groupe, pseudo) est assis en face de toi, par nombre de mains à ce siège."""
    from . import spots as SP
    f0 = dict(base, who=who)
    w0, p0 = S.build_where({k: v for k, v in f0.items() if k in ("site", "variant", "who")}, "decisions")
    db.conn.execute("DROP TABLE IF EXISTS temp.pspots")
    db.conn.execute("CREATE TEMP TABLE pspots AS SELECT * FROM decisions WHERE %s AND street=1 AND action<>''" % w0, p0)
    out = []
    try:
        for tab in SP.TABS:
            for gi, g in enumerate(tab["groups"]):
                for pos, opp in g["matchups"]:
                    mid = SP.matchup_id(tab["id"], gi, pos, opp)
                    m = SP.find(mid)
                    f = dict(base, who=who, **SP.seat(m["pot"], m["opp"], m["pos"], SP.flip(m["role"])))
                    where, params = S.build_where(f, "decisions")
                    r = db.conn.execute("SELECT COUNT(DISTINCT hand_id) AS n, COUNT(DISTINCT CASE WHEN hero_in_hand=1 THEN hand_id END) AS vs "
                                        "FROM temp.pspots WHERE %s" % where, params).fetchone()
                    if r["n"]:
                        out.append({"tab": tab["id"], "tab_label": tab["label"], "mid": mid, "label": SP.label(m), "pot": m["pot"], "pos": pos, "opp": opp,
                                    "grouped": "+" in pos or "+" in opp, "group_title": g["title"], "hands": r["n"], "vs_hero": r["vs"] or 0})
    finally:
        db.conn.execute("DROP TABLE IF EXISTS temp.pspots")
    # un matchup groupé (BTN + CO) d'abord quand il couvre le même siège que ses matchups seuls
    out.sort(key=lambda x: (-x["hands"], not x["grouped"]))
    return out[:limit]
