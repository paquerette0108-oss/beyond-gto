"""Références GTO pour les stats postflop, calculées depuis les sims extraites.

Pour chaque sim, on lit les nœuds clés de l'arbre (c-bet, réponse au c-bet, donk, stab, barrel,
réponse au barrel, c-bet retardé, probe) et on pondère la stratégie par la range du joueur qui
agit à ce nœud. Une référence = moyenne des sims (chaque flop compte autant), par ligne et globale.
Le résultat par sim est mis en cache dans l'entrepôt (table sim_refstats).
"""
from __future__ import annotations

import json
import re
from typing import Dict, List, Optional, Tuple

from ..stats import BUCKET_LABEL
from .store import GtoStore

REF_CODES = ["cbet_flop", "fold_vs_cbet_flop", "call_cbet_flop", "raise_cbet_flop", "donk_flop", "stab_flop",
             "checkraise_flop", "fold_vs_bet_flop", "barrel_turn", "fold_vs_barrel_turn", "delayed_cbet", "probe_turn",
             "fold_vs_bet_turn", "afq"]


def _bucket(size_pct: float) -> str:
    if size_pct <= 0.40:
        return "S"
    if size_pct <= 0.60:
        return "M"
    if size_pct <= 0.85:
        return "L"
    if size_pct <= 1.20:
        return "XL"
    return "OB"


class _Acc:
    """Accumulateur k/n pondérés par la range, global et par taille de mise."""

    def __init__(self):
        self.n: Dict[str, float] = {}
        self.k: Dict[str, float] = {}
        self.bn: Dict[Tuple[str, str], float] = {}
        self.bk: Dict[Tuple[str, str], float] = {}

    def add(self, code: str, n: float, k: float, bucket: Optional[str] = None):
        self.n[code] = self.n.get(code, 0.0) + n
        self.k[code] = self.k.get(code, 0.0) + k
        if bucket:
            self.bn[(code, bucket)] = self.bn.get((code, bucket), 0.0) + n
            self.bk[(code, bucket)] = self.bk.get((code, bucket), 0.0) + k

    def result(self) -> dict:
        out = {}
        for code, n in self.n.items():
            if n > 0:
                out[code] = {"pct": self.k[code] / n, "mass": n}
        buckets = {}
        for (code, b), n in self.bn.items():
            if n > 0:
                buckets.setdefault(code, {})[b] = {"pct": self.bk[(code, b)] / n, "mass": n}
        return {"stats": out, "by_bucket": buckets}


def _node_freqs(store: GtoStore, sim_id: str, node_id: str, nd: dict) -> Tuple[List[float], List[dict], float]:
    """Range de l'acteur, stratégie par action, masse totale."""
    rng = store.range_at(sim_id, node_id, nd["actor"])
    strat = store.strategy(sim_id, node_id)
    if not rng or not strat:
        return [], [], 0.0
    mass = sum(rng)
    acts = []
    for r in strat:
        w = sum(a * b for a, b in zip(rng, r["freq"])) if r["freq"] else 0.0
        acts.append({"action": r["action"], "child_id": r["child_id"], "w": w})
    return rng, acts, mass


def _is_bet(action: str) -> bool:
    return bool(re.match(r"^b\d+(\.\d+)?$", action))


def _bet_amount(action: str) -> float:
    return float(action[1:])


def sim_refstats(store: GtoStore, sim: dict) -> dict:
    sim_id = sim["sim_id"]
    pfa_oop = (sim.get("aggressor") or "") == (sim.get("oop_pos") or "") and bool(sim.get("aggressor"))
    acc = _Acc()
    root = store.node(sim_id, "r:0")
    if not root or root["kind"] != "decision":
        return acc.result()

    def decision(node_id: str, code_bet: Optional[str], code_face: Optional[Tuple[str, str, str]] = None,
                 bet_size_base: Optional[float] = None, facing_bucket: Optional[str] = None):
        """Enregistre au nœud : la fréquence de mise (code_bet) et/ou la réponse face à une mise
        (code_face = (fold, call, raise)). Renvoie les actions avec leur masse."""
        nd = store.node(sim_id, node_id)
        if not nd or nd["kind"] != "decision":
            return nd, []
        rng, acts, mass = _node_freqs(store, sim_id, node_id, nd)
        if mass <= 0:
            return nd, []
        pot = nd.get("pot") or 0.0
        if code_bet:
            for a in acts:
                if _is_bet(a["action"]):
                    b = _bucket(_bet_amount(a["action"]) / pot) if pot else None
                    acc.add(code_bet, 0.0, a["w"], b)      # k par taille
                    if b:
                        acc.add(code_bet + "@size", a["w"], a["w"], b)  # répartition des tailles choisies
            acc.add(code_bet, mass, 0.0)
            acc.add("afq", mass, sum(a["w"] for a in acts if _is_bet(a["action"])))
        if code_face:
            fold_code, call_code, raise_code = code_face
            wf = sum(a["w"] for a in acts if a["action"] == "f")
            wc = sum(a["w"] for a in acts if a["action"] == "c")
            wr = sum(a["w"] for a in acts if _is_bet(a["action"]))
            if fold_code:
                acc.add(fold_code, mass, wf, facing_bucket)
            if call_code:
                acc.add(call_code, mass, wc, facing_bucket)
            if raise_code:
                acc.add(raise_code, mass, wr, facing_bucket)
            acc.add("afq", mass - wf, wr)  # AFq : (bet+raise)/(bet+raise+call)
        return nd, acts

    def turn_nodes(chance_id: str) -> List[str]:
        return [k["node_id"] for k in store.children(sim_id, chance_id)]

    if not pfa_oop:
        # --- SRP où l'agresseur est IP (ex. BTN vs BB) ---------------------------------------
        nd, acts = decision("r:0", "donk_flop")                                  # OOP : donk ou check
        _, acts_ip = decision("r:0:c", "cbet_flop")                              # IP après check : c-bet
        for a in acts_ip:
            if _is_bet(a["action"]):
                pot = (store.node(sim_id, "r:0:c") or {}).get("pot") or 1.0
                b = _bucket(_bet_amount(a["action"]) / pot)
                decision(a["child_id"], None, ("fold_vs_cbet_flop", "call_cbet_flop", "raise_cbet_flop"), facing_bucket=b)
                decision(a["child_id"], None, ("fold_vs_bet_flop", None, "checkraise_flop"), facing_bucket=b)
                # c-bet payé → turn : OOP check, IP barrel
                for t in turn_nodes(a["child_id"] + ":c"):
                    _, acts_oop = decision(t, None)
                    _, acts_b = decision(t + ":c", "barrel_turn")
                    for ab in acts_b:
                        if _is_bet(ab["action"]):
                            potb = (store.node(sim_id, t + ":c") or {}).get("pot") or 1.0
                            decision(ab["child_id"], None, ("fold_vs_barrel_turn", None, None), facing_bucket=_bucket(_bet_amount(ab["action"]) / potb))
                            decision(ab["child_id"], None, ("fold_vs_bet_turn", None, None), facing_bucket=_bucket(_bet_amount(ab["action"]) / potb))
        # check / check → turn : OOP probe, IP c-bet retardé
        for t in turn_nodes("r:0:c:c"):
            decision(t, "probe_turn")
            decision(t + ":c", "delayed_cbet")
    else:
        # --- pot où l'agresseur est OOP (ex. 3BP BB vs BTN) -------------------------------------
        nd, acts = decision("r:0", "cbet_flop")                                  # OOP : c-bet
        pot0 = (nd or {}).get("pot") or 1.0
        for a in acts:
            if _is_bet(a["action"]):
                b = _bucket(_bet_amount(a["action"]) / pot0)
                decision(a["child_id"], None, ("fold_vs_cbet_flop", "call_cbet_flop", "raise_cbet_flop"), facing_bucket=b)
                decision(a["child_id"], None, ("fold_vs_bet_flop", None, None), facing_bucket=b)
                for t in turn_nodes(a["child_id"] + ":c"):
                    _, acts_b = decision(t, "barrel_turn")
                    for ab in acts_b:
                        if _is_bet(ab["action"]):
                            potb = (store.node(sim_id, t) or {}).get("pot") or 1.0
                            decision(ab["child_id"], None, ("fold_vs_barrel_turn", None, None), facing_bucket=_bucket(_bet_amount(ab["action"]) / potb))
                            decision(ab["child_id"], None, ("fold_vs_bet_turn", None, None), facing_bucket=_bucket(_bet_amount(ab["action"]) / potb))
        # OOP check → IP stab ; IP stab → OOP check-raise
        _, acts_ip = decision("r:0:c", "stab_flop")
        for a in acts_ip:
            if _is_bet(a["action"]):
                pot = (store.node(sim_id, "r:0:c") or {}).get("pot") or 1.0
                decision(a["child_id"], None, ("fold_vs_bet_flop", None, "checkraise_flop"), facing_bucket=_bucket(_bet_amount(a["action"]) / pot))
        for t in turn_nodes("r:0:c:c"):
            decision(t, "delayed_cbet")
            decision(t + ":c", "probe_turn")
    return acc.result()


def ensure_table(store: GtoStore) -> None:
    store.conn.execute("CREATE TABLE IF NOT EXISTS sim_refstats (sim_id TEXT PRIMARY KEY, json TEXT, computed_at REAL)")
    store.conn.commit()


def compute_missing(store: GtoStore, limit: Optional[int] = None) -> int:
    import time
    ensure_table(store)
    done = {r["sim_id"] for r in store.conn.execute("SELECT sim_id FROM sim_refstats").fetchall()}
    n = 0
    for sim in store.sims("ok"):
        if sim["sim_id"] in done:
            continue
        res = sim_refstats(store, sim)
        store.conn.execute("INSERT OR REPLACE INTO sim_refstats VALUES (?,?,?)", (sim["sim_id"], json.dumps(res), time.time()))
        n += 1
        if limit and n >= limit:
            break
    store.conn.commit()
    return n


def references(store: GtoStore, pot_type: Optional[str] = None, line: Optional[str] = None, fmt: Optional[str] = None) -> dict:
    """Références agrégées : {code: {pct, n_sims, lines, by_bucket: {bucket: pct}}}."""
    ensure_table(store)
    sims = {s["sim_id"]: s for s in store.sims("ok")}
    rows = store.conn.execute("SELECT sim_id, json FROM sim_refstats").fetchall()
    agg: Dict[str, List[float]] = {}
    agg_b: Dict[Tuple[str, str], List[float]] = {}
    lines: Dict[str, set] = {}
    size_mix: Dict[Tuple[str, str], List[float]] = {}
    n_used = 0
    for r in rows:
        sim = sims.get(r["sim_id"])
        if not sim:
            continue
        if pot_type and pot_type != "all" and sim.get("pot_type") != pot_type:
            continue
        if line and line != "all" and sim.get("line") != line:
            continue
        if fmt and fmt != "all" and sim.get("fmt") and sim.get("fmt") != fmt:
            continue
        n_used += 1
        d = json.loads(r["json"])  # table refstats (texte, pas les mains)
        for code, v in d["stats"].items():
            if code.endswith("@size"):
                continue
            agg.setdefault(code, []).append(v["pct"])
            lines.setdefault(code, set()).add(sim.get("line") or "?")
        for code, bs in d["by_bucket"].items():
            for b, v in bs.items():
                if code.endswith("@size"):
                    size_mix.setdefault((code[:-5], b), []).append(v["mass"])
                else:
                    agg_b.setdefault((code, b), []).append(v["pct"])
    out = {}
    for code, vals in agg.items():
        out[code] = {"pct": sum(vals) / len(vals), "n_sims": len(vals), "lines": sorted(lines.get(code, [])),
                     "by_bucket": {b: {"pct": sum(v) / len(v), "n_sims": len(v), "label": BUCKET_LABEL.get(b, b)}
                                   for (c, b), v in agg_b.items() if c == code}}
    # répartition des tailles de c-bet / barrel choisies (part de chaque taille)
    for code in ("cbet_flop", "barrel_turn", "stab_flop", "probe_turn", "delayed_cbet", "donk_flop"):
        tot = sum(sum(v) for (c, b), v in size_mix.items() if c == code)
        if tot > 0 and code in out:
            out[code]["size_mix"] = {b: {"share": sum(v) / tot, "label": BUCKET_LABEL.get(b, b)} for (c, b), v in size_mix.items() if c == code}
    return {"refs": out, "n_sims": n_used}
