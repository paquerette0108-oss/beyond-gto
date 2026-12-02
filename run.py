#!/usr/bin/env python3
"""Lance l'application : python run.py [--port 8765] [--data data] [--no-browser]

run.py garde le serveur en vie : après une mise à jour (code de sortie 3), il le relance sur le nouveau code,
sans rouvrir le navigateur. Les autres sorties (fermeture, Ctrl+C, erreur) arrêtent tout, comme avant.
"""
import argparse
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
RESTART = 3


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--data", default=os.path.join(ROOT, "data"))
    ap.add_argument("--no-browser", action="store_true")
    a = ap.parse_args()
    if os.environ.get("POKERAPP_WORKER") == "1":
        from pokerapp.server import serve
        serve(a.data, a.port, not a.no_browser)
        return
    env = dict(os.environ, POKERAPP_WORKER="1")
    args = sys.argv[1:]
    while True:
        try:
            rc = subprocess.call([sys.executable, os.path.join(ROOT, "run.py")] + args, env=env)
        except KeyboardInterrupt:
            return
        if rc != RESTART:
            sys.exit(rc)
        print("Mise à jour installée : redémarrage de l'app…", flush=True)
        if "--no-browser" not in args:
            args = args + ["--no-browser"]


if __name__ == "__main__":
    main()
