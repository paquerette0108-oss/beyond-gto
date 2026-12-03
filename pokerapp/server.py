"""Passerelle : une page qui dit de télécharger Exploit Tracker. Bibliothèque standard seulement, rien d'autre.

N'accepte que les requêtes de la page elle-même (en-tête Host de cet ordinateur, et Origin quand le navigateur l'envoie).
"""
import json
import os
import threading
import time
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import __version__

REPO = "paquerette0108-oss/beyond-gto"
WIN = "https://github.com/%s/releases/latest/download/Exploit-Tracker-Windows.exe" % REPO
MAC = "https://github.com/%s/releases/latest/download/Exploit-Tracker-Mac.dmg" % REPO

PAGE = """<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Exploit Tracker</title><style>
:root{color-scheme:light dark}body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:#f4f5f7;color:#1b1f24}
@media (prefers-color-scheme:dark){body{background:#15181d;color:#e8eaed}.card{background:#1e2228!important}.muted{color:#9aa3ad!important}}
main{max-width:560px;margin:8vh auto;padding:0 16px}.card{background:#fff;border-radius:14px;padding:28px}
h1{font-size:24px;margin:0 0 6px}p{margin:10px 0}.muted{color:#5c6670;font-size:14px}ol{padding-left:20px}li{margin:6px 0}
.btns{display:flex;gap:10px;flex-wrap:wrap;margin:18px 0}a.b,button{font:inherit;font-weight:600;padding:11px 16px;border-radius:10px;border:0;cursor:pointer;text-decoration:none}
a.b{background:#2563eb;color:#fff}button{background:transparent;color:inherit;border:1px solid #8a94a0}
</style></head><body><main><div class="card">
<h1>Beyond GTO s'appelle maintenant Exploit Tracker</h1>
<p>Cette version n'est plus mise à jour. Installe la nouvelle : tes mains, tes réglages et la base du bot sont gardés.</p>
<div class="btns"><a class="b" href="%(win)s">Télécharger pour Windows</a><a class="b" href="%(mac)s">Télécharger pour Mac</a></div>
<ol><li>Télécharge le fichier pour ton ordinateur.</li><li>Clique sur <strong>Quitter</strong> ci-dessous.</li>
<li>Ouvre le fichier téléchargé et installe (sur Mac : glisse Exploit Tracker dans Applications).</li>
<li>Au premier lancement, colle ta clé d'abonnement (BGTO-…). Testeurs : ton code du coach est ta clé.</li></ol>
<div class="btns"><button id="q" type="button">Quitter</button></div>
<p class="muted">Beyond GTO is now Exploit Tracker. Download the new version above, quit this one, then install. Your hands and settings are kept.</p>
</div></main><script>
document.getElementById("q").onclick=function(){fetch("/api/quit",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"}).catch(function(){});
document.querySelector(".card").innerHTML="<h1>Fermé</h1><p>Tu peux fermer cet onglet et installer Exploit Tracker.</p>";};
</script></body></html>""" % {"win": WIN, "mac": MAC}


def already_running(port):
    try:
        with urllib.request.urlopen("http://127.0.0.1:%d/api/update" % port, timeout=1.5) as r:
            return "local" in json.loads(r.read(100_000).decode("utf-8"))
    except Exception:  # noqa: BLE001
        return False


class Handler(BaseHTTPRequestHandler):
    server_version, sys_version = "ExploitTracker", ""

    def log_message(self, *a):
        pass

    def _ok_origin(self):
        port = self.server.server_address[1]
        names = {"127.0.0.1:%d" % port, "localhost:%d" % port}
        if (self.headers.get("Host") or "").lower() not in names:
            return False
        o = self.headers.get("Origin")
        return o is None or o.lower() in {"http://" + n for n in names}

    def _send(self, code, body, ctype):
        b = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if not self._ok_origin():
            return self._send(403, "{}", "application/json")
        if self.path.startswith("/api/"):
            if self.path.startswith("/api/update"):
                return self._send(200, json.dumps({"local": __version__, "passerelle": True}), "application/json")
            return self._send(410, json.dumps({"error": "Installe Exploit Tracker.", "passerelle": True}), "application/json")
        return self._send(200, PAGE, "text/html; charset=utf-8")

    def do_POST(self):
        if not self._ok_origin() or not (self.headers.get("Content-Type") or "").lower().startswith("application/json"):
            return self._send(403, "{}", "application/json")
        if self.path == "/api/quit":
            self._send(200, "{}", "application/json")
            threading.Timer(0.5, lambda: os._exit(0)).start()
            return None
        return self._send(410, json.dumps({"error": "Installe Exploit Tracker.", "passerelle": True}), "application/json")


def serve(data_dir=None, port=8765, open_browser=True):
    url = "http://127.0.0.1:%d/" % port
    if already_running(port):
        if open_browser:
            webbrowser.open(url)
        return
    httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print("Exploit Tracker : ouvre %s pour telecharger la nouvelle version." % url, flush=True)
    if open_browser:
        threading.Thread(target=lambda: (time.sleep(0.8), webbrowser.open(url)), daemon=True).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
