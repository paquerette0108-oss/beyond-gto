#!/usr/bin/env python3
"""Exploit Tracker (anciennement Beyond GTO) : passerelle pour les versions 0.5 et 0.6.

Ces versions se mettaient à jour en prenant le code sur le dépôt public. Exploit Tracker est maintenant une app compilée,
livrée par un installeur : ce dépôt ne contient plus que cette petite page, qui explique où télécharger la nouvelle
version. Les mains et les réglages restent dans le dossier de données ; rien n'y est touché.
"""
import argparse
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--data", default=os.path.join(ROOT, "data"))
    ap.add_argument("--no-browser", action="store_true")
    a, _ = ap.parse_known_args()
    from pokerapp.server import serve
    serve(a.data, a.port, not a.no_browser)


if __name__ == "__main__":
    main()
