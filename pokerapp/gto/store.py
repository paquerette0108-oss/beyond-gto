"""Entrepôt GTO : une base SQLite contenant les solutions extraites de PioSOLVER.

Chaque nœud de décision stocke, par action, les 1 326 fréquences (float32) et les 1 326 EV,
compressées sans perte (zlib). Un nœud se lit par clé primaire : quelques millisecondes.
Le même fichier sert au script d'extraction (écriture) et à l'application (lecture).
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import struct
import threading
import time
import zlib
from typing import Dict, List, Optional

N_COMBOS = 1326

SCHEMA = """
CREATE TABLE IF NOT EXISTS sims (
    sim_id TEXT PRIMARY KEY, cfr TEXT, cfr_bytes INTEGER, board TEXT, pot REAL, stacks REAL,
    range_oop TEXT, range_ip TEXT, fmt TEXT, depth TEXT, line TEXT, pot_type TEXT, aggressor TEXT, caller TEXT,
    oop_pos TEXT, ip_pos TEXT, streets TEXT, ev_streets TEXT, tree_info TEXT, hand_order TEXT,
    extracted_at TEXT, status TEXT, seconds REAL, n_decisions INTEGER, flop_key TEXT
);
CREATE INDEX IF NOT EXISTS ix_sims_key ON sims(fmt, pot_type, aggressor, caller, flop_key);
CREATE TABLE IF NOT EXISTS nodes (
    sim_id TEXT, node_id TEXT, parent_id TEXT, depth INTEGER, street TEXT, kind TEXT, node_type TEXT,
    actor TEXT, action TEXT, board TEXT, pot_oop REAL, pot_ip REAL, pot REAL, n_children INTEGER,
    PRIMARY KEY (sim_id, node_id)
);
CREATE INDEX IF NOT EXISTS ix_nodes_parent ON nodes(sim_id, parent_id);
CREATE TABLE IF NOT EXISTS strategy (
    sim_id TEXT, node_id TEXT, action_idx INTEGER, action TEXT, child_id TEXT, freq BLOB,
    PRIMARY KEY (sim_id, node_id, action_idx)
);
CREATE TABLE IF NOT EXISTS ev (
    sim_id TEXT, node_id TEXT, action_idx INTEGER, action TEXT, child_id TEXT, ev BLOB, matchups BLOB,
    PRIMARY KEY (sim_id, node_id, action_idx)
);
CREATE TABLE IF NOT EXISTS ranges (
    sim_id TEXT, node_id TEXT, player TEXT, weights BLOB,
    PRIMARY KEY (sim_id, node_id, player)
);
CREATE TABLE IF NOT EXISTS river_cache (
    sim_id TEXT, node_id TEXT, payload BLOB, cached_at REAL,
    PRIMARY KEY (sim_id, node_id)
);
"""


def pack(values: List[float]) -> bytes:
    vals = [float(v) if v == v else float("nan") for v in values]  # garde les nan
    return zlib.compress(struct.pack("<%df" % len(vals), *vals), 6)


def unpack(blob: Optional[bytes]) -> List[float]:
    if not blob:
        return []
    raw = zlib.decompress(blob)
    n = len(raw) // 4
    return list(struct.unpack("<%df" % n, raw))


# ---------------------------------------------------------------------------
# Convention de nommage : <format>/<profondeur>/<pot>_<agresseur>vs<suiveur>/<board>.cfr
# ---------------------------------------------------------------------------

POSTFLOP_ORDER = ["SB", "BB", "UTG", "UTG+1", "UTG+2", "LJ", "HJ", "CO", "BTN"]
LINE_RE = re.compile(r"^(?P<pot>SRP|3BP|4BP|5BP|LIMP|LIMPED|SQZ)[_\- ]?(?P<a>[A-Z+0-9]+)[_\-]?vs[_\-]?(?P<c>[A-Z+0-9]+)$", re.I)


def parse_path(cfr_path: str) -> dict:
    """Déduit format, profondeur, ligne et positions du chemin ; vide si la convention n'est pas suivie."""
    parts = [p for p in re.split(r"[\\/]+", cfr_path) if p]
    stem = os.path.splitext(parts[-1])[0]
    info = {"fmt": "", "depth": "", "line": "", "pot_type": "", "aggressor": "", "caller": "", "oop_pos": "", "ip_pos": ""}
    cands = parts[-4:-1] if len(parts) >= 4 else parts[:-1]
    for p in cands:
        m = LINE_RE.match(p)
        if m:
            info["line"] = p
            info["pot_type"] = m.group("pot").upper()
            a, c = m.group("a").upper(), m.group("c").upper()
            info["aggressor"], info["caller"] = a, c
            ia = POSTFLOP_ORDER.index(a) if a in POSTFLOP_ORDER else 99
            ic = POSTFLOP_ORDER.index(c) if c in POSTFLOP_ORDER else 99
            if ia < ic:
                info["oop_pos"], info["ip_pos"] = a, c
            else:
                info["oop_pos"], info["ip_pos"] = c, a
        elif re.match(r"^\d+(\.\d+)?bb$", p, re.I):
            info["depth"] = p.lower()
        elif p and not info["fmt"] and not re.match(r"^[A-Za-z]:$", p):
            info["fmt"] = p
    info["stem"] = stem
    return info


class GtoStore:
    def __init__(self, path: str):
        self.path = path
        d = os.path.dirname(os.path.abspath(path))
        os.makedirs(d, exist_ok=True)
        self._local = threading.local()
        self.conn.executescript("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;")
        self.conn.executescript(SCHEMA)
        self._hand_order: Dict[str, List[str]] = {}

    @property
    def conn(self) -> sqlite3.Connection:
        c = getattr(self._local, "conn", None)
        if c is None:
            c = sqlite3.connect(self.path, check_same_thread=False, timeout=30)
            c.row_factory = sqlite3.Row
            self._local.conn = c
        return c

    # --- écriture (extraction) ---------------------------------------------
    def begin_sim(self, sim_id: str, meta: dict) -> None:
        self.conn.execute("DELETE FROM nodes WHERE sim_id=?", (sim_id,))
        self.conn.execute("DELETE FROM strategy WHERE sim_id=?", (sim_id,))
        self.conn.execute("DELETE FROM ev WHERE sim_id=?", (sim_id,))
        self.conn.execute("DELETE FROM ranges WHERE sim_id=?", (sim_id,))
        self.conn.execute("DELETE FROM river_cache WHERE sim_id=?", (sim_id,))
        self.upsert_sim(sim_id, dict(meta, status="running"))
        self.conn.commit()

    def upsert_sim(self, sim_id: str, meta: dict) -> None:
        cols = ["cfr", "cfr_bytes", "board", "pot", "stacks", "range_oop", "range_ip", "fmt", "depth", "line",
                "pot_type", "aggressor", "caller", "oop_pos", "ip_pos", "streets", "ev_streets", "tree_info",
                "hand_order", "extracted_at", "status", "seconds", "n_decisions", "flop_key"]
        row = self.conn.execute("SELECT * FROM sims WHERE sim_id=?", (sim_id,)).fetchone()
        cur = dict(row) if row else {}
        for c in cols:
            if c in meta:
                v = meta[c]
                if isinstance(v, (dict, list)):
                    v = json.dumps(v, ensure_ascii=False)
                cur[c] = v
        cur["sim_id"] = sim_id
        keys = ["sim_id"] + cols
        self.conn.execute("INSERT OR REPLACE INTO sims(%s) VALUES (%s)" % (",".join(keys), ",".join("?" * len(keys))),
                          [cur.get(k) for k in keys])

    def add_nodes(self, rows: List[dict]) -> None:
        self.conn.executemany(
            "INSERT OR REPLACE INTO nodes VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [(r["sim_id"], r["node_id"], r["parent_id"], r["depth"], r["street"], r["kind"], r["node_type"], r["actor"],
              r["action"], r["board"], r["pot_oop"], r["pot_ip"], r["pot"], r["n_children"]) for r in rows])

    def add_strategy(self, rows: List[dict]) -> None:
        self.conn.executemany(
            "INSERT OR REPLACE INTO strategy VALUES (?,?,?,?,?,?)",
            [(r["sim_id"], r["node_id"], r["action_idx"], r["action"], r["child_id"], pack(r["freq"])) for r in rows])

    def add_ev(self, rows: List[dict]) -> None:
        self.conn.executemany(
            "INSERT OR REPLACE INTO ev VALUES (?,?,?,?,?,?,?)",
            [(r["sim_id"], r["node_id"], r["action_idx"], r["action"], r["child_id"], pack(r["ev"]),
              pack(r["matchups"]) if r.get("matchups") else None) for r in rows])

    def add_ranges(self, rows: List[dict]) -> None:
        self.conn.executemany(
            "INSERT OR REPLACE INTO ranges VALUES (?,?,?,?)",
            [(r["sim_id"], r["node_id"], r["player"], pack(r["weights"])) for r in rows])

    def commit(self) -> None:
        self.conn.commit()

    # --- lecture ---------------------------------------------------------------
    def sims(self, status: Optional[str] = "ok") -> List[dict]:
        if status:
            rows = self.conn.execute("SELECT * FROM sims WHERE status=? ORDER BY fmt, pot_type, aggressor, caller, board",
                                     (status,)).fetchall()
        else:
            rows = self.conn.execute("SELECT * FROM sims ORDER BY fmt, pot_type, aggressor, caller, board").fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d.pop("hand_order", None)
            d.pop("tree_info", None)
            out.append(d)
        return out

    def sim(self, sim_id: str) -> Optional[dict]:
        r = self.conn.execute("SELECT * FROM sims WHERE sim_id=?", (sim_id,)).fetchone()
        return dict(r) if r else None

    def hand_order(self, sim_id: str) -> List[str]:
        if sim_id not in self._hand_order:
            r = self.conn.execute("SELECT hand_order FROM sims WHERE sim_id=?", (sim_id,)).fetchone()
            self._hand_order[sim_id] = json.loads(r["hand_order"]) if (r and r["hand_order"]) else []
        return self._hand_order[sim_id]

    def node(self, sim_id: str, node_id: str) -> Optional[dict]:
        r = self.conn.execute("SELECT * FROM nodes WHERE sim_id=? AND node_id=?", (sim_id, node_id)).fetchone()
        return dict(r) if r else None

    def children(self, sim_id: str, node_id: str) -> List[dict]:
        rows = self.conn.execute("SELECT * FROM nodes WHERE sim_id=? AND parent_id=? ORDER BY node_id",
                                 (sim_id, node_id)).fetchall()
        return [dict(r) for r in rows]

    def strategy(self, sim_id: str, node_id: str) -> List[dict]:
        rows = self.conn.execute("SELECT action_idx, action, child_id, freq FROM strategy WHERE sim_id=? AND node_id=? "
                                 "ORDER BY action_idx", (sim_id, node_id)).fetchall()
        out = [{"action_idx": r["action_idx"], "action": r["action"], "child_id": r["child_id"], "freq": unpack(r["freq"])}
               for r in rows]
        if not out:
            out = self._from_river_cache(sim_id, node_id, "freq")
        return out

    def ev(self, sim_id: str, node_id: str) -> List[dict]:
        rows = self.conn.execute("SELECT action_idx, action, child_id, ev FROM ev WHERE sim_id=? AND node_id=? "
                                 "ORDER BY action_idx", (sim_id, node_id)).fetchall()
        out = [{"action_idx": r["action_idx"], "action": r["action"], "child_id": r["child_id"], "ev": unpack(r["ev"])}
               for r in rows]
        if not out:
            out = self._from_river_cache(sim_id, node_id, "ev")
        return out

    def range_at(self, sim_id: str, node_id: str, player: str) -> List[float]:
        r = self.conn.execute("SELECT weights FROM ranges WHERE sim_id=? AND node_id=? AND player=?",
                              (sim_id, node_id, player)).fetchone()
        return unpack(r["weights"]) if r else []

    # --- cache river ---------------------------------------------------------
    def river_cached(self, sim_id: str, node_id: str) -> Optional[dict]:
        r = self.conn.execute("SELECT payload FROM river_cache WHERE sim_id=? AND node_id=?", (sim_id, node_id)).fetchone()
        if not r:
            return None
        return json.loads(zlib.decompress(r["payload"]).decode("utf-8"))

    def river_put(self, sim_id: str, node_id: str, payload: dict) -> None:
        blob = zlib.compress(json.dumps(payload).encode("utf-8"), 6)
        self.conn.execute("INSERT OR REPLACE INTO river_cache VALUES (?,?,?,?)", (sim_id, node_id, blob, time.time()))
        self.conn.commit()

    def _from_river_cache(self, sim_id: str, node_id: str, key: str) -> List[dict]:
        c = self.river_cached(sim_id, node_id)
        if not c:
            return []
        return [{"action_idx": i, "action": a["action"], "child_id": a["child_id"], key: a.get(key, [])}
                for i, a in enumerate(c.get("actions", []))]

    def stats(self) -> dict:
        n_sims = self.conn.execute("SELECT COUNT(*) AS n FROM sims WHERE status='ok'").fetchone()["n"]
        n_nodes = self.conn.execute("SELECT COUNT(*) AS n FROM strategy").fetchone()["n"]
        n_cache = self.conn.execute("SELECT COUNT(*) AS n FROM river_cache").fetchone()["n"]
        size = os.path.getsize(self.path) if os.path.exists(self.path) else 0
        return {"sims": n_sims, "strategy_rows": n_nodes, "river_cached": n_cache, "bytes": size, "path": self.path}
