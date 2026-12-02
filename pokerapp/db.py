"""Base locale SQLite : mains, joueurs-mains, décisions, fichiers importés, réglages.

Une seule base par joueur, dans son dossier de données. Tout est indexé pour que les
agrégats (stats par spot) répondent en quelques dizaines de millisecondes sur des
centaines de milliers de mains.
"""
from __future__ import annotations

import json
import zlib
import os
import sqlite3
import threading
import time
from typing import Dict, Iterable, List, Optional

from . import parsers
from .decisions import derive
from .model import Hand

SCHEMA = """
CREATE TABLE IF NOT EXISTS hands (
    hand_id TEXT PRIMARY KEY, site TEXT, variant TEXT, game TEXT, currency TEXT,
    sb REAL, bb REAL, ante REAL, max_seats INTEGER, table_name TEXT, ts TEXT, tz TEXT,
    n_dealt INTEGER, board TEXT, pot_total REAL, rake REAL, hero TEXT, hero_net_bb REAL,
    hero_cards TEXT, json TEXT, raw TEXT, imported_at REAL, file TEXT
);
CREATE INDEX IF NOT EXISTS ix_hands_site_ts ON hands(site, ts);
CREATE INDEX IF NOT EXISTS ix_hands_variant ON hands(variant);

CREATE TABLE IF NOT EXISTS hand_players (
    hand_id TEXT, site TEXT, variant TEXT, ts TEXT, player TEXT, is_hero INTEGER, position TEXT,
    n_dealt INTEGER, bb REAL, stack_bb REAL, net REAL, net_bb REAL, invested_bb REAL, won INTEGER,
    vpip INTEGER, pfr INTEGER, threebet INTEGER, limp INTEGER, pf_first TEXT, saw_flop INTEGER,
    saw_sd INTEGER, won_sd INTEGER, cbet_flop INTEGER, river_bet_called INTEGER,
    river_bet_called_won INTEGER, allin INTEGER, folded_street TEXT, cards TEXT, hand_class TEXT,
    hero_in_hand INTEGER,
    PRIMARY KEY (hand_id, player)
);
CREATE INDEX IF NOT EXISTS ix_hp_site_hero ON hand_players(site, is_hero, variant);
CREATE INDEX IF NOT EXISTS ix_hp_player ON hand_players(player);

CREATE TABLE IF NOT EXISTS decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hand_id TEXT, site TEXT, variant TEXT, ts TEXT, player TEXT, is_hero INTEGER, position TEXT,
    n_dealt INTEGER, street INTEGER, seq INTEGER, n_active INTEGER, hero_in_hand INTEGER,
    in_position INTEGER, facing TEXT, facing_size REAL, facing_bucket TEXT, facing_by_hero INTEGER,
    n_limpers INTEGER, n_callers INTEGER, raiser_pos TEXT, is_pfa INTEGER, is_opener INTEGER,
    is_3bettor INTEGER, checked_before INTEGER, pfa_checked INTEGER, first_to_act INTEGER,
    flop_cbet_happened INTEGER, turn_barrel_happened INTEGER, flop_checked_through INTEGER,
    pfa_in_hand INTEGER, aggr_is_pfa INTEGER, pot_type TEXT, pfa_ip INTEGER, line TEXT, own_size_bucket TEXT, invested_before_bb REAL,
    action TEXT, amount REAL, amount_bb REAL, size REAL, size_bucket TEXT, allin INTEGER,
    pot_before REAL, pot_before_bb REAL, n_flop INTEGER, opp_pos TEXT,
    gto_status TEXT, gto_freq REAL, gto_best TEXT, gto_ev_loss REAL, gto_sim TEXT, gto_node TEXT
);
CREATE INDEX IF NOT EXISTS ix_dec_main ON decisions(site, is_hero, street, facing);
CREATE INDEX IF NOT EXISTS ix_dec_hand ON decisions(hand_id);
CREATE INDEX IF NOT EXISTS ix_dec_player ON decisions(site, player);

CREATE TABLE IF NOT EXISTS player_cat (
    site TEXT, player TEXT, hands INTEGER, vpip REAL, pfr REAL, auto_cat TEXT, manual_cat TEXT, selected INTEGER DEFAULT 0,
    note TEXT, cat TEXT,
    PRIMARY KEY (site, player)
);
CREATE INDEX IF NOT EXISTS ix_pc_cat ON player_cat(site, cat);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
-- Aliases (v0.4.17) : une personne = un ou plusieurs pseudos (toutes rooms), classée, sauvegardée, notée par toi ;
-- tes groupes de joueurs (regs Betclic, fish du soir…), utilisables dans chaque spot.
CREATE TABLE IF NOT EXISTS persons (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, cat TEXT, saved INTEGER DEFAULT 0, note TEXT, created REAL
);
CREATE TABLE IF NOT EXISTS person_alias (
    site TEXT, player TEXT, person_id INTEGER, PRIMARY KEY (site, player)
);
CREATE INDEX IF NOT EXISTS ix_alias_person ON person_alias(person_id);
CREATE TABLE IF NOT EXISTS pgroups (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, note TEXT, created REAL
);
CREATE TABLE IF NOT EXISTS pgroup_members (
    group_id INTEGER, person_id INTEGER, PRIMARY KEY (group_id, person_id)
);

CREATE TABLE IF NOT EXISTS files (
    path TEXT PRIMARY KEY, size INTEGER, mtime REAL, hands INTEGER, format TEXT, imported_at REAL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS chat_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, role TEXT, content TEXT, tools TEXT
);
CREATE TABLE IF NOT EXISTS trainer_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, hand_id TEXT, decision_id INTEGER,
    answer TEXT, gto_freq REAL, best TEXT, score REAL
);
"""

DEC_COLS = ["hand_id", "site", "variant", "ts", "player", "is_hero", "position", "n_dealt", "street", "seq",
            "n_active", "hero_in_hand", "in_position", "facing", "facing_size", "facing_bucket", "facing_by_hero",
            "n_limpers", "n_callers", "raiser_pos", "is_pfa", "is_opener", "is_3bettor", "checked_before",
            "pfa_checked", "first_to_act", "flop_cbet_happened", "turn_barrel_happened", "flop_checked_through",
            "pfa_in_hand", "aggr_is_pfa", "pot_type", "pfa_ip", "line", "own_size_bucket", "invested_before_bb", "action", "amount", "amount_bb", "size", "size_bucket", "allin", "pot_before", "pot_before_bb", "n_flop", "opp_pos"]
HP_COLS = ["hand_id", "site", "variant", "ts", "player", "is_hero", "position", "n_dealt", "bb", "stack_bb", "net",
           "net_bb", "invested_bb", "won", "vpip", "pfr", "threebet", "limp", "pf_first", "saw_flop", "saw_sd",
           "won_sd", "cbet_flop", "river_bet_called", "river_bet_called_won", "allin", "folded_street", "cards",
           "hand_class", "hero_in_hand"]


def _pack(text):
    """Texte -> blob zlib (les mains en texte intégral pèsent lourd : ~5x plus petit)."""
    if text is None:
        return None
    return zlib.compress(text.encode("utf-8"), 6)


def _unpack(val):
    if val is None:
        return None
    if isinstance(val, (bytes, memoryview)):
        return zlib.decompress(bytes(val)).decode("utf-8")
    return val


class Database:
    """Une connexion SQLite par thread (le serveur est multi-thread) ; WAL pour lecteurs et écrivain simultanés."""

    def __init__(self, path: str):
        self.path = path
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        self._local = threading.local()
        self.conn.executescript("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA journal_size_limit=67108864;")
        self.conn.executescript(SCHEMA)
        self.version = 0          # incrémenté à chaque modification : sert de clé de cache
        self.data_gen = 0         # incrémenté quand les mains changent (import, recalcul) : clé des gros caches
        self._migrate()

    SCHEMA_VERSION = 6

    def _migrate(self) -> None:
        """Ajoute les colonnes manquantes et recalcule les décisions si le schéma a changé."""
        cols = {r["name"] for r in self.conn.execute("PRAGMA table_info(decisions)").fetchall()}
        changed = False
        for col, typ in (("pot_type", "TEXT"), ("pfa_ip", "INTEGER"), ("line", "TEXT"), ("own_size_bucket", "TEXT"), ("invested_before_bb", "REAL"),
                         ("n_flop", "INTEGER"), ("opp_pos", "TEXT")):
            if col not in cols:
                self.conn.execute("ALTER TABLE decisions ADD COLUMN %s %s" % (col, typ))
                changed = True
        row = self.conn.execute("SELECT value FROM meta WHERE key='schema'").fetchone()
        current = int(row["value"]) if row else 1
        if changed or current < 2:
            n = self.conn.execute("SELECT COUNT(*) AS n FROM hands").fetchone()["n"]
            if n:
                print("Mise a niveau de la base : recalcul des decisions de %d mains, patiente..." % n, flush=True)
            self.rebuild_decisions()
            if n:
                print("Mise a niveau terminee.", flush=True)
        if current < 3:
            self._compress_all()
        self.conn.execute("CREATE INDEX IF NOT EXISTS ix_dec_matchup ON decisions(pot_type, position, opp_pos, street)")
        if changed or current < self.SCHEMA_VERSION:
            self.conn.execute("INSERT OR REPLACE INTO meta VALUES ('schema', ?)", (str(self.SCHEMA_VERSION),))
            self.conn.commit()
            self.checkpoint(full=True)

    def _compress_all(self) -> None:
        """Compresse le texte des mains déjà en base (schéma < 3)."""
        cur = self.conn.cursor()
        n = cur.execute("SELECT COUNT(*) AS n FROM hands WHERE typeof(json)='text'").fetchone()["n"]
        if not n:
            return
        print("Compression de la base : %d mains, patiente..." % n, flush=True)
        done = 0
        while True:
            rows = cur.execute("SELECT hand_id, json, raw FROM hands WHERE typeof(json)='text' LIMIT 2000").fetchall()
            if not rows:
                break
            cur.executemany("UPDATE hands SET json=?, raw=? WHERE hand_id=?",
                            [(_pack(r["json"]), _pack(r["raw"]), r["hand_id"]) for r in rows])
            self.conn.commit()
            done += len(rows)
            print("  %d / %d" % (done, n), flush=True)
        cur.execute("VACUUM")
        print("Compression terminee.", flush=True)

    def checkpoint(self, full: bool = False) -> None:
        """Replie le journal WAL dans le fichier principal (sinon il grossit sans fin pendant un gros import)."""
        try:
            self.conn.execute("PRAGMA wal_checkpoint(%s)" % ("TRUNCATE" if full else "PASSIVE"))
        except Exception:  # noqa: BLE001
            pass

    def rebuild_decisions(self) -> int:
        """Recalcule hand_players et decisions depuis le JSON des mains (après une évolution du modèle)."""
        from .model import Action, Hand, Player
        cur = self.conn.cursor()
        rows = cur.execute("SELECT hand_id, json FROM hands").fetchall()
        if not rows:
            return 0
        names = self.hero_names()
        cur.execute("DELETE FROM decisions")
        cur.execute("DELETE FROM hand_players")
        n = 0
        for r in rows:
            if n and n % 5000 == 0:
                print("  %d / %d mains" % (n, len(rows)), flush=True)
            d = json.loads(_unpack(r["json"]))
            h = Hand(**{k: v for k, v in d.items() if k not in ("players", "actions")})
            h.players = [Player(**p) for p in d["players"]]
            h.actions = [Action(**a) for a in d["actions"]]
            if names and h.hero is None:
                self.apply_hero_names(h, names)
                hero = h.hero
                if hero:
                    cur.execute("UPDATE hands SET hero=?, hero_net_bb=?, hero_cards=?, json=? WHERE hand_id=?",
                                (hero.name, round(hero.net / h.bb, 3) if h.bb else None,
                                 " ".join(hero.hole_cards) if hero.hole_cards else None,
                                 _pack(json.dumps(h.to_dict(), ensure_ascii=False)), r["hand_id"]))
            der = derive(h)
            cur.executemany(
                "INSERT OR REPLACE INTO hand_players(%s) VALUES (%s)" % (",".join(HP_COLS), ",".join("?" * len(HP_COLS))),
                [tuple(p[c] for c in HP_COLS) for p in der["players"]])
            cur.executemany(
                "INSERT INTO decisions(%s) VALUES (%s)" % (",".join(DEC_COLS), ",".join("?" * len(DEC_COLS))),
                [tuple(x[c] for c in DEC_COLS) for x in der["decisions"]])
            n += 1
        self.conn.commit()
        self.data_gen += 1
        self.touch()
        return n

    def touch(self) -> None:
        self.version += 1

    @property
    def conn(self) -> sqlite3.Connection:
        c = getattr(self._local, "conn", None)
        if c is None:
            c = sqlite3.connect(self.path, check_same_thread=False, timeout=30)
            c.row_factory = sqlite3.Row
            self._local.conn = c
        return c

    # --- réglages ---------------------------------------------------------
    def get_setting(self, key: str, default=None):
        row = self.conn.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
        return json.loads(row["value"]) if row else default

    def set_setting(self, key: str, value) -> None:
        self.conn.execute("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)", (key, json.dumps(value)))
        self.conn.commit()

    # --- import -----------------------------------------------------------
    def hero_names(self) -> Dict[str, str]:
        """Réglage « Pseudos » : 'winamax:Toto, ipoker:Tata' -> {'winamax': 'Toto', 'ipoker': 'Tata'}."""
        out = {}
        for part in str(self.get_setting("hero_names") or "").replace(";", ",").split(","):
            if ":" in part:
                site, name = part.split(":", 1)
                out[site.strip().lower()] = name.strip()
        return out

    def apply_hero_names(self, h: Hand, names: Dict[str, str]) -> None:
        """Si la room n'a pas permis de reconnaître le hero, on utilise le pseudo saisi dans Réglages."""
        if h.hero is not None or not names:
            return
        name = names.get(h.site)
        if name:
            p = h.player(name)
            if p:
                p.is_hero = True

    def import_hands(self, hands: Iterable[Hand], file: str = "") -> Dict[str, int]:
        """Insère les mains (en sautant celles déjà présentes). Renvoie des compteurs."""
        added = skipped = 0
        now = time.time()
        cur = self.conn.cursor()
        names = self.hero_names()
        for h in hands:
            if cur.execute("SELECT 1 FROM hands WHERE hand_id=?", (h.hand_id,)).fetchone():
                skipped += 1
                continue
            self.apply_hero_names(h, names)
            d = derive(h)
            hero = h.hero
            cur.execute(
                "INSERT INTO hands VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (h.hand_id, h.site, h.variant, h.game, h.currency, h.sb, h.bb, h.ante, h.max_seats, h.table,
                 h.ts, h.tz, len(h.dealt_players()), " ".join(h.board), h.pot_total, h.rake,
                 hero.name if hero else None, round(hero.net / h.bb, 3) if (hero and h.bb) else None,
                 " ".join(hero.hole_cards) if (hero and hero.hole_cards) else None,
                 _pack(json.dumps(h.to_dict(), ensure_ascii=False)), _pack(h.raw), now, file))
            cur.executemany(
                "INSERT OR REPLACE INTO hand_players(%s) VALUES (%s)" % (",".join(HP_COLS), ",".join("?" * len(HP_COLS))),
                [tuple(p[c] for c in HP_COLS) for p in d["players"]])
            cur.executemany(
                "INSERT INTO decisions(%s) VALUES (%s)" % (",".join(DEC_COLS), ",".join("?" * len(DEC_COLS))),
                [tuple(r[c] for c in DEC_COLS) for r in d["decisions"]])
            added += 1
        self.conn.commit()
        if added:
            self.data_gen += 1
            self.touch()
        return {"added": added, "skipped": skipped}

    def import_path(self, root: str, progress=None) -> dict:
        """Importe un fichier ou un dossier (récursif). Les fichiers déjà importés et inchangés sont sautés."""
        report = {"files": 0, "files_skipped": 0, "hands_added": 0, "hands_skipped": 0, "warnings": [],
                  "formats": {}, "unsupported": []}
        for path in parsers.iter_files(root):
            st = os.stat(path)
            row = self.conn.execute("SELECT size, mtime FROM files WHERE path=?", (path,)).fetchone()
            if row and row["size"] == st.st_size and abs(row["mtime"] - st.st_mtime) < 1:
                report["files_skipped"] += 1
                continue
            hands, warnings, fmt = parsers.parse_file(path)
            if fmt.startswith("unsupported") or fmt == "unknown":
                report["unsupported"].append({"file": os.path.basename(path), "format": fmt})
                continue
            res = self.import_hands(hands, file=path)
            report["files"] += 1
            report["hands_added"] += res["added"]
            report["hands_skipped"] += res["skipped"]
            report["formats"][fmt] = report["formats"].get(fmt, 0) + len(hands)
            report["warnings"].extend(warnings[:20])
            self.conn.execute("INSERT OR REPLACE INTO files VALUES (?,?,?,?,?,?)",
                              (path, st.st_size, st.st_mtime, len(hands), fmt, time.time()))
            self.conn.commit()
            if report["files"] % 100 == 0:
                self.checkpoint()
            if progress:
                progress(report)
        report["warnings"] = report["warnings"][:50]
        if report["hands_added"]:
            from .players import refresh_categories
            refresh_categories(self)
            self.checkpoint(full=True)
        return report

    def import_text(self, text: str, name: str = "upload") -> dict:
        hands, warnings, fmt = parsers.parse_text(text)
        if fmt.startswith("unsupported") or fmt == "unknown":
            return {"files": 0, "hands_added": 0, "hands_skipped": 0, "warnings": warnings, "formats": {},
                    "unsupported": [{"file": name, "format": fmt}]}
        res = self.import_hands(hands, file=name)
        if res["added"]:
            from .players import refresh_categories
            refresh_categories(self)
        return {"files": 1, "hands_added": res["added"], "hands_skipped": res["skipped"],
                "warnings": warnings[:50], "formats": {fmt: len(hands)}, "unsupported": []}

    # --- lectures simples --------------------------------------------------
    def overview(self) -> dict:
        rows = self.conn.execute(
            "SELECT site, variant, COUNT(*) AS n, MIN(ts) AS first_ts, MAX(ts) AS last_ts, "
            "SUM(hero_net_bb) AS net_bb, MIN(bb) AS min_bb, MAX(bb) AS max_bb, "
            "SUM(CASE WHEN hero IS NOT NULL THEN 1 ELSE 0 END) AS hero_hands, "
            "SUM(CASE WHEN hero_cards IS NOT NULL THEN 1 ELSE 0 END) AS hero_cards_hands FROM hands GROUP BY site, variant ORDER BY n DESC"
        ).fetchall()
        total = self.conn.execute("SELECT COUNT(*) AS n FROM hands").fetchone()["n"]
        players = self.conn.execute("SELECT COUNT(DISTINCT player) AS n FROM hand_players WHERE is_hero=0").fetchone()["n"]
        return {"total_hands": total, "opponents": players,
                "by_site": [dict(r) for r in rows],
                "sites": sorted({r["site"] for r in rows}), "variants": sorted({r["variant"] for r in rows})}

    def hand(self, hand_id: str) -> Optional[dict]:
        row = self.conn.execute("SELECT json, raw FROM hands WHERE hand_id=?", (hand_id,)).fetchone()
        if not row:
            return None
        d = json.loads(_unpack(row["json"]))
        d["raw"] = _unpack(row["raw"])
        d["decisions"] = [dict(r) for r in self.conn.execute(
            "SELECT * FROM decisions WHERE hand_id=? ORDER BY seq", (hand_id,)).fetchall()]
        return d

    def query(self, sql: str, params=()) -> List[dict]:
        return [dict(r) for r in self.conn.execute(sql, params).fetchall()]
