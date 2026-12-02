"""Base GTO : historiques de mains joués par le bot (PioSOLVER), format PokerStars.

Dans chaque main, les deux joueurs qui voient le flop jouent la solution Pio ; chaque fichier impose une ligne
préflop. On garde un échantillon régulier (une main sur k) de chaque fichier pour que chaque flop garde son poids,
et on range tout dans une base à part (data/gto_hh.sqlite), jamais mélangée avec tes mains.
Lue ensuite avec le même moteur de stats que ta base : mêmes définitions, mêmes filtres.

Usage : python -m pokerapp.gtohh <dossier data> <zip|dossier|fichier> [...] [--par-ligne=50000]
"""
from __future__ import annotations

import io
import os
import re
import sys
import time
import zipfile
from typing import Callable, Iterable, Iterator, List, Optional, Tuple

HEADER = re.compile(r"^(PokerStars|Poker) (Zoom )?(Hand|Game) #")
DB_NAME = "gto_hh.sqlite"


def db_path(data_dir: str) -> str:
    return os.path.join(data_dir, DB_NAME)


def open_db(data_dir: str):
    """Base du bot si elle existe et contient des mains, sinon None."""
    from .db import Database
    p = db_path(data_dir)
    if not os.path.exists(p):
        return None
    d = Database(p)
    n = d.conn.execute("SELECT COUNT(*) AS n FROM hands").fetchone()["n"]
    return d if n else None


def _sources(paths: Iterable[str]) -> Iterator[Tuple[str, Callable[[], io.TextIOBase], int]]:
    """(nom, ouvreur de texte) pour chaque fichier d'historique : zips (y compris imbriqués), dossiers, fichiers."""
    for path in paths:
        path = path.strip().strip('"')
        if not path:
            continue
        if os.path.isdir(path):
            for root, _dirs, files in os.walk(path):
                for fn in sorted(files):
                    full = os.path.join(root, fn)
                    if fn.lower().endswith(".zip"):
                        yield from _sources([full])
                    elif fn.lower().endswith(".txt"):
                        yield fn, (lambda f=full: open(f, "r", encoding="utf-8", errors="replace")), os.path.getsize(full)
        elif path.lower().endswith(".zip"):
            yield from _zip_sources(path, zipfile.ZipFile(path))
        elif os.path.isfile(path):
            yield os.path.basename(path), (lambda f=path: open(f, "r", encoding="utf-8", errors="replace")), os.path.getsize(path)


def _zip_sources(name: str, zf: zipfile.ZipFile):
    for info in zf.infolist():
        if info.is_dir():
            continue
        low = info.filename.lower()
        if low.endswith(".zip"):
            inner = zipfile.ZipFile(io.BytesIO(zf.read(info)))
            yield from _zip_sources(info.filename, inner)
        elif low.endswith(".txt"):
            yield info.filename, (lambda i=info, z=zf: io.TextIOWrapper(z.open(i), encoding="utf-8", errors="replace")), info.file_size



def _estimate(opener, size: int, probe: int = 400) -> int:
    """Nombre de mains estimé d'après la taille du fichier et la longueur moyenne des premières mains."""
    n = nbytes = 0
    for block in _sample(opener, 1):
        n += 1
        nbytes += len(block.encode("utf-8", "replace")) + 2
        if n >= probe:
            break
    if not n:
        return 0
    if n < probe:
        return n                              # petit fichier : lu en entier
    return max(n, int(size / (nbytes / float(n))))


def _sample(opener, k: int) -> Iterator[str]:
    """Une main sur k, en flux (les fichiers du bot font des centaines de Mo)."""
    idx = -1
    buf: List[str] = []
    keep = False
    with opener() as fh:
        for line in fh:
            if HEADER.match(line.lstrip("﻿")):
                if keep and buf:
                    yield "".join(buf)
                idx += 1
                keep = idx % k == 0
                buf = [line.lstrip("﻿")] if keep else []
            elif keep:
                buf.append(line)
    if keep and buf:
        yield "".join(buf)


def import_bot(data_dir: str, paths: List[str], per_line: int = 50000, progress: Optional[Callable[[dict], None]] = None) -> dict:
    from .db import Database
    from .parsers import stars_like
    d = Database(db_path(data_dir))
    rep = {"files": 0, "hands_seen": 0, "hands_added": 0, "skipped": 0, "errors": 0, "current": "", "started": time.time(), "done": False}
    for name, opener, size in _sources(paths):
        rep["current"] = name
        total = _estimate(opener, size)       # une seule lecture complète du fichier (l'échantillon)
        if not total:
            continue
        k = max(1, int(round(total / float(per_line))))
        key = re.sub(r"[^A-Za-z0-9]+", "_", os.path.splitext(os.path.basename(name))[0])[:40]
        batch = []
        for block in _sample(opener, k):
            try:
                h, _w = stars_like.parse_block(block, "pokerstars")
            except Exception:  # noqa: BLE001
                h = None
            if h is None:
                rep["errors"] += 1
                continue
            h.hand_id = "%s:%s" % (key, h.hand_id)
            h.site = "gto_bot"
            h.raw = ""                # le texte brut n'est pas utile ici : base plus légère
            for p in h.players:
                p.is_hero = False
            batch.append(h)
            if len(batch) >= 2000:
                r = d.import_hands(batch, file=name)
                rep["hands_added"] += r["added"]
                rep["skipped"] += r["skipped"]
                batch = []
                d.checkpoint()
                if progress:
                    progress(dict(rep))
        if batch:
            r = d.import_hands(batch, file=name)
            rep["hands_added"] += r["added"]
            rep["skipped"] += r["skipped"]
        rep["files"] += 1
        rep["hands_seen"] += total            # estimation
        if progress:
            progress(dict(rep))
    # aucun hero dans la base du bot : tous les joueurs sont « le pool » du bot
    d.conn.execute("UPDATE decisions SET is_hero=0, hero_in_hand=0")
    d.conn.execute("UPDATE hand_players SET is_hero=0, hero_in_hand=0")
    d.conn.execute("UPDATE hands SET hero=NULL, hero_net_bb=NULL, hero_cards=NULL")
    d.conn.commit()
    d.checkpoint(full=True)
    d.touch()
    rep["done"] = True
    rep["current"] = ""
    rep["hands_in_db"] = d.conn.execute("SELECT COUNT(*) AS n FROM hands").fetchone()["n"]
    if progress:
        progress(dict(rep))
    return rep


def stats(data_dir: str) -> dict:
    d = open_db(data_dir)
    if not d:
        return {"loaded": False, "hands": 0}
    n = d.conn.execute("SELECT COUNT(*) AS n FROM hands").fetchone()["n"]
    lines = d.conn.execute(
        "SELECT pot_type, position, opp_pos, COUNT(DISTINCT hand_id) AS n FROM decisions WHERE street=1 AND is_pfa=1 AND n_flop=2 "
        "GROUP BY 1,2,3 ORDER BY 1,2,3").fetchall()
    return {"loaded": True, "hands": n, "lines": [dict(r) for r in lines]}


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    opts = dict(a[2:].split("=", 1) for a in sys.argv[1:] if a.startswith("--") and "=" in a)
    if len(args) < 2:
        print(__doc__)
        sys.exit(1)
    res = import_bot(args[0], args[1:], per_line=int(opts.get("par-ligne", 50000)),
                     progress=lambda r: print("%s : %d mains gardées" % (r["current"] or "fin", r["hands_added"]), flush=True))
    print(res)
