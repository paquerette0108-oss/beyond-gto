"""Suivi du travail : tes sessions toutes rooms confondues, tes leaks et tes exploits session par session et
période par période, et les mains à revoir.

Une session = tes mains sans trou de plus de GAP minutes, toutes rooms confondues (le multi-room compte comme une
seule session). Les leaks sont ceux des onglets de spot (écarts vs GTO que les regs ne justifient pas). Une décision
est « dans un spot de leak » quand elle tombe sur son nœud (et son sizing face à un bet) ; elle est « à revoir » quand
elle va dans le sens du leak (tu fais trop une action → tu l'as faite ; pas assez → tu as fait autre chose).
Les fréquences se lisent comme dans les tableaux : part des décisions du nœud (ou du sizing affronté) où tu prends
l'action. Pas de résultat en bb ici : une session ne dit rien de ton niveau, ton travail sur les leaks si.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Dict, List, Optional

from . import myexploits as MX
from . import spots as SP
from . import stats as S

GAP = 45            # minutes sans main = nouvelle session
MIN_N = 15          # en dessous, une fréquence par période est grisée (trop peu de spots)


def _dt(ts: str) -> Optional[datetime]:
    try:
        return datetime.fromisoformat(ts)
    except (TypeError, ValueError):
        return None


def _sessions(db, base: dict) -> List[dict]:
    where, params = S.build_where(dict(base, who="hero", include_hu=1), "hand_players")
    rows = db.conn.execute("SELECT ts, site FROM hand_players WHERE %s ORDER BY ts" % where, params).fetchall()
    out: List[dict] = []
    cur = None
    for r in rows:
        t = _dt(r["ts"])
        if cur is None or (t and cur["_t"] and t - cur["_t"] > timedelta(minutes=GAP)):
            if cur:
                out.append(cur)
            cur = {"start": r["ts"], "end": r["ts"], "hands": 0, "sites": {}, "_t": t, "_t0": t}
        cur["hands"] += 1
        cur["sites"][r["site"]] = cur["sites"].get(r["site"], 0) + 1
        cur["end"] = r["ts"]
        if t:
            cur["_t"] = t
    if cur:
        out.append(cur)
    for i, s in enumerate(out):
        s["id"] = i + 1
        s["minutes"] = int((s["_t"] - s["_t0"]).total_seconds() // 60) if s["_t"] and s["_t0"] else None
        s.pop("_t", None)
        s.pop("_t0", None)
    return out


def _hero_rows(db, base: dict, t0: Optional[str] = None, t1: Optional[str] = None):
    w, p = S.build_where(dict(base, who="hero", n_flop=2, no_limp="yes"), "decisions")
    sql = SP.HERO_ROWS_SQL % w
    if t0:
        sql += " AND ts>=?"
        p = list(p) + [t0]
    if t1:
        sql += " AND ts<=?"
        p = list(p) + [t1]
    return db.conn.execute(sql + " ORDER BY ts", p).fetchall()


def _fit(spec: dict, action: str, bk: Optional[str], facing: str):
    """(dans le dénominateur, dans le numérateur) de la fréquence de l'action du spec à ce nœud, comme les tableaux :
    décision bet / check = part de toutes les décisions du nœud ; face à un bet = part des décisions face à ce sizing."""
    b = spec.get("bucket")
    if facing == "none":
        return True, action == spec["action"] and (not b or bk == b)
    if b and bk != b:
        return False, False
    return True, action == spec["action"]


def _rows_of(g: dict, items: List[dict], top: int = 8) -> List[dict]:
    """Ce qu'on suit : tes plus gros leaks (liste globale, déjà sans doublon groupe / matchup seul) et tes exploits actifs."""
    rows: List[dict] = []
    # un leak déjà sur un post-it n'est suivi qu'une fois, comme post-it
    have = {(ex.get("mid"), ex.get("node"), ex.get("action"), ex.get("bucket") or None) for ex in items if ex.get("status") == "actif"}
    for x in (g.get("leaks") or [])[:top]:
        m = SP.find(x["mid"])
        if not m or (x["mid"], x["node"], x["action"], x.get("bucket") or None) in have:
            continue
        d = x.get("rec") or (-1 if x["gap"] > 0 else 1)
        rows.append(dict(kind="leak", mid=x["mid"], tab=x["tab"], label=x["label"], pot_type=x["pot_type"], role=x["role"], ip=bool(x["ip"]),
                         street=x["street"], line=x["line"], facing=x["facing"], node=x["node"], action=x["action"], bucket=x.get("bucket"),
                         pct=x["pct"], gto=x["gto"], gap=x["gap"], direction=d, target=x["gto"], bb100=x["bb100"],
                         comps=SP.components(m), pot=m["pot"]))
    for ex in items:
        if ex.get("status") != "actif":
            continue
        m = SP.find(ex.get("mid") or "")
        if not m:
            continue
        st, line, facing = (ex.get("node") or "1||none").split("|")
        b = ex.get("baseline") or {}
        rows.append(dict(kind="exploit", id=ex.get("id"), mid=ex["mid"], tab=m["tab"]["id"], label=SP.label(m).split(" · ", 1)[1],
                         pot_type=m["pot"], role=m["role"], ip=bool(m["ip"]), street=int(st), line=line, facing=facing, node=ex["node"],
                         action=ex["action"], bucket=ex.get("bucket"), pct=b.get("pct"), gto=ex.get("gto"), gap=None,
                         direction=int(ex.get("direction") or 0), target=ex.get("target"), plan=ex.get("plan"), comps=SP.components(m),
                         pot=m["pot"], created_at=ex.get("created_at"), cut_ts=ex.get("cut_ts")))
    return rows


def _index(rows: List[dict]) -> Dict[tuple, List[int]]:
    idx: Dict[tuple, List[int]] = {}
    for i, r in enumerate(rows):
        for p, o in r["comps"]:
            idx.setdefault((r["pot"], p, o, r["role"], r["node"]), []).append(i)
    return idx


def _week(ts: str) -> str:
    t = _dt(ts)
    if not t:
        return ts[:10]
    mon = t - timedelta(days=t.weekday())
    return mon.strftime("%Y-%m-%d")


def _public(r: dict) -> dict:
    return {k: v for k, v in r.items() if k not in ("comps", "pot")}


def overview(db, gdb, base: dict, pop: str = "reg", period: str = "month", g: Optional[dict] = None, n_periods: int = 8) -> dict:
    """La page Sessions : tes leaks et tes exploits période par période, et la liste des sessions avec, pour chacune,
    les spots de leaks rencontrés et les mains à revoir."""
    g = g if g is not None else SP.gaps(db, gdb, base, pop=pop)
    sess = _sessions(db, base)
    if not g.get("available"):
        for s in sess:
            s.update(spots=None, review=None)
        return {"available": False, "sessions": sess[::-1], "periods": [], "rows": []}
    items = MX.load(db)
    rows = _rows_of(g, items)
    idx = _index(rows)
    by_seat = SP.leak_index(g)
    pkey = (lambda ts: ts[:7]) if period == "month" else _week
    cells: Dict[str, List[list]] = {}
    # une passe sur tes décisions postflop, dans l'ordre du temps : périodes et sessions en même temps
    si = 0
    s_spots = [0] * len(sess)
    s_review: List[set] = [set() for _ in sess]
    s_ex: List[Dict[int, list]] = [dict() for _ in sess]
    for r in _hero_rows(db, base):
        role = SP.decision_role(r)
        if not role:
            continue
        node = SP._key(r["street"], r["line"], r["facing"])
        seat = (r["pot_type"], r["position"], r["opp_pos"], role, node)
        bk = SP.decision_bucket(r)
        while si < len(sess) - 1 and r["ts"] > sess[si]["end"]:
            si += 1
        # tendances : chaque ligne suivie
        for i in idx.get(seat, ()):
            inn, hit = _fit(rows[i], r["action"], bk, r["facing"])
            if not inn:
                continue
            c = cells.setdefault(pkey(r["ts"]), [[0, 0] for _ in rows])
            c[i][0] += 1
            c[i][1] += 1 if hit else 0
            if rows[i]["kind"] == "exploit" and sess and sess[si]["start"] <= r["ts"] <= sess[si]["end"]:
                e = s_ex[si].setdefault(i, [0, 0])
                e[0] += 1
                e[1] += 1 if hit else 0
        # sessions : spots de leaks et mains à revoir
        cand = by_seat.get(seat)
        if cand and sess and sess[si]["start"] <= r["ts"] <= sess[si]["end"]:
            s_spots[si] += 1
            if any(SP.leak_hit(sp, r["action"], bk, r["facing"]) for sp in cand):
                s_review[si].add(r["hand_id"])
    periods = sorted(cells)[-n_periods:]
    for i, row in enumerate(rows):
        row["cells"] = [{"n": cells[p][i][0], "k": cells[p][i][1], "pct": (cells[p][i][1] / cells[p][i][0]) if cells[p][i][0] else None} for p in periods]
    for k, s in enumerate(sess):
        s["spots"] = s_spots[k]
        s["review"] = len(s_review[k])
        s["exploits"] = [{"id": rows[i].get("id"), "n": v[0], "k": v[1], "pct": v[1] / v[0] if v[0] else None} for i, v in s_ex[k].items()]
    return {"available": True, "period": period, "periods": periods, "rows": [_public(r) for r in rows], "sessions": sess[::-1], "min_n": MIN_N}


def session_detail(db, gdb, base: dict, start: str, end: str, pop: str = "reg", g: Optional[dict] = None, limit: int = 40) -> dict:
    """Une session : tes leaks et tes exploits pendant la session (spots, ta fréquence, la cible), et les mains à revoir."""
    g = g if g is not None else SP.gaps(db, gdb, base, pop=pop)
    if not g.get("available"):
        return {"available": False}
    rows = _rows_of(g, MX.load(db), top=12)
    idx = _index(rows)
    cnt = [[0, 0] for _ in rows]
    for r in _hero_rows(db, base, start, end):
        role = SP.decision_role(r)
        if not role:
            continue
        seat = (r["pot_type"], r["position"], r["opp_pos"], role, SP._key(r["street"], r["line"], r["facing"]))
        bk = SP.decision_bucket(r)
        for i in idx.get(seat, ()):
            inn, hit = _fit(rows[i], r["action"], bk, r["facing"])
            if inn:
                cnt[i][0] += 1
                cnt[i][1] += 1 if hit else 0
    out_rows = []
    for i, row in enumerate(rows):
        n, k = cnt[i]
        if not n:
            continue
        out_rows.append(dict(_public(row), n=n, k=k, now=(k / n) if n else None))
    hands = SP.leak_hands(db, base, start, end, g, limit=limit)
    where, params = S.build_where(dict(base, who="hero", include_hu=1), "hand_players")
    tot = db.conn.execute("SELECT COUNT(*) AS n, COUNT(DISTINCT site) AS s FROM hand_players WHERE %s AND ts>=? AND ts<=?" % where,
                          list(params) + [start, end]).fetchone()
    return {"available": True, "start": start, "end": end, "hands_total": tot["n"], "rows": out_rows, "review": hands, "min_n": MIN_N}
