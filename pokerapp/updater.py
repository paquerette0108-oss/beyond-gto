"""Mise à jour de l'app depuis GitHub (bouton « Mettre à jour » des Réglages).

v0.5.4 : la version publique lit le dépôt public de téléchargement, sans jeton ; le jeton ne sert plus qu'au dépôt
privé de l'équipe (bêta, PC de l'équipe).

Principe :
- la version installée est le __version__ de pokerapp/__init__.py ; celle du dépôt, le même fichier sur la branche
  (un seul endroit à changer à chaque version, avec APP_VERSION de web/app.js) ;
- la mise à jour télécharge le code du dernier commit (zip GitHub), le vérifie, sauvegarde le code actuel dans
  data/backups/, puis remplace les fichiers de code ;
- jamais touchés : data/ (réglages, base du bot, clés), bot/ (archives du bot), mains/ (tes HH), .git, .github, et
  run.bat (un .bat en cours d'exécution ne doit pas être réécrit : la nouvelle version est posée à côté, en run.bat.new) ;
- la sauvegarde ne contient que les fichiers de code que la mise à jour remplace ou supprime (v0.5.2 : avant, tout le
  dossier de l'app, mains et archives du bot comprises) ;
- les fichiers retirés du dépôt sont supprimés seulement s'ils avaient été posés par une mise à jour précédente ;
- « Revenir en arrière » réinstalle la dernière sauvegarde.

Le jeton GitHub (lecture seule, dépôt pokerapp seulement) est collé par l'utilisateur dans les Réglages et rangé dans
data/update.json. Il n'est jamais renvoyé en clair par l'API ni écrit dans les journaux.

Bibliothèque standard seulement.
"""
import io
import json
import os
import re
import shutil
import tempfile
import time
import urllib.error
import urllib.request
import zipfile

API = "https://api.github.com"
DEFAULT_REPO = "paquerette0108-oss/pokerapp"
DEFAULT_BRANCH = "main"
MAX_ZIP = 80 * 1024 * 1024          # le code seul pèse quelques Mo ; au-delà, quelque chose ne va pas
KEEP_BACKUPS = 3
PROTECT_TOP = {"data", "bot", "mains", ".git", ".github"}
NO_OVERWRITE = {"run.bat"}          # posé en .new à côté
SKIP_PARTS = {"__pycache__"}
VERSION_FILE = "pokerapp/__init__.py"
REQUIRED = (VERSION_FILE, "run.py", "pokerapp/server.py")


class UpdateError(Exception):
    def __init__(self, msg, status=None):
        super().__init__(msg)
        self.status = status


# ---------------------------------------------------------------- réglages

def _cfg_path(data_dir):
    return os.path.join(data_dir, "update.json")


def load_cfg(data_dir):
    cfg = {"repo": DEFAULT_REPO, "branch": DEFAULT_BRANCH, "token": ""}
    try:
        with open(_cfg_path(data_dir), encoding="utf-8") as f:
            cfg.update({k: v for k, v in json.load(f).items() if k in cfg and isinstance(v, str)})
    except (OSError, ValueError):
        pass
    return cfg


def save_cfg(data_dir, changes):
    cfg = load_cfg(data_dir)
    for k in ("repo", "branch", "token"):
        if k in changes and isinstance(changes[k], str):
            v = changes[k].strip()
            if k == "repo" and v and not re.fullmatch(r"[\w.-]+/[\w.-]+", v):
                raise UpdateError("Dépôt invalide : écris-le sous la forme propriétaire/nom.")
            if k == "branch" and v and not re.fullmatch(r"[\w./-]+", v):
                raise UpdateError("Branche invalide.")
            cfg[k] = v or (DEFAULT_REPO if k == "repo" else DEFAULT_BRANCH if k == "branch" else "")
    os.makedirs(data_dir, exist_ok=True)
    tmp = _cfg_path(data_dir) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=1)
    os.replace(tmp, _cfg_path(data_dir))
    return public_cfg(cfg)


def public_cfg(cfg):
    t = cfg.get("token") or ""
    return {"repo": cfg.get("repo"), "branch": cfg.get("branch"),
            "token": ("…" + t[-4:]) if len(t) >= 8 else ("défini" if t else "")}


# ---------------------------------------------------------------- versions

def parse_version(text):
    m = re.search(r"""__version__\s*=\s*["']([^"']+)["']""", text or "")
    return m.group(1).strip() if m else ""


def read_version(root, fallback=""):
    try:
        with open(os.path.join(root, *VERSION_FILE.split("/")), encoding="utf-8") as f:
            return parse_version(f.read()) or fallback
    except OSError:
        return fallback


def vkey(v):
    """'0.4.24' → (0, 4, 24) ; '2026-11-17.3' → (2026, 11, 17, 3). Comparaison numérique, partie par partie."""
    return tuple(int(x) for x in re.findall(r"\d+", v or ""))


def is_newer(remote, local):
    if not remote:
        return False
    if not local:
        return True
    return vkey(remote) > vkey(local)


# ---------------------------------------------------------------- GitHub

def _http(url, headers, limit=MAX_ZIP, timeout=60):
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = r.read(limit + 1)
    except urllib.error.HTTPError as e:
        raise UpdateError(_http_msg(e.code), e.code) from None
    except (urllib.error.URLError, OSError, TimeoutError):
        raise UpdateError("Pas de connexion à GitHub. Vérifie Internet et réessaie.") from None
    if len(data) > limit:
        raise UpdateError("Téléchargement trop gros : mise à jour refusée.")
    return data


def _http_msg(code):
    if code == 401:
        return "GitHub refuse le jeton (expiré ou mal copié). Recolle-le dans les Réglages."
    if code in (403, 429):
        return "GitHub limite les requêtes pour l'instant (60 par heure sans jeton). Réessaie dans quelques minutes."
    if code == 404:
        return "Dépôt ou branche introuvable, ou le jeton n'a pas accès au dépôt."
    return "GitHub a répondu une erreur (%s)." % code


def _headers(cfg, raw=False):
    h = {"User-Agent": "pokerapp-updater", "X-GitHub-Api-Version": "2022-11-28",
         "Accept": "application/vnd.github.raw+json" if raw else "application/vnd.github+json"}
    if cfg.get("token"):
        h["Authorization"] = "Bearer " + cfg["token"]
    return h


def check(root, data_dir, current="", fetch=None):
    """Compare la version installée au dernier commit de la branche. Ne modifie rien."""
    fetch = fetch or _http
    cfg = load_cfg(data_dir)
    local = read_version(root, current)
    try:
        c = json.loads(fetch("%s/repos/%s/commits/%s" % (API, cfg["repo"], cfg["branch"]), _headers(cfg), 2_000_000))
        sha = c["sha"]
        remote = parse_version(fetch("%s/repos/%s/contents/%s?ref=%s" % (API, cfg["repo"], VERSION_FILE, sha),
                                     _headers(cfg, raw=True), 100_000).decode("utf-8"))
    except UpdateError as e:
        msg = str(e)
        if e.status == 404 and not cfg.get("token"):     # dépôt privé sans jeton : GitHub répond 404
            msg = "Dépôt introuvable : s'il est privé, colle un jeton GitHub (lecture seule) dans la source des mises à jour."
        return {"ok": False, "local": local, "config": public_cfg(cfg), "erreur": msg}
    except (ValueError, KeyError, TypeError, UnicodeDecodeError):
        return {"ok": False, "local": local, "config": public_cfg(cfg),
                "erreur": "Réponse de GitHub illisible, ou le dépôt n'a pas de pokerapp/__init__.py."}
    if not remote:
        return {"ok": False, "local": local, "config": public_cfg(cfg),
                "erreur": "Le dépôt n'indique pas de version (__version__ dans pokerapp/__init__.py)."}
    info = c.get("commit") or {}
    msg = (info.get("message") or "").strip()
    return {"ok": True, "local": local, "remote": remote, "nouvelle": is_newer(remote, local),
            "sha": sha, "date": ((info.get("committer") or {}).get("date") or ""),
            "notes": msg[:4000], "config": public_cfg(cfg), "sauvegardes": list_backups(data_dir)}


# ---------------------------------------------------------------- installation

def _safe_rel(name):
    """Chemin relatif sûr (pas d'absolu, pas de '..', séparateurs normalisés) ou None."""
    n = name.replace("\\", "/")
    if n.startswith("/") or re.match(r"^[A-Za-z]:", n):
        return None
    parts = [p for p in n.split("/") if p not in ("", ".")]
    if not parts or any(p == ".." for p in parts):
        return None
    return "/".join(parts)


def _read_zip(blob, strip_root):
    """{chemin relatif: octets} à partir d'un zip. strip_root : le zip GitHub met tout sous « owner-repo-sha/ »."""
    try:
        z = zipfile.ZipFile(io.BytesIO(blob))
    except zipfile.BadZipFile:
        raise UpdateError("Le fichier téléchargé n'est pas un zip valide.") from None
    out, total = {}, 0
    for i in z.infolist():
        if i.is_dir():
            continue
        if (i.external_attr >> 16) & 0o170000 == 0o120000:      # lien symbolique : refusé
            continue
        rel = _safe_rel(i.filename)
        if rel is None:
            raise UpdateError("Zip refusé : il contient un chemin dangereux (%s)." % i.filename[:80])
        if strip_root:
            if "/" not in rel:
                continue
            rel = rel.split("/", 1)[1]
        total += i.file_size
        if total > 4 * MAX_ZIP:
            raise UpdateError("Zip refusé : trop gros une fois décompressé.")
        out[rel] = z.read(i)
    return out


def _keep(rel):
    parts = rel.split("/")
    if parts[0] in PROTECT_TOP:
        return False
    if any(p in SKIP_PARTS for p in parts) or rel.endswith((".pyc", ".pyo")):
        return False
    return True


def _state_path(data_dir):
    return os.path.join(data_dir, "update_state.json")


def _load_state(data_dir):
    try:
        with open(_state_path(data_dir), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def _save_state(data_dir, st):
    tmp = _state_path(data_dir) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(st, f, ensure_ascii=False, indent=1)
    os.replace(tmp, _state_path(data_dir))


def _touched(root, data_dir, new_files):
    """Les fichiers de code que l'installation va remplacer ou supprimer : ceux de la nouvelle version et ceux posés
    par la mise à jour précédente. Jamais le reste du dossier (tes mains, les archives du bot, tes fichiers à toi)."""
    rels = set(r for r in new_files if _keep(r)) | set(r for r in (_load_state(data_dir).get("files") or []) if _keep(r))
    return sorted(r for r in rels if os.path.isfile(os.path.join(root, *r.split("/"))))


def _bkey(name):
    """Ordre chronologique des sauvegardes (l'horodatage du nom, pas l'ordre alphabétique de la version)."""
    m = re.search(r"-(\d{8}-\d{6})(?:-\d+)?\.zip$", name)
    return (m.group(1) if m else "", name)


def _backups(bdir):
    try:
        return sorted((f for f in os.listdir(bdir) if f.startswith("code-") and f.endswith(".zip")), key=_bkey)
    except OSError:
        return []


def _backup(root, data_dir, version, rels):
    bdir = os.path.join(data_dir, "backups")
    os.makedirs(bdir, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    safe_v = re.sub(r"[^\w.-]", "_", version or "inconnue")
    path = os.path.join(bdir, "code-%s-%s.zip" % (safe_v, stamp))
    k = 1
    while os.path.exists(path):          # deux sauvegardes dans la même seconde
        path = os.path.join(bdir, "code-%s-%s-%d.zip" % (safe_v, stamp, k))
        k += 1
    with zipfile.ZipFile(path + ".tmp", "w", zipfile.ZIP_DEFLATED) as z:
        for rel in rels:
            z.write(os.path.join(root, *rel.split("/")), rel)
    os.replace(path + ".tmp", path)
    for f in _backups(bdir)[:-KEEP_BACKUPS]:
        try:
            os.remove(os.path.join(bdir, f))
        except OSError:
            pass
    return path


def list_backups(data_dir):
    bdir = os.path.join(data_dir, "backups")
    return [{"fichier": f, "taille": os.path.getsize(os.path.join(bdir, f))} for f in reversed(_backups(bdir))]


def _install(root, data_dir, files, version, sha, origine, required=REQUIRED):
    """Pose les fichiers (dict rel → octets) dans root. Retourne le compte rendu."""
    files = {r: b for r, b in files.items() if _keep(r)}
    missing = [r for r in required if r not in files]
    if missing:
        raise UpdateError("Version refusée : il manque %s." % ", ".join(missing))
    st = _load_state(data_dir)
    old_managed = set(st.get("files") or [])
    written, unchanged, side = [], 0, []
    for rel, blob in sorted(files.items()):
        dst = os.path.join(root, *rel.split("/"))
        try:
            with open(dst, "rb") as f:
                if f.read() == blob:
                    unchanged += 1
                    continue
        except OSError:
            pass
        if rel in NO_OVERWRITE and os.path.exists(dst):
            dst += ".new"
            side.append(rel)
        os.makedirs(os.path.dirname(dst) or root, exist_ok=True)
        with open(dst + ".tmp", "wb") as f:
            f.write(blob)
        os.replace(dst + ".tmp", dst)
        written.append(rel)
    removed = []
    for rel in sorted(old_managed - set(files)):
        if not _keep(rel) or rel in NO_OVERWRITE:
            continue
        p = os.path.join(root, *rel.split("/"))
        if os.path.isfile(p):
            os.remove(p)
            removed.append(rel)
    _save_state(data_dir, {"version": version, "sha": sha, "origine": origine,
                           "date": time.strftime("%Y-%m-%d %H:%M:%S"), "files": sorted(files)})
    return {"ecrits": written, "inchanges": unchanged, "supprimes": removed, "a_cote": side}


def apply(root, data_dir, current="", fetch=None):
    """Télécharge le dernier commit, sauvegarde le code actuel, installe. Le serveur doit ensuite redémarrer."""
    fetch = fetch or _http
    info = check(root, data_dir, current, fetch)
    if not info.get("ok"):
        raise UpdateError(info.get("erreur") or "Vérification impossible.")
    if not info["nouvelle"]:
        return {"ok": True, "deja": True, "version": info["local"]}
    cfg = load_cfg(data_dir)
    blob = fetch("%s/repos/%s/zipball/%s" % (API, cfg["repo"], info["sha"]), _headers(cfg), MAX_ZIP)
    files = _read_zip(blob, strip_root=True)
    if parse_version((files.get(VERSION_FILE) or b"").decode("utf-8", "replace")) != info["remote"]:
        raise UpdateError("Le zip téléchargé ne correspond pas à la version annoncée. Rien n'a été changé.")
    missing = [r for r in REQUIRED if r not in files]
    if missing:
        raise UpdateError("Version refusée : il manque %s. Rien n'a été changé." % ", ".join(missing))
    backup = _backup(root, data_dir, info["local"], _touched(root, data_dir, files))
    rep = _install(root, data_dir, files, info["remote"], info["sha"], "github")
    rep.update({"ok": True, "avant": info["local"], "version": info["remote"], "sauvegarde": os.path.basename(backup),
                "redemarrage": True})
    return rep


def rollback(root, data_dir, fichier=None):
    """Réinstalle une sauvegarde (la plus récente par défaut). Le code actuel est lui-même sauvegardé avant."""
    bs = list_backups(data_dir)
    if not bs:
        raise UpdateError("Aucune sauvegarde à restaurer.")
    name = fichier or bs[0]["fichier"]
    if name not in {b["fichier"] for b in bs}:
        raise UpdateError("Sauvegarde introuvable.")
    with open(os.path.join(data_dir, "backups", name), "rb") as f:
        files = _read_zip(f.read(), strip_root=False)
    version = parse_version((files.get(VERSION_FILE) or b"").decode("utf-8", "replace"))
    _backup(root, data_dir, read_version(root, "inconnue"), _touched(root, data_dir, files))
    rep = _install(root, data_dir, files, version, "", "sauvegarde " + name, required=("run.py",))
    rep.update({"ok": True, "version": version or "inconnue", "redemarrage": True})
    return rep


def restart_later(delay=1.0):
    """Quitte avec le code 3 après la réponse HTTP : run.py relance le serveur sur le nouveau code."""
    import threading
    threading.Timer(delay, lambda: os._exit(3)).start()
