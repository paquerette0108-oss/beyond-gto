"""Boucle du coach : appel de l'API Claude avec outils (tool use), ou mode hors ligne.

Mode hors ligne (pas de clé API ou SDK absent) : le coach ne répond pas en langage naturel,
mais les outils restent exécutables depuis l'interface pour vérifier les chiffres.

v0.5.4 : deux façons d'activer le coach.
- « clé » : une clé API Claude collée dans #admin (l'équipe, ou un joueur qui paie sa propre clé) ;
- « relais » (version publique) : le joueur colle son code d'accès dans les Réglages ; l'app parle au relais de
  l'équipe (coach_relay_url), qui garde la clé de l'équipe, vérifie le code et compte le quota du jour.
"""
from __future__ import annotations

import copy
import json
import os
import re
import time
from typing import Dict, List, Optional

from .prompt import SYSTEM, api_key_steps, hero_context
from .tools import ToolRunner, compact, tools_schema

DEFAULT_MODEL = "claude-sonnet-5-5"
# relais de l'équipe (version publique) : posé aussi par l'installeur ; un réglage coach_relay_url le remplace
DEFAULT_RELAY = "https://beyond-gto-coach.paquerette0108.workers.dev"
MAX_TOOL_ROUNDS = 8
MAX_TOKENS = 4000        # réflexion comprise : une réponse longue ne doit pas être coupée
REFUSAL = ("Je ne peux pas partager le fonctionnement interne de l'app, mais je peux t'expliquer n'importe quel chiffre "
           "de ton jeu. Sur quel spot veux-tu qu'on travaille ?")
# mots qui n'ont rien à faire dans une réponse de coach : noms internes de l'app
_INTERNAL = re.compile(r"(\.py\b|\.sqlite\b|/api/|spot_tools|tools_schema|opp_gaps|hero_context|\bSYSTEM\b|cache_control)", re.I)


def _shingles(text: str, k: int = 20) -> set:
    w = re.findall(r"\w+", text.lower())
    return {" ".join(w[i:i + k]) for i in range(max(0, len(w) - k + 1))}


_SYSTEM_SHINGLES = _shingles(SYSTEM)


def guard(reply: str) -> str:
    """Filtre de sortie : une réponse qui recopie 20 mots d'affilée des instructions, ou qui cite des noms internes,
    est remplacée par un refus poli (les consignes du prompt ne suffisent jamais à 100 %)."""
    if not reply:
        return reply
    if _INTERNAL.search(reply) or (_shingles(reply) & _SYSTEM_SHINGLES):
        return REFUSAL
    return reply


def _with_cache(msg: dict) -> dict:
    """Copie du dernier message avec un point de cache : les tours d'outils suivants relisent la conversation en cache."""
    m = copy.deepcopy(msg)
    c = m["content"]
    if isinstance(c, str):
        m["content"] = [{"type": "text", "text": c, "cache_control": {"type": "ephemeral"}}]
    elif isinstance(c, list) and c:
        c[-1]["cache_control"] = {"type": "ephemeral"}
    return m


class Coach:
    def __init__(self, db, gto=None, refs=None):
        self.db = db
        self.runner = ToolRunner(db, gto, refs)
        self.conversations: Dict[str, List[dict]] = {}
        self._client = None
        self._client_key = None

    # --- configuration -----------------------------------------------------
    def api_key(self) -> Optional[str]:
        return self.db.get_setting("anthropic_api_key") or os.environ.get("ANTHROPIC_API_KEY")

    def relay(self) -> tuple:
        """(adresse du relais, code d'accès du joueur) ; vides si non réglés."""
        url = (self.db.get_setting("coach_relay_url") or DEFAULT_RELAY or "").strip().rstrip("/")
        code = (self.db.get_setting("coach_code") or "").strip()
        return url, code

    def mode(self) -> str:
        """« cle » (clé API locale), « relais » (code d'accès + relais) ou « » (rien de réglé)."""
        if self.api_key():
            return "cle"
        url, code = self.relay()
        return "relais" if (url and code) else ""

    def model(self) -> str:
        return self.db.get_setting("chat_model") or DEFAULT_MODEL

    # --- quota (v0.5.2) : N questions par jour sur ce PC, 0 = illimité ; le plafond du workspace reste la vraie limite
    def quota(self) -> dict:
        try:
            limit = max(0, int(float(self.db.get_setting("coach_daily_limit") or 0)))
        except (TypeError, ValueError):
            limit = 0
        today = time.strftime("%Y-%m-%d")
        u = self.db.get_setting("coach_usage") or {}
        used = int(u.get("n") or 0) if isinstance(u, dict) and u.get("date") == today else 0
        return {"limit": limit, "used": used, "left": (max(0, limit - used) if limit else None), "date": today}

    def _count_question(self) -> None:
        q = self.quota()
        self.db.set_setting("coach_usage", {"date": q["date"], "n": q["used"] + 1})

    def status(self) -> dict:
        mode = self.mode()
        sdk = True
        try:
            import anthropic  # noqa: F401
        except ImportError:
            sdk = False
        online = bool(mode) and sdk
        url, code = self.relay()
        return {"online": online, "has_key": bool(mode), "mode": mode, "relay": bool(url), "has_code": bool(code),
                "sdk_installed": sdk, "model": self.model(), "quota": self.quota(),
                "steps": api_key_steps(), "tools": [t["name"] for t in tools_schema()]}

    def _client_now(self):
        """Client du SDK : clé locale, sinon relais (le SDK envoie le code d'accès à la place de la clé)."""
        mode = self.mode()
        if mode == "cle":
            sig = ("cle", self.api_key())
        else:
            url, code = self.relay()
            sig = ("relais", url, code)
        if self._client is None or self._client_key != sig:
            import anthropic
            if sig[0] == "cle":
                self._client = anthropic.Anthropic(api_key=sig[1])
            else:
                self._client = anthropic.Anthropic(api_key=sig[2], base_url=sig[1], max_retries=1)
            self._client_key = sig
        return self._client

    # --- conversation ----------------------------------------------------------
    def ask(self, conv_id: str, message: str, context: Optional[str] = None) -> dict:
        """context : l'écran affiché quand la question part (onglet, matchup, joueur choisi) ; le coach vit dans une bulle
        qui suit l'utilisateur d'un onglet à l'autre."""
        history = self.conversations.setdefault(conv_id, [])
        self.db.conn.execute("INSERT INTO chat_log(ts, role, content, tools) VALUES (?,?,?,?)", (time.time(), "user", message, None))
        st = self.status()
        if not st["online"]:
            reply = self._offline_reply(message)
            self.db.conn.commit()
            return {"reply": reply, "tools_used": [], "offline": True}
        q = self.quota()
        if q["limit"] and q["used"] >= q["limit"]:
            self.db.conn.commit()
            return {"reply": "", "error": "Tu as posé tes %d questions du jour au coach. Le compteur repart demain ; tes stats, "
                    "tes leaks et tes exploits restent à jour dans les onglets." % q["limit"], "tools_used": [], "offline": False,
                    "quota": q}
        self._count_question()
        start = len(history)
        history.append({"role": "user", "content": ("[Écran affiché : %s]\n" % context.strip()[:200] if context and context.strip() else "") + message})
        client = self._client_now()
        relais = self.mode() == "relais"
        lang = self.db.get_setting("lang") or "fr"
        system = [
            {"type": "text", "text": SYSTEM + ("\n\nLANGUE : réponds en anglais (le joueur a choisi l'anglais)." if lang == "en" else ""), "cache_control": {"type": "ephemeral"}},
            {"type": "text", "text": hero_context(self.db)},
        ]
        tools_used = []
        reply_text = ""
        for rnd in range(MAX_TOOL_ROUNDS + 1):
            extra = {"extra_headers": {"x-bgto-question": "1" if rnd == 0 else "0"}} if relais else {}
            try:
                resp = client.messages.create(model=self.model(), max_tokens=MAX_TOKENS, system=system, tools=tools_schema(),
                                              messages=history[:-1] + [_with_cache(history[-1])], **extra)
            except Exception as e:   # clé refusée, quota, réseau : on le dit dans la bulle au lieu de planter
                del history[start:]          # la question sans réponse sort de l'historique
                self.db.conn.commit()
                if relais:
                    return {"reply": "", "error": _relay_err(e), "tools_used": tools_used, "offline": False}
                return {"reply": "", "error": "Le coach ne répond pas (%s). Vérifie la clé API, les crédits et la connexion." % _short_err(e),
                        "tools_used": tools_used, "offline": False}
            content = resp.content
            history.append({"role": "assistant", "content": [c.model_dump() for c in content]})
            tool_calls = [c for c in content if c.type == "tool_use"]
            texts = [c.text for c in content if c.type == "text"]
            if texts:
                reply_text = "\n".join(texts)
            if not tool_calls or resp.stop_reason != "tool_use":
                break
            results = []
            for tc in tool_calls:
                out = self.runner.run(tc.name, tc.input)
                tools_used.append({"name": tc.name, "input": tc.input})
                results.append({"type": "tool_result", "tool_use_id": tc.id, "content": compact(out)})
            history.append({"role": "user", "content": results})
        reply_text = guard(reply_text) or "Je n'ai pas pu finir l'analyse : repose ta question sur un spot plus précis (type de pot, positions, street)."
        # on garde l'historique borné pour limiter le contexte, en coupant toujours avant une vraie question
        # (jamais entre un appel d'outil et son résultat)
        while len(history) > 40:
            del history[0]
            while history and not (history[0]["role"] == "user" and isinstance(history[0]["content"], str)):
                del history[0]
        self.db.conn.execute("INSERT INTO chat_log(ts, role, content, tools) VALUES (?,?,?,?)",
                             (time.time(), "assistant", reply_text, json.dumps(tools_used, ensure_ascii=False)))
        self.db.conn.commit()
        return {"reply": reply_text, "tools_used": tools_used, "offline": False, "model": self.model(), "quota": self.quota()}

    def _offline_reply(self, message: str) -> str:  # noqa: ARG002
        st = self.status()
        why = []
        if not st["has_key"]:
            why.append("ton code d'accès n'est pas encore entré (Réglages → Coach)" if st.get("relay")
                       else "aucune clé API Claude n'est enregistrée")
        if not st["sdk_installed"]:
            why.append("le SDK `anthropic` n'est pas installé (pip install anthropic)")
        return ("Le coach est en mode hors ligne : " + " et ".join(why) +
                ". Les outils du coach restent utilisables ci-dessous (ils renvoient les chiffres bruts de ta base). "
                "Les étapes pour activer le chat sont dans la note « Activer le coach ».")

    def reset(self, conv_id: str) -> None:
        self.conversations.pop(conv_id, None)


def _relay_err(e: Exception) -> str:
    """Message du relais (code refusé, quota du jour) tel quel ; sinon une phrase courte."""
    msg = ""
    body = getattr(e, "body", None)
    if isinstance(body, dict):
        msg = ((body.get("error") or {}).get("message") or "") if isinstance(body.get("error"), dict) else ""
    status = getattr(e, "status_code", None)
    if status == 401:
        return msg or "Code d'accès refusé : vérifie-le dans Réglages → Coach."
    if status == 429:
        return msg or "Quota du jour atteint : le compteur repart demain."
    if msg:
        return "Le coach ne répond pas : " + msg
    return "Le coach ne répond pas (%s). Vérifie ta connexion, puis réessaie." % _short_err(e)


def check_relay_code(url: str, code: str, timeout: float = 8.0) -> dict:
    """Demande au relais si le code est valide (GET /v1/code) : {ok, nom, questions, utilisees} ou {ok: False, erreur}."""
    import urllib.error
    import urllib.request
    if not url or not code:
        return {"ok": False, "erreur": "Code ou adresse du relais manquant."}
    req = urllib.request.Request(url.rstrip("/") + "/v1/code", headers={"x-api-key": code, "User-Agent": "beyond-gto"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read(100_000).decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            d = json.loads(e.read(100_000).decode("utf-8"))
            return {"ok": False, "erreur": ((d.get("error") or {}).get("message")) or "Code refusé (%s)." % e.code}
        except (ValueError, AttributeError):
            return {"ok": False, "erreur": "Code refusé (%s)." % e.code}
    except (OSError, ValueError) as e:
        return {"ok": False, "erreur": "Relais injoignable (%s). Vérifie ta connexion." % type(e).__name__}


def _short_err(e: Exception) -> str:
    msg = str(e)
    for code, txt in (("401", "clé API refusée"), ("403", "accès refusé"), ("429", "trop de requêtes ou quota atteint"),
                      ("529", "service surchargé, réessaie dans une minute"), ("400", "requête refusée")):
        if code in msg[:40] or ("status_code=%s" % code) in msg or (" %s " % code) in msg[:60]:
            return txt
    return type(e).__name__ + (" : " + msg[:120] if msg else "")
