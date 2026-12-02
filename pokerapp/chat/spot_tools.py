"""Outils du coach branchés sur les écrans de l'app (v0.4) : tes leaks et bons écarts par spot, un matchup complet
(toi · regs · GTO, nœud par nœud), les leaks des regs ou d'un joueur et tes exploits, le Préflop, les Résultats.

Ils lisent les mêmes routes que l'interface (mêmes chiffres, même cache) : le coach explique ce que l'app affiche, il ne
recalcule rien. Les sorties sont en texte court (une ligne par nœud ou par écart) pour tenir dans le contexte.
"""
from __future__ import annotations

from typing import Callable, List, Optional

from .. import spots as SP

Api = Callable[[str, dict], dict]

STREET = ["Préflop", "Flop", "Turn", "River"]
BUCKET = {"S": "1/3 pot", "M": "1/2 pot", "L": "3/4 pot", "XL": "pot", "OB": "overbet"}
TAB_LABEL = {t["id"]: t["label"] for t in SP.TABS}
TAB_POT = {t["id"]: ("P3B" if t["pot"] == "3BP" else "SRP") for t in SP.TABS}
# positions : l'app affiche LJ pour l'UTG du 6-max, BTN* pour BTN + CO, HJ* pour LJ + HJ
POS_IN = {"LJ": "UTG", "UTG": "UTG", "MP": "HJ", "HJ": "HJ", "CO": "CO", "BTN": "BTN", "BU": "BTN", "SB": "SB", "BB": "BB",
          "BTN*": "BTN+CO", "BTN+CO": "BTN+CO", "CO+BTN": "BTN+CO", "HJ*": "UTG+HJ", "LJ+HJ": "UTG+HJ", "HJ+LJ": "UTG+HJ",
          "UTG+HJ": "UTG+HJ"}


def pos_out(p: str) -> str:
    return {"BTN+CO": "BTN*", "UTG+HJ": "HJ*", "UTG": "LJ"}.get(p, p)


def label_out(s: str) -> str:
    return (s or "").replace("BTN + CO", "BTN*").replace("LJ + HJ", "HJ*")


def pct(x) -> str:
    return "—" if x is None else "%d" % round(100 * x)



def num(x, d: int = 2, sign: bool = False) -> str:
    """Nombre à la française : 3,62 ; 248 112 ; +9,30."""
    if x is None:
        return "—"
    if d == 0:
        t = "{:,}".format(int(round(x))).replace(",", "\u202f")
        return ("+" if sign and x > 0 else "") + t
    return (("%+." if sign else "%.") + str(d) + "f") % x


def frn(x, d: int = 2, sign: bool = False) -> str:
    return num(x, d, sign).replace(".", ",")


def _cell(c) -> Optional[float]:
    return c.get("pct") if isinstance(c, dict) and c.get("n") else None


def _v(va) -> str:
    """Verdict d'une case : net / tendance avec l'écart en points ; rien sinon."""
    if not va or va.get("verdict") not in ("net", "tendance") or va.get("gap") is None:
        return ""
    g = 100 * va["gap"]
    return " [%s %s%d pts]" % (va["verdict"], "+" if g > 0 else "−", abs(round(g)))


# ---------------------------------------------------------------- noms des nœuds (vocabulaire forum)
def bet_name(st: int, line: str, role: str, ip: bool) -> str:
    """Nom forum d'un bet selon la ligne de celui qui mise (port de heroBetName de l'app)."""
    segs = (line or "").split("-")
    prev = segs[-2] if len(segs) >= 2 else ""
    if st == 1:
        return "c-bet" if role == "pfr" else ("stab" if ip else "donk")
    if prev.endswith("R") and st == 2:
        return "bet après raise"
    if prev and prev[-1] in "BR":
        if st == 2:
            return "second barrel"
        p3 = segs[-3] if len(segs) >= 3 else ""
        return "triple barrel" if p3 and p3[-1] in "BR" else "barrel river"
    if prev.endswith("C"):
        return "stab" if ip else "lead"
    if role == "pfr":
        return "delay c-bet" if st == 2 else "bet river"
    return "stab" if ip else "probe"


def node_title(key: str, role: str, ip: bool, who: str = "ton") -> str:
    """« 2|B-|none » → « Turn second barrel » ; « 1|X|bet » → « Flop vs c-bet » ; « 1|B|raise » → « Flop vs check-raise (ton c-bet) ».
    role / ip : ceux du joueur qui décide à ce nœud ; who : « ton » (toi) ou « son » (l'adversaire)."""
    try:
        s, line, facing = key.split("|")
        st = int(s)
    except ValueError:
        return key
    S = STREET[st] if 0 <= st < 4 else "?"
    if facing == "none":
        return "%s %s" % (S, bet_name(st, line, role, ip))
    hl = line.split("-")
    ol = [SP._opp_street(h, ip, i == len(hl) - 1, facing) for i, h in enumerate(hl)]
    cur = ol[-1] if ol else ""
    orole = "pfc" if role == "pfr" else "pfr"
    if facing == "bet":
        return "%s vs %s" % (S, bet_name(st, "-".join(ol[:-1] + [cur[:-1]]), orole, not ip))
    hcur = hl[-1] if hl else ""
    kind = "check-raise" if "X" in cur[:-1] else "raise"
    if facing == "raise" and "B" in hcur:
        mine = bet_name(st, "-".join(hl[:-1] + [hcur[:hcur.index("B")]]), role, ip)
        return "%s vs %s (%s %s)" % (S, kind, who, mine)
    if facing == "raise":
        return "%s vs %s" % (S, kind)
    return "%s vs re-raise" % S


def act_title(key: str, action: str, bucket: Optional[str], role: str, ip: bool, who: str = "ton") -> str:
    t = node_title(key, role, ip, who)
    if key.endswith("|none"):
        if action == "check":
            return t + " : check"
        return t + (" " + BUCKET[bucket] if bucket else "")
    sz = (" " + BUCKET[bucket]) if bucket else ""
    return t + sz + " : " + action


def spot_label(tab: str, label: str, role: str, ip: bool) -> str:
    """« P3B IP · BTN vs CO » (le spot d'abord, comme dans l'app)."""
    return "%s · %s" % (TAB_LABEL.get(tab, tab), label_out(label))


def _rec(cls: Optional[str], rec: int, action: str, me: Optional[float] = None, gto: Optional[float] = None, lvl: Optional[str] = None,
         proof: Optional[str] = None, cost: Optional[dict] = None) -> str:
    """Ce qu'on a le droit de dire d'un écart, selon son niveau de preuve (pas d'ordre sans preuve).
    v0.4.41 : trois niveaux seulement — établi (au solver ou par le coût vs GTO : un ordre), à tester (une estimation),
    rien (écart sans coût mesuré : pas une étiquette, juste le constat)."""
    lvl = lvl or ("test" if rec else "watch")
    more = (rec > 0) if rec else (me is not None and gto is not None and me < gto)
    sens = "%s %s souvent" % (action, "plus" if more else "moins")
    if lvl == "pio":
        return "établi au solver : bon exploit, continue" if cls == "ok" else "établi au solver : leak, %s" % sens
    if lvl == "cout":
        # v0.4.40 : le coût de ton écart contre la GTO (regrets GTO calculés au solver, tes mains à ce nœud)
        c = cost or {}
        return ("établi (coût vs GTO) : leak, %s, vers la GTO ; ton écart coûte %s bb/100 contre la GTO au plancher (%s si tes mains en plus "
                "sont prises au hasard), %s %% du pot par spot, et rien de mesuré chez lui ne le paie%s" % (
                    sens, frn(c.get("bb100") or 0), frn(c.get("bb100_rand") or 0), frn(100 * (c.get("pot_frac") or 0)),
                    " (preuve sûre : ≥ 300 occurrences nettes)" if proof == "sur" else ""))
    if lvl == "test":
        if cls == "ok":
            return "à tester : bon écart estimé par l'app (pas établi)"
        if proof == "thin" and cost and cost.get("order"):
            return ("à tester (moins de 100 occurrences, pas un ordre) : %s ; à ta fréquence, l'écart coûterait %s bb/100 "
                    "contre la GTO au plancher" % (sens, frn(cost.get("bb100") or 0)))
        if proof == "thin":
            return "à tester (moins de 100 occurrences, pas un ordre) : %s" % sens
        if proof == "sur":
            return "à tester (estimation de l'app sur au moins 300 occurrences, écart net ; pas un ordre) : %s" % sens
        return "à tester (estimation de l'app sur au moins 100 occurrences, pas un ordre) : %s" % sens
    return "écart vs GTO sans preuve de coût : pas un leak, aucun ordre"


# ---------------------------------------------------------------- 1. vue d'ensemble de tes écarts
def overview(api: Api, a: dict) -> dict:
    q = {"site": a.get("site") or "all", "variant": "all", "pop": "reg"}
    g = api("/api/gaps", q)
    if not g.get("available"):
        return {"error": "pas de GTO du bot pour ce filtre (base GTO non importée ou variante hors NLHE) : seuls les écarts vs regs existent"}
    tab = a.get("tab")

    def line(x):
        return "[%s] %s · %s : toi %s %% vs GTO %s %% (n %d, %s) · ≈ %s bb/100 · %s" % (
            "SRP" if x["pot_type"] == "SRP" else "P3B", label_out(x["label"]),
            act_title(x["node"], x["action"], x.get("bucket"), x["role"], x["ip"]), pct(x["pct"]), pct(x["gto"]), x["n"], x["verdict"],
            frn(x["bb100"]), _rec(x.get("cls"), x.get("rec") or 0, x["action"], x.get("pct"), x.get("gto"), x.get("lvl"), x.get("proof"), x.get("cost")))
    out = {"regle": "écart notable = net ou tendance, ≥ 5 pts et ≥ 0,05 bb/100 ; leak = rien chez les regs ne le justifie ; "
                    "bon écart = les regs dévient dans le sens qui le rend rentable. bb/100 = ordre de grandeur, ils se recoupent. "
                    "Ce récap ne garde que les écarts de fréquence globale (pas les écarts de sizing : ils sont dans l'outil matchup).",
           "par_onglet": {TAB_LABEL.get(k, k): {"leaks": v.get("leaks"), "bons_ecarts": v.get("good"),
                                                "bb100_leaks": round(v.get("bb100_leaks") or 0, 2), "bb100_bons": round(v.get("bb100_good") or 0, 2)}
                          for k, v in (g.get("by_tab") or {}).items()},
           "total": {"leaks_etablis": (g.get("n_leaks_pio") or 0) + (g.get("n_cout") or 0), "dont_au_solver": g.get("n_leaks_pio"),
                     "dont_par_le_cout": g.get("n_cout"), "bons_ecarts_etablis": g.get("n_good"), "a_tester": g.get("n_test"),
                     "ecarts_sans_cout_mesure": g.get("n_watch")},
           "niveaux_de_preuve": "trois niveaux. Établi = un ordre, avec ses arguments : au solver (ta meilleure réponse calculée contre "
                                "leurs écarts établis) ou par le coût vs GTO (l'écart coûte au moins 0,5 % du pot par spot et 0,03 bb/100 "
                                "contre la GTO, regrets GTO calculés au solver contre tes mains réelles, au plancher, et rien de mesuré "
                                "chez les regs ne le paie : « reviens vers la GTO ») ; à tester = une raison mesurée chez les regs, "
                                "estimation de l'app, pas un ordre (le nombre d'occurrences dit sa solidité) ; sans étiquette = écart vs GTO "
                                "sans preuve de coût, pas un leak, aucun conseil de changement"}
    if tab:
        bt = (g.get("by_tab") or {}).get(tab) or {}
        out["leaks"] = [line(x) for x in (bt.get("top_leaks") or [])[:12]]
        out["bons_ecarts"] = [line(x) for x in (bt.get("top_good") or [])[:6]]
        out["a_tester"] = [line(x) for x in (bt.get("top_test") or [])[:6]]
    else:
        out["leaks"] = [line(x) for x in (g.get("leaks") or [])[:12]]
        out["bons_ecarts"] = [line(x) for x in (g.get("good") or [])[:6]]
        out["a_tester"] = [line(x) for x in (g.get("test") or [])[:8]]
    return out


# ---------------------------------------------------------------- 2. un matchup complet
def resolve(pot: str, hero: str, villain: str, role: Optional[str] = None) -> List[str]:
    p = "3BP" if (pot or "").upper().replace("-", "") in ("P3B", "3BP", "3B", "3BET") else "SRP"
    h, v = POS_IN.get((hero or "").upper()), POS_IN.get((villain or "").upper())
    out = []
    for tab in SP.TABS:
        if tab["pot"] != p:
            continue
        for gi, g in enumerate(tab["groups"]):
            if role in ("pfr", "pfc") and g["role"] != role:
                continue
            if (h, v) in g["matchups"]:
                out.append(SP.matchup_id(tab["id"], gi, h, v))
    return out


def _available(pot: str, hero: Optional[str]) -> List[str]:
    p = "3BP" if (pot or "").upper().replace("-", "") in ("P3B", "3BP", "3B") else "SRP"
    h = POS_IN.get((hero or "").upper())
    out = []
    for tab in SP.TABS:
        if tab["pot"] != p:
            continue
        for g in tab["groups"]:
            for (x, y) in g["matchups"]:
                if not h or x == h:
                    out.append("%s (%s) : %s vs %s" % (tab["label"], g["title"].lower(), pos_out(x), pos_out(y)))
    return out[:40]


def _node_lines(m: dict, street: Optional[int], min_n: int) -> List[str]:
    role, ip = m["role"], m["ip"]
    out = []
    for nd in m.get("nodes") or []:
        if street and nd["street"] != street:
            continue
        if (nd.get("n_a") or 0) < min_n:
            continue
        key = "%d|%s|%s" % (nd["street"], nd["line"], nd["facing"])
        t = node_title(key, role, ip)
        cols = nd.get("cols") or []
        if nd["facing"] == "none":
            bet = next((c for c in cols if c["action"] == "bet"), None)
            s = "%s (n %d | %d) : bet %s|%s|%s%s" % (t, nd["n_a"], nd.get("n_b") or 0, pct(_cell(bet and bet.get("a"))),
                                                     pct(_cell(bet and bet.get("b"))), pct(_cell(bet and bet.get("g"))), _v(bet and bet.get("va")))
            sz = []
            for r in nd.get("rows") or []:
                c = (r.get("cells") or {}).get("bet")
                if not c or (_cell(c.get("a")) in (None, 0) and _cell(c.get("g")) in (None, 0) and _cell(c.get("b")) in (None, 0)):
                    continue
                sz.append("%s %s|%s|%s%s" % (BUCKET.get(r["bucket"], r["bucket"]), pct(_cell(c.get("a"))), pct(_cell(c.get("b"))),
                                             pct(_cell(c.get("g"))), _v(c.get("va"))))
            if sz:
                s += " ; sizings : " + ", ".join(sz)
        else:
            parts = ["%s %s|%s|%s%s" % (c["action"], pct(_cell(c.get("a"))), pct(_cell(c.get("b"))), pct(_cell(c.get("g"))), _v(c.get("va")))
                     for c in cols]
            s = "%s, tous sizings (n %d | %d) : %s" % (t, nd["n_a"], nd.get("n_b") or 0, " · ".join(parts))
            for r in nd.get("rows") or []:
                cells = r.get("cells") or {}
                na = max([(cc.get("n_a") or 0) for cc in cells.values()] or [0])
                nb = max([(cc.get("n_b") or 0) for cc in cells.values()] or [0])
                if na < 5 and nb < 30:
                    continue
                lab = ("ton bet " if nd.get("row_kind") == "own" else "vs ") + BUCKET.get(r["bucket"], r["bucket"])
                s += " ; %s (n %d | %d) : %s" % (lab, na, nb, " · ".join(
                    "%s %s|%s|%s%s" % (act, pct(_cell(cc.get("a"))), pct(_cell(cc.get("b"))), pct(_cell(cc.get("g"))), _v(cc.get("va")))
                    for act, cc in cells.items()))
        out.append(s)
    return out


def _fact_line(f: Optional[dict], label: str, role: str, ip: bool) -> Optional[str]:
    if not f or not f.get("n"):
        return None
    d = f.get("d") or 0
    tag = "" if not d else (" (écart net ou tendance)")
    return "%s : %s %% vs GTO %s %% (n %d)%s" % (label, pct(f.get("x")), pct(f.get("g")), f["n"], tag)


FACT_LABEL = {
    "next": "il barrel la street suivante après ton call", "riverX": "il bet la river après check-check au turn",
    "riverB": "il barrel la river après son barrel payé", "xr": "il fold face à ton check-raise",
    "barF": "s'il call : il fold face à ton barrel suivant", "after": "s'il call : il bet la street suivante",
    "triF": "il fold face à ton triple barrel", "rivF": "il fold face à ton bet river après check-check au turn",
    "chkF": "si tu check ici : il fold face à ton bet à la street suivante", "xrNext": "après son raise payé : il bet la street suivante",
}


def opp_line(x: dict) -> str:
    """Un leak de l'adversaire, sa décision liée chez toi et le reste de la line (même lecture que les cartes de l'app)."""
    his_role, his_ip = x["role"], x["ip"]
    hero_role, hero_ip = x.get("hero_role") or ("pfc" if his_role == "pfr" else "pfr"), x.get("hero_ip", not his_ip)
    s = "%s · lui, %s : %s %% vs GTO %s %% (n %d, %s, ≈ %s bb/100)" % (
        spot_label(x["tab"], x["label"], hero_role, hero_ip), act_title(x["node"], x["action"], x.get("bucket"), his_role, his_ip, "son"),
        pct(x["pct"]), pct(x["gto"]), int(x["n"]), x["verdict"], frn(x.get("bb100") or 0))
    e = x.get("e") or {}
    if e.get("h") and e.get("o"):
        s += " ; face à toi %s %% (n %d), face aux autres %s %% (n %d)%s" % (
            pct(e["h"].get("pct")), int(e["h"].get("n") or 0), pct(e["o"].get("pct")), int(e["o"].get("n") or 0),
            ", il joue autrement contre toi : lu face à toi" if e.get("src") == "toi" else "")
    r = x.get("read") or {}
    if r.get("t") == "def":
        s += " → ta décision : %s" % act_title(r["hk"], "fold", r.get("hb"), hero_role, hero_ip)
        if r.get("T") is not None and r["T"] >= 0.95:
            s += " ; cible : fold plus que la GTO (%s %%, toi %s %%) : la suite de la line te coûte (ses barrels plus loin) ; " \
                 "sa fréquence de bet seule ne dit pas avec quelles mains il bet, à vérifier sur ses showdowns" % (pct(r.get("gF")), pct(r.get("hF")))
        elif r.get("T") is not None:
            s += " ; cible de fold ≈ %s %% (GTO %s %%, toi %s %%)" % (pct(r["T"]), pct(r.get("gF")), pct(r.get("hF")))
            if r.get("R") is not None and abs(r["R"] - 1) >= 0.03:
                s += " ; réalisation R = %s (%s)" % (frn(r["R"]), "il te laisse réaliser" if r["R"] > 1 else "il te chasse avec ses barrels")
    elif r.get("t") in ("bet", "raise"):
        what = "ton bet" if r["t"] == "bet" else "ton raise"
        s += " → ta décision : %s (%s)" % (act_title(r["hk"], r["t"] if r["t"] == "raise" else "bet", r.get("hb"), hero_role, hero_ip), what)
        resp = r.get("resp") or {}
        rs = ["%s %s %% vs GTO %s %%" % (k, pct(v.get("x")), pct(v.get("g"))) for k, v in resp.items() if v]
        if rs:
            s += " ; sa réponse : " + ", ".join(rs)
        p = r.get("plan")
        if p:
            s += " ; avec tes airs, écart vs GTO de chaque ligne (pas une EV : 0 = il joue comme la GTO après cette action ; " \
                 "réalisation après son call comprise) : bet %s %s bb par spot, check %s bb ; meilleur sizing de bet : %s (%s bb)" % (
                BUCKET.get(p["bk"], p["bk"]), frn(p.get("dv") or 0, 2, True), frn(p.get("vx") or 0, 2, True),
                BUCKET.get(p.get("best"), p.get("best") or "—"), frn(p.get("bestDv") or 0, 2, True))
            if abs(p.get("mg") or 0) > 0.02:
                s += " ; dont marge GTO de ce bet contre le check : %s bb (solveur : %s)" % (
                    frn(p["mg"], 2, True), "la GTO ne bet presque jamais ses airs ici" if p["mg"] < -0.5 else "les airs y sont presque indifférents")
    facts = [_fact_line(f, FACT_LABEL.get(k, k), his_role, his_ip) for k, f in (r.get("facts") or {}).items()]
    facts = [f for f in facts if f]
    if facts:
        s += " ; reste de la line : " + " ; ".join(facts)
    return s


def matchup(api: Api, a: dict) -> dict:
    mid = a.get("id")
    if not mid:
        cands = resolve(a.get("pot", "SRP"), a.get("hero", ""), a.get("villain", ""), a.get("role"))
        if not cands:
            return {"error": "aucun matchup %s %s vs %s dans l'app" % (a.get("pot"), a.get("hero"), a.get("villain")),
                    "matchups_disponibles": _available(a.get("pot", "SRP"), a.get("hero"))}
        if len(cands) > 1:
            return {"plusieurs_lectures": [{"id": c, "spot": "%s · %s" % (TAB_LABEL[c.split(":")[0]], SP.find(c)["group"]["title"])} for c in cands],
                    "note": "redemande avec role (pfr = tu as open ou 3-bet, pfc = tu as call) ou avec l'id"}
        mid = cands[0]
    site = a.get("site") or "all"
    q = {"id": mid, "side": "hero", "site": site, "variant": "all", "pop": "reg"}
    m = api("/api/matchup", q)
    if m.get("error"):
        return m
    f = SP.find(mid)
    cnt = m.get("counts") or {}
    g = m.get("gto") or {}
    street = int(a["street"]) if a.get("street") else None
    gt = f["group"]["title"]
    out = {"spot": "%s · %s · %s (%s)" % (m["tab"], label_out(m["label"].split(" · ")[-1]), gt[:1].lower() + gt[1:], "IP" if m["ip"] else "OOP"),
           "id": mid,
           "mains": "toi %d mains dans ce matchup (sur %d) ; regs dans ton siège %d mains ; regs en face %d mains" % (
               cnt.get("hero_matchup") or 0, cnt.get("hero_total") or 0, cnt.get("regs_same_seat") or 0, cnt.get("regs_matchup") or 0),
           "gto": ("GTO du bot : %s%s" % (g.get("line"), " (≈ ligne voisine)" if g.get("approx") else "")) if g.get("available")
           else "pas de GTO pour ce spot : les verdicts comparent aux regs, ce ne sont pas des leaks prouvés",
           "lecture": "chaque case = toi | regs dans ton siège | GTO, en %% ; [net / tendance ±x pts] = ta déviation vs %s ; "
                      "n = tes occasions | celles des regs" % ("GTO" if g.get("available") else "regs"),
           "noeuds": _node_lines(m, street, int(a.get("min_n") or (15 if street else 30)))}
    gaps = api("/api/gaps", {"site": site, "variant": "all", "pop": "reg"})
    mine = ((gaps.get("matchups") or {}).get(mid) or {}).get("all") or []
    if mine:
        out["tes_ecarts"] = ["%s : toi %s %% vs GTO %s %% (n %d, %s, ≈ %s bb/100) → %s" % (
            act_title(x["node"], x["action"], x.get("bucket"), m["role"], m["ip"]), pct(x.get("pct")), pct(x.get("gto")), int(x.get("n") or 0),
            x.get("verdict"), frn(x.get("bb100") or 0), _rec(x.get("cls"), x.get("rec") or 0, x["action"], x.get("pct"), x.get("gto"), x.get("lvl"), x.get("proof"), x.get("cost")))
            for x in mine if not street or x["node"].startswith("%d|" % street)][:15]
    og = api("/api/opp_gaps", {"who": a.get("who") or "reg", "site": site, "variant": "all", "pop": "reg"})
    his = [x for x in (og.get("items") or []) if x.get("mid") == mid and (not street or x["street"] == street)]
    if his:
        out["ses_leaks_et_tes_exploits"] = [opp_line(x) for x in his[:10]]
    sv = solver_block(api("/api/pio", {"id": mid}) or {})
    if sv:
        out["calcule_au_solver"] = sv
    else:
        out["calcule_au_solver"] = "aucun calcul au solver pour ce matchup : les conseils et les bb ci-dessus sont des estimations de l'app, à présenter comme telles"
    return out


SOLVER_ACT = {"x": "check", "f": "fold", "c": "call", "r": "raise", "b33": "bet 1/3 pot", "b66": "bet 2/3 pot", "b100": "bet pot"}


def solver_block(e: dict) -> Optional[dict]:
    """Le calcul au solver d'un matchup (nodelock de leurs écarts établis) : gain, ce qui est imposé, ta stratégie
    recalculée nœud par nœud. Un changement n'est « établi » que s'il va dans le même sens (≥ 3 pts) sous toutes les
    hypothèses de composition calculées ; sinon il « dépend de ses mains »."""
    if not e or not e.get("available"):
        return None
    g = e["gain"]
    pc = lambda v: "%d %%" % round(100 * v)   # noqa: E731
    multi = len(e.get("compos") or {}) > 1

    def sp(n, k):
        gto = n["gto"].get(k, 0.0)
        xs = [x.get(k, 0.0) for x in [n.get("exp") or {}] + list(n.get("alt") or [])]
        ds = [x - gto for x in xs]
        st = "flat" if all(abs(d) < 0.03 for d in ds) else "move" if all(abs(d) >= 0.03 for d in ds) and (all(d > 0 for d in ds) or all(d < 0 for d in ds)) else "compo"
        to = "%d à %s" % (round(100 * min(xs)), pc(max(xs))) if len(xs) > 1 and max(xs) - min(xs) >= 0.05 else pc(xs[0])
        return st, max(abs(d) for d in ds), "%s %s → %s%s" % (SOLVER_ACT.get(k, k), pc(gto), to, " (dépend de ses mains)" if st == "compo" else "")
    out = {"gain": "%s bb par spot arrivé au flop vs GTO (selon le flop : %s à %s ; %d flops ; écarts imposés au %s ; précision du solver ± %s bb)" % (
        frn(g["mean"], 2, True), frn(g["min"], 2, True), frn(g["max"], 2, True), e["flops"], "flop et au turn" if e["depth"] == "turn" else "flop", frn(e["prec"], 2)),
        "lecture": ("exploit établi : c'est le calcul qui fait foi, il prime sur les estimations de l'app" if e["sig"]
                    else "gain dans la précision du solver : pas d'exploit établi, jouer GTO ici"),
        "limites": "borne basse (le reste de son jeu reste GTO) ; river non imposée ; moyennes sur les flops calculés : direction par type de main, pas une stratégie flop par flop"}
    if multi:
        out["gain_selon_ses_mains"] = ("de %s à %s bb selon les mains avec lesquelles il bet en plus ou en moins (en proportion, faibles d'abord, fortes d'abord). "
                                       "Un changement marqué « dépend de ses mains » n'est pas un exploit établi : ne le conseille pas sans lecture de ses showdowns") % (
            frn(e["lo"], 2, True), frn(e["hi"], 2, True))
    else:
        out["hypothese"] = "une seule hypothèse calculée : il dévie avec les mêmes mains qu'à la GTO, en proportion"
    if e.get("approx"):
        out["approximation"] = "calcul fait sur " + label_out(e["approx"].split(" · ")[-1])
    if e.get("partiel"):
        out["calcul_partiel"] = "%d flops calculés sur %d prévus%s : les chiffres valent pour les flops calculés, à dire au joueur" % (
            e["flops"], e.get("flops_prevus") or e["flops"], " (les flops rainbow manquent)" if e["partiel"] == "sans rainbow" else "")
    out["ecarts_des_regs_imposes"] = ["il, %s : %s" % (lk["name"], " ; ".join(
        "%s %s → %s" % (SOLVER_ACT.get(k, k), pc(lk["gto"][k]), pc((lk.get("cible") or {}).get(k, 0.0))) for k in lk["gto"] if abs((lk.get("cible") or {}).get(k, 0.0) - lk["gto"][k]) >= 0.02) or "fréquences GTO")
        for lk in e.get("locks") or []]
    strat, same = [], []
    for n in e.get("hero") or []:
        mv = [t for t in (sp(n, k) for k in n["gto"]) if t[0] != "flat"]
        if not mv:
            same.append(n["name"])
            continue
        line = "%s : %s" % (n["name"], " ; ".join(t[2] for t in mv))
        cats = []
        for c in n.get("cats") or []:
            if c["part"] < 0.04:
                continue
            ks = sorted((t for t in (sp(c, k) for k in c["gto"]) if t[0] != "flat" and t[1] >= 0.08), key=lambda t: -t[1])[:2]
            if ks:
                cats.append("%s (%s de ta range) %s" % (c["cat"], pc(c["part"]), ", ".join(t[2] for t in ks)))
        strat.append(line + ((" | par type de main : " + " ; ".join(cats)) if cats else ""))
    out["ta_strategie_gto_vers_exploit"] = strat
    if same:
        out["reste_gto"] = same
    return out
