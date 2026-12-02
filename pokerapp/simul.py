"""Simulateur d'exploits contre tes regs, sans solver chez toi (v0.5, 27 nov.).

Idée : les mains du bot GTO (cartes des deux joueurs connues, jusqu'à la river) sont repondérées pour que le joueur
d'en face joue comme tes regs à chacun de leurs nœuds (fréquences nettes ou tendances), avec la composition de mains
lue sur leurs showdowns (hypothèse « h », lissée vers le bot). À chacun de tes nœuds, on lit ce que vaut chaque
action contre eux : sens, gain en bb, erreur type (mains du bot + sample de tes regs).

Le niveau donné à un résultat dépend du banc d'essai de sa famille de nœuds (mesuré contre des calculs exacts) :
« ordre » si la borne basse du banc est ≥ 80 %, « conseil » (précision affichée) si le banc est ≥ 65 %, sinon
« à tester ». Un résultat net qui rapporte moins de 0,05 bb/100 est « sans enjeu ».

v0.5.5 (banc v4 du 2/12, 15 calculs P3B sur 11 flops neufs, dans les deux mondes : il se réadapte / il ne bouge pas) :
- consigne « meilleure action » : à chacun de tes nœuds, l'action au plus grand avantage monte, toutes les autres baissent
  (au lieu du signe de chaque action contre la moyenne) ; le sens d'une action est celui de sa marge sur la meilleure
  des autres actions ;
- les calls restent « à tester », quel que soit leur score (V4-R5) ;
- « ordre » seulement si la borne basse du banc entier est ≥ 80 % et la famille a ≥ 10 nettes et ≥ 75 % (V4-R6).

River : mesure directe en plus (sans modèle) : son fold face à ton bet river, regroupé par pot, ligne du turn et taille,
comparé au fold GTO du bot aux mêmes nœuds, faux positifs contrôlés (Benjamini-Hochberg, 10 %).

Données : data/simul/<ligne>.pkl (mains du bot, construites une fois depuis les archives bot/*.zip) ;
résultats : data/simul/resultats.json. Ce module ne contient aucune range ni stratégie de solver."""
import collections
import hashlib
import io
import json
import math
import os
import pickle
import random
import re
import shutil
import time
import zipfile
from typing import Dict, List, Optional, Tuple

VERSION = "1.1"
CATS = ["brelan et mieux", "overpaire", "top paire", "2e paire", "petite paire", "tirage fort", "gutshot", "air"]
NB = {1: 3, 2: 4, 3: 5}
FACING = ("bet", "raise", "3bet+")
BOT_BET = {"S": "bS", "M": "bL", "L": "bL", "XL": "bXL", "OB": "bXL"}
MIN_N = 40               # mains du bot par case (action × catégorie) pour estimer
KAPPA = 100.0            # lissage des showdowns de tes regs vers le bot (validation croisée du 27/11 : meilleur de 20, 100, 400)
CLIP_HI = 5.0            # poids maximal d'une main à un nœud
BOOT = 10                # tirages de leurs fréquences pour l'erreur du sample
MIN_BB100 = 0.05         # sous ce gain (borne basse) : « sans enjeu »
MIN_BB = 0.03            # sens net : au moins 0,03 bb par main au nœud
# banc d'essai v4 (2/12) : règle « meilleure action », cases où les deux mondes Pio bougent dans le même sens, hors calls
# (justes, nettes) ; total 35 / 44 (80 %, borne basse 65 %) : « conseil », pas d'« ordre »
BANC = {"flop bet/check": (5, 8), "flop face": (17, 21), "turn bet/check": (7, 8), "turn face": (6, 7)}
BANC_TOTAL = (35, 44)
BANC_SRC = "banc v4 du 2/12 (15 calculs exacts, 11 flops neufs, deux mondes)"
FAM_ORDRE_MIN = (10, 0.75)   # une famille ne donne un ordre qu'avec ≥ 10 nettes et ≥ 75 % (V4-R6)
POS_ORDER = ["UTG", "HJ", "CO", "BTN", "SB", "BB"]


# --------------------------------------------------------------------------- catégories de main (mêmes que le catalogue)
RV = {r: i for i, r in enumerate("23456789TJQKA", 2)}


def _straight(rset):
    vals = set(rset) | ({1} if 14 in rset else set())
    return any(all(v in vals for v in range(lo, lo + 5)) for lo in range(1, 11))


def _oesd(rset, hole_ranks):
    vals = set(rset)
    for lo in range(2, 11):
        win = set(range(lo, lo + 4))
        if win <= vals and win & set(hole_ranks):
            return True
    return False


def _gutshot(rset, hole_ranks):
    vals = set(rset) | ({1} if 14 in rset else set())
    hr = set(hole_ranks) | ({1} if 14 in hole_ranks else set())
    for lo in range(1, 11):
        win = set(range(lo, lo + 5))
        if len(win & vals) == 4 and win & hr:
            return True
    return False


def hand_category(hole, board) -> str:
    """Catégorie de main (8 classes, de la plus forte à la plus faible), identique à celle du catalogue des calculs
    et du banc d'essai (à la river, un tirage raté garde son étiquette de tirage)."""
    h1, h2 = hole
    hr = [RV[h1[0]], RV[h2[0]]]
    br = [RV[c[0]] for c in board]
    allr = hr + br
    suits = collections.Counter(c[1] for c in list(hole) + list(board))
    brc = collections.Counter(br)
    if max(suits.values()) >= 5 or _straight(set(allr)):
        return "brelan et mieux"
    if hr[0] == hr[1]:
        pp = hr[0]
        if pp in brc:
            return "brelan et mieux"
        distinct = sorted(set(br), reverse=True)
        if pp > distinct[0]:
            return "overpaire"
        if len(distinct) > 1 and pp > distinct[1]:
            return "2e paire"
        return "petite paire"
    hits = [r for r in hr if r in brc]
    if any(brc[r] >= 2 for r in hits):
        return "brelan et mieux"
    if len(set(hits)) == 2 and len(set(br)) == 3:
        return "brelan et mieux"
    if hits:
        distinct = sorted(set(br), reverse=True)
        p = max(hits)
        idx = distinct.index(p)
        return "top paire" if idx == 0 else "2e paire" if idx == 1 else "petite paire"
    fd = any(n == 4 and (h1[1] == s or h2[1] == s) for s, n in suits.items())
    if fd or _oesd(set(allr), hr):
        return "tirage fort"
    if _gutshot(set(allr), hr):
        return "gutshot"
    return "air"


# --------------------------------------------------------------------------- mains du bot
def cache_dir(data_dir: str) -> str:
    return os.path.join(data_dir, "simul")


def line_key(pot: str, a: str, b: str) -> Tuple[str, str, str]:
    x, y = sorted((a, b), key=lambda p: POS_ORDER.index(p) if p in POS_ORDER else 99)
    return (pot, x, y)


def _code(fac, act, sb):
    if fac in FACING:
        return {"fold": "f", "call": "c", "raise": "r"}.get(act)
    if act == "check":
        return "x"
    if act == "bet":
        return "bet:" + (sb or "M")
    return None


def _extract(conn, pot_filter=None):
    """Mains heads-up postflop d'une base de l'app (celle du bot) : {ligne : [(décisions, board, cartes A, cartes B, net A, net B)]}."""
    boards = dict(conn.execute("SELECT hand_id, board FROM hands"))
    hp = collections.defaultdict(dict)
    for hid, pos, cards, net in conn.execute("SELECT hand_id, position, cards, net_bb FROM hand_players"):
        hp[hid][pos] = (tuple((cards or "").split()), net or 0.0)
    decs = collections.defaultdict(list)
    pots = {}
    intern: Dict[str, str] = {}
    for hid, pos, st, seq, line, fac, fb, act, sb, inv, pot in conn.execute(
            "SELECT hand_id, position, street, seq, line, facing, facing_bucket, action, size_bucket, invested_before_bb, pot_type "
            "FROM decisions WHERE street >= 1 AND n_flop = 2"):
        a = _code(fac, act, sb)
        if a is None:
            continue
        decs[hid].append((seq, pos, st, intern.setdefault(line or "", line or ""), intern.setdefault(fac or "none", fac or "none"),
                          (fb or "") if fac in FACING else "", a, inv or 0.0))
        pots[hid] = pot
    out = collections.defaultdict(list)
    for hid, L in decs.items():
        poss = {x[1] for x in L}
        if len(poss) != 2:
            continue
        P = {p: hp.get(hid, {}).get(p) for p in poss}
        if any(v is None for v in P.values()):
            continue
        lk = line_key(pots[hid], *P.keys())
        A, B = lk[1], lk[2]
        board = tuple((boards.get(hid) or "").split())
        if len(board) < 3 or len(P[A][0]) != 2 or len(P[B][0]) != 2:
            continue
        L.sort()
        out[lk].append((tuple((pos == A, st, line, fac, fb, a, inv) for seq, pos, st, line, fac, fb, a, inv in L), board, P[A][0], P[B][0], P[A][1], P[B][1]))
    return out


def build_cache(data_dir: str, archives: List[str], log=print, limit: Optional[int] = None) -> dict:
    """Construit data/simul/<ligne>.pkl depuis les archives du bot (zips de fichiers texte PokerStars), toutes les mains.
    Une ligne déjà construite est sautée. Durée : ≈ 3 min par ligne (≈ 250 000 mains)."""
    from . import gtohh
    from .db import Database
    from .parsers import stars_like
    os.makedirs(cache_dir(data_dir), exist_ok=True)
    done_f = os.path.join(cache_dir(data_dir), "faits.json")
    done = json.load(open(done_f, encoding="utf-8")) if os.path.exists(done_f) else {}
    for zp in archives:
        zf = zipfile.ZipFile(zp)
        for info in zf.infolist():
            if not info.filename.lower().endswith(".txt") or info.file_size < 1_000_000:
                continue
            spec = "%s::%s" % (os.path.basename(zp), info.filename)
            if done.get(spec):
                continue
            t0 = time.time()
            tmp = os.path.join(cache_dir(data_dir), "tmp_" + re.sub(r"[^A-Za-z0-9]+", "_", info.filename))
            shutil.rmtree(tmp, ignore_errors=True)
            os.makedirs(tmp)
            d = Database(gtohh.db_path(tmp))
            key = re.sub(r"[^A-Za-z0-9]+", "_", os.path.splitext(os.path.basename(info.filename))[0])[:40]
            n, batch = 0, []
            opener = lambda: io.TextIOWrapper(zf.open(info), encoding="utf-8", errors="replace")   # noqa: E731
            for block in gtohh._sample(opener, 1):
                try:
                    h, _w = stars_like.parse_block(block, "pokerstars")
                except Exception:      # noqa: BLE001
                    h = None
                if h is None:
                    continue
                h.hand_id = "%s:%s" % (key, h.hand_id)
                h.site, h.raw = "gto_bot", ""
                for p in h.players:
                    p.is_hero = False
                batch.append(h)
                if len(batch) >= 2000:
                    d.import_hands(batch, file=info.filename)
                    n += len(batch)
                    batch = []
                if limit and n + len(batch) >= limit:
                    break
            if batch:
                d.import_hands(batch, file=info.filename)
                n += len(batch)
            d.conn.commit()
            lines = _extract(d.conn)
            d.conn.close()
            kept = {}
            for lk, hands in lines.items():
                if len(hands) < (1000 if not limit else 10):
                    continue
                fp = os.path.join(cache_dir(data_dir), "%s_%s_%s.pkl" % lk)
                with open(fp + ".tmp", "wb") as fh:
                    pickle.dump(hands, fh, protocol=4)
                os.replace(fp + ".tmp", fp)
                kept["%s %s-%s" % lk] = len(hands)
            shutil.rmtree(tmp, ignore_errors=True)
            done[spec] = {"mains": n, "lignes": kept, "s": round(time.time() - t0)}
            with open(done_f, "w", encoding="utf-8") as fh:
                json.dump(done, fh, ensure_ascii=False, indent=1)
            log("simulateur : %s, %d mains, %s, %.0f s" % (info.filename, n, kept, time.time() - t0))
    return done


_HANDS: Dict[tuple, list] = {}


def load_line(data_dir: str, lk) -> Optional[list]:
    if lk in _HANDS:
        return _HANDS[lk]
    fp = os.path.join(cache_dir(data_dir), "%s_%s_%s.pkl" % lk)
    if not os.path.isfile(fp):
        return None
    with open(fp, "rb") as fh:
        h = pickle.load(fh)
    _HANDS.clear()
    _HANDS[lk] = h
    return h


def available(data_dir: str) -> List[str]:
    d = cache_dir(data_dir)
    return sorted(f[:-4] for f in os.listdir(d) if f.endswith(".pkl")) if os.path.isdir(d) else []


# --------------------------------------------------------------------------- repondération
def index(hands, heroA):
    reg, hero = collections.defaultdict(list), collections.defaultdict(list)
    for i, (decs, board, cA, cB, nA, nB) in enumerate(hands):
        for isA, st, line, fac, fb, a, inv in decs:
            if len(board) < NB[st]:
                continue
            if isA == heroA:
                hero[(st, line, fac)].append((i, fb, a, inv))
            else:
                reg[(st, line, fac, fb)].append((i, a))
    return reg, hero


def cat_of(cc, i, cards, board, st):
    k = (i, cards, st)
    v = cc.get(k)
    if v is None:
        v = cc[k] = hand_category(cards, list(board[:NB[st]]))
    return v


def targets(F, factors):
    acts = list(F)
    spec = [a for a in acts if a in factors]
    T = {a: min(F[a] * factors[a], 0.99) for a in spec}
    rest = [a for a in acts if a not in factors]
    left = max(0.0, 1.0 - sum(T.values()))
    sf = sum(F[a] for a in rest)
    if rest and sf > 0:
        for a in rest:
            T[a] = left * F[a] / sf
    else:
        s = sum(T.values()) or 1.0
        T = {a: v / s for a, v in T.items()}
        for a in rest:
            T[a] = 0.0
    return T


def freqs(cm, factors, seed=None):
    """Fréquences par catégorie après ses écarts : ajustement proportionnel itératif sur les totaux par action (ses
    fréquences) et par catégorie (sa range au nœud), en partant des masses du bot × le rapport de ses showdowns."""
    acts = sorted({a for c in cm.values() for a in c})
    M = {c: sum(cm[c].values()) for c in cm}
    N = sum(M.values())
    F = {a: sum(cm[c].get(a, 0) for c in cm) / N for a in acts}
    T = targets(F, factors) if factors else dict(F)
    seed = seed or {}
    mass = {c: {a: float(cm[c].get(a, 0)) * ((seed.get(a) or {}).get(c, 1.0)) for a in acts} for c in cm}
    k = {a: 1.0 for a in acts}
    new = mass
    for _ in range(80):
        new = {c: {a: mass[c][a] * k[a] for a in acts} for c in mass}
        for c in new:
            s = sum(new[c].values()) or 1.0
            for a in acts:
                new[c][a] *= M[c] / s
        tot = {a: sum(new[c][a] for c in new) / N for a in acts}
        for a in acts:
            if tot[a] > 0:
                k[a] *= (T[a] / tot[a]) if T[a] > 0 else 0.0
    return {c: {a: (new[c][a] / M[c] if M[c] else 0.0) for a in acts} for c in new}


def clip_norm(f0, fac):
    fac = dict(fac)
    for _ in range(20):
        hi = {a for a in fac if fac[a] >= CLIP_HI}
        for a in hi:
            fac[a] = CLIP_HI
        s_hi = sum(f0[a] * fac[a] for a in hi)
        s_lo = sum(f0[a] * fac[a] for a in fac if a not in hi)
        if s_lo <= 0:
            break
        k = (1.0 - s_hi) / s_lo
        if abs(k - 1.0) < 1e-6:
            break
        for a in fac:
            if a not in hi:
                fac[a] *= k
    return fac


def reg_devs(dump):
    """Ses écarts (nets ou tendances, ≥ 15 occurrences, ≥ 3 pts), lus face à toi s'il s'adapte."""
    devs = {}

    def eff(c):
        e = c.get("e") or {}
        if e.get("src") == "toi" and e.get("a") and e.get("va"):
            return e["a"], e.get("g") or c.get("g"), e.get("va")
        return c.get("a"), c.get("g"), c.get("va")

    def sig(a, g, va):
        return (a and va and va.get("verdict") in ("net", "tendance") and g and g.get("pct") and a.get("n", 0) >= 15
                and abs((a.get("pct") or 0) - g["pct"]) >= 0.03)
    for nd in dump.get("nodes") or []:
        st, line, facing = nd["street"], nd["line"], nd["facing"]
        if facing != "none":
            for row in nd["rows"]:
                f = {}
                for act, c in row["cells"].items():
                    a, g, va = eff(c)
                    if sig(a, g, va):
                        k = {"fold": "f", "call": "c", "raise": "r"}.get(act)
                        if k:
                            f[k] = (a["pct"] or 0.0) / g["pct"]
                if f:
                    devs[(st, line, facing, row["bucket"])] = f
        else:
            f = {}
            for row in nd["rows"]:
                c = row["cells"].get("bet")
                if not c:
                    continue
                a, g, va = eff(c)
                if sig(a, g, va):
                    f["bet:" + row["bucket"]] = (a["pct"] or 0.0) / g["pct"]
            if not f:
                for c in nd["cols"]:
                    if c["action"] != "bet":
                        continue
                    a, g, va = eff(c)
                    if sig(a, g, va):
                        f["_bet"] = (a["pct"] or 0.0) / g["pct"]
            if f:
                devs[(st, line, "none", "")] = f
    return devs


def devs_draw(dump, rng):
    if rng is None:
        return reg_devs(dump)
    d2 = json.loads(json.dumps(dump))
    for nd in d2.get("nodes") or []:
        cells = [c for row in nd["rows"] for c in row["cells"].values()] + list(nd["cols"])
        for c in cells:
            for a in (c.get("a"), (c.get("e") or {}).get("a")):
                if a and a.get("n"):
                    k, n = a.get("k", (a.get("pct") or 0) * a["n"]), a["n"]
                    a["pct"] = rng.betavariate(k + 0.5, max(0.5, n - k + 0.5))
    return reg_devs(d2)


def reg_sd_rows(db, mid):
    """Showdowns de tes regs dans ce matchup (leur siège) : (main, rue, ligne, facing, sizing en face, action, sizing, cartes, board)."""
    from . import spots as SP
    from . import stats as S
    m = SP.find(mid)
    mirror = SP.seat(m["pot"], m["opp"], m["pos"], SP.flip(m["role"]))
    where, params = S.build_where(dict(SP._pop_f("reg", "hero"), **mirror), "decisions")
    q = ("SELECT d.hand_id, d.street, d.line, d.facing, d.facing_bucket, d.action, d.size_bucket, hp.cards, h.board "
         "FROM decisions d JOIN hand_players hp ON hp.hand_id = d.hand_id AND hp.player = d.player JOIN hands h ON h.hand_id = d.hand_id "
         "WHERE d.id IN (SELECT id FROM decisions WHERE %s AND street > 0 AND action <> '') AND hp.saw_sd = 1 AND hp.cards IS NOT NULL AND hp.cards <> ''" % where)
    return [tuple(r) for r in db.conn.execute(q, params).fetchall()]


def reg_sd(rows):
    out = collections.defaultdict(lambda: collections.defaultdict(collections.Counter))
    for hid, st, line, fac, fb, act, sb, cards, board in rows:
        cc, bb = (cards or "").split(), (board or "").split()
        if len(cc) != 2 or len(bb) < NB[st]:
            continue
        a = _code(fac, act, sb)
        if a is None:
            continue
        k = (st, line or "", fac if fac in FACING else "none", (fb or "") if fac in FACING else "")
        out[k][a][hand_category((cc[0], cc[1]), bb[:NB[st]])] += 1
    return out


def bot_sd_comp(hands, heroA, idx, cc):
    out = collections.defaultdict(lambda: collections.defaultdict(collections.Counter))
    sdh = [all(x[5] != "f" for x in h[0]) for h in hands]
    for k, L in idx[0].items():
        for i, a in L:
            if sdh[i]:
                out[k][a][cat_of(cc, i, hands[i][3] if heroA else hands[i][2], hands[i][1], k[0])] += 1
    return out


def ratio(regc, botc):
    nb, nr = sum(botc.values()), sum(regc.values())
    if nb < 30 or nr == 0:
        return None
    r = {}
    for c in set(botc) | set(regc):
        pb = botc.get(c, 0) / nb
        if pb > 0:
            r[c] = ((regc.get(c, 0) + KAPPA * pb) / (nr + KAPPA)) / pb
    return r


def weights(hands, heroA, idx, devs, cc, seeds):
    reg = idx[0]
    W = [1.0] * len(hands)
    used = 0
    for k in set(devs) | set(seeds):
        L = reg.get(k)
        if not L or len(L) < MIN_N:
            continue
        cats = [cat_of(cc, i, hands[i][3] if heroA else hands[i][2], hands[i][1], k[0]) for i, a in L]
        cm = collections.defaultdict(collections.Counter)
        for (i, a), c in zip(L, cats):
            cm[c][a] += 1
        acts = sorted({a for v in cm.values() for a in v})
        f = dict(devs.get(k, {}))
        if "_bet" in f:
            kb = f.pop("_bet")
            for a in acts:
                if a.startswith("bet:"):
                    f[a] = kb
        f = {a: v for a, v in f.items() if a in acts}
        seed = seeds.get(k) or {}
        if not f and not seed:
            continue
        nf = freqs(cm, f, seed)
        fc = {}
        for c in cm:
            M = sum(cm[c].values())
            f0 = {a: cm[c].get(a, 0) / M for a in nf[c]}
            raw = {a: (nf[c][a] / f0[a]) if f0[a] > 0 else 1.0 for a in nf[c]}
            for a, v in clip_norm(f0, raw).items():
                fc[(c, a)] = v
        for (i, a), c in zip(L, cats):
            W[i] *= fc.get((c, a), 1.0)
        used += 1
    return W, used


def node_estimate(hands, heroA, idx, W, cc, key, bk, collapse):
    """Sens de chaque action à un de tes nœuds (somme des avantages par catégorie, pondérée par leur part)."""
    st = key[0]
    acc = collections.defaultdict(list)
    for i, fb, a, inv in idx[1].get(key, ()):
        if key[2] != "none" and bk and fb != bk:
            continue
        if collapse and a.startswith("bet:"):
            a = "bet"
        h = hands[i]
        acc[(a, cat_of(cc, i, h[2] if heroA else h[3], h[1], st))].append((W[i], (h[4] if heroA else h[5]) + inv))
    acts = sorted({a for a, c in acc})
    n = sum(len(v) for v in acc.values())
    if not n:
        return None
    share = {c: sum(len(acc[(a, c)]) for a in acts) for c in CATS}
    dq, se = {}, {}
    for (a, c), L in acc.items():
        m = len(L)
        sw = sum(w for w, y in L)
        if m < MIN_N or sw <= 0:
            continue
        q0 = sum(y for w, y in L) / m
        dq[(a, c)] = sum(w * y for w, y in L) / sw - q0
        se[(a, c)] = math.sqrt(sum(((w / (sw / m) - 1.0) * (y - q0)) ** 2 for w, y in L) / m / m)
    out = {}
    for c in CATS:
        if not share[c]:
            continue
        est = [b for b in acts if (b, c) in dq]
        if not est:
            continue
        sig = {b: len(acc[(b, c)]) / share[c] for b in est}
        tot = sum(sig.values())
        mean = sum(sig[b] * dq[(b, c)] for b in est) / tot
        p = share[c] / n
        for a in est:
            adv = dq[(a, c)] - mean
            sadv = se[(a, c)] * (1 - sig[a] / tot) + sum(sig[b] / tot * se[(b, c)] for b in est if b != a)
            o = out.setdefault(a, {"D": 0.0, "V": 0.0})
            o["D"] += p * adv
            o["V"] += (p * sadv) ** 2
    for o in out.values():
        o["S"] = math.sqrt(o.pop("V"))
    return out


# --------------------------------------------------------------------------- niveaux
def wilson(k: int, n: int, z: float = 1.96) -> float:
    if not n:
        return 0.0
    p = k / n
    return (p + z * z / (2 * n) - z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / (1 + z * z / n)


def family(node: str) -> str:
    st, line, fac = node.split("|")
    return "%s %s" % ({"1": "flop", "2": "turn", "3": "river"}[st], "bet/check" if fac == "none" else "face")


def family_level(fam: str) -> dict:
    """Niveau d'une famille de nœuds selon son banc d'essai (V4-R6) : « ordre » si le banc entier a une borne basse ≥ 80 %
    et la famille ≥ 10 nettes à ≥ 75 % ; sinon « conseil » si la famille est ≥ 65 % au point ; sinon « à tester »."""
    if fam not in BANC:
        return {"level": "test", "justes": None, "nettes": None, "borne": None, "src": "pas encore de banc pour cette famille"}
    k, n = BANC[fam]
    p = k / n if n else 0.0
    ordre = wilson(*BANC_TOTAL) >= 0.80 and n >= FAM_ORDRE_MIN[0] and p >= FAM_ORDRE_MIN[1]
    lvl = "ordre" if ordre else "conseil" if p >= 0.65 else "test"
    return {"level": lvl, "justes": k, "nettes": n, "borne": round(wilson(k, n), 3), "src": BANC_SRC}


def margins(acts: dict) -> dict:
    """Règle « meilleure action » (banc v4) : à un nœud, l'action au plus grand avantage D monte, les autres baissent.
    Pour chaque action : B = D − le meilleur D des autres actions (> 0 pour la meilleure seulement), son erreur type,
    et la meilleure action du nœud. acts : {action: {"D": ..., "S": ...}}."""
    if not acts:
        return {}
    best = max(acts, key=lambda a: acts[a]["D"])
    out = {}
    for a, x in acts.items():
        others = [b for b in acts if b != a]
        if not others:
            out[a] = {"B": x["D"], "SB": x["S"], "best": best}
            continue
        r = max(others, key=lambda b: acts[b]["D"])
        out[a] = {"B": x["D"] - acts[r]["D"], "SB": math.hypot(x["S"], acts[r]["S"]), "best": best}
    return out


def level_for_action(level: str, a: str) -> str:
    """Les calls restent « à tester » (banc v4, V4-R5) : un conseil ou un ordre de call redevient « test »."""
    return "test" if a == "c" and level in ("ordre", "conseil") else level


def judge(D: float, S: float, per100: float, fam: str, a: str = "", best: Optional[bool] = None) -> dict:
    """Niveau d'un résultat : net (|D| ≥ 2 erreurs types et ≥ 0,03 bb), montant ≥ 0,05 bb/100, puis niveau de la famille.
    Sens (v0.5.5) : + pour la meilleure action du nœud, − pour les autres (sans best : signe de D, comme avant)."""
    net = abs(D) >= 2 * S and abs(D) >= MIN_BB
    gain = max(0.0, abs(D) - 2 * S) * per100
    fl = family_level(fam)
    if not net:
        lvl = "pas_net"
    elif gain < MIN_BB100:
        lvl = "sans_enjeu"
    else:
        lvl = level_for_action(fl["level"], a)
    sens = (1 if best else -1) if best is not None else (1 if D > 0 else -1)
    return {"level": lvl, "sens": sens, "D": round(D, 4), "S": round(S, 4), "gain_bb100": round(gain, 4), "famille": fl}


# --------------------------------------------------------------------------- un matchup
def _half(hid):
    return int(hashlib.md5(hid.encode()).hexdigest()[:4], 16) % 2


def _rho(db, mid):
    from . import spots as SP
    from . import stats as S
    m = SP.find(mid)
    my = SP.seat(m["pot"], m["pos"], m["opp"], m["role"])
    where, params = S.build_where(dict(SP._me_f("hero"), **my), "decisions")
    q = ("SELECT COUNT(*), SUM(CASE WHEN EXISTS (SELECT 1 FROM hand_players o JOIN player_cat pc ON pc.player = o.player AND pc.site = o.site "
         "WHERE o.hand_id = d.hand_id AND o.player <> d.player AND o.saw_flop = 1 AND pc.cat = 'reg') THEN 1 ELSE 0 END) "
         "FROM (SELECT DISTINCT hand_id, player FROM decisions WHERE %s AND street = 1) d" % where)
    n, r = db.conn.execute(q, params).fetchone()
    return ((r or 0) / n) if n else 0.0


def hero_nodes(hero_dump):
    out = []
    for nd in hero_dump.get("nodes") or []:
        key = (nd["street"], nd["line"], nd["facing"])
        if nd["facing"] == "none":
            out.append((key, None, nd["n_a"]))
        else:
            for row in nd["rows"]:
                na = max((c.get("n_a") or 0) for c in row["cells"].values()) if row["cells"] else 0
                out.append((key, row["bucket"], na))
    return out


def run_matchup(db, gdb, data_dir: str, mid: str, hero_total: int, boot: int = BOOT, seed: int = 20261127) -> Optional[dict]:
    """Tous tes nœuds d'un matchup : sens et gain de chaque action contre tes regs, niveau."""
    from . import spots as SP
    m = SP.find(mid)
    if not m:
        return None
    ls = SP.lines_of(m)
    if not ls:
        return {"mid": mid, "available": False, "why": "pas de mains du bot pour ce matchup"}
    ln = ls[0]["line"]
    lk = line_key(*ln)
    hands = load_line(data_dir, lk)
    if hands is None:
        return {"mid": mid, "available": False, "why": "mains du bot non construites (%s %s-%s)" % lk}
    heroA = (ln[1] if m["role"] == "pfr" else ln[2]) == lk[1]
    approx = bool(ls[0]["approx"] or len(ls) > 1)
    opp = SP.matchup(db, gdb, {}, mid, side="opp", pop="reg", me="hero")
    hero = SP.matchup(db, gdb, {}, mid, side="hero", pop="reg", me="hero")
    idx, cc = index(hands, heroA), {}
    botc = bot_sd_comp(hands, heroA, idx, cc)
    regc = reg_sd(reg_sd_rows(db, mid))
    seeds = {}
    for k, A in regc.items():
        s = {}
        for a, cnt in A.items():
            r = ratio(cnt, botc.get(k, {}).get(a, {}))
            if r:
                s[a] = r
        if s:
            seeds[k] = s
    rng = random.Random(seed)
    runs = []
    for b in range(boot + 1):
        devs = devs_draw(opp, None if b == 0 else rng)
        runs.append(weights(hands, heroA, idx, devs, cc, seeds))
    rho = _rho(db, mid)
    nodes = []
    for key, bk, na in hero_nodes(hero):
        if not na:
            continue
        per100 = na * rho / max(1, hero_total) * 100
        for collapse in ((True, False) if key[2] == "none" else (False,)):
            ests = [node_estimate(hands, heroA, idx, W, cc, key, bk, collapse) for W, used in runs]
            e0 = ests[0]
            if not e0:
                continue
            node = "%d|%s|%s" % key
            acts = {}
            best = max(e0, key=lambda b: e0[b]["D"])
            for a, o in e0.items():
                ds = [e[a]["D"] for e in ests[1:] if e and a in e]
                sreg = (sum((v - sum(ds) / len(ds)) ** 2 for v in ds) / (len(ds) - 1)) ** 0.5 if len(ds) >= 3 else 0.0
                S = math.hypot(o["S"], sreg)
                acts[a] = dict(judge(o["D"], S, per100, family(node), a, a == best), S_bot=round(o["S"], 4), S_reg=round(sreg, 4))
            nodes.append({"node": node, "bk": bk, "collapse": collapse, "n_hero": na, "per100": round(per100, 4), "acts": acts})
    return {"mid": mid, "available": True, "bot_line": "%s %s-%s" % lk, "approx": approx, "rho": round(rho, 4),
            "n_ecarts": runs[0][1], "nodes": nodes}


# --------------------------------------------------------------------------- river, mesure directe
def _turn_class(line: str) -> str:
    seg = line.split("-")
    t = seg[1] if len(seg) > 1 else ""
    if "C" in t:
        return "barrel"          # tu as misé le turn, il a payé
    if "B" in t:
        return "il_bet"          # il a misé le turn, tu as payé
    if t == "X":
        return "xx"              # turn check-check
    return "autre"


def river_direct(dumps: Dict[str, dict], sizes: Dict[str, Dict[str, float]]) -> List[dict]:
    """Son fold face à ton bet river, regroupé par (pot, ligne du turn, taille), contre le fold GTO aux mêmes nœuds.
    dumps : {mid : dump « opp »} (matchups sans doublon) ; sizes : {mid : {sizing : taille moyenne de tes bets}}."""
    bfrac = {"S": 0.33, "M": 0.5, "L": 0.75, "XL": 1.0, "OB": 1.5}
    agg = collections.defaultdict(lambda: [0, 0.0, 0.0, 0.0, 0, 0.0])
    for mid, d in dumps.items():
        pot = "P3B" if mid.startswith("p3b") else "SRP"
        for nd in d.get("nodes") or []:
            if nd["street"] != 3 or nd["facing"] != "bet":
                continue
            for row in nd["rows"]:
                c = row["cells"].get("fold")
                if not c or not c.get("g") or c["g"].get("pct") is None:
                    continue
                e = c.get("e") or {}
                a = e.get("a") if e.get("src") == "toi" and e.get("a") else c.get("a")
                if not a or not a.get("n"):
                    continue
                bk = row["bucket"]
                b = (sizes.get(mid) or {}).get(bk, bfrac[bk])
                x = agg[(pot, _turn_class(nd["line"]), bk)]
                x[0] += a["n"]; x[1] += a["n"] * (a["pct"] or 0.0); x[2] += a["n"] * c["g"]["pct"]; x[3] += a["n"] * (1 + b); x[4] += 1
                x[5] += a["n"] * (nd.get("pot_a") or 0) / (1 + b)
    rows = []
    for (pot, tc, bk), (n, f, g, b1, m, potsum) in agg.items():
        if n < 100:
            continue
        f, g, b1, pot_bb = f / n, g / n, b1 / n, potsum / n
        se = math.sqrt(max(f * (1 - f), 1e-6) / n)
        z = (f - g) / se
        rows.append({"pot": pot, "turn": tc, "bk": bk, "n": n, "noeuds": m, "fold": round(f, 4), "gto": round(g, 4), "z": round(z, 2),
                     "pval": math.erfc(abs(z) / math.sqrt(2)), "air_pot": round((f - g) * b1, 4), "air_bb": round((f - g) * b1 * pot_bb, 3)})
    ps = sorted(range(len(rows)), key=lambda i: rows[i]["pval"])
    keep = 0
    for r_, i in enumerate(ps, 1):
        if rows[i]["pval"] <= 0.10 * r_ / len(rows):
            keep = r_
    for r_, i in enumerate(ps, 1):
        rows[i]["retenu"] = r_ <= keep
        rows[i]["level"] = "ordre" if r_ <= keep else "test"
    return rows


# --------------------------------------------------------------------------- règles regroupées et calcul complet
def _act_label(a: str) -> str:
    if a.startswith("bet:"):
        return "bet " + a[4:]
    return {"x": "check", "bet": "bet", "f": "fold", "c": "call", "r": "raise"}.get(a, a)


def rules(results: List[dict], q: float = 0.10) -> List[dict]:
    """Un même sens répété sur beaucoup de nœuds : regroupé par (pot, rue, ton nœud, action, sizing en face),
    poids = tes passages au nœud pour 100 mains ; faux positifs contrôlés (BH, q).
    v0.5.5 : la mesure est la marge de l'action sur la meilleure des autres (règle « meilleure action ») :
    z = Σ w·B / √Σ (w·S_B)², gain = |Σ w·B| (ce que rapporte de passer ta fréquence de l'une à l'autre)."""
    G = collections.defaultdict(list)
    for res in results:
        if not res.get("available"):
            continue
        pot = "P3B" if res["mid"].startswith("p3b") else "SRP"
        for nd in res["nodes"]:
            fac = nd["node"].split("|")[2]
            mg = margins(nd["acts"])
            for a, x in nd["acts"].items():
                if fac == "none" and not nd["collapse"] and not a.startswith("bet:"):
                    continue
                if fac == "none" and nd["collapse"] and a not in ("x", "bet"):
                    continue
                key = (pot, family(nd["node"]), _act_label(a) + ((" face " + nd["bk"]) if fac != "none" and nd["bk"] else ""))
                G[key].append((nd["per100"], mg[a]["B"], mg[a]["SB"], res["mid"], nd["node"]))
    out = []
    for (pot, fam, act), L in G.items():
        w = sum(p for p, d, s, m, n in L)
        if w <= 0:
            continue
        num = sum(p * d for p, d, s, m, n in L)
        den = math.sqrt(sum((p * s) ** 2 for p, d, s, m, n in L))
        z = num / den if den > 0 else 0.0
        out.append({"pot": pot, "famille": fam, "action": act, "noeuds": len(L), "matchups": len({m for p, d, s, m, n in L}),
                    "per100": round(w, 4), "gain_bb100": round(abs(num), 4), "borne_bb100": round(max(0.0, abs(num) - 2 * den), 4),
                    "z": round(z, 2), "sens": 1 if num > 0 else -1,
                    "meme_sens": round(sum(p for p, d, s, m, n in L if (d > 0) == (num > 0)) / w, 3),
                    "pval": math.erfc(abs(z) / math.sqrt(2)), "detail": [{"mid": m, "node": n, "D": round(d, 4), "per100": round(p, 4)} for p, d, s, m, n in L]})
    o = sorted(range(len(out)), key=lambda i: out[i]["pval"])
    keep = 0
    for r, i in enumerate(o, 1):
        if out[i]["pval"] <= q * r / max(1, len(out)):
            keep = r
    for r, i in enumerate(o, 1):
        fl = family_level(out[i]["famille"])
        out[i]["retenu"] = r <= keep
        lvl = ("sans_enjeu" if out[i]["borne_bb100"] < MIN_BB100 else fl["level"]) if r <= keep else "pas_net"
        out[i]["level"] = "test" if out[i]["action"].startswith("call") and lvl in ("ordre", "conseil") else lvl
        out[i]["famille_banc"] = fl
    return sorted(out, key=lambda x: -x["gain_bb100"])


def results_path(data_dir: str) -> str:
    return os.path.join(cache_dir(data_dir), "resultats.json")


def compute_all(db, gdb, data_dir: str, mids: Optional[List[str]] = None, progress=None, boot: int = BOOT) -> dict:
    """Tous les matchups (sans doublon groupe / matchup seul) : nœuds, règles regroupées, river directe. Écrit resultats.json."""
    from . import spots as SP
    t0 = time.time()
    hero_total = SP._hero_total(db, {}, "hero")
    allm = mids or [SP.matchup_id(t["id"], gi, p, o) for t in SP.TABS for gi, g in enumerate(t["groups"]) for p, o in g["matchups"]]
    allm = list(dict.fromkeys(allm))

    def covered(mid):
        tab, i, pair = mid.split(":")
        if "+" in pair:
            return False
        h, o = pair.split("-")
        for m2 in allm:
            t2, i2, p2 = m2.split(":")
            if (t2, i2) == (tab, i) and "+" in p2:
                h2, o2 = p2.split("-")
                if h in h2.split("+") and o in o2.split("+"):
                    return True
        return False
    todo = [m for m in allm if not covered(m)]
    res, dumps, sizes = [], {}, {}
    for k, mid in enumerate(todo):
        if progress:
            progress({"step": "matchups", "done": k, "total": len(todo), "current": mid})
        try:
            r = run_matchup(db, gdb, data_dir, mid, hero_total, boot=boot)
        except Exception as e:      # noqa: BLE001
            r = {"mid": mid, "available": False, "why": "erreur : %s" % str(e)[:200]}
        if r:
            res.append(r)
        try:
            dumps[mid] = SP.matchup(db, gdb, {}, mid, side="opp", pop="reg", me="hero")
        except Exception:           # noqa: BLE001
            pass
    out = {"version": VERSION, "date": time.strftime("%Y-%m-%d %H:%M"), "mains": hero_total, "banc": BANC_SRC,
           "matchups": res, "regles": rules(res), "river": river_direct(dumps, sizes), "s": round(time.time() - t0)}
    os.makedirs(cache_dir(data_dir), exist_ok=True)
    with open(results_path(data_dir) + ".tmp", "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False)
    os.replace(results_path(data_dir) + ".tmp", results_path(data_dir))
    return out


_RES: Dict[str, object] = {}


def load_results(data_dir: str) -> Optional[dict]:
    p = results_path(data_dir)
    try:
        mt = os.path.getmtime(p)
    except OSError:
        return None
    if _RES.get("key") != (p, mt):
        with open(p, encoding="utf-8") as fh:
            _RES["data"] = json.load(fh)
        _RES["key"] = (p, mt)
        if _RES["data"].get("version") != VERSION:    # v0.5.5 : règles refaites avec la règle « meilleure action »
            _RES["data"]["regles"] = rules(_RES["data"].get("matchups") or [])
            _RES["data"]["banc"] = BANC_SRC
        idx = {}
        for r in _RES["data"].get("matchups") or []:
            for nd in r.get("nodes") or []:
                idx[(r["mid"], nd["node"], nd["bk"], nd["collapse"])] = nd
        _RES["idx"] = idx
    return _RES["data"]


def _resolve(mid: str) -> str:
    """Le matchup chiffré pour mid : lui-même, ou le groupe qui le contient (un matchup seul couvert par son groupe)."""
    done = {k[0] for k in _RES.get("idx", {})}
    if mid in done:
        return mid
    try:
        tab, i, pair = mid.split(":")
        h, o = pair.split("-")
    except ValueError:
        return mid
    for m2 in done:
        t2, i2, p2 = m2.split(":")
        h2, o2 = p2.split("-")
        if (t2, i2) == (tab, i) and h in h2.split("+") and o in o2.split("+"):
            return m2
    return mid


def gap_verdict(data_dir: str, mid: str, item: dict) -> Optional[dict]:
    """Ce que vaut un de tes écarts contre tes regs : (ta fréquence − GTO) × avantage de l'action × tes passages pour 100 mains.
    « sans_enjeu » si même la borne haute reste sous 0,05 bb/100 ; sinon niveau de la famille si le sens est net."""
    if load_results(data_dir) is None:
        return None
    mid = _resolve(mid)
    st, line, fac = item["node"].split("|")
    if fac == "none":
        a = "x" if item["action"] == "check" else ("bet:" + item["bucket"]) if item.get("bucket") else "bet"
        nd = _RES["idx"].get((mid, item["node"], None, not item.get("bucket")))
    else:
        a = {"fold": "f", "call": "c", "raise": "r"}.get(item["action"])
        nd = _RES["idx"].get((mid, item["node"], item.get("bucket"), False))
    if not nd or a not in nd["acts"]:
        return None
    x = nd["acts"][a]
    d = (item.get("pct") or 0.0) - (item.get("gto") or 0.0)
    val = d * x["D"] * nd["per100"]
    ub = abs(d) * (abs(x["D"]) + 2 * x["S"]) * nd["per100"]
    lb = abs(d) * max(0.0, abs(x["D"]) - 2 * x["S"]) * nd["per100"]
    fam = family(item["node"])
    net = abs(x["D"]) >= 2 * x["S"] and abs(x["D"]) >= MIN_BB
    best = margins(nd["acts"])[a]["best"]
    sens = 1 if a == best else -1                 # v0.5.5 : la meilleure action monte, les autres baissent
    accord = (d > 0) == (sens > 0)                # ton écart va-t-il dans le sens de la consigne ?
    if ub < MIN_BB100:
        lvl = "sans_enjeu"
    elif net and lb >= MIN_BB100 and accord == (val > 0):
        lvl = level_for_action(family_level(fam)["level"], a)
    else:
        lvl = "test"                              # pas net, trop petit, ou il gagne contre la GTO mais une autre action gagne plus
    return {"level": lvl, "ecart_gagne": val > 0, "bb100": round(val, 4), "borne_haute": round(ub, 4), "borne_basse": round(lb, 4),
            "net": net, "famille": family_level(fam), "meilleure": best, "sens": sens, "accord": accord}


def nodes_for(data_dir: str, mid: str) -> Optional[dict]:
    """Résultats du simulateur pour un matchup (ou pour le groupe qui le contient, marqué « groupe »)."""
    r = load_results(data_dir)
    if r is None:
        return None
    by = {x["mid"]: x for x in r.get("matchups") or [] if x.get("available")}
    hit, via = by.get(mid), None
    if hit is None:
        tab, i, pair = mid.split(":")
        h, o = pair.split("-")
        for m2, x in by.items():
            t2, i2, p2 = m2.split(":")
            h2, o2 = p2.split("-")
            if (t2, i2) == (tab, i) and h in h2.split("+") and o in o2.split("+"):
                hit, via = x, m2
                break
    if hit is None:
        return None
    return {"mid": hit["mid"], "groupe": via, "approx": hit.get("approx"), "bot_line": hit.get("bot_line"), "date": r.get("date"),
            "min_bb100": MIN_BB100, "min_bb": MIN_BB,
            "nodes": [{"node": n["node"], "bk": n["bk"], "collapse": n["collapse"], "per100": n["per100"],
                       "acts": {a: {"D": x["D"], "S": x["S"]} for a, x in n["acts"].items()}} for n in hit["nodes"]],
            "familles": {f: family_level(f) for f in ("flop bet/check", "flop face", "turn bet/check", "turn face", "river bet/check", "river face")}}
