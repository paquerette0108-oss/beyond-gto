"""Service GTO (ancienne base de sims extraites) : index et résumé, lus par l'accueil et le coach.
v0.4.41 : l'explorateur de nœuds, l'évaluation des mains et l'annotation (écran « GTO », trainer) sont retirés."""
from __future__ import annotations

from typing import List, Optional

from . import cards as C
from .store import GtoStore


class GtoService:
    def __init__(self, store_path: str, pio_exe: Optional[str] = None):
        self.store = GtoStore(store_path)
        self.pio_exe = pio_exe
        self._index: Optional[List[dict]] = None

    # --- index -----------------------------------------------------------------
    def index(self, refresh: bool = False) -> List[dict]:
        if self._index is None or refresh:
            self._index = self.store.sims("ok")
            for s in self._index:
                if not s.get("flop_key") and s.get("board"):
                    s["flop_key"] = C.flop_key(s["board"])
        return self._index

    def summary(self) -> dict:
        idx = self.index()
        by = {}
        for s in idx:
            k = "%s · %s · %s" % (s.get("fmt") or "?", s.get("depth") or "?", s.get("line") or "ligne inconnue")
            by[k] = by.get(k, 0) + 1
        st = self.store.stats()
        st["by_line"] = [{"line": k, "flops": v} for k, v in sorted(by.items())]
        st["pio"] = bool(self.pio_exe)
        return st
