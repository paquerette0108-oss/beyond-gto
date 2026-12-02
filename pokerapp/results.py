"""Résultats, de fond en comble (v0.4.22) : tout ce que les historiques permettent de mesurer sur tes gains et sur
ton jeu, filtrable par site et par limite.

  • la courbe (gains, all-in EV, showdown / hors showdown) et le résumé avec sa marge due à la chance ;
  • par limite et par site, avec les stats de jeu (VPIP, PFR, 3-bet, c-bet…) : où ton jeu change ;
  • le moment de la session : depuis combien de temps tu joues, début / milieu / fin ;
  • le nombre de tables ouvertes en même temps ;
  • l'heure et le jour (heure locale) ;
  • les joueurs : tes résultats à leur table et dans les pots joués contre eux.

v0.4.23 : créneau horaire (nuit, matin, après-midi, soirée), heure de début de session, durée de la session, mois par
mois, nombre de joueurs à la table, nombre de fish à la table, ton tapis en début de main.

v0.4.24 : cash seulement (les mains de tournoi sont écartées : leurs « bb » sont des jetons de niveaux de blindes) ;
rake payé ; variance (downswing, période sans record, écart-type, sessions gagnantes) ; ton résultat dans la session
jusqu'ici ; après un bad beat, un gros pot perdu ou gagné (tilt) ; pour chaque ligne, les stats de jeu qui s'écartent
nettement du reste de tes mains (VPIP, PFR, WTSD, W$SD).

Ce que les historiques ne donnent pas : le temps de réflexion de chaque action (aucune room ne l'écrit). Pas de
timing tells possibles.

Une session = une suite de mains sans trou de plus de 30 minutes, tous sites confondus (on joue souvent sur plusieurs
rooms à la fois). Une table compte à un instant donné si elle t'a donné une main à ± 2 minutes.

Le calcul se fait en deux temps pour rester rapide sur 250 000 mains : une passe sur toutes les mains range chaque
main dans une « case » (site, limite, position, moment de la session, nombre de tables…), gardée en mémoire tant
qu'aucune main n'arrive ; un filtre ne fait ensuite qu'additionner quelques milliers de cases.
"""
from __future__ import annotations

import math
from array import array
from datetime import datetime, timezone
from typing import Dict, List, Optional

from . import stats as S

GAP_S = 30 * 60        # trou entre deux mains qui ferme une session
WINDOW_S = 120         # une table est « ouverte » si elle a donné une main à ± 2 min
MIN_STAKE_HANDS = 50   # une limite avec moins de mains n'est pas proposée (niveaux de blindes d'un tournoi…)

PHASES = ["0 – 30 min", "30 min – 1 h", "1 h – 2 h", "2 h – 3 h", "3 h et plus"]
ENDS = ["Les 30 premières minutes", "Le milieu", "Les 30 dernières minutes", "Sessions de moins d'1 h"]
TABLES = ["1 table", "2 tables", "3 tables", "4 tables", "5 tables", "6 tables", "7 tables", "8 tables", "9 tables et plus"]
NT = len(TABLES)
CELL = 7 * 5 * 4 * NT  # positions (6 + autre) × moments × début / milieu / fin × tables
DAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"]
SLOTS = ["Nuit (0 h – 6 h)", "Matin (6 h – 12 h)", "Après-midi (12 h – 18 h)", "Soirée (18 h – 24 h)"]
SLEN = ["Moins d'1 h", "1 h – 2 h", "2 h – 3 h", "3 h – 4 h", "4 h et plus"]
PLAYERS = ["2 joueurs (HU)", "3 joueurs", "4 joueurs", "5 joueurs", "6 joueurs", "7 joueurs", "8 joueurs", "9 joueurs et plus"]
STACKS = ["Moins de 80 bb", "80 – 120 bb", "120 – 200 bb", "200 bb et plus", "Tapis inconnu"]
FISH = ["Aucun fish", "1 fish", "2 fish", "3 fish et plus", "Table anonyme (Incognito)"]
SSTATE = ["Tu perds plus de 100 bb", "Tu perds 20 à 100 bb", "À peu près à zéro (± 20 bb)", "Tu gagnes 20 à 100 bb", "Tu gagnes plus de 100 bb"]
TILT = ["Après un bad beat", "Après un gros pot perdu", "Après un gros pot gagné", "Le reste de tes mains"]
TILT_S = 30 * 60       # fenêtre après l'événement
BADBEAT_BB = 50        # all-in perdu : ton équité valait au moins 50 bb de plus que ce que tu as touché
BIGPOT_BB = 100        # gros pot : 100 bb gagnés ou perdus
JEU = ("vpip", "pfr", "wtsd", "wsd")
MONTHS_FR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."]
POS = ["UTG", "HJ", "CO", "BTN", "SB", "BB"]
# stats de jeu comparées d'une limite et d'un site à l'autre (définitions de stats.py)
PLAY = ["rfi", "threebet", "fold_vs_3bet", "cbet_flop", "fold_vs_cbet_flop", "barrel_turn", "afq"]
PLAY_LABEL = {"vpip": "VPIP", "pfr": "PFR", "rfi": "Open", "threebet": "3-bet", "fold_vs_3bet": "Fold vs 3-bet", "cbet_flop": "C-bet flop",
              "fold_vs_cbet_flop": "Fold vs c-bet", "barrel_turn": "2e barrel", "afq": "AFq", "wtsd": "WTSD", "wsd": "W$SD"}
NSTAT = 10             # n, net, ev, net², mains hors HU, vpip, pfr, flops vus, showdowns, showdowns gagnés


def _epoch(ts: str) -> Optional[int]:
    try:
        return int(datetime.fromisoformat(ts).replace(tzinfo=timezone.utc).timestamp())
    except Exception:
        return None


def _last_sunday(year: int, month: int) -> int:
    """01:00 UTC le dernier dimanche du mois : bascule de l'heure d'été en Europe."""
    d = datetime(year, month, 31 if month in (3, 10) else 30, 1, 0, 0, tzinfo=timezone.utc)
    return int(d.timestamp()) - ((d.weekday() + 1) % 7) * 86400


class Base:
    """Toutes tes mains, triées par heure, en colonnes compactes, et le contexte de chacune."""

    def __init__(self, db, ev: Dict[str, float]):
        rows = db.conn.execute(
            "SELECT hp.hand_id, hp.site, hp.variant, hp.ts, hp.bb, hp.net_bb, hp.saw_sd, hp.saw_flop, hp.won_sd, hp.vpip, hp.pfr, "
            "hp.position, hp.n_dealt, hp.stack_bb, hp.invested_bb, h.table_name, h.tz, h.game, h.rake, h.bb AS hbb, h.pot_total "
            "FROM hand_players hp JOIN hands h ON h.hand_id=hp.hand_id "
            "WHERE hp.is_hero=1 ORDER BY hp.ts, hp.hand_id").fetchall()
        self.sites: List[str] = []
        self.variants: List[str] = []
        self.bbs: List[float] = []
        si, vi, bi = {}, {}, {}
        tabs: dict = {}
        self.t = array("q")
        self.key = array("H")          # (variante, site, limite) → un indice, pour filtrer une main d'un coup
        self.net = array("d")
        self.ev = array("d")
        self.flag = array("B")         # 1 showdown · 2 flop vu · 4 showdown gagné · 8 vpip · 16 pfr · 32 table non HU · 64 heure déjà locale
        self.pos = array("B")
        self.nply = array("B")         # joueurs à la table (indice dans PLAYERS)
        self.stk = array("B")          # ton tapis en début de main (indice dans STACKS)
        self.hid: Dict[str, int] = {}  # main → indice, pour compter les fish de chaque table
        self.rake = array("d")         # rake que tu as payé dans la main (au prorata de ta mise), en bb
        self.tourney = [0, 0.0]        # mains de tournoi écartées : nombre, bb
        tab = array("I")
        pos_i = {p: i for i, p in enumerate(POS)}
        self.keys: List[tuple] = []    # indice → (variante, site, limite)
        ki: dict = {}
        self.skipped = 0
        for r in rows:
            t = _epoch(r["ts"] or "")
            if t is None:
                self.skipped += 1
                continue
            if r["game"] == "tournament":
                self.tourney[0] += 1
                self.tourney[1] += r["net_bb"] or 0.0
                continue
            s = si.setdefault(r["site"], len(si))
            v = vi.setdefault(r["variant"], len(vi))
            b = bi.setdefault(round(r["bb"] or 0.0, 2), len(bi))
            k = ki.get((v, s, b))
            if k is None:
                k = ki[(v, s, b)] = len(self.keys)
                self.keys.append((v, s, b))
            net = r["net_bb"] or 0.0
            e = ev.get(r["hand_id"])
            self.t.append(t)
            self.key.append(k)
            self.net.append(net)
            self.ev.append(net if e is None else e)
            self.flag.append((1 if r["saw_sd"] else 0) | (2 if r["saw_flop"] else 0) | (4 if r["won_sd"] else 0) | (8 if r["vpip"] else 0)
                             | (16 if r["pfr"] else 0) | (32 if (r["n_dealt"] or 0) >= 3 else 0) | (64 if r["tz"] == "local" else 0))
            self.pos.append(pos_i.get(r["position"], 6))
            nd = r["n_dealt"] or 0
            self.nply.append(min(7, max(0, nd - 2)))
            sb = r["stack_bb"]
            self.stk.append(4 if sb is None or sb <= 0 else 0 if sb < 80 else 1 if sb < 120 else 2 if sb < 200 else 3)
            self.hid[r["hand_id"]] = len(self.t) - 1
            hb, pt = r["hbb"] or 0.0, r["pot_total"] or 0.0
            self.rake.append((r["rake"] or 0.0) / hb * (r["invested_bb"] or 0.0) / (pt / hb) if hb > 0 and pt > 0 else 0.0)
            tab.append(tabs.setdefault((s, r["table_name"]), len(tabs)))
        self.sites = [x for x, _ in sorted(si.items(), key=lambda kv: kv[1])]
        self.variants = [x for x, _ in sorted(vi.items(), key=lambda kv: kv[1])]
        self.bbs = [x for x, _ in sorted(bi.items(), key=lambda kv: kv[1])]
        self.n = n = len(self.t)
        self.n_allin = sum(1 for h in ev if ev[h] is not None)
        t = self.t
        # --- sessions (tous sites confondus) : pour chaque main, minutes depuis le début, minutes avant la fin, durée
        self.sess = array("I", bytes(4 * n))
        self.sess_len: List[int] = []          # durée de chaque session, en minutes
        self.sess_t0: List[int] = []           # heure de début de chaque session
        since = array("H", bytes(2 * n))
        toend = array("H", bytes(2 * n))
        a = 0
        while a < n:
            b = a + 1
            while b < n and t[b] - t[b - 1] <= GAP_S:
                b += 1
            start, end, sid = t[a], t[b - 1], len(self.sess_len)
            self.sess_len.append((end - start) // 60)
            self.sess_t0.append(start)
            for i in range(a, b):
                self.sess[i] = sid
                since[i] = min(65535, (t[i] - start) // 60)
                toend[i] = min(65535, (end - t[i]) // 60)
            a = b
        # --- tables ouvertes en même temps : tables distinctes avec une main à ± WINDOW_S
        conc = array("B", bytes(n))
        cnt: dict = {}
        lo = hi = 0
        for i in range(n):
            ti = t[i]
            while hi < n and t[hi] <= ti + WINDOW_S:
                cnt[tab[hi]] = cnt.get(tab[hi], 0) + 1
                hi += 1
            while t[lo] < ti - WINDOW_S:
                c = cnt[tab[lo]] - 1
                if c:
                    cnt[tab[lo]] = c
                else:
                    del cnt[tab[lo]]
                lo += 1
            conc[i] = min(255, len(cnt))
        self.conc = conc
        # --- les cases : (clé, position, moment, début / milieu / fin, tables) → sommes
        self.cells: Dict[int, list] = {}
        cells = self.cells
        key, net_a, ev_a, flag, pos = self.key, self.net, self.ev, self.flag, self.pos
        slen = self.sess_len
        sess = self.sess
        for i in range(n):
            sm = since[i]
            ph = 0 if sm < 30 else 1 if sm < 60 else 2 if sm < 120 else 3 if sm < 180 else 4
            en = 3 if slen[sess[i]] < 60 else 0 if sm < 30 else 2 if toend[i] < 30 else 1
            c = conc[i]
            ck = ((((key[i] * 7 + pos[i]) * 5 + ph) * 4 + en) * NT) + (NT - 1 if c >= NT else c - 1 if c else 0)
            a_ = cells.get(ck)
            if a_ is None:
                a_ = cells[ck] = [0, 0.0, 0.0, 0.0, 0, 0, 0, 0, 0, 0]
            v, f = net_a[i], flag[i]
            a_[0] += 1
            a_[1] += v
            a_[2] += ev_a[i]
            a_[3] += v * v
            if f & 32:
                a_[4] += 1
                if f & 8:
                    a_[5] += 1
                if f & 16:
                    a_[6] += 1
                if f & 2:
                    a_[7] += 1
                    if f & 1:
                        a_[8] += 1
                        if f & 4:
                            a_[9] += 1
        # --- autres découpages qui ne dépendent pas de l'heure locale : (clé, valeur) → sommes, comme les cases
        self.dims: Dict[str, Dict[int, list]] = {"players": {}, "slen": {}, "stack": {}, "month": {}, "sstate": {}, "tilt": {}}
        self.months: List[str] = []
        mi: Dict[str, int] = {}
        mon = array("H", bytes(2 * n))
        for i in range(n):
            ym = datetime.fromtimestamp(t[i], timezone.utc).strftime("%Y-%m") if i == 0 or t[i] // 86400 != t[i - 1] // 86400 else None
            if ym is not None:
                cur = mi.get(ym)
                if cur is None:
                    cur = mi[ym] = len(self.months)
                    self.months.append(ym)
            mon[i] = cur
        sl = [0 if m < 60 else 1 if m < 120 else 2 if m < 180 else 3 if m < 240 else 4 for m in slen]
        for name, val, nv in (("players", self.nply, len(PLAYERS)), ("stack", self.stk, len(STACKS)), ("month", mon, max(1, len(self.months)))):
            d = self.dims[name]
            for i in range(n):
                _acc(d, key[i] * nv + val[i], net_a[i], ev_a[i], flag[i])
        d = self.dims["slen"]
        for i in range(n):
            _acc(d, key[i] * len(SLEN) + sl[sess[i]], net_a[i], ev_a[i], flag[i])
        # ton résultat dans la session avant la main (réel, tous sites) ; puis le tilt : les 30 min après un bad beat,
        # un gros pot perdu, un gros pot gagné (dans cet ordre de priorité)
        d, dt = self.dims["sstate"], self.dims["tilt"]
        cum, last_s = 0.0, -1
        t_bb = t_loss = t_win = -10 ** 12
        for i in range(n):
            if sess[i] != last_s:
                last_s, cum = sess[i], 0.0
            st = 0 if cum < -100 else 1 if cum < -20 else 2 if cum <= 20 else 3 if cum <= 100 else 4
            _acc(d, key[i] * len(SSTATE) + st, net_a[i], ev_a[i], flag[i])
            ti = t[i]
            tl = 0 if ti - t_bb <= TILT_S else 1 if ti - t_loss <= TILT_S else 2 if ti - t_win <= TILT_S else 3
            _acc(dt, key[i] * len(TILT) + tl, net_a[i], ev_a[i], flag[i])
            v = net_a[i]
            cum += v
            if ev_a[i] - v >= BADBEAT_BB:
                t_bb = ti
            if v <= -BIGPOT_BB:
                t_loss = ti
            elif v >= BIGPOT_BB:
                t_win = ti
        self._fish: Optional[tuple] = None
        self._hours: Dict[tuple, Dict[int, list]] = {}

    def fish(self, db) -> Dict[int, list]:
        """(clé, fish à la table) → sommes. Les catégories viennent de l'onglet Aliases (ta catégorie passe avant la règle) :
        recalculé quand elles changent."""
        from .players import is_anonymous
        sig = tuple(db.conn.execute("SELECT COUNT(*), COALESCE(SUM(LENGTH(player) + LENGTH(site)), 0) FROM player_cat WHERE cat='fish'").fetchone())
        if self._fish and self._fish[0] == sig:
            return self._fish[1]
        fish = {(r[0], r[1]) for r in db.conn.execute("SELECT site, player FROM player_cat WHERE cat='fish'")}
        cnt = array("B", bytes(self.n))
        hid = self.hid
        for h, site, player in db.conn.execute("SELECT hand_id, site, player FROM hand_players WHERE is_hero=0"):
            i = hid.get(h)
            if i is None:
                continue
            if is_anonymous(player):
                cnt[i] = 255
            elif cnt[i] != 255 and (site, player) in fish:
                cnt[i] = min(3, cnt[i] + 1)
        out: Dict[int, list] = {}
        key, net_a, ev_a, flag = self.key, self.net, self.ev, self.flag
        for i in range(self.n):
            _acc(out, key[i] * len(FISH) + (4 if cnt[i] == 255 else cnt[i]), net_a[i], ev_a[i], flag[i])
        self._fish = (sig, out)
        return out

    def hours(self, tz_std: int, tz_dst: int) -> Dict[int, list]:
        """Cases (clé, heure locale, jour) → [n, net, ev, net²], et sous la clé -1 : (clé, créneau du début de la session)
        → [n, net, ev, net²]. Heure locale = UTC + décalage, heure d'été européenne."""
        hk = (tz_std, tz_dst)
        if hk in self._hours:
            return self._hours[hk]
        out: Dict[int, list] = {}
        t, key, net_a, ev_a, flag = self.t, self.key, self.net, self.ev, self.flag
        std, dst = tz_std * 60, tz_dst * 60
        cache: Dict[str, tuple] = {}

        def offset(ti: int, local: bool) -> int:
            if local:
                return 0                                  # heure déjà locale dans l'historique
            if std == dst:
                return std
            y = cache.get("y")
            if y is None or not (y[0] <= ti < y[1]):
                year = datetime.fromtimestamp(ti, timezone.utc).year
                y = cache["y"] = (int(datetime(year, 1, 1, tzinfo=timezone.utc).timestamp()), int(datetime(year + 1, 1, 1, tzinfo=timezone.utc).timestamp()),
                                  _last_sunday(year, 3), _last_sunday(year, 10))
            return dst if y[2] <= ti < y[3] else std
        sess = self.sess
        start_slot: List[Optional[int]] = [None] * len(self.sess_t0)
        ss: Dict[int, list] = {}
        for i in range(self.n):
            ti = t[i]
            off = offset(ti, bool(flag[i] & 64))
            sid = sess[i]
            if start_slot[sid] is None:            # première main de la session : son heure locale
                start_slot[sid] = ((ti + off) // 3600) % 24 // 6
            _acc(ss, key[i] * 4 + start_slot[sid], net_a[i], ev_a[i], flag[i])
            loc = ti + off
            _acc(out, (key[i] * 24 + (loc // 3600) % 24) * 7 + (loc // 86400 + 3) % 7, net_a[i], ev_a[i], flag[i])
        out[-1] = ss                                   # type: ignore[assignment]
        if len(self._hours) > 3:
            self._hours.clear()
        self._hours[hk] = out
        return out


def _acc(d: Dict[int, list], ck: int, v: float, e: float, f: int) -> None:
    """Ajoute une main à une case : n, net, ev, net², puis les stats de base hors HU (comme les cases de Base)."""
    a_ = d.get(ck)
    if a_ is None:
        a_ = d[ck] = [0, 0.0, 0.0, 0.0, 0, 0, 0, 0, 0, 0]
    a_[0] += 1
    a_[1] += v
    a_[2] += e
    a_[3] += v * v
    if f & 32:
        a_[4] += 1
        if f & 8:
            a_[5] += 1
        if f & 16:
            a_[6] += 1
        if f & 2:
            a_[7] += 1
            if f & 1:
                a_[8] += 1
                if f & 4:
                    a_[9] += 1


def _sum_dim(d: Dict[int, list], nv: int, allow: bytearray) -> List[list]:
    rows = [[0, 0.0, 0.0, 0.0, 0, 0, 0, 0, 0, 0] for _ in range(nv)]
    for ck, a in d.items():
        k, v = divmod(ck, nv)
        if k < len(allow) and allow[k]:
            _add(rows[v], a)
    return rows


def _row(a: list, **kw) -> dict:
    """Une ligne de résultat : mains, gains, bb/100 réel et all-in EV, marge due à la chance (IC 95 %), stats de base."""
    n = a[0]
    out = dict(kw, n=n)
    if not n:
        return out
    mean = a[1] / n
    var = max(a[3] / n - mean * mean, 0.0)
    ci = 1.96 * math.sqrt(var) / math.sqrt(n) * 100
    out.update(net_bb=round(a[1], 1), ev_bb=round(a[2], 1), bb100=round(100 * mean, 2), ev_bb100=round(100 * a[2] / n, 2), ci=round(ci, 1))
    if len(a) >= NSTAT:
        out.update(vpip=[a[5], a[4]], pfr=[a[6], a[4]], wtsd=[a[8], a[7]], wsd=[a[9], a[8]])
    return out


def _add(dst: list, src: list) -> None:
    for j in range(len(src)):
        dst[j] += src[j]


def _verdict(n: int, bb100: float, ci: float) -> str:
    if n < 1000:
        return "trop peu de mains"
    if abs(bb100) <= ci:
        return "dans la variance"
    return "gagnant" if bb100 > 0 else "perdant"


def play_stats(db) -> Dict[tuple, Dict[str, list]]:
    """Stats de jeu du hero par (variante, site, limite) : {stat: [fois, occasions]}, tables HU exclues."""
    parts = []
    for code in PLAY:
        st = S.STAT_BY_CODE[code]
        parts.append("SUM(CASE WHEN %s THEN 1 ELSE 0 END), SUM(CASE WHEN (%s) AND (%s) THEN 1 ELSE 0 END)" % (st.opp, st.opp, st.succ))
    sql = ("SELECT d.variant, d.site, ROUND(h.bb, 2), %s FROM decisions d JOIN hands h ON h.hand_id=d.hand_id "
           "WHERE d.is_hero=1 AND d.n_dealt>=3 AND d.action<>'' AND IFNULL(h.game, '')<>'tournament' GROUP BY 1, 2, 3" % ", ".join(parts))
    out: Dict[tuple, Dict[str, list]] = {}
    for r in db.conn.execute(sql):
        out[(r[0], r[1], r[2])] = {code: [r[4 + 2 * i] or 0, r[3 + 2 * i] or 0] for i, code in enumerate(PLAY)}
    return out


def _flag(k: int, n: int, K: int, N: int) -> Optional[dict]:
    """La fréquence d'une ligne (k / n) face au reste de tes mains (K − k / N − n) : écart net, tendance ou rien."""
    if not n or N - n <= 0:
        return None
    z = S.ztest(k, n, K - k, N - n)
    v = S.verdict(n, N - n, z)
    gap = k / n - (K - k) / (N - n)
    if v in ("net", "tendance") and abs(gap) >= 0.03:
        return {"v": v, "gap": round(gap, 4)}
    return None


def full(db, base: Base, play: Dict[tuple, Dict[str, list]], site: str = "all", variant: str = "all", stakes: Optional[List[float]] = None,
         tz_std: int = 60, tz_dst: int = 120, points: int = 3000) -> dict:
    """Tout l'onglet Résultats pour un filtre (site, variante, limites)."""
    want = set(round(x, 2) for x in stakes) if stakes else None
    allow = bytearray(len(base.keys))
    for k, (v, s, b) in enumerate(base.keys):
        if variant not in (None, "", "all") and base.variants[v] != variant:
            continue
        if site not in (None, "", "all") and base.sites[s] != site:
            continue
        if want is not None and base.bbs[b] not in want:
            continue
        allow[k] = 1
    # --- ce qu'on peut choisir : les sites, et les limites du site choisi (sans le filtre des limites)
    site_n: Dict[str, int] = {}
    stake_n: Dict[float, int] = {}
    for ck, a in base.cells.items():
        v, s, b = base.keys[ck // CELL]
        if variant not in (None, "", "all") and base.variants[v] != variant:
            continue
        site_n[base.sites[s]] = site_n.get(base.sites[s], 0) + a[0]
        if site in (None, "", "all") or base.sites[s] == site:
            stake_n[base.bbs[b]] = stake_n.get(base.bbs[b], 0) + a[0]
    filters = {"sites": [{"site": s, "n": n} for s, n in sorted(site_n.items(), key=lambda kv: -kv[1])],
               "stakes": [{"bb": b, "n": n} for b, n in sorted(stake_n.items()) if n >= MIN_STAKE_HANDS],
               "stakes_small": sum(n for n in stake_n.values() if n < MIN_STAKE_HANDS)}
    # --- les sommes par dimension
    z = lambda: [0, 0.0, 0.0, 0.0, 0, 0, 0, 0, 0, 0]
    tot = z()
    by_key: Dict[int, list] = {}
    by_pos = [z() for _ in range(7)]
    phase = [z() for _ in PHASES]
    ends = [z() for _ in ENDS]
    tables = [z() for _ in TABLES]
    for ck, a in base.cells.items():
        k, rest = divmod(ck, CELL)
        if not allow[k]:
            continue
        p, rest = divmod(rest, 5 * 4 * NT)
        ph, rest = divmod(rest, 4 * NT)
        en, c = divmod(rest, NT)
        _add(tot, a)
        _add(by_key.setdefault(k, z()), a)
        _add(by_pos[p], a)
        _add(phase[ph], a)
        _add(ends[en], a)
        _add(tables[c], a)
    n = tot[0]
    out: dict = {"filters": filters, "n": n, "skipped": base.skipped}
    if not n:
        return out
    sm = _row(tot)
    sm["verdict"] = _verdict(n, sm["bb100"], sm["ci"])
    # --- la courbe et le compte des sessions, sur les mains du filtre
    step = max(1, n // max(200, points))
    pts = []
    cum = evc = sd = nsd = 0.0
    j = 0
    last_s = -1
    n_sess = 0
    minutes = 0
    key, net_a, ev_a, flag, t, sess = base.key, base.net, base.ev, base.flag, base.t, base.sess
    first_t = last_t = None
    rake = 0.0
    peak = peak_ev = 0.0
    dd = dd_ev = 0.0
    dd_len = 0                  # mains du plus gros downswing (réel), du record d'avant au point le plus bas
    peak_j = 0
    flat = 0                    # plus longue période sans nouveau record (réel), en mains
    sess_net: Dict[int, float] = {}
    rk = base.rake
    for i in range(base.n):
        if not allow[key[i]]:
            continue
        v = net_a[i]
        cum += v
        evc += ev_a[i]
        rake += rk[i]
        sess_net[sess[i]] = sess_net.get(sess[i], 0.0) + v
        if cum > peak:
            peak, peak_j = cum, j + 1
        elif peak - cum > dd:
            dd, dd_len = peak - cum, j + 1 - peak_j
        flat = max(flat, j + 1 - peak_j)
        if evc > peak_ev:
            peak_ev = evc
        elif peak_ev - evc > dd_ev:
            dd_ev = peak_ev - evc
        if flag[i] & 1:
            sd += v
        else:
            nsd += v
        if sess[i] != last_s:
            last_s = sess[i]
            n_sess += 1
            minutes += base.sess_len[last_s]
        if first_t is None:
            first_t = t[i]
        last_t = t[i]
        j += 1
        if j % step == 0 or j == n:
            pts.append({"i": j, "ts": datetime.fromtimestamp(t[i], timezone.utc).strftime("%Y-%m-%dT%H:%M:%S"), "total": round(cum, 1), "ev": round(evc, 1),
                        "sd": round(sd, 1), "nsd": round(nsd, 1)})
    sm.update(sd_net_bb=round(sd, 1), nsd_net_bb=round(nsd, 1),
              first_ts=datetime.fromtimestamp(first_t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S"), last_ts=datetime.fromtimestamp(last_t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S"))
    out["summary"] = sm
    out["curve"] = {"points": pts, "n": n, "final": {"total": round(cum, 1), "ev": round(evc, 1), "sd": round(sd, 1), "nsd": round(nsd, 1)}}
    out["sessions"] = {"n": n_sess, "avg_min": round(minutes / n_sess) if n_sess else None, "hands": round(n / n_sess) if n_sess else None}
    sn = sorted(sess_net.values())
    mean_h = tot[1] / n
    out["variance"] = {
        "downswing": round(dd, 1), "downswing_hands": dd_len, "downswing_ev": round(dd_ev, 1), "no_record_hands": flat,
        "std100": round(math.sqrt(max(tot[3] / n - mean_h * mean_h, 0.0)) * 10, 1),
        "sessions_won": round(sum(1 for x in sn if x > 0) / len(sn), 4) if sn else None, "session_avg": round(sum(sn) / len(sn), 1) if sn else None,
        "session_med": round(sn[len(sn) // 2], 1) if sn else None, "session_best": round(sn[-1], 1) if sn else None, "session_worst": round(sn[0], 1) if sn else None}
    out["rake"] = {"bb": round(rake, 1), "bb100": round(100 * rake / n, 2), "pre_bb100": round(100 * (cum + rake) / n, 2)}
    out["tournament"] = {"hands": base.tourney[0], "net_bb": round(base.tourney[1], 1)}
    # --- par limite et par site, avec les stats de jeu
    stake_rows, site_acc, site_play = [], {}, {}
    all_play = {c: [0, 0] for c in PLAY}
    for k, a in by_key.items():
        v, s, b = base.keys[k]
        pl = play.get((base.variants[v], base.sites[s], base.bbs[b]), {})
        for c in PLAY:
            x = pl.get(c)
            if x:
                all_play[c][0] += x[0]
                all_play[c][1] += x[1]
                sp = site_play.setdefault(base.sites[s], {q: [0, 0] for q in PLAY})
                sp[c][0] += x[0]
                sp[c][1] += x[1]
        _add(site_acc.setdefault(base.sites[s], z()), a)
        if a[0] >= MIN_STAKE_HANDS:
            stake_rows.append((base.sites[s], base.bbs[b], a, pl))
    hand_tot = {"vpip": [tot[5], tot[4]], "pfr": [tot[6], tot[4]], "wtsd": [tot[8], tot[7]], "wsd": [tot[9], tot[8]]}

    def stats_of(a, pl):
        d = {"vpip": [a[5], a[4]], "pfr": [a[6], a[4]], "wtsd": [a[8], a[7]], "wsd": [a[9], a[8]]}
        for c in PLAY:
            d[c] = list(pl.get(c) or [0, 0])
        fl = {}
        for c, (kk, nn) in d.items():
            K, N = (hand_tot[c] if c in hand_tot else all_play[c])
            f = _flag(kk, nn, K, N)
            if f:
                fl[c] = f
        return d, fl

    rows = []
    for s, b, a, pl in sorted(stake_rows, key=lambda x: (-site_n.get(x[0], 0), x[1])):
        d, fl = stats_of(a, pl)
        r = _row(a, site=s, bb=b)
        r.update(stats=d, flags=fl)
        rows.append(r)
    out["by_stakes"] = rows
    rows = []
    for s, a in sorted(site_acc.items(), key=lambda kv: -kv[1][0]):
        d, fl = stats_of(a, site_play.get(s, {}))
        r = _row(a, site=s)
        r.update(stats=d, flags=fl)
        rows.append(r)
    out["by_site"] = rows
    out["play_total"] = dict(hand_tot, **all_play)
    out["play_cols"] = ["vpip", "pfr"] + PLAY + ["wtsd", "wsd"]
    out["play_labels"] = PLAY_LABEL
    out["by_position"] = [_row(by_pos[i], position=POS[i]) for i in range(6) if by_pos[i][0]] + ([_row(by_pos[6], position="autre")] if by_pos[6][0] else [])
    out["phase"] = [_row(a, label=PHASES[i]) for i, a in enumerate(phase)]
    out["ends"] = [_row(a, label=ENDS[i]) for i, a in enumerate(ends)]
    out["tables"] = [_row(a, label=TABLES[i]) for i, a in enumerate(tables)]
    # --- l'heure et le jour (heure locale)
    hours = [z() for _ in range(24)]
    days = [z() for _ in range(7)]
    hc = base.hours(tz_std, tz_dst)
    starts = [z() for _ in SLOTS]
    for ck, a in hc.get(-1, {}).items():
        k, sl = divmod(ck, 4)
        if allow[k]:
            _add(starts[sl], a)
    for ck, a in hc.items():
        if ck == -1:
            continue
        kh, d = divmod(ck, 7)
        k, h = divmod(kh, 24)
        if not allow[k]:
            continue
        _add(hours[h], a)
        _add(days[d], a)
    out["hours"] = [_row(a, label="%d h" % i, hour=i) for i, a in enumerate(hours)]
    out["days"] = [_row(a, label=DAYS[i]) for i, a in enumerate(days)]
    slots = [z() for _ in SLOTS]
    for h, a in enumerate(hours):
        _add(slots[h // 6], a)
    out["slots"] = [_row(a, label=SLOTS[i]) for i, a in enumerate(slots)]
    out["sess_start"] = [_row(a, label=SLOTS[i]) for i, a in enumerate(starts)]
    # --- durée de la session, joueurs à la table, ton tapis, mois par mois, fish à la table
    out["sess_len"] = [_row(a, label=SLEN[i]) for i, a in enumerate(_sum_dim(base.dims["slen"], len(SLEN), allow))]
    out["players"] = [_row(a, label=PLAYERS[i]) for i, a in enumerate(_sum_dim(base.dims["players"], len(PLAYERS), allow))]
    out["stack"] = [_row(a, label=STACKS[i]) for i, a in enumerate(_sum_dim(base.dims["stack"], len(STACKS), allow))]
    nm = max(1, len(base.months))
    out["months"] = [_row(a, label=MONTHS_FR[int(base.months[i][5:7]) - 1] + " " + base.months[i][:4], month=base.months[i])
                     for i, a in enumerate(_sum_dim(base.dims["month"], nm, allow)) if a[0]] if base.months else []
    out["fish"] = [_row(a, label=FISH[i]) for i, a in enumerate(_sum_dim(base.fish(db), len(FISH), allow))]
    out["sstate"] = [_row(a, label=SSTATE[i]) for i, a in enumerate(_sum_dim(base.dims["sstate"], len(SSTATE), allow))]
    out["tilt"] = [_row(a, label=TILT[i]) for i, a in enumerate(_sum_dim(base.dims["tilt"], len(TILT), allow))]
    # ton jeu sur chaque ligne : VPIP, PFR, WTSD, W$SD qui s'écartent nettement du reste de tes mains (z ≥ 3, ≥ 3 pts)
    TOT = {"vpip": hand_tot["vpip"], "pfr": hand_tot["pfr"], "wtsd": hand_tot["wtsd"], "wsd": hand_tot["wsd"]}
    # (pas par position ni par nombre de joueurs : là, ton jeu change normalement)
    for k_ in ("phase", "ends", "tables", "hours", "days", "slots", "sess_start", "sess_len", "stack", "months", "fish", "sstate", "tilt"):
        for r in out.get(k_, []):
            jeu = {}
            for c in JEU:
                x = r.get(c)
                if not x or not x[1]:
                    continue
                f = _flag(x[0], x[1], TOT[c][0], TOT[c][1])
                if f and f["v"] == "net":
                    jeu[c] = {"gap": f["gap"], "pct": round(x[0] / x[1], 4)}
            if jeu:
                r["jeu"] = jeu
    out["n_allin"] = base.n_allin
    return out


# ---------------------------------------------------------------------------
# Les joueurs : tes résultats à leur table et dans les pots joués contre eux
# ---------------------------------------------------------------------------

def vs_base(db) -> list:
    """Par pseudo et par limite : mains à la même table, pots où vous êtes entrés tous les deux, flops vus à deux ou plus."""
    return db.conn.execute(
        "SELECT o.site AS site, o.player AS player, h.variant AS variant, ROUND(h.bb, 2) AS bb, COUNT(*) AS n, SUM(h.net_bb) AS net, "
        "SUM(CASE WHEN h.vpip=1 AND o.vpip=1 THEN 1 ELSE 0 END) AS pots, SUM(CASE WHEN h.vpip=1 AND o.vpip=1 THEN h.net_bb ELSE 0 END) AS pnet, "
        "SUM(CASE WHEN h.vpip=1 AND o.vpip=1 THEN h.net_bb*h.net_bb ELSE 0 END) AS psq, "
        "SUM(CASE WHEN h.saw_flop=1 AND o.saw_flop=1 THEN 1 ELSE 0 END) AS flops, SUM(CASE WHEN h.saw_flop=1 AND o.saw_flop=1 THEN h.net_bb ELSE 0 END) AS fnet "
        "FROM hand_players h JOIN hand_players o ON o.hand_id=h.hand_id AND o.is_hero=0 JOIN hands hh ON hh.hand_id=h.hand_id "
        "WHERE h.is_hero=1 AND IFNULL(hh.game, '')<>'tournament' GROUP BY 1, 2, 3, 4").fetchall()


def vs_players(db, rows: list, site: str = "all", variant: str = "all", stakes: Optional[List[float]] = None, min_hands: int = 200, min_pots: int = 30,
               limit: int = 400) -> dict:
    """Tes résultats face à chaque joueur (pseudos d'une même personne regroupés), pour le filtre de la page."""
    from .players import is_anonymous
    want = set(round(x, 2) for x in stakes) if stakes else None
    alias = {(r["site"], r["player"]): r["person_id"] for r in db.conn.execute("SELECT site, player, person_id FROM person_alias")}
    persons = {r["id"]: dict(r) for r in db.conn.execute("SELECT id, name, cat, saved FROM persons")}
    cats = {(r["site"], r["player"]): r["cat"] for r in db.conn.execute("SELECT site, player, cat FROM player_cat")}
    acc: Dict[tuple, dict] = {}
    n_anon = 0
    for r in rows:
        if variant not in (None, "", "all") and r["variant"] != variant:
            continue
        if site not in (None, "", "all") and r["site"] != site:
            continue
        if want is not None and r["bb"] not in want:
            continue
        if is_anonymous(r["player"]):
            n_anon += r["n"]
            continue
        pid = alias.get((r["site"], r["player"]))
        k = ("p", pid) if pid else ("s", r["site"], r["player"])
        a = acc.get(k)
        if a is None:
            if pid and pid in persons:
                p = persons[pid]
                a = {"key": "person:%d" % pid, "label": p["name"], "cat": p["cat"] or cats.get((r["site"], r["player"])), "saved": bool(p["saved"]), "sites": set(), "pseudos": set()}
            else:
                a = {"key": "players:" + r["player"], "label": r["player"], "cat": cats.get((r["site"], r["player"])), "saved": False, "sites": set(), "pseudos": set()}
            a.update(n=0, net=0.0, pots=0, pnet=0.0, psq=0.0, flops=0, fnet=0.0)
            acc[k] = a
        a["sites"].add(r["site"])
        a["pseudos"].add(r["player"])
        a["n"] += r["n"]
        a["net"] += r["net"] or 0.0
        a["pots"] += r["pots"] or 0
        a["pnet"] += r["pnet"] or 0.0
        a["psq"] += r["psq"] or 0.0
        a["flops"] += r["flops"] or 0
        a["fnet"] += r["fnet"] or 0.0
    out = []
    for a in acc.values():
        if a["n"] < min_hands and a["pots"] < min_pots:
            continue
        # marge due à la chance sur le gain total dans ces pots : 1,96 × écart-type par pot × √pots
        pots = a["pots"]
        var = max(a["psq"] / pots - (a["pnet"] / pots) ** 2, 0.0) if pots else 0.0
        out.append({"key": a["key"], "label": a["label"], "cat": a["cat"], "saved": a["saved"], "sites": sorted(a["sites"]), "pseudos": len(a["pseudos"]),
                    "pot_ci": round(1.96 * math.sqrt(var * pots), 1),
                    "n": a["n"], "bb100": round(100 * a["net"] / a["n"], 1) if a["n"] else None,
                    "pots": a["pots"], "pot_net": round(a["pnet"], 1), "flops": a["flops"], "flop_net": round(a["fnet"], 1)})
    out.sort(key=lambda x: -x["pots"])
    return {"players": out[:limit], "total": len(out), "anonymous_hands": n_anon}
