"""Serveur local : API JSON + fichiers statiques de l'interface. Bibliothèque standard uniquement."""
from __future__ import annotations

import json
import mimetypes
mimetypes.add_type("font/woff", ".woff")   # v0.4.35 : polices embarquées (web/fonts)
import os
import re
import sys
import threading
import time
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import players as P
from . import stats as S
from .chat import coach as CH
from .chat.coach import Coach
from .db import Database
from .gto import refstats as RS
from .gto.lookup import GtoService

ROOT = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(ROOT, "web")
CLIENT_SETTINGS = ("lang", "hero_names", "display", "tz_offset_min", "theme", "watch_dirs", "watch_interval")
ADMIN_SETTINGS = ("anthropic_api_key", "chat_model", "pio_exe", "gto_store", "sims_dir", "player_rules", "admin_pin", "coach_daily_limit",
                  "coach_relay_url")
PRESET_ADMIN = ("anthropic_api_key", "chat_model", "coach_daily_limit", "coach_relay_url")   # posés par l'installeur (v0.5.2, relais v0.5.4)
PRESET_SECRET = ("anthropic_api_key", "update_token")                    # jamais recopiés dans preset.applied.json
POPS = ("pool", "reg", "fish", "other", "selection", "gto")


class App:
    def __init__(self, data_dir: str):
        self.data_dir = os.path.abspath(data_dir)
        os.makedirs(self.data_dir, exist_ok=True)
        self.db = Database(os.path.join(self.data_dir, "hero.sqlite"))
        self.lock = threading.Lock()
        self._gto = None
        self._refs_cache = {}
        self.coach = Coach(self.db, self.gto(), lambda: self.refs()["refs"])
        # les outils du coach lisent les mêmes routes que l'interface (mêmes chiffres, même cache)
        self.coach.runner.api = lambda path, q: self.handle("GET", path, {k: [str(v)] for k, v in (q or {}).items()}, None)
        self.import_state = {"running": False, "report": None}
        self.gtohh_state = {"running": False, "report": None}
        self.simul_state = {"running": False, "step": "", "done": 0, "total": 0, "current": "", "error": None}
        self._gdb = None
        self._spot_cache = {}   # onglets par spot : résultats gardés tant que la base ne change pas
        self._res = None        # onglet Résultats : la base en colonnes (voir results_base)
        self._res_vs = None
        self._res_lock = threading.Lock()
        self.watch_state = {"last_run": None, "last_added": 0, "total_added": 0, "errors": [], "running": False}
        threading.Thread(target=self._watch_loop, daemon=True).start()
        if self.db.conn.execute("SELECT COUNT(*) AS n FROM player_cat").fetchone()["n"] == 0 and self.db.overview()["total_hands"]:
            P.refresh_categories(self.db)
        elif self.db.get_setting("cat_version") != P.CAT_VERSION and self.db.overview()["total_hands"]:
            from . import aliases as AL
            AL.migrate_legacy_manual(self.db)        # tes anciennes catégories manuelles passent dans l'onglet Aliases
            P.refresh_categories(self.db)            # nouvelles règles (sièges anonymes, alias) : le pool des regs est recalculé
        self.db.set_setting("cat_version", P.CAT_VERSION)
        # all-in EV : calculée une fois, gardée sur disque, complétée après chaque import
        from . import allinev as AE
        self.evc = AE.EvCache(self.data_dir)
        self.ev_refresh()
        # ta range par type de main : la composition du bot aux nœuds bet / check fréquents, calculée une fois en fond
        threading.Thread(target=self._warm_seg, daemon=True).start()

    def _warm_seg(self):
        try:
            from . import spots as SP
            g = self.gdb()
            if g is not None:
                if not SP.real_ready(g):    # réalisation de tes airs (mesurée sur le bot) : quelques minutes, une seule fois
                    SP.real_table(g)
                    self._spot_cache.clear()        # les verdicts déjà affichés sans elle sont recalculés
                SP.warm_seg_cache(g)
        except Exception:   # noqa: BLE001 — un cache manquant se calcule à la demande
            pass

    def ev_refresh(self):
        if not self.evc.state["running"]:
            threading.Thread(target=self.evc.refresh, args=(self.db,), daemon=True).start()

    # --- Résultats : toutes tes mains en colonnes compactes, gardées tant qu'aucune main n'arrive (et que l'all-in EV
    # ne bouge pas) ; un filtre de la page n'additionne ensuite que quelques milliers de cases
    def results_base(self):
        from . import results as RX
        ev = self.evc.adjust()
        sig = (self.db.data_gen, len(ev))
        with self._res_lock:
            if self._res is None or self._res[0] != sig:
                self._res = (sig, RX.Base(self.db, ev), RX.play_stats(self.db))
            return self._res

    def results_vs(self):
        from . import results as RX
        with self._res_lock:
            if self._res_vs is None or self._res_vs[0] != self.db.data_gen:
                self._res_vs = (self.db.data_gen, RX.vs_base(self.db))
            return self._res_vs[1]

    # --- services -------------------------------------------------------------------
    def gto(self):
        path = self.db.get_setting("gto_store") or os.path.join(self.data_dir, "gto", "gto.sqlite")
        pio = self.db.get_setting("pio_exe") or None
        if self._gto is None or self._gto.store.path != path or self._gto.pio_exe != pio:
            self._gto = GtoService(path, pio)
            self._refs_cache = {}
            if hasattr(self, "coach"):
                self.coach.runner.gto = self._gto
        return self._gto

    def refs(self, pot_type="all", line="all") -> dict:
        """Références GTO (mises en cache, recalculées quand l'entrepôt change)."""
        g = self.gto()
        key = (pot_type, line, g.store.stats()["sims"])
        hit = self._refs_cache.get(key)
        if hit is None:
            try:
                RS.compute_missing(g.store, limit=50)
                hit = RS.references(g.store, pot_type if pot_type != "all" else None, line if line != "all" else None)
            except Exception:
                hit = {"refs": {}, "n_sims": 0}
            self._refs_cache[key] = hit
        return hit

    def gdb(self):
        """Base GTO des HH du bot (data/gto_hh.sqlite), ou None si elle n'est pas importée."""
        if self._gdb is None:
            from . import gtohh
            self._gdb = gtohh.open_db(self.data_dir)
        return self._gdb

    def _gtohh_thread(self, paths, per_line):
        from . import gtohh
        try:
            def prog(r):
                self.gtohh_state["report"] = r
            rep = gtohh.import_bot(self.data_dir, paths, per_line=per_line, progress=prog)
            self._gdb = None
            self._gdb_hands = None
            self.gtohh_state = {"running": False, "report": rep}
        except Exception as e:  # noqa: BLE001
            self.gtohh_state = {"running": False, "report": dict(self.gtohh_state.get("report") or {}, error=str(e))}

    def _simul_thread(self, paths, build):
        """Simulateur : mains du bot (une fois, depuis ses archives), puis tes exploits contre tes regs sur tous les matchups."""
        from . import simul as SM
        try:
            def prog(r):
                self.simul_state.update(r)
            if build and paths:
                self.simul_state.update(step="mains du bot", done=0, total=0, current="")
                SM.build_cache(self.data_dir, paths, log=lambda m: self.simul_state.update(current=m))
            g = self.gdb()
            if g is None:
                raise RuntimeError("base GTO du bot absente : importe d'abord les HH du bot")
            SM.compute_all(self.db, g, self.data_dir, progress=prog)
            self._spot_cache.clear()
            self.simul_state = {"running": False, "step": "fini", "done": 0, "total": 0, "current": "", "error": None}
        except Exception as e:  # noqa: BLE001
            self.simul_state = dict(self.simul_state, running=False, error=str(e)[:300])

    def bot_archives(self):
        """Archives du bot trouvées à côté de l'app (dossier bot/) : SRP hh.zip, 3B hh.zip."""
        here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        out = []
        for d in (os.path.join(here, "bot"), os.path.join(self.data_dir, "bot")):
            if os.path.isdir(d):
                out += [os.path.join(d, x) for x in sorted(os.listdir(d)) if x.lower().endswith(".zip")]
        return out

    # --- mises à jour (v0.5.1, Réglages) : le code vient du dépôt GitHub, data/ n'est jamais touché ----------------
    def update_busy(self) -> str:
        """Ce qui empêche de redémarrer maintenant (un calcul ou un import serait coupé)."""
        if self.import_state.get("running"):
            return "un import de mains est en cours"
        if self.gtohh_state.get("running"):
            return "l'import de la base du bot est en cours"
        if self.simul_state.get("running"):
            return "le simulateur d'exploits calcule"
        if self.watch_state.get("running"):
            return "l'import automatique tourne"
        return ""

    def update_route(self, method: str, path: str, body: dict):
        from . import __version__
        from . import updater as UP
        root = os.path.dirname(ROOT)
        can_restart = os.environ.get("POKERAPP_WORKER") == "1"     # lancé par run.py (v0.5.1+), qui relance après le code 3
        try:
            if path == "/api/update":
                return {"local": UP.read_version(root, __version__), "config": UP.public_cfg(UP.load_cfg(self.data_dir)),
                        "sauvegardes": UP.list_backups(self.data_dir), "redemarrage_auto": can_restart,
                        "occupe": self.update_busy()}
            if method != "POST":
                return {"error": "POST attendu : %s" % path}
            if path == "/api/update/config":
                return {"ok": True, "config": UP.save_cfg(self.data_dir, body or {})}
            if path == "/api/update/check":
                return UP.check(root, self.data_dir, __version__)
            if path in ("/api/update/apply", "/api/update/rollback"):
                busy = self.update_busy()
                if busy:
                    return {"ok": False, "erreur": "Pas maintenant : %s. Réessaie quand c'est fini." % busy}
                with self.lock:
                    if path.endswith("apply"):
                        rep = UP.apply(root, self.data_dir, __version__)
                    else:
                        rep = UP.rollback(root, self.data_dir, (body or {}).get("fichier"))
                if rep.get("redemarrage"):
                    rep["redemarrage"] = can_restart
                    if can_restart:
                        UP.restart_later(1.0)
                return rep
        except UP.UpdateError as e:
            return {"ok": False, "erreur": str(e)}
        return {"error": "route inconnue : %s" % path}

    # --- routes -----------------------------------------------------------------------
    def handle(self, method: str, path: str, query: dict, body):
        q = {k: v[0] for k, v in query.items()}
        site = q.get("site", "all")
        variant = q.get("variant", "all")
        pop = q.get("pop", "reg")
        if pop not in POPS:
            pop = "reg"
        me = P.valid_subject(q.get("me"))      # le joueur analysé à ta place (alias, groupe, ★, pseudo, fish), sinon toi

        def f():
            return {k: q[k] for k in ("site", "variant", "position", "n_active", "n_dealt", "vs_hero", "facing_bucket",
                                      "in_position", "from_ts", "to_ts", "pot_type", "include_hu", "role") if q.get(k) not in (None, "", "all")}

        if path == "/api/update" or path.startswith("/api/update/"):
            return self.update_route(method, path, body)
        if path == "/api/overview":
            ov = self.db.overview()
            from . import __version__
            ov["app_version"] = __version__
            ov["gto"] = self.gto().summary()
            g = self.gdb()
            if g is not None and getattr(self, "_gdb_hands", None) is None:
                self._gdb_hands = g.conn.execute("SELECT COUNT(*) AS n FROM hands").fetchone()["n"]
            ov["gtohh"] = {"loaded": g is not None, "hands": getattr(self, "_gdb_hands", 0) if g is not None else 0}
            _cs = self.coach.status()
            ov["chat"] = {"online": _cs["online"], "relay": _cs["relay"], "mode": _cs["mode"], "model": self.coach.model(), "quota": self.coach.quota()}
            ov["import"] = self.import_state
            ov["players"] = {s: P.summary(self.db, s) for s in ov["sites"]}
            ov["settings"] = self.client_settings()
            ov["version"] = self.db.version
            return ov
        who_a = q.get("a", "hero")
        if who_a != "hero" and who_a not in POPS:
            who_a = P.valid_subject(who_a)
        if path == "/api/preflop_matrix":
            from . import preflop as PF
            out = S.preflop_matrix(self.db, f(), pop, who_a)   # who_a : toi, ou le joueur analysé (sorti des regs comparés)
            # la GTO du bot (≈), lue dans ses fichiers de mains ; NLHE seulement
            if variant not in ("all", "NLHE"):
                out["gto"] = {"available": False}
            else:   # tes ranges GTO Wizard si tu les as importées, sinon l'estimation tirée des mains du bot
                gw = PF.gtow_load(self.data_dir)
                out["gto"] = PF.gtow_matrix(gw) if gw else PF.gto_matrix(PF.gto_ranges(self.gdb()))
            return out
        if path == "/api/preflop_range":
            from . import preflop as PF
            nl = variant in ("all", "NLHE")
            return PF.range_view(self.db, self.gdb() if nl else None, f(), pop, who_a, q.get("kind", "open"), q.get("key", "BTN"), self.data_dir if nl else None)
        if path in ("/api/results/full", "/api/results/players"):
            from . import results as RX
            stakes = []
            for x in (q.get("stakes") or "").split(","):
                try:
                    stakes.append(float(x))
                except ValueError:
                    pass

            def num(k, d):
                try:
                    return int(float(q.get(k, d)))
                except (TypeError, ValueError):
                    return d
            if path == "/api/results/players":
                return RX.vs_players(self.db, self.results_vs(), site, variant, stakes or None)
            _, base, play = self.results_base()
            out = RX.full(self.db, base, play, site, variant, stakes or None, num("tz_std", 60), num("tz_dst", 120), num("points", 3000))
            out["ev_state"] = dict(self.evc.state)
            return out
        # --- joueurs
        # --- Aliases : tes personnes (pseudos regroupés), tes catégories, tes joueurs sauvegardés, tes groupes
        if path.startswith("/api/aliases"):
            from . import aliases as AL
            ver = self.db.version

            def rows():
                return AL.pseudo_rows(self.db)        # le gros calcul est gardé tant qu'aucune main n'arrive
            if path == "/api/aliases/act" and method == "POST":
                with self.lock:
                    res = AL.act(self.db, body or {})
                    if res.get("ok"):
                        if res.get("recat"):
                            P.refresh_categories(self.db)     # le pool des regs change partout (caches invalidés)
                        else:
                            self.db.touch()
                return res
            if path == "/api/aliases/subjects":
                return AL.subjects(self.db)
            if path == "/api/aliases/players":
                rs = rows()
                return AL.search(rs, AL.persons(self.db, rs), q.get("q", ""), q.get("site", "all"), q.get("cat", "all"),
                                 int(q.get("min_hands", 1) or 1), q.get("order", "hands"), int(q.get("limit", 200) or 200), int(q.get("offset", 0) or 0),
                                 ranges={k: q.get(k, "") for k in AL.STAT_KEYS})
            if path == "/api/aliases/fish":
                from . import results as RX
                key = ("fish_ov", ver, self.db.data_gen)
                hit = self._spot_cache.get(key)
                if hit is None:
                    hit = AL.fish_overview(self.db, rows(), RX.vs_players(self.db, self.results_vs(), "all", "all", None, min_hands=1, min_pots=1, limit=100000))
                    self._spot_cache[key] = hit
                return hit
            if path == "/api/aliases/spots":
                key = ("alias_spots", ver, q.get("who", ""), q.get("site", ""), q.get("variant", ""))
                hit = self._spot_cache.get(key)
                if hit is None:
                    who = q.get("who", "")
                    if not (who.startswith("person:") or who.startswith("group:") or who.startswith("players:")):
                        return {"error": "joueur inconnu"}
                    hit = {"spots": AL.player_spots(self.db, f(), who)}
                    self._spot_cache[key] = hit
                return hit
            return AL.overview(self.db, rows())
        if path == "/api/players/refresh" and method == "POST":
            if (body or {}).get("rules"):
                r = {k: v for k, v in P.rules(self.db).items() if k in P.DEFAULT_RULES}
                r.update(body["rules"])                   # garde les réglages de l'onglet Aliases (sièges anonymes)
                self.db.set_setting("player_rules", r)
            return P.refresh_categories(self.db)
        if path == "/api/hand_replay":
            # une main pour le replayer : sièges, stacks, actions, board, cartes connues, gains ; texte brut à part
            h = self.db.hand(q.get("id", ""))
            if not h:
                return {"error": "main inconnue"}
            heroes = [d for d in h.get("decisions", []) if d.get("is_hero")]
            flop = next((d for d in heroes if d.get("street") == 1), None)
            return {"hand": {k: h.get(k) for k in ("hand_id", "site", "variant", "currency", "sb", "bb", "ante", "max_seats", "table", "ts", "tz",
                                                   "button_seat", "board", "pot_total", "rake", "players", "actions")},
                    "raw": h.get("raw") or "",
                    "spot": {"pot_type": flop.get("pot_type"), "position": flop.get("position"), "opp_pos": flop.get("opp_pos")} if flop else None,
                    "hero_decisions": [{"seq": d["seq"], "street": d["street"], "line": d.get("line") or "", "facing": d.get("facing") or "",
                                        "action": d.get("action")} for d in heroes]}
        # --- coach : code d'accès du joueur (version publique, v0.5.4)
        if path == "/api/coach":
            if method == "POST":
                code = str((body or {}).get("code") or "").strip()
                if not code:
                    self.db.set_setting("coach_code", "")
                    self.coach._client = None
                    return {"ok": True, "status": self.coach_public()}
                url, _ = self.coach.relay()
                chk = CH.check_relay_code(url, code)
                if chk.get("ok"):
                    self.db.set_setting("coach_code", code)
                    self.coach._client = None
                return dict(chk, status=self.coach_public())
            return self.coach_public()
        if path == "/api/quit" and method == "POST":
            # « Quitter Beyond GTO » : surtout utile sur Mac, où l'app tourne sans fenêtre noire
            threading.Timer(0.5, lambda: os._exit(0)).start()
            return {"ok": True}
        # --- chat
        if path == "/api/chat" and method == "POST":
            return self.coach.ask(body.get("conv_id", "default"), body.get("message", ""), body.get("context"))
        if path == "/api/chat/reset" and method == "POST":
            self.coach.reset(body.get("conv_id", "default"))
            return {"ok": True}
        # --- import / réglages
        if path == "/api/import" and method == "POST":
            p = (body or {}).get("path", "")
            if not p or not os.path.exists(p):
                return {"error": "chemin introuvable : %s" % p}
            if self.import_state["running"]:
                return {"error": "un import est déjà en cours"}
            self.import_state = {"running": True, "report": None, "path": p}
            threading.Thread(target=self._import_thread, args=(p,), daemon=True).start()
            return {"started": True}
        if path == "/api/import/status":
            return self.import_state
        # --- onglets par spot (matchups) et base GTO du bot
        if path == "/api/gaps":
            from . import spots as SP
            g = self.gdb()
            gq = {k: v for k, v in q.items() if k in ("site", "variant", "pop")}
            gme = me
            key = ("/api/gaps", tuple(sorted(gq.items())), self.db.version, id(g)) + ((gme,) if gme != "hero" else ())
            hit = self._spot_cache.get(key)
            if hit is None:
                hit = SP.gaps(self.db, g, f(), pop=pop, me=gme)      # v0.5 : les écarts « sans enjeu » y sont marqués (simulateur)
                self._spot_cache[key] = hit
            return {k: v for k, v in hit.items() if k != "leak_specs"}
        if path == "/api/simul/status":
            from . import simul as SM
            r = SM.load_results(self.data_dir)
            return dict(self.simul_state, lignes=SM.available(self.data_dir), archives=self.bot_archives(),
                        resultats=None if r is None else {"date": r.get("date"), "mains": r.get("mains"), "banc": r.get("banc"),
                                                          "regles": sum(1 for x in r.get("regles") or [] if x.get("level") in ("ordre", "conseil")),
                                                          "river": sum(1 for x in r.get("river") or [] if x.get("retenu"))})
        if path == "/api/simul/results":
            from . import simul as SM
            r = SM.load_results(self.data_dir)
            if r is None:
                return {"available": False}
            return {"available": True, "date": r.get("date"), "mains": r.get("mains"), "banc": r.get("banc"),
                    "regles": [dict(x, detail=x["detail"][:12]) for x in r.get("regles") or [] if x.get("retenu")],
                    "river": [x for x in r.get("river") or []]}
        if path in ("/api/simul/build", "/api/simul/compute") and method == "POST":
            from . import simul as SM
            if self.simul_state["running"]:
                return {"error": "le simulateur tourne déjà"}
            paths = [x for x in ((body or {}).get("paths") or self.bot_archives()) if x and os.path.exists(x)]
            build = path == "/api/simul/build"
            if build and not paths:
                return {"error": "archives du bot introuvables (SRP hh.zip, 3B hh.zip) : choisis-les"}
            if not build and not SM.available(self.data_dir):
                return {"error": "mains du bot pas encore construites"}
            self.simul_state = {"running": True, "step": "démarrage", "done": 0, "total": 0, "current": "", "error": None}
            threading.Thread(target=self._simul_thread, args=(paths, build), daemon=True).start()
            return {"started": True}
        if path in ("/api/work", "/api/work/session"):
            # onglet Sessions : suivi du travail sur les leaks (périodes, sessions, mains à revoir)
            from . import spots as SP
            from . import worklog as WL
            from . import myexploits as MX
            import json as _json
            g = self.gdb()
            gq = {k: v for k, v in q.items() if k in ("site", "variant", "pop")}
            gkey = ("/api/gaps", tuple(sorted(gq.items())), self.db.version, id(g))
            gg = self._spot_cache.get(gkey)
            if gg is None:
                gg = SP.gaps(self.db, g, f(), pop=pop)
                self._spot_cache[gkey] = gg
            key = (path, tuple(sorted(q.items())), self.db.version, id(g), _json.dumps(MX.load(self.db), sort_keys=True))
            hit = self._spot_cache.get(key)
            if hit is None:
                if path == "/api/work":
                    hit = WL.overview(self.db, g, f(), pop=pop, period=q.get("period", "month"), g=gg)
                else:
                    hit = WL.session_detail(self.db, g, f(), q.get("start", ""), q.get("end", ""), pop=pop, g=gg)
                self._spot_cache[key] = hit
            return hit
        if path == "/api/opp_gaps":
            # leak finding d'un adversaire : ses écarts vs GTO dans le siège d'en face de chaque matchup, tes exploits
            from . import spots as SP
            g = self.gdb()
            who = (q.get("who") or "").strip()
            if who != "reg":
                who = P.valid_subject(who)
            if who == "hero":
                return {"error": "joueur inconnu"}
            key = (path, who, q.get("site", "all"), q.get("variant", "all"), self.db.version, id(g))
            hit = self._spot_cache.get(key)
            if hit is None:
                hit = SP.opp_gaps(self.db, g, f(), who, pop=pop)
                self._spot_cache[key] = hit
            return hit
        if path == "/api/matchup_players":
            from . import spots as SP
            key = (path, tuple(sorted(q.items())), self.db.version)
            hit = self._spot_cache.get(key)
            if hit is None:
                hit = SP.matchup_players(self.db, f(), q.get("id", ""), pop=pop)
                self._spot_cache[key] = hit
            return hit
        if path == "/api/spot_hands":
            from . import spots as SP
            return SP.spot_hands(self.db, f(), q.get("id", ""), q.get("side", "hero"), q.get("node", ""), q.get("action") or None,
                                 q.get("bucket") or None, pop=pop, order=q.get("order", "recent"), limit=min(50, int(q.get("limit", 10) or 10)),
                                 offset=int(q.get("offset", 0) or 0), shown=q.get("shown") in ("1", "true", "yes"), player=q.get("player") or None, me=me)
        if path == "/api/range_comp":
            from . import spots as SP
            g = self.gdb()
            key = (path, tuple(sorted(q.items())), self.db.version, id(g))
            hit = self._spot_cache.get(key)
            if hit is None:
                hit = SP.range_comp(self.db, g, f(), q.get("id", ""), q.get("node", ""), me=me)
                self._spot_cache[key] = hit
            return hit
        if path == "/api/pio":
            from . import piocat
            from . import spots as SP
            e = piocat.entry(q.get("id", ""))
            if e.get("available") and pop == "reg" and me == "hero":
                # v0.5.3 : le calcul ne donne un ordre que si les regs de cette base dévient comme ses verrous (même
                # résultat que la liste des écarts : on lit le garde-fou dans le calcul des écarts, gardé en cache)
                g = self.gdb()
                gq = {k: v for k, v in q.items() if k in ("site", "variant", "pop")}
                gkey = ("/api/gaps", tuple(sorted(gq.items())), self.db.version, id(g))
                gg = self._spot_cache.get(gkey)
                if gg is None:
                    gg = SP.gaps(self.db, g, f(), pop=pop)
                    self._spot_cache[gkey] = gg
                ft = (gg.get("pio_fit") or {}).get(q.get("id", ""))
                if ft is not None:
                    e = dict(e, fit=ft)
                    if not ft["ok"]:
                        e["sig"] = False
            return e
        if path == "/api/costs":
            # v0.4.40 : le coût de ton écart contre la GTO à chaque nœud du matchup (table livrée, tes cartes)
            from . import spots as SP
            key = (path, tuple(sorted(q.items())), self.db.version)
            hit = self._spot_cache.get(key)
            if hit is None:
                hit = SP.matchup_costs(self.db, f(), q.get("id", ""), me=me)
                self._spot_cache[key] = hit
            return hit
        if path in ("/api/spots", "/api/matchup"):
            from . import spots as SP
            g = self.gdb()
            key = (path, tuple(sorted(q.items())), self.db.version, id(g), getattr(g, "version", 0))
            hit = self._spot_cache.get(key)
            if hit is None:
                if path == "/api/spots":
                    ok = (q.get("opp") or "").strip()
                    ok = P.valid_subject(ok) if ok and ok != "reg" else ""
                    hit = SP.summary(self.db, g, f(), pop=pop, me=me, opp_key=ok if ok and ok != "hero" else None)
                else:
                    hit = SP.matchup(self.db, g, f(), q.get("id", ""), side=q.get("side", "hero"), pop=pop,
                                     player=(q.get("player") or None) if me == "hero" else None, me=me)
                    if q.get("side", "hero") == "hero" and me == "hero" and pop == "reg" and isinstance(hit, dict) and not f():
                        from . import simul as SM
                        hit["simul"] = SM.nodes_for(self.data_dir, q.get("id", ""))   # ce que vaut chaque action contre tes regs
                if len(self._spot_cache) > 300:
                    self._spot_cache.clear()
                self._spot_cache[key] = hit
            return hit
        # --- mes exploits (sauvegarde + débrief)
        if path == "/api/myexploits":
            from . import myexploits as MX
            import json as _json
            key = ("mx", tuple(sorted(q.items())), self.db.version, _json.dumps(MX.load(self.db), sort_keys=True))
            hit = self._spot_cache.get(key)
            if hit is None:
                hit = MX.report(self.db, f(), pop=pop)
                self._spot_cache[key] = hit
            return hit
        if path == "/api/myexploits/add" and method == "POST":
            from . import myexploits as MX
            return MX.add(self.db, body or {})
        if path == "/api/myexploits/update" and method == "POST":
            from . import myexploits as MX
            return MX.update(self.db, body or {})
        if path == "/api/myexploits/delete" and method == "POST":
            from . import myexploits as MX
            return MX.delete(self.db, (body or {}).get("id", ""))
        if path == "/api/gtohh/status":
            from . import gtohh
            return dict(self.gtohh_state, base=gtohh.stats(self.data_dir) if not self.gtohh_state["running"] else None)
        if path == "/api/gtohh/import" and method == "POST":
            b = body or {}
            paths = [x for x in (b.get("paths") or []) if x and os.path.exists(x)]
            if not paths:
                return {"error": "aucun fichier trouvé"}
            if self.gtohh_state["running"]:
                return {"error": "un import de la base GTO est déjà en cours"}
            self.gtohh_state = {"running": True, "report": {"hands_added": 0, "files": 0, "current": ""}}
            threading.Thread(target=self._gtohh_thread, args=(paths, int(b.get("per_line") or 50000)), daemon=True).start()
            return {"started": True}
        if path == "/api/pick_files" and method == "POST":
            return {"paths": pick_files((body or {}).get("title") or "Archives des HH du bot", [("Archives ou historiques", "*.zip *.txt"), ("Tous", "*.*")])}
        if path == "/api/pick_folder" and method == "POST":
            # ouvre la boîte de dialogue Windows « choisir un dossier » sur le PC (le serveur tourne en local)
            return {"path": pick_folder((body or {}).get("title") or "Dossier d'historiques de mains")}
        if path == "/api/import/watch":
            if method == "POST" and (body or {}).get("now") and not self.watch_state["running"]:
                threading.Thread(target=self._watch_once, daemon=True).start()
                time.sleep(0.3)
            return dict(self.watch_state, dirs=self.watch_dirs(), interval=self.watch_interval())
        if path == "/api/settings":
            if method == "POST":
                old_names = self.db.get_setting("hero_names") or ""
                for k, v in (body or {}).items():
                    if k in CLIENT_SETTINGS:
                        self.db.set_setting(k, v)
                if (body or {}).get("hero_names", old_names) != old_names and self.db.overview()["total_hands"]:
                    # pseudos changés : on refait passer les mains sans hero reconnu
                    with self.lock:
                        self.db.rebuild_decisions()
                        P.refresh_categories(self.db)
                return {"ok": True, "settings": self.client_settings()}
            return self.client_settings()
        if path == "/api/admin/settings":
            if method == "POST":
                for k, v in (body or {}).items():
                    if k in ADMIN_SETTINGS:
                        self.db.set_setting(k, v)
                self.coach._client = None
                self.gto()
                return {"ok": True}
            return {"anthropic_api_key": bool(self.db.get_setting("anthropic_api_key")),
                    "chat_model": self.db.get_setting("chat_model") or "claude-sonnet-5-5",
                    "coach_daily_limit": self.db.get_setting("coach_daily_limit") or 0,
                    "pio_exe": self.db.get_setting("pio_exe") or "", "gto_store": self.db.get_setting("gto_store") or
                    os.path.join(self.data_dir, "gto", "gto.sqlite"), "sims_dir": self.db.get_setting("sims_dir") or "",
                    "player_rules": P.rules(self.db), "data_dir": self.data_dir, "chat": self.coach.status(),
                    "gto": dict(self.gto().summary(), refs=self.refs())}
        return {"error": "route inconnue : %s" % path}

    def coach_public(self) -> dict:
        st = self.coach.status()
        code = self.db.get_setting("coach_code") or ""
        return {"online": st["online"], "mode": st["mode"], "relay": st["relay"], "has_code": bool(code),
                "code": (code[:5] + "…" + code[-2:]) if len(code) >= 8 else ("défini" if code else ""), "quota": st["quota"]}

    def client_settings(self) -> dict:
        return {"lang": self.db.get_setting("lang") or "fr", "hero_names": self.db.get_setting("hero_names") or "",
                "display": self.db.get_setting("display") or "bb", "tz_offset_min": self.db.get_setting("tz_offset_min"),
                "theme": self.db.get_setting("theme") or "dark"}

    # --- import automatique (dossiers surveillés) ------------------------------------
    def watch_dirs(self):
        v = self.db.get_setting("watch_dirs") or []
        if isinstance(v, str):
            v = [x.strip() for x in v.replace("\n", ";").split(";") if x.strip()]
        return v

    def watch_interval(self) -> int:
        try:
            return max(10, int(self.db.get_setting("watch_interval") or 30))
        except (TypeError, ValueError):
            return 30

    def _watch_once(self):
        dirs = self.watch_dirs()
        if not dirs or self.import_state["running"] or self.watch_state["running"]:
            return
        self.watch_state.update({"running": True, "progress": 0, "current": ""})
        added, errors = 0, []
        try:
            for d in dirs:
                if not os.path.exists(d):
                    errors.append("dossier introuvable : %s" % d)
                    continue
                try:
                    base = added
                    with self.lock:
                        rep = self.db.import_path(d, progress=lambda r, b=base: self.watch_state.update(
                            {"progress": b + r["hands_added"], "current": d}))
                    added += rep["hands_added"]
                    for u in rep.get("unsupported", [])[:3]:
                        errors.append("%s : %s" % (u["file"], u["format"]))
                except Exception as e:  # noqa: BLE001
                    traceback.print_exc()
                    errors.append("%s : %s" % (d, e))
        finally:
            self.watch_state.update({"last_run": time.time(), "last_added": added, "errors": errors[:10], "running": False,
                                     "total_added": self.watch_state["total_added"] + added})

    def _watch_loop(self):
        time.sleep(5)
        while True:
            try:
                self._watch_once()
                if self.watch_state.get("last_added"):
                    self.ev_refresh()
            except Exception:  # noqa: BLE001
                traceback.print_exc()
            time.sleep(self.watch_interval())

    def _import_thread(self, p: str):
        try:
            with self.lock:
                rep = self.db.import_path(p, progress=lambda r: self.import_state.update({"report": dict(r)}))
            self.import_state = {"running": False, "report": rep, "path": p}
            self.ev_refresh()
        except Exception as e:
            traceback.print_exc()
            self.import_state = {"running": False, "report": {"error": str(e)}, "path": p}

    def import_upload(self, files):
        total = {"files": 0, "hands_added": 0, "hands_skipped": 0, "warnings": [], "formats": {}, "unsupported": []}
        with self.lock:
            for name, data in files:
                try:
                    text = data.decode("utf-8-sig")
                except UnicodeDecodeError:
                    text = data.decode("cp1252", errors="replace")
                rep = self.db.import_text(text, name)
                total["files"] += rep["files"]
                total["hands_added"] += rep["hands_added"]
                total["hands_skipped"] += rep["hands_skipped"]
                total["warnings"].extend(rep["warnings"][:5])
                total["unsupported"].extend(rep["unsupported"])
                for k, v in rep["formats"].items():
                    total["formats"][k] = total["formats"].get(k, 0) + v
        self.ev_refresh()
        return total


class Handler(BaseHTTPRequestHandler):
    app: App = None
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # silence
        if os.environ.get("POKERAPP_DEBUG"):
            super().log_message(fmt, *args)

    def _json(self, obj, status=200):
        data = json.dumps(obj, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _static(self, path):
        if path in ("/", ""):
            path = "/index.html"
        fp = os.path.normpath(os.path.join(WEB, path.lstrip("/")))
        if not fp.startswith(WEB) or not os.path.isfile(fp):
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        ctype = mimetypes.guess_type(fp)[0] or "application/octet-stream"
        with open(fp, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype + ("; charset=utf-8" if ctype.startswith("text") or "javascript" in ctype else ""))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        if u.path.startswith("/api/"):
            try:
                self._json(self.app.handle("GET", u.path, urllib.parse.parse_qs(u.query), None))
            except Exception as e:
                traceback.print_exc()
                self._json({"error": str(e)}, 500)
            return
        self._static(u.path)

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        ctype = self.headers.get("Content-Type", "")
        try:
            if u.path == "/api/upload":
                files = parse_multipart(raw, ctype)
                self._json(self.app.import_upload(files))
                return
            body = json.loads(raw.decode("utf-8")) if raw else {}
            self._json(self.app.handle("POST", u.path, urllib.parse.parse_qs(u.query), body))
        except Exception as e:
            traceback.print_exc()
            self._json({"error": str(e)}, 500)


def parse_multipart(raw: bytes, ctype: str):
    m = re.search(r"boundary=([^;]+)", ctype)
    if not m:
        return []
    boundary = m.group(1).strip().strip('"').encode()
    parts = raw.split(b"--" + boundary)
    files = []
    for part in parts:
        if b"\r\n\r\n" not in part:
            continue
        head, data = part.split(b"\r\n\r\n", 1)
        data = data.rstrip(b"\r\n")
        if data.endswith(b"--"):
            data = data[:-2].rstrip(b"\r\n")
        fm = re.search(rb'filename="([^"]*)"', head)
        if fm:
            files.append((fm.group(1).decode("utf-8", "replace"), data))
    return files


def _osa(s: str) -> str:
    """Texte sûr dans une chaîne AppleScript."""
    return s.replace("\\", "").replace('"', "'")


def _mac_pick(lines) -> str:
    """Boîte de dialogue de macOS (osascript, une ligne de script par -e) : tkinter ne peut pas ouvrir de fenêtre hors
    du fil principal sur Mac. Annulé → « »."""
    import subprocess
    args = ["osascript", "-e", "activate"]
    for ln in ([lines] if isinstance(lines, str) else lines):
        args += ["-e", ln]
    try:
        out = subprocess.run(args, capture_output=True, text=True, timeout=600)
        return out.stdout.strip() if out.returncode == 0 else ""
    except Exception:  # noqa: BLE001
        return ""


def pick_folder(title: str) -> str:
    """Sélecteur de dossier natif : macOS (osascript), sinon tkinter, sinon PowerShell (Windows), sinon rien."""
    if sys.platform == "darwin":
        p = _mac_pick('POSIX path of (choose folder with prompt "%s")' % _osa(title))
        return os.path.normpath(p) if p else ""
    try:
        import tkinter as tk
        from tkinter import filedialog
        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        p = filedialog.askdirectory(title=title, mustexist=True)
        root.destroy()
        return os.path.normpath(p) if p else ""
    except Exception:  # noqa: BLE001
        pass
    if os.name == "nt":
        try:
            import subprocess
            ps = ("Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; "
                  "$d.Description = '%s'; if ($d.ShowDialog() -eq 'OK') { Write-Output $d.SelectedPath }" % title.replace("'", ""))
            out = subprocess.run(["powershell", "-NoProfile", "-STA", "-Command", ps], capture_output=True, text=True, timeout=300)
            return out.stdout.strip()
        except Exception:  # noqa: BLE001
            pass
    return ""


def pick_files(title: str, types) -> list:
    """Sélecteur de plusieurs fichiers : macOS (osascript), sinon tkinter, sinon PowerShell (Windows)."""
    if sys.platform == "darwin":
        out = _mac_pick(['set fs to choose file with prompt "%s" with multiple selections allowed' % _osa(title),
                         "set ps to {}",
                         "repeat with f in fs",
                         "set end of ps to POSIX path of f",
                         "end repeat",
                         "set AppleScript's text item delimiters to linefeed",
                         "return ps as text"])
        return [os.path.normpath(x) for x in out.splitlines() if x.strip()]
    try:
        import tkinter as tk
        from tkinter import filedialog
        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        ps = filedialog.askopenfilenames(title=title, filetypes=types)
        root.destroy()
        return [os.path.normpath(p) for p in ps]
    except Exception:  # noqa: BLE001
        pass
    if os.name == "nt":
        try:
            import subprocess
            cmd = ("Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; "
                   "$d.Multiselect = $true; $d.Filter = 'Archives (*.zip;*.txt)|*.zip;*.txt|Tous (*.*)|*.*'; "
                   "if ($d.ShowDialog() -eq 'OK') { $d.FileNames -join '|' }")
            out = subprocess.run(["powershell", "-NoProfile", "-STA", "-Command", cmd], capture_output=True, text=True, timeout=300)
            return [x for x in out.stdout.strip().split("|") if x]
        except Exception:  # noqa: BLE001
            pass
    return []


def apply_preset(app) -> None:
    """Réglages préremplis (data/preset.json) appliqués une fois au premier lancement, sans écraser un réglage existant."""
    p = os.path.join(app.data_dir, "preset.json")
    if not os.path.exists(p):
        return
    try:
        with open(p, encoding="utf-8") as fh:
            preset = json.load(fh)
        # chemins relatifs = relatifs au dossier de l'application (paquet complet copié sur un autre PC)
        root = os.path.dirname(os.path.abspath(app.data_dir))

        def absol(x):
            return x if os.path.isabs(x) else os.path.normpath(os.path.join(root, x))
        if isinstance(preset.get("watch_dirs"), list):
            preset["watch_dirs"] = [absol(x) for x in preset["watch_dirs"]]
        for k, v in preset.items():
            if (k in CLIENT_SETTINGS or k in PRESET_ADMIN) and v not in (None, "") and not app.db.get_setting(k):
                app.db.set_setting(k, v)
        if preset.get("update_token") or preset.get("update_repo"):   # source du bouton « Mettre à jour »
            from . import updater as UP
            cur = UP.load_cfg(app.data_dir)
            ch = {}
            if preset.get("update_token") and not cur.get("token"):      # bêta : dépôt privé + jeton de lecture
                ch["token"] = preset["update_token"]
            if preset.get("update_repo") and not cur.get("token"):       # version publique : dépôt public, sans jeton
                ch["repo"] = preset["update_repo"]
            if ch:
                UP.save_cfg(app.data_dir, ch)
        # import de la base GTO du bot au premier lancement (archives SRP / 3B), en tâche de fond
        paths = [x for x in (absol(y) for y in (preset.get("gtohh_import") or [])) if os.path.exists(x)]
        if paths and app.gdb() is None and not app.gtohh_state["running"]:
            app.gtohh_state = {"running": True, "report": {"hands_added": 0, "files": 0, "current": ""}}
            threading.Thread(target=app._gtohh_thread, args=(paths, int(preset.get("gtohh_per_line") or 50000)), daemon=True).start()
            print("Import de la base GTO du bot lance en tache de fond (%d archive(s))" % len(paths), flush=True)
        with open(os.path.join(app.data_dir, "preset.applied.json"), "w", encoding="utf-8") as fh:   # sans les secrets
            json.dump({k: ("(posé)" if k in PRESET_SECRET else v) for k, v in preset.items()}, fh, ensure_ascii=False, indent=1)
        os.remove(p)
        print("Reglages preremplis appliques (%s)" % ", ".join(preset), flush=True)
    except Exception as e:  # noqa: BLE001
        print("preset.json ignore : %s" % e, flush=True)


def already_running(port: int) -> bool:
    """Une app Beyond GTO répond déjà sur ce port (double-clic sur l'icône alors qu'elle tourne) ?"""
    import urllib.request
    try:
        with urllib.request.urlopen("http://127.0.0.1:%d/api/update" % port, timeout=1.5) as r:
            return "local" in json.loads(r.read(200_000).decode("utf-8"))
    except Exception:  # noqa: BLE001
        return False


def serve(data_dir: str, port: int = 8765, open_browser: bool = True):
    if already_running(port):            # v0.5.4 : on rouvre l'onglet au lieu de planter sur « port déjà utilisé »
        print("Beyond GTO tourne deja : ouverture de http://127.0.0.1:%d/" % port, flush=True)
        if open_browser:
            import webbrowser
            webbrowser.open("http://127.0.0.1:%d/" % port)
        return None
    print("Demarrage... (dossier de donnees : %s)" % os.path.abspath(data_dir), flush=True)
    app = App(data_dir)
    apply_preset(app)
    Handler.app = app
    httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    httpd.daemon_threads = True
    url = "http://127.0.0.1:%d/" % port
    print("Application ouverte sur %s (Ctrl+C pour arreter)" % url)
    if open_browser:
        import webbrowser
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    httpd.server_close()
    return app


if __name__ == "__main__":
    serve(sys.argv[1] if len(sys.argv) > 1 else "data")
