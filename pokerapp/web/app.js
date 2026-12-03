/* Interface du coach poker — vanilla JS. v0.2 : populations (regs / fish / sélection), GTO, graphiques interactifs, FR/EN. */
(function () {
  "use strict";
  const CH = window.Charts;

  // ---------------------------------------------------------------- i18n
  const I18N = {
    fr: {
      "nav.home": "Accueil", "nav.sessions": "Sessions", "nav.jeu": "Mon jeu", "nav.joueurs": "Adversaires", "nav.exploits": "Mes exploits", "nav.bb_def": "Défense BB",
      "nav.graph": "Résultats", "nav.import": "Importer des mains", "nav.settings": "Réglages",
      "side.site": "Site", "side.variant": "Variante", "all.m": "Tous", "all.f": "Toutes", "hands": "mains", "hands_in_db": "mains en base",
      "pop.pool": "Tout le pool", "pop.reg": "Regs", "pop.fish": "Fish", "pop.other": "Autres", "pop.unknown": "Peu vus", "pop.excluded": "Exclus", "pop.selection": "Sélection", "pop.hero": "Toi", "pop.gto": "GTO",
      "verdict.net": "Déviation nette", "verdict.tendance": "Tendance", "verdict.aucun": "Pas de déviation", "verdict.insuffisant": "Trop peu de données",
      "home.title": "Accueil", "home.empty": "Aucune main pour l'instant",
      "home.empty_text": "Importe tes historiques de mains : l'application lit tes fichiers, construit ta base locale et calcule tes stats, celles des regs et des fish que tu rencontres, tes leaks et les adaptations.",
      "home.import": "Importer des mains", "import.title": "Importer des mains", "import.sub": "Dossier d'historiques de la room, ou fichiers glissés ici. Les mains déjà présentes sont ignorées.",
      "settings.title": "Réglages", "settings.sub": "Langue et affichage.", "settings.lang": "Langue", "settings.theme": "Fond de l'app", "settings.hero": "Tes pseudos (facultatif, un par site)", "settings.save": "Enregistrer",
      "chat.offline": "Le coach n'est pas disponible pour le moment. Tes stats, tes leaks et le plan d'exploit restent à jour dans les autres onglets.",
      "chat.placeholder": "Pose une question sur ton jeu…", "chat.send": "Envoyer",
          },
    en: {
      "nav.home": "Home", "nav.sessions": "Sessions", "nav.jeu": "My game", "nav.joueurs": "Opponents", "nav.exploits": "My exploits", "nav.bb_def": "BB defence",
      "nav.graph": "Results", "nav.import": "Import hands", "nav.settings": "Settings",
      "side.site": "Site", "side.variant": "Variant", "all.m": "All", "all.f": "All", "hands": "hands", "hands_in_db": "hands in database",
      "pop.pool": "Whole pool", "pop.reg": "Regs", "pop.fish": "Fish", "pop.other": "Others", "pop.unknown": "Rarely seen", "pop.excluded": "Excluded", "pop.selection": "Selection", "pop.hero": "You", "pop.gto": "GTO",
      "verdict.net": "Clear gap", "verdict.tendance": "Trend", "verdict.aucun": "No gap", "verdict.insuffisant": "Too few samples",
      "home.title": "Home", "home.empty": "No hands yet",
      "home.empty_text": "Import your hand histories: the app reads your files, builds your local database and computes your stats, those of the regs and fish you meet, your leaks and the adaptations.",
      "home.import": "Import hands", "import.title": "Import hands", "import.sub": "A room's hand-history folder, or files dropped here. Hands already present are skipped.",
      "settings.title": "Settings", "settings.sub": "Language and display.", "settings.lang": "Language", "settings.theme": "App background", "settings.hero": "Your screen names (optional, one per site)", "settings.save": "Save",
      "chat.offline": "The coach is not available right now. Your stats, gaps and exploit plan stay up to date in the other tabs.",
      "chat.placeholder": "Ask about your game…", "chat.send": "Send",
          },
  };
  // me = le joueur lu dans ta colonne (« à ta place ») ; opp = l'adversaire que tu exploites (tu restes toi, il est en face)
  const state = { site: "all", variant: "all", overview: null, screen: "home", lang: "fr", theme: "dark", pop: "reg", tz: -new Date().getTimezoneOffset(), me: "hero", meLabel: "", opp: null, oppLabel: "", pickMode: "place", mode: "simple", detail: {} };
  // v0.6 : deux affichages. « Simple » (par défaut) : pages épurées, toi vs GTO, peu de texte ; « Expert » : tout le détail
  // (tableaux par sizing, regs, exploits chiffrés, calculs). En simple, chaque page garde un bouton vers son détail.
  try { if (localStorage.getItem("mode") === "expert") state.mode = "expert"; } catch (e) { /* stockage indisponible */ }
  // noms d'un joueur choisi (alias, groupe, ★, pseudo, fish, regs) : « Rysed » plutôt que « Rysed (2 pseudos) » dans une phrase
  const pPlural = (k) => /^(group:|saved$|fish$|reg$)/.test(k || "");
  const pShort = (k, lbl) => (k === "fish" ? LL("les fish", "the fish") : k === "reg" ? LL("les regs", "the regs") : k === "saved" ? LL("tes ★", "your ★") : (lbl || k || "").replace(/ \(\d+ pseudos\)$/, ""));
  const pDe = (k, lbl) => (k === "fish" ? LL("des fish", "of the fish") : k === "reg" ? LL("des regs", "of the regs") : k === "saved" ? LL("de tes ★", "of your ★") : LL("de ", "of ") + pShort(k, lbl));
  const pA = (k, lbl) => (k === "fish" ? LL("aux fish", "the fish") : k === "reg" ? LL("aux regs", "the regs") : k === "saved" ? LL("à tes ★", "your ★") : LL("à ", "") + pShort(k, lbl));
  const pCol = (k, lbl) => { const n = k === "fish" ? "FISH" : k === "saved" ? LL("TES ★", "YOUR ★") : k === "reg" ? "REGS" : pShort(k, lbl).toUpperCase(); return n.length > 12 ? n.slice(0, 11) + "…" : n; };
  // le joueur analysé dans le préflop et les onglets de spots : toi, ou un alias / un groupe / tes ★ / un pseudo / les fish
  const isMe = () => !!state.me && state.me !== "hero";
  const mePlural = () => pPlural(state.me);
  const meName = () => (isMe() ? state.meLabel || state.me : LL("toi", "you"));
  const meShort = () => pShort(state.me, meName());
  const capF = (x) => (x ? x.charAt(0).toUpperCase() + x.slice(1) : x);
  const deMe = () => pDe(state.me, meName());   // « Analyse de Rysed », « Analyse des fish »
  const aMe = () => pA(state.me, meName());     // « face à Rysed », « face aux fish »
  // en-tête de la colonne du joueur lu : TOI, ou le nom de l'alias / du groupe (court, le nom complet en bulle)
  const meCol = () => (isMe() ? pCol(state.me, meName()) : LL("TOI", "YOU"));
  const meP = () => (isMe() ? { me: state.me } : {});
  // l'adversaire exploité : ses mains dans le siège d'en face de chaque matchup, tes verdicts chiffrés contre lui
  const isOpp = () => !!state.opp;
  const oppShort = () => pShort(state.opp, state.oppLabel);
  const oppCol = () => pCol(state.opp, state.oppLabel);
  const oppPlural = () => pPlural(state.opp);
  // la population à lire pour un choix d'adversaire (un pseudo seul devient « players:pseudo »)
  const oppWho = (k) => (!k ? "" : /^(person:|group:|players:)/.test(k) || ["saved", "fish", "reg"].indexOf(k) >= 0 ? k : "players:" + k);
  const t = (k) => (I18N[state.lang] && I18N[state.lang][k]) || I18N.fr[k] || k;
// libellé de stat localisé
  const en = () => state.lang === "en";

  // ---------------------------------------------------------------- utilitaires
  const $ = (sel, root) => (root || document).querySelector(sel);
  const el = (tag, attrs, ...children) => {
    const n = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") n.className = v;
      else if (k === "html") n.innerHTML = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      n.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return n;
  };
  const pct = (x, d) => (x === null || x === undefined) ? "—" : (100 * x).toFixed(d === undefined ? 0 : d) + " %";
  const num = (x, d) => (x === null || x === undefined) ? "—" : Number(x).toFixed(d === undefined ? 1 : d);
  const sgn = (x, d) => (x === null || x === undefined) ? "—" : (x > 0 ? "+" : "") + num(x, d);
  const fmtInt = (x) => (x === null || x === undefined) ? "—" : Number(x).toLocaleString(en() ? "en-GB" : "fr-FR");
  const fmtDate = (ts) => ts ? ts.slice(0, 10).split("-").reverse().join("/") : "—";
  const localDT = (ts) => { if (!ts) return "—"; const d = new Date(ts + "Z"); return isNaN(d) ? ts : d.toLocaleString(en() ? "en-GB" : "fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
  const localTime = (ts) => { if (!ts) return ""; const d = new Date(ts + "Z"); return isNaN(d) ? ts.slice(11, 16) : d.toLocaleTimeString(en() ? "en-GB" : "fr-FR", { hour: "2-digit", minute: "2-digit" }); };
  const SITE_LABEL = { winamax: "Winamax", ggpoker: "GGPoker", pokerstars: "PokerStars", partypoker: "partypoker", ipoker: "iPoker (partypoker.fr)", unibet: "Unibet", betclic: "Betclic", stars_like: "Autre" };
  const siteName = (s) => s === "all" ? (en() ? "all sites" : "tous les sites") : (SITE_LABEL[s] || s);
  const popName = (p) => t("pop." + p) || p;
  const vLabel = (v) => t("verdict." + (v || "aucun"));

  const APP_VERSION = "0.6.0";
  // v0.4.37 : six fonds, du plus sombre au plus clair ; Sombre par défaut (les anciennes valeurs « dark », « light », « doux »… donnent Sombre)
  const FONDS = { "sombre-profond": ["Sombre profond", "Deep dark"], sombre: ["Sombre (par défaut)", "Dark (default)"], "sombre-doux": ["Sombre doux", "Soft dark"],
    "clair-tamise": ["Clair tamisé", "Dimmed light"], "clair-doux": ["Clair doux", "Soft light"], "clair-vif": ["Clair vif (blanc)", "Bright (white)"] };
  const fondOf = (v) => (FONDS[v] ? v : "sombre");
  const setFond = (v, keep) => { document.documentElement.dataset.fond = fondOf(v); if (keep) { try { localStorage.setItem("fond", fondOf(v)); } catch (e) { /* navigation privée */ } } };
  const cssv = (name, dflt) => { try { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || dflt; } catch (e) { return dflt; } };
  // couleurs lues dans le thème au moment du dessin (elles changent avec le fond)
  const themed = (map) => new Proxy(map, { get: (t, k) => (typeof k === "string" && t[k] ? cssv(t[k][0], t[k][1]) : undefined) });
  // v0.4.38 : sur un aplat de couleur, l'encre qui contraste le plus (WCAG) : « ink-d » (sombre) ou « ink-l » (blanche)
  const lumOf = (c) => { const m = /^#([0-9a-f]{6})$/i.exec(String(c || "").trim()); if (!m) return null;
    const v = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)));
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const inkOn = (c) => { const y = lumOf(c); if (y === null) return ""; return (y + 0.05) / 0.0581 >= 1.05 / (y + 0.05) ? "ink-d" : "ink-l"; };
  async function api(path, params, body) {
    const u = new URL(path, location.origin);
    if (params) for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") u.searchParams.set(k, v);
    const r = await fetch(u, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
    const j = await r.json();
    if (j && j.error === "route inconnue") toast(en() ? "The server runs an older version: close the black window and launch run again." : "Le serveur tourne sur une ancienne version : ferme la fenêtre noire et relance run.", 6000);
    return j;
  }
  function toast(msg, ms) { const n = $("#toast"); n.textContent = msg; n.classList.remove("hidden"); clearTimeout(n._h); n._h = setTimeout(() => n.classList.add("hidden"), ms || 3000); }
  function badge(v, extra) { return el("span", { class: "badge " + (v || "aucun") + (extra ? " " + extra : "") }, vLabel(v)); }
  function tile(label, value, sub, opts) {
    opts = opts || {};
    return el("div", { class: "tile" + (opts.hl ? " hl" : "") },
      el("div", { class: "label" }, el("span", null, label), opts.badge || null),
      el("div", { class: "value" + (opts.cls ? " " + opts.cls : "") + (opts.small ? " sm" : "") }, value, opts.unit ? el("span", { class: "unit" }, opts.unit) : null),
      sub ? el("div", { class: "sub" }, sub) : null);
  }
  function card(c) { const sym = { s: "♠", h: "♥", d: "♦", c: "♣" }[c[1]] || ""; return el("span", { class: "pc " + c[1] }, c[0] === "T" ? "10" : c[0], sym); }
  function cardsRow(cards, small) { return el("div", { class: "cards-row" }, (cards || []).map((c) => { const n = card(c); if (small) n.classList.add("sm"); return n; })); }
  function pills(options, current, onPick, small) {
    return el("div", { class: "row" }, options.map((o) => el("button", { class: "pill" + (small ? " sm" : "") + (o.value === current ? " on" : ""), onclick: () => onPick(o.value) }, o.label)));
  }
  function segmented(options, current, onPick) {
    return el("div", { class: "seg" }, options.map((o) => el("button", { class: (o.value === current ? "on " : "") + (o.cls || ""), onclick: () => onPick(o.value) }, o.label)));
  }
  function setTitle(ti, sub, right) {
    $("#screen-title").textContent = ti; $("#screen-sub").textContent = sub || ""; const r = $("#topbar-right"); r.innerHTML = ""; if (right) r.append(...[].concat(right));
    // v0.6 : page ouverte en détail depuis l'affichage simple → un bouton pour revenir à la page simple
    if (state.mode !== "expert" && state.detail[state.screen] && hasSimple(state.screen)) r.prepend(el("button", { class: "btn ghost sm back-simple", onclick: () => setDetail(false) }, LL("← Vue simple", "← Simple view")));
  }
  function content(...nodes) { const c = $("#content"); c.innerHTML = ""; c.append(...nodes.flat().filter(Boolean)); CH.hideTip(); return c; }
  function skeleton() { return el("div", { class: "stack" }, el("div", { class: "skeleton", style: "min-height:96px" }), el("div", { class: "skeleton", style: "min-height:260px" })); }
  function openModal(node) { $("#modal-body").innerHTML = ""; $("#modal-body").append(node); $("#modal .modal-box").classList.remove("wide"); $("#modal").classList.remove("hidden"); }
  $("#modal-close").onclick = () => $("#modal").classList.add("hidden");
  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") $("#modal").classList.add("hidden"); });
  function applyLang() {
    document.documentElement.lang = state.lang;
    document.querySelectorAll("[data-t]").forEach((n) => (n.textContent = t(n.dataset.t)));
    setFond(state.theme, true);   // v0.4.37 : six fonds, gardé aussi dans le navigateur pour l'afficher dès le chargement
  }

  // ---------------------------------------------------------------- navigation (anti-chevauchement)
  const SCREENS = { home, preflop: preflopScreen, exploits: (seq) => exploitsScreen(seq), sessions, graph, aliases: (seq) => aliasesScreen(seq), fish: (seq) => fishScreen(seq), import: importScreen, settings, admin };
  ["srp_ip", "bb_def", "srp_oop", "bvb", "p3b_oop", "p3b_ip"].forEach((id) => { SCREENS[id] = (seq) => spotScreen(seq, id); });
  // v0.6 : deux pages d'entrée, dessinées par simple.js dans les deux affichages : « Mon jeu » (les spots) et « Adversaires »
  SCREENS.jeu = (seq) => window.BGS.screens.jeu(seq);
  SCREENS.joueurs = (seq) => window.BGS.screens.joueurs(seq);
  let renderSeq = 0;
  // la page simple d'un écran, s'il en a une et qu'elle s'applique (un joueur choisi à ta place ou à exploiter se lit en expert)
  const simpleFor = (name) => {
    const S = window.BGS;
    if (!S || state.mode === "expert" || state.detail[name] || !S.screens[name]) return null;
    if (S.heroOnly[name] && (isMe() || isOpp())) return null;
    return S.screens[name];
  };
  const hasSimple = (name) => !!(window.BGS && window.BGS.screens[name] && !window.BGS.both[name]);
  function setMode(m) {
    state.mode = m === "expert" ? "expert" : "simple"; state.detail = {};
    try { localStorage.setItem("mode", state.mode); } catch (e) { /* stockage indisponible */ }
    paintMode(); route();
  }
  function paintMode() {
    document.documentElement.dataset.mode = state.mode;
    document.querySelectorAll("#mode-sw button").forEach((b) => b.classList.toggle("on", b.dataset.mode === state.mode));
  }
  document.querySelectorAll("#mode-sw button").forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
  // en simple : ouvrir le détail expert de la page affichée, puis en revenir
  function setDetail(on) { state.detail[state.screen] = !!on; route(); }
  // menu : les groupes SRP et P3B se déplient d'un clic, et restent ouverts quand on est dans un de leurs onglets
  function paintNav() {
    document.querySelectorAll("#nav a[data-screen]").forEach((a) => a.classList.toggle("on", a.dataset.screen === state.screen));
    // v0.6 : un groupe (Mon jeu, Adversaires) s'ouvre quand on est dedans, et se referme quand on en sort
    document.querySelectorAll("#nav .nav-grp").forEach((g) => {
      const has = !!g.querySelector('a[data-screen="' + state.screen + '"]');
      g.classList.toggle("has-on", has);
      g.classList.toggle("open", has);
    });
    paintMode();
  }
  async function route() {
    let name = (location.hash || "#home").slice(1).split("?")[0];
    // anciens onglets : le coach est une bulle, le leak finding est l'accueil d'un joueur exploité, les ranges sont dans le Préflop
    if (name === "chat") { coachToggle(true); name = "home"; }
    if (name === "leakfinding") name = "home";
    if (name === "charts") name = "preflop";
    const prev = state.screen;
    state.screen = SCREENS[name] ? name : "home";
    // le détail expert ouvert sur une page se referme quand on la quitte ; un lien venu d'une page expert vers une case
    // précise (state.focus) s'ouvre dans le détail du spot
    if (prev !== state.screen) state.detail = {};
    if (state.focus && state.mode !== "expert") {
      // en simple, un lien vers une stat (post-it, main à revoir…) ouvre la page simple du spot et la fiche de la stat
      if (!state.focus.kind && window.BGS && window.BGS.heroOnly[state.screen] && !(isMe() || isOpp())) { window.BGS.focus = state.focus; state.focus = null; }
      else state.detail[state.screen] = true;
    }
    const seq = ++renderSeq;
    const fn = simpleFor(state.screen) || SCREENS[state.screen];
    document.documentElement.dataset.view = fn === SCREENS[state.screen] && !(window.BGS && window.BGS.both[state.screen]) ? "expert" : "simple";
    paintNav();
    paintCoach();
    content(skeleton());
    try { await fn(seq); } catch (e) { if (seq === renderSeq) content(el("div", { class: "card bad" }, "Erreur : " + e.message)); console.error(e); }
    if (seq === renderSeq) paintCoach();
  }
  const alive = (seq) => seq === renderSeq;   // la réponse concerne-t-elle encore l'écran affiché ?
  window.addEventListener("hashchange", route);
  $("#f-site").onchange = (e) => { state.site = e.target.value; route(); };
  $("#f-variant").onchange = (e) => { state.variant = e.target.value; route(); };

  // Joueur analysé : les onglets de spots et le préflop lisent ses mains à la place des tiennes (colonne LUI / EUX),
  // les regs comparés sont les autres, ses leaks et ses adversaires sont lus face à lui. L'accueil, Mes exploits,
  // Sessions et Résultats restent les tiens.
  function goScreen(go) {
    if (go) { if (location.hash === "#" + go) route(); else location.hash = "#" + go; }
    else if (["home", "jeu", "preflop", ...TAB_ORDER].indexOf(state.screen) >= 0) route();
  }
  // « À ta place » : ses stats dans ta colonne (lui | regs | GTO)
  function setSubject(key, label, go) {
    state.me = key && key !== "hero" && key !== "reg" ? key : "hero";
    state.meLabel = isMe() ? (label || key) : "";
    if (isMe()) { state.opp = null; state.oppLabel = ""; state.pickMode = "place"; }
    paintSubjects(); paintGapBadges();
    goScreen(go);
  }
  // « L'exploiter » : tu restes toi ; il devient ton adversaire dans chaque spot (sa vue, ses leaks, tes verdicts contre lui)
  function setOpp(key, label, go) {
    const k = key && key !== "hero" && key !== "reg" ? key : null;
    state.opp = k; state.oppLabel = k ? (label || k) : "";
    if (k) { state.me = "hero"; state.meLabel = ""; state.pickMode = "exploit"; }
    paintSubjects(); paintGapBadges();
    goScreen(go);
  }
  const clearPlayer = () => { state.opp = null; state.oppLabel = ""; setSubject("hero"); };
  // le menu « Joueur » en haut du préflop, des onglets de spots et du leak finding : toi (ou les regs), tes groupes,
  // tes ★, tes alias, les fish ; avec un joueur choisi : « L'exploiter » (défaut) ou « À ta place »
  let subjCache = null;                          // rechargé après une action dans Aliases
  const loadSubjects = () => (subjCache || (subjCache = api("/api/aliases/subjects").catch(() => null)));
  const curPlayer = () => state.opp || (isMe() ? state.me : null);
  const curPlayerLabel = () => (state.opp ? state.oppLabel : isMe() ? state.meLabel : "");
  async function fillSubjects(sel) {
    const d = await loadSubjects();
    const opt = (k, lbl) => el("option", { value: k, "data-label": lbl }, lbl);
    const grp = (label, xs) => (xs && xs.length ? el("optgroup", { label }, xs.map((x) => opt(x.key, x.label))) : null);
    sel.innerHTML = "";
    sel.append(opt("hero", LL("Toi", "You")));
    [grp(LL("Tes groupes", "Your groups"), d && d.groups), grp(LL("★ Tes joueurs sauvegardés", "★ Saved players"), d && d.saved),
      grp(LL("Tes alias (plusieurs pseudos)", "Your aliases"), d && d.aliases),
      grp(LL("Ensembles", "Pools"), [...(d && d.saved && d.saved.length ? [{ key: "saved", label: LL("Tous tes ★", "All your ★") }] : []), { key: "fish", label: LL("Les fish", "The fish") }])]
      .forEach((x) => x && sel.append(x));
    const cur = curPlayer();
    if (cur && ![...sel.options].some((o) => o.value === cur)) sel.append(opt(cur, curPlayerLabel() || cur));
    sel.value = cur || "hero";
  }
  function paintSubjects() { document.querySelectorAll("select.subj-sel").forEach((s) => fillSubjects(s)); }
  function subjectPicker(where) {
    where = where || "spots";
    const cur = curPlayer();
    const sel = el("select", { class: "subj-sel", "data-where": where, title: LL("Choisis un joueur : un alias, un groupe, tes ★, les fish. « HERO » : il prend la place de hero (ses stats, ses leaks). « Exploiter hero » : tu restes toi, il est en face dans chaque spot.", "Pick a player") },
      el("option", { value: cur || "hero" }, cur ? curPlayerLabel() || cur : LL("Toi", "You")));
    sel.onchange = () => {
      const o = sel.selectedOptions[0], lbl = o ? o.dataset.label || o.textContent : "";
      if (sel.value === "hero" || sel.value === "reg") clearPlayer();
      else if (state.pickMode === "exploit") setOpp(sel.value, lbl);
      else setSubject(sel.value, lbl);
    };
    fillSubjects(sel);
    // avec un joueur : il est hero (ses stats, ses leaks), ou tu l'exploites (tu restes toi, il est en face)
    const mode = cur ? el("div", { class: "seg subj-mode" },
      el("button", { class: isMe() ? "on" : "", title: LL("Il prend la place de hero : ses stats dans la colonne de hero, ses leaks vs GTO, les regs qui lui font face.", "He takes the hero seat: his stats, his leaks."),
        onclick: () => { if (!isMe()) setSubject(cur, curPlayerLabel()); } }, "HERO"),
      el("button", { class: isOpp() ? "on" : "", title: LL("Tu restes toi, il est en face dans chaque spot : ses leaks en cadres bleus, tes exploits chiffrés contre lui.", "You stay you; he sits opposite: his leaks, your exploits."),
        onclick: () => { if (!isOpp()) setOpp(cur, curPlayerLabel()); } }, LL("Exploiter hero", "Exploit hero"))) : null;
    return el("div", { class: "subj-pick" + (cur ? " on" : "") }, el("span", { class: "subj-lbl" }, LL("Joueur", "Player")), sel, mode,
      cur ? el("button", { class: "subj-x", title: LL("Revenir à toi", "Back to you"), onclick: clearPlayer }, "✕") : null,
      el("a", { href: "#aliases", class: "subj-more", title: LL("Choisir n'importe quel joueur : onglet Aliases", "Pick any player in Aliases") }, LL("Autre joueur…", "Other player…")));
  }
  // en tête des onglets de spots quand tu exploites un joueur : une ligne fine (le menu « Joueur » dit déjà qui)
  function oppBanner() {
    if (!isOpp()) return null;
    const pl = oppPlural();
    return el("div", { class: "mode-strip opp" },
      el("span", null, el("strong", null, "◎ " + LL("Tu exploites " + oppShort(), "Exploiting " + oppShort())),
        LL(" · cadres bleus = " + (pl ? "leurs" : "ses") + " leaks · tes verdicts sont chiffrés contre " + (pl ? "eux" : "lui") + " · ta colonne TOI reste toutes tes mains", " · blue frames = his leaks · your verdicts are computed against him")),
      el("a", { href: "#home", class: "ms-link" }, LL("Tous " + (pl ? "leurs" : "ses") + " leaks →", "All his leaks →")));
  }
  // en tête du préflop et des onglets de spots quand un alias a pris la place de hero
  function subjectBanner() {
    if (!isMe()) return null;
    const pl = mePlural();
    return el("div", { class: "mode-strip", title: LL("Les verdicts sont écrits à " + (pl ? "leur" : "sa") + " place : « tu » = " + meShort() + ", « il » = le joueur en face. " + (pl ? "Leurs" : "Ses") + " cartes ne sont connues qu'au showdown : pas de composition de range.", "Verdicts are written for them.") },
      el("span", null, el("strong", null, "HERO = " + meShort()),
        LL(" · colonne " + meCol() + " = " + (pl ? "leurs" : "ses") + " mains · REGS = les autres regs dans " + (pl ? "leur" : "son") + " siège · « tu » = " + meShort() + " dans les verdicts", " · his hands in the hero column")),
      el("button", { class: "ms-link", onclick: () => setOpp(state.me, state.meLabel) }, LL("Exploiter hero →", "Exploit hero →")));
  }

  async function refreshOverview() {
    const ov = await api("/api/overview");
    state.overview = ov;
    setTimeout(paintGapBadges, 0);
    state.lang = (ov.settings && ov.settings.lang) || "fr"; state.theme = (ov.settings && ov.settings.theme) || "dark";
    if (ov.app_version !== APP_VERSION) { const w = $("#version-warn") || el("div", { id: "version-warn", class: "warn-box", style: "margin:8px 16px;padding:8px 12px;font-size:13px" }); w.textContent = en() ? "The server runs version " + (ov.app_version || "< 0.3") + ", the interface version " + APP_VERSION + ": close the black window, launch run again, then refresh (Ctrl+F5)." : "Le serveur est en version " + (ov.app_version || "< 0.3") + ", l'interface en " + APP_VERSION + " : ferme la fenêtre noire, relance run, puis rafraîchis (Ctrl+F5)."; $("#topbar").after(w); } else { const w = $("#version-warn"); if (w) w.remove(); }
    applyLang();
    const fs = $("#f-site"), cur = fs.value;
    fs.innerHTML = ""; fs.append(el("option", { value: "all" }, t("all.m")));
    ov.sites.forEach((s) => fs.append(el("option", { value: s }, siteName(s))));
    fs.value = ov.sites.includes(cur) ? cur : "all"; state.site = fs.value;
    const fv = $("#f-variant"), cv = fv.value;
    fv.innerHTML = ""; fv.append(el("option", { value: "all" }, t("all.f")));
    ov.variants.forEach((v) => fv.append(el("option", { value: v }, v)));
    fv.value = ov.variants.includes(cv) ? cv : "all";
    if (state.mode !== "expert" && fv.value === "all" && ov.variants.length > 1 && ov.variants.includes("NLHE")) fv.value = "NLHE";   // v0.6 : filtres masqués en simple
    state.variant = fv.value;
    paintSubjects();
    const ss = $("#side-summary"); ss.innerHTML = "";
    ss.append(el("div", { class: "dim", style: "font-size:10px" }, "v" + APP_VERSION), el("div", null, el("strong", null, fmtInt(ov.total_hands)), " " + t("hands_in_db")), ...ov.by_site.map((s) => el("div", { title: (en() ? "hands where you are seated: " : "mains où tu es à table : ") + fmtInt(s.hero_hands || 0) }, siteName(s.site) + " " + s.variant + " · " + fmtInt(s.n) + (s.hero_hands === 0 ? " ⚠" : ""))));
    return ov;
  }

  // ---------------------------------------------------------------- Accueil
  // Une seule question par écran : où est l'argent ? En haut, le total en bb/100 et une barre par situation ; dessous,
  // les plus gros écarts de chaque situation, une ligne chacun : le poids en gros, le spot, la stat avec sa barre face
  // à la GTO, et le sens en pastille (▲ plus, ▼ moins). Pas de phrase en gras : deux lignes voisines ne se contredisent
  // plus à la lecture rapide, chacune porte son spot. L'accueil suit le menu « Joueur » : toi, un alias devenu HERO
  // (ses leaks), ou un joueur que tu exploites (ses leaks → tes exploits).
  const TAB_ORDER = ["srp_ip", "bb_def", "srp_oop", "bvb", "p3b_oop", "p3b_ip"];
  const isP3B = (pt) => pt === "3BP" || pt === "P3B";
  const potChip = (pt) => el("span", { class: "potc " + (isP3B(pt) ? "p3b" : "srp") }, isP3B(pt) ? "P3B" : "SRP");
  const tabPot = (tb) => (/^p3b/.test(tb) ? "P3B" : "SRP");
  const bbNum = (v) => (v >= 0.05 ? v.toFixed(2).replace(".", en() ? "." : ",") : "< 0,05");
  // le chiffre qui compte, en gros
  function bbBig(v, tone, unit) {
    return el("div", { class: "bbv " + (tone || "") }, el("span", { class: "bbv-n" }, bbNum(v)), el("span", { class: "bbv-u" }, unit || "bb/100"));
  }
  // le sens d'une correction, en pastille (pas de phrase)
  const dirChip = (dir, tone) => (dir ? el("span", { class: "dchip " + (dir > 0 ? "up" : "down") + (tone ? " " + tone : "") }, dir > 0 ? LL("▲ plus", "▲ more") : LL("▼ moins", "▼ less")) : null);
  // Une carte d'écart, la même partout : le poids en bb/100 en gros à gauche ; à droite la stat, le chemin, la fréquence
  // face à la GTO avec sa barre, puis le sens en pastille et la raison en clair. Le détail suit en petit.
  function statCard(o) {
    const barTone = o.tone === "ok" ? "ok" : o.tone === "opp" ? "opp" : o.tone === "trend" ? "" : "net";
    const main = el("div", { class: "sc-main" },
      el("div", { class: "sc-top" }, o.chips || null, el("span", { class: "sc-title" }, o.title), o.tags || null),
      o.path ? el("div", { class: "sc-path" }, o.path) : null,
      el("div", { class: "sc-freq" }, el("span", { class: "sc-a" }, el("span", { class: "dim" }, o.who + " "), el("strong", null, pct(o.pct))), freqBar(o.pct, o.ref, barTone),
        el("span", { class: "sc-g" }, "◆ GTO " + pct(o.ref)), o.extraFreq || null),
      o.dirNode || o.reason ? el("div", { class: "sc-do" }, o.dirNode || null, o.reason ? el("span", { class: "sc-why" }, o.reason) : null) : null,
      o.body || null,
      o.actions ? el("div", { class: "sc-act" }, o.actions) : null);
    const attrs = { class: "sc " + (o.tone || "") + (o.onclick ? " click" : "") };
    if (o.onclick) attrs.onclick = o.onclick;
    if (o.tip) attrs.title = o.tip;
    return el(o.onclick ? "button" : "div", attrs, el("div", { class: "sc-val" }, bbBig(o.bb100, o.tone)), main);
  }
  // La bande du haut : à gauche l'écart le plus lourd (par où commencer), à droite une barre par situation. Pas de total
  // général en gros : les bb/100 sont des ordres de grandeur qui se recoupent (Overall et sizings), leur somme tromperait.
  function homeSummary(rows, tone, lead) {
    const max = Math.max(0.01, ...rows.map((r) => r.v));
    return el("div", { class: "card hsum " + tone },
      lead ? el(lead.onclick ? "button" : "div", { class: "hsum-big" + (lead.onclick ? " click" : ""), onclick: lead.onclick || null, title: lead.tip || null },
        el("div", { class: "hsum-cap" }, lead.cap), bbBig(lead.v, tone),
        el("div", { class: "hsum-lbl" }, lead.chip || null, el("span", null, lead.spot)), el("div", { class: "hsum-what" }, el("span", null, lead.what), lead.dir || null),
        lead.sub ? el("div", { class: "hsum-sub" }, lead.sub) : null) : el("div", { class: "hsum-big" }, el("div", { class: "hsum-lbl" }, "—")),
      el("div", { class: "hsum-bars" }, el("div", { class: "hsum-bars-h" }, lead && lead.barsTitle ? lead.barsTitle : ""), rows.map((r) => el("a", { class: "hbar", href: "#" + r.tab, title: LL("Ouvrir ", "Open ") + SPOT_TABS[r.tab] },
        potChip(tabPot(r.tab)), el("span", { class: "hbar-n" }, SPOT_TABS[r.tab]),
        el("span", { class: "hbar-track" }, el("i", { class: r.tone || tone, style: "width:" + Math.max(2, 100 * r.v / max).toFixed(1) + "%" })),
        el("span", { class: "hbar-v" }, "≈ " + bbNum(r.v)), el("span", { class: "hbar-c" }, r.count)))));
  }
  async function home(seq) {
    const ov = await refreshOverview();
    if (!alive(seq)) return;
    const xo = isOpp(), xm = isMe();
    setTitle(t("home.title"), xo ? LL("Tu exploites " + oppShort() + " : ses leaks vs GTO, du plus lourd au plus léger", "Exploiting " + oppShort())
      : xm ? LL("HERO = " + meShort() + " : où " + (mePlural() ? "ils perdent" : "il perd") + ", où " + (mePlural() ? "ils jouent" : "il joue") + " bien", "HERO = " + meShort())
        : LL("Où tu perds, où tu gagnes : le poids de chaque spot en bb/100", "Where you lose and win, in bb/100"), subjectPicker("home"));
    if (!ov.total_hands) {
      return content(el("div", { class: "card" }, el("h2", null, t("home.empty")), el("p", { class: "muted" }, t("home.empty_text")), el("div", { style: "margin-top:12px" }, el("a", { class: "btn primary", href: "#import" }, t("home.import")))));
    }
    const body = el("div", { class: "stack home" }, el("div", { class: "card muted small" }, xo ? LL("Calcul " + pDe(state.opp, state.oppLabel) + " dans tous les spots…", "Computing…") : LL("Calcul des leaks vs GTO…", "Computing leaks vs GTO…")));
    const foot = el("p", { class: "dim small", style: "margin:0" }, fmtInt(ov.total_hands) + LL(" mains · ", " hands · ") + ov.sites.map((x) => siteName(x)).join(" · ") +
      (ov.gtohh && ov.gtohh.loaded ? LL(" · base GTO : ", " · GTO base: ") + fmtInt(ov.gtohh.hands) + LL(" mains du bot", " bot hands") : LL(" · base GTO du bot pas encore importée", " · bot GTO base not imported yet")) + " · " + STAR_NOTE());
    content(body, foot);
    const noGto = () => { body.innerHTML = ""; body.append(el("div", { class: "card flat warn-box" }, LL("Les leaks se lisent face à la GTO du bot : importe sa base (Importer des mains → Base GTO) et garde le filtre Variante sur NLHE.", "Import the bot GTO base (NLHE) to see the leaks."))); };
    if (xo) {
      const d = await getOppGaps(state.opp);
      if (!alive(seq)) return;
      if (!d || !d.available) return noGto();
      return homeExploit(body, d);
    }
    const g = await getGaps(state.me);
    if (!alive(seq)) return;
    if (!g || !g.available) return noGto();
    const bt = g.by_tab || {};
    const who = xm ? meShort() : LL("toi", "you");
    // v0.4.41 : deux niveaux à l'accueil. Établi = un ordre (Pio, ou le coût de ton écart contre la GTO) ; à tester = une
    // estimation de l'app. Un écart sans coût mesuré n'a pas d'étiquette : il n'est pas listé ici (il reste lisible dans le spot).
    const wOf = (x) => (x.lvl === "cout" && x.cost ? x.cost.bb100 : x.bb100);
    const B = {};
    TAB_ORDER.forEach((tb) => {
      const b = bt[tb];
      if (!b) return;
      B[tb] = { etabli: (b.pio || 0) + (b.cout || 0), bb100_etabli: (b.bb100_pio || 0) + (b.bb100_cout || 0),
        top_etabli: (b.top_pio || []).concat(b.top_cout || []).sort((x, y) => wOf(y) - wOf(x)).slice(0, 3),
        test: b.test || 0, bb100_test: b.bb100_test || 0, top_test: b.top_test || [] };
    });
    const nOf = { etabli: (g.n_pio || 0) + (g.n_cout || 0), test: g.n_test || 0 };
    const view = { k: ["etabli", "test"].indexOf(home._k) >= 0 ? home._k : (nOf.etabli ? "etabli" : "test") };
    const tabsOf = (k) => TAB_ORDER.filter((tb) => B[tb] && B[tb][k]).sort((a, b) => B[b]["bb100_" + k] - B[a]["bb100_" + k]);
    const row = (x) => {
      const nd = { street: x.street, line: x.line, facing: x.facing, row_kind: x.row_kind };
      const tone = toneOf(x), dir = x.rec || (x.gap > 0 ? -1 : 1);
      const chip = tone === "ok" ? el("span", { class: "dchip okc" }, LL("✓ ça paie", "✓ it pays")) : tone === "leak" ? dirChip(dir)
        : el("span", { class: "dchip test" }, (x.cls === "ok" ? LL("bon écart", "good gap") : (dir > 0 ? LL("▲ plus", "▲ more") : LL("▼ moins", "▼ less"))) + LL(" · à tester", " · to try"));
      const pio = x.pio ? LL("◆ Pio : GTO ", "◆ Solver: GTO ") + pct(x.pio.gto) + " → " + (x.pio.hi - x.pio.lo >= 0.05 ? Math.round(100 * x.pio.lo) + LL(" à ", " to ") + pct(x.pio.hi) : pct(x.pio.hi))
        : x.lvl === "cout" && x.cost ? LL("Coût vs GTO : ", "Cost vs GTO: ") + bb2(x.cost.bb100) + " bb/100" : null;
      return el("button", { class: "hrow " + tone, title: gapPlan(x).big + LL(" · clic : la stat, son verdict et ses arguments", " · click: the stat and its verdict"), onclick: () => goToGap(x, true) },
        bbBig(wOf(x), tone === "test" ? "trend" : tone),
        el("div", { class: "hrow-main" }, el("div", { class: "hrow-spot" }, potChip(x.pot_type), el("span", null, vsLabel(x.label))),
          el("div", { class: "hrow-title" }, statTitle(nd, { role: x.role, ip: x.ip }, x.action, x.bucket || null)), pio ? el("div", { class: "hrow-pio" }, pio) : null),
        el("div", { class: "hrow-freq" }, el("span", { class: "sc-a" }, el("span", { class: "dim" }, who + " "), el("strong", null, pct(x.pct))), freqBar(x.pct, x.gto, tone === "ok" ? "ok" : tone === "leak" ? "net" : ""), el("span", { class: "sc-g" }, "◆ GTO " + pct(x.gto))),
        chip);
    };
    const CAP = { etabli: LL((xm ? "Son" : "Ton") + " écart établi le plus lourd", "Heaviest established gap"), test: LL("À tester en premier", "Try first") };
    const SUB = { etabli: (n) => n + LL(" écart(s) établi(s) : " + ((g.n_leaks_pio || 0) + (g.n_cout || 0)) + " leak(s), " + (g.n_good || 0) + " bon(s) écart(s). Ce sont des ordres.", " established gap(s)"),
      test: (n) => n + LL(" écart(s) à tester : une raison mesurée chez les regs, chiffrée par l'app. Des estimations, pas des ordres.", " gap(s) to try: estimates") };
    const NOTE = { etabli: LL("Établi : par Pio (ta meilleure réponse calculée contre les écarts mesurés des regs) ou par le coût de ton écart contre la GTO (rien chez lui ne le paie).", "Established by the solver or by the cost of your gap vs GTO."),
      test: LL("Une raison mesurée chez les regs, sans calcul qui l'établisse : teste, et garde seulement ce qui tient ses chiffres.", "Measured reason, not established: test it.") };
    const draw = () => {
      const k = view.k;
      body.innerHTML = "";
      const tabs = tabsOf(k);
      const top = tabs.flatMap((tb) => B[tb]["top_" + k] || []).sort((x, y) => wOf(y) - wOf(x))[0];
      // la couleur suit le sens des écarts établis (vert bon écart, rouge leak) ; violet si une situation mêle les deux
      const estTone = (xs) => { const ts = (xs || []).map((x) => toneOf(x)); return !ts.length ? "pio" : ts.every((t0) => t0 === "ok") ? "ok" : ts.every((t0) => t0 === "leak") ? "leak" : "pio"; };
      const tone = k === "etabli" ? (top ? toneOf(top) : "leak") : "trend";
      const tabTone = (tb) => (k === "etabli" ? estTone(B[tb].top_etabli) : tone);
      const lead = top ? { cap: CAP[k], v: wOf(top), chip: potChip(top.pot_type), spot: vsLabel(top.label),
        what: statTitle({ street: top.street, line: top.line, facing: top.facing, row_kind: top.row_kind }, { role: top.role, ip: top.ip }, top.action, top.bucket || null),
        dir: k === "etabli" ? (top.cls === "ok" ? el("span", { class: "dchip okc" }, LL("✓ ça paie", "✓ it pays")) : dirChip(top.rec || (top.gap > 0 ? -1 : 1))) : null, onclick: () => goToGap(top, true), tip: gapPlan(top).big,
        sub: SUB[k](fmtInt(nOf[k])), barsTitle: LL("En jeu par situation, en bb/100 (ordre de grandeur)", "At stake per situation, bb/100") } : null;
      body.append(homeSummary(tabs.map((tb) => ({ tab: tb, v: B[tb]["bb100_" + k], tone: tabTone(tb), count: (k === "etabli" ? "◆ " : "? ") + B[tb][k] })), tone, lead));
      body.append(el("div", { class: "row between", style: "gap:12px" },
        segmented([{ value: "etabli", label: "◆ " + LL("Établi", "Established") + " (" + fmtInt(nOf.etabli) + ")" },
          { value: "test", label: LL("À tester", "To try") + " (" + fmtInt(nOf.test) + ")" }], k, (v) => { view.k = v; home._k = v; draw(); }),
        el("span", { class: "dim small" }, NOTE[k])));
      if (!tabs.length) body.append(el("div", { class: "card" }, el("p", { class: "muted", style: "margin:0" }, k === "etabli" ? LL("Aucun écart établi pour l'instant. Regarde « À tester ».", "Nothing established yet.")
        : LL("Rien à tester.", "Nothing to try."))));
      tabs.forEach((tb) => {
        const b = B[tb];
        body.append(el("div", { class: "card hblock" },
          el("a", { class: "hb-head", href: "#" + tb }, potChip(tabPot(tb)), el("strong", null, SPOT_TABS[tb]), el("span", { class: "hb-count " + (k === "etabli" ? "pio" : "") }, (k === "etabli" ? "◆ " : "? ") + b[k]),
            el("span", { class: "hb-bb " + (k === "etabli" ? tabTone(tb) : "") }, bbNum(b["bb100_" + k]) + " bb/100"), el("span", { class: "hb-go" }, LL("Ouvrir →", "Open →"))),
          el("div", { class: "hrows" }, (b["top_" + k] || []).map((x) => row(x)))));
      });
      // v0.5 : écarts sans enjeu (simulateur) et exploits chiffrés contre tes regs
      if (!xm && g.simul && k === "test" && g.n_sans) body.append(el("p", { class: "dim small" }, LL(fmtInt(g.n_sans) + " autre(s) écart(s) sans enjeu contre tes regs (au plus 0,05 bb/100, simulateur) : retirés de cette liste.",
        fmtInt(g.n_sans) + " other gap(s) with no stake vs your regs: removed from this list.")));
      if (!xm && g.simul) body.append(simHome);
      if (!xm) body.append(work);
    };
    const simHome = el("div", { class: "card stack sim-home" });
    if (!xm && g.simul) api("/api/simul/results").then((r) => { if (alive(seq) && r && r.available) fillSimHome(simHome, r); }).catch(() => null);
    // ton travail, en une ligne : tes post-its, la dernière session à revoir, tes résultats
    const work = el("div", { class: "home-work" },
      el("a", { class: "hw-item", href: "#exploits" }, el("span", { class: "hw-ico" }, "★"), el("span", null, LL("Tes post-its", "Your post-its")), el("span", { class: "dim small hw-sub" }, "…")),
      el("a", { class: "hw-item", href: "#sessions" }, el("span", { class: "hw-ico" }, "≡"), el("span", null, LL("Dernière session", "Last session")), el("span", { class: "dim small hw-sub" }, "…")),
      el("a", { class: "hw-item", href: "#graph" }, el("span", { class: "hw-ico" }, "↗"), el("span", null, LL("Résultats", "Results")), el("span", { class: "dim small hw-sub" }, LL("gains, horaires, tables, limites", "winnings, hours, tables, stakes"))));
    draw();
    paintGapBadges();
    if (xm) return;
    api("/api/myexploits", { site: state.site, variant: state.variant, pop: "reg" }).then((mx) => {
      if (!alive(seq)) return;
      const act = (mx.items || []).filter((x) => x.status === "actif");
      const okN = act.filter((x) => x.verdict && x.verdict.state === "ok").length;
      work.children[0].querySelector(".hw-sub").textContent = act.length ? act.length + LL(" actifs · ", " active · ") + okN + LL(" appliqués", " applied") : LL("aucun pour l'instant", "none yet");
    }).catch(() => {});
    api("/api/work", { site: state.site, variant: state.variant, pop: "reg", period: workState.period }).then((w) => {
      if (!alive(seq) || !w.sessions || !w.sessions.length) return;
      const s0 = w.sessions[0];
      work.children[1].querySelector(".hw-sub").textContent = fmtDate(s0.start) + " · " + fmtInt(s0.hands) + LL(" mains · ", " hands · ") + fmtInt(s0.review || 0) + LL(" à revoir", " to review");
    }).catch(() => {});
  }

  // ---------------------------------------------------------------- Accueil d'un joueur que tu exploites
  // Ses écarts vs GTO dans tous les spots, lus dans le siège d'en face du tien, rangés par situation (la plus lourde
  // d'abord). Chaque carte : ce qu'il fait, l'exploit lu sur toute la line, et deux liens : sa case, ta décision.
  // un leak du serveur → la forme des écarts de collectDev (côté adversaire), pour les mêmes textes que les cartes
  function lfDev(x) {
    return Object.assign({}, x, { nd: { street: x.street, line: x.line, facing: x.facing, row_kind: x.row_kind }, act: x.action, ref: x.gto, bucket: x.bucket || null });
  }
  function goOppCell(x, kind) {
    const mk = spotMemKey(x.tab);
    const mem = spotF[mk] || (spotF[mk] = { view: "opp", street: 1 });
    Object.assign(mem, { mid: x.mid, view: "opp", street: x.street });
    state.focus = { mid: x.mid, node: x.node, action: x.action, bucket: x.bucket || null, kind };
    $("#modal").classList.add("hidden");
    if (location.hash === "#" + x.tab) route(); else location.hash = "#" + x.tab;
  }
  function goOppTab(tb, mid) {
    const mk = spotMemKey(tb);
    const mem = spotF[mk] || (spotF[mk] = { view: "opp", street: 1 });
    mem.view = "opp";
    if (mid) { mem.mid = mid; mem.street = 1; }
    if (location.hash === "#" + tb) route(); else location.hash = "#" + tb;
  }
  // les étiquettes d'un écart de l'adversaire : face à toi (ou face à l'alias devenu HERO), tendance, à confirmer
  const vsMeTxt = () => (isMe() ? LL("face " + aMe(), "vs " + meShort()) : LL("face à toi", "vs you"));
  function oppTags(x) {
    const e = x.e;
    return [e && e.src === "toi" ? el("span", { class: "xp-tag warn", title: LL("Sa réponse " + vsMeTxt() + " diffère nettement de sa réponse face aux autres : c'est elle qui compte ici.", "He plays differently here: this response is the one that counts.") },
      isMe() ? LL("autre chose face à " + (mePlural() ? "eux" : "lui"), "different vs " + (mePlural() ? "them" : "him")) : LL("autre chose face à toi", "different vs you")) : null,
      x.verdict === "tendance" ? el("span", { class: "xp-tag" }, LL("tendance", "trend")) : null,
      x.n < 100 ? el("span", { class: "xp-tag warn" }, LL("à confirmer : ", "to confirm: ") + fmtInt(x.n) + " occ.") : null];
  }
  // méthode, point 9 b : sa tendance face aux autres n'est pas forcément sa tendance face à toi
  const oppExtraFreq = (x) => { const e = x.e; return x.eff && e && e.o ? el("span", { class: "sc-x" }, vsMeTxt() + LL(" · face aux autres ", " · vs others ") + pct(e.o.pct)) : e && e.h && e.h.n >= 30 ? el("span", { class: "sc-x" }, vsMeTxt() + " " + pct(e.h.pct)) : null; };
  // Une ligne par leak de l'adversaire : le poids en gros, le spot, ce qu'il fait, sa fréquence face à la GTO, et
  // l'exploit en une ligne. Un clic déplie le pourquoi, le reste de la line et les deux liens (sa case, ta décision).
  function oppRow(x0) {
    const x = lfDev(x0);
    const data = { role: x.role, ip: !!x.ip };
    const T = oppDev(x, data);
    let R = null;
    try { R = x0.read ? readText(x0.read, x, data.role, data.ip) : null; } catch (e) { console.error(e); R = null; }
    const det = el("div", { class: "hrow-det hidden" });
    const row = el("button", { class: "hrow opp", title: LL("Déplier : pourquoi, le reste de la line, sa case et ta décision", "Expand: why, the rest of the line") },
      bbBig(x.bb100, "opp"),
      el("div", { class: "hrow-main" }, el("div", { class: "hrow-spot" }, potChip(x.pot_type), el("span", null, vsLabel(x.label) + " · " + STREET_CAP[x.street]), oppTags(x)),
        el("div", { class: "hrow-title" }, T.what), el("div", { class: "hrow-todo" }, "→ " + (R && R.todo ? R.todo : T.todo))),
      el("div", { class: "hrow-freq" }, el("span", { class: "sc-a" }, el("span", { class: "dim" }, LL("lui ", "him ")), el("strong", null, pct(x.pct))), freqBar(x.pct, x.ref, "opp"), el("span", { class: "sc-g" }, "◆ GTO " + pct(x.ref)), oppExtraFreq(x)),
      el("span", { class: "hrow-caret" }, "▾"));
    row.onclick = () => {
      const open = !det.classList.toggle("hidden");
      row.classList.toggle("open", open);
      if (!open || det.childNodes.length) return;
      const path = cap(storyShort(x.nd, data.role, data.ip, LL("il", "he"), LL("tu", "you")));
      det.append(el("div", { class: "hrow-det-in" }, path ? el("div", { class: "sc-path" }, path) : null, readNodes(T, R, true),
        el("div", { class: "sc-act" }, el("button", { class: "btn ghost sm", title: LL("Ouvre le spot sur sa case (cadre bleu)", "Open the spot on his cell"), onclick: () => goOppCell(x0, "opp") }, LL("Voir sa case ↗", "See his cell ↗")),
          el("button", { class: "btn ghost sm", title: LL("Le verdict de ta décision juste avant, chiffré contre lui", "Your decision's verdict against him"), onclick: () => goOppCell(x0, "oppdec") }, LL("Ta décision →", "Your decision →")))));
    };
    return el("div", { class: "hrow-wrap" }, row, det);
  }
  // v0.5.3 : le calcul a été fait contre des regs qui ne dévient pas comme ceux de cette base → pas d'ordre
  const pioMis = (P) => !!(P && P.fit && !P.fit.ok);
  const PIO_MIS = () => LL(" — calcul fait contre des regs qui ne dévient pas comme les tiens : pas d'ordre sur ta base.", " — computed against regs who do not deviate like yours: no order on your base.");
  const PIO_WEAK = () => LL(" — gain du matchup dans la précision du solver : pas d'exploit établi.", " — within solver precision.");
  function pioMisList(P) {
    const W = { sens: LL("tes regs dévient dans l'autre sens", "your regs deviate the other way"), petit: LL("tes regs dévient trop peu", "your regs deviate too little"), peu: LL("moins de 30 occasions chez tes regs", "under 30 occasions"), pas_mesure: LL("pas mesuré chez tes regs", "not measured") };
    return ((P.fit && P.fit.bad) || []).slice(0, 4).map((b) => (b.name || "") + " : " + (W[b.why] || b.why) + (b.mesure !== undefined ? " (" + LL("calcul ", "computed ") + (b.impose >= 0 ? "+" : "−") + Math.abs(Math.round(100 * b.impose)) + " pts, " + LL("tes regs ", "your regs ") + (b.mesure >= 0 ? "+" : "−") + Math.abs(Math.round(100 * b.mesure)) + " pts" + (b.n ? ", n " + b.n : "") + ")" : "")).join(" · ");
  }
  function homeExploit(body, d) {
    const k = state.opp, pl = pPlural(k);
    const items = d.items || [];
    const sh = d.spot_hands || {};
    const order = TAB_ORDER.filter((tb) => d.by_tab && d.by_tab[tb]).sort((a, b) => d.by_tab[b].bb100 - d.by_tab[a].bb100);
    const nNet = items.filter((x) => x.verdict === "net").length;
    body.innerHTML = "";
    if (!items.length) { body.append(el("div", { class: "card" }, el("p", { class: "muted", style: "margin:0" }, LL("Aucun leak notable " + pDe(k, state.oppLabel) + " : pas assez d'occasions dans les spots de l'app, ou un jeu proche de la GTO (" + fmtInt(sh.hands || 0) + " mains dans les spots, " + fmtInt(sh.vs_hero || 0) + " contre toi).", "No notable leak.")))); return; }
    const top = items.slice().sort((x, y) => y.bb100 - x.bb100)[0];
    const topT = oppDev(lfDev(top), { role: top.role, ip: !!top.ip });
    body.append(homeSummary(order.map((tb) => ({ tab: tb, v: d.by_tab[tb].bb100, count: "◎ " + d.by_tab[tb].n })), "opp",
      { cap: LL((pl ? "Leur" : "Son") + " leak le plus lourd", "Heaviest leak"), v: top.bb100, chip: potChip(top.pot_type), spot: vsLabel(top.label) + " · " + STREET_CAP[top.street], what: topT.what,
        onclick: () => goOppCell(top, "opp"), tip: LL("Ouvre le spot sur sa case (cadre bleu)", "Open the spot on his cell"),
        sub: fmtInt(items.length) + LL(" leaks vs GTO (" + nNet + " nets, " + (items.length - nNet) + " tendances) · " + fmtInt(sh.hands) + " mains dans les spots, " + fmtInt(sh.vs_hero) + " contre toi", " leaks vs GTO"),
        barsTitle: LL("À prendre par situation, en bb/100", "To take per situation, bb/100") }));
    order.forEach((tb) => {
      const xs = items.filter((x) => x.tab === tb), b = d.by_tab[tb];
      const sec = el("div", { class: "card hblock" },
        el("button", { class: "hb-head", onclick: () => { const mk = spotMemKey(tb); const mem = spotF[mk] || (spotF[mk] = { view: "opp", street: 1 }); mem.view = "opp"; if (xs[0]) { mem.mid = xs[0].mid; mem.street = 1; } location.hash = "#" + tb; } },
          potChip(tabPot(tb)), el("strong", null, SPOT_TABS[tb]), el("span", { class: "hb-count opp" }, "◎ " + b.n), el("span", { class: "hb-bb opp" }, bbNum(b.bb100) + " bb/100"), el("span", { class: "hb-go" }, LL("Ouvrir →", "Open →"))),
        el("div", { class: "hrows" }, xs.slice(0, 5).map(oppRow)));
      if (xs.length > 5) sec.append(el("details", { class: "lines-more" }, el("summary", null, "+ " + (xs.length - 5) + LL(" autre" + (xs.length - 5 > 1 ? "s" : "") + " dans cette situation", " more")), el("div", { class: "hrows" }, xs.slice(5).map(oppRow))));
      body.append(sec);
    });
    body.append(el("p", { class: "dim small", style: "margin:0" }, LL("Un leak = un écart net (z ≥ 3, 30 occ.) ou une tendance (z ≥ 2) d'au moins 3 pts vs la GTO du bot dans son siège ; face à un bet, sizing par sizing. Le bb/100 classe les leaks (ta part de mains dans le spot × sa fréquence du nœud × l'écart × le pot) : un ordre de grandeur, pas un gain garanti.", "A leak = a clear gap or a trend vs the bot GTO in his seat.")));
  }

  // ---------------------------------------------------------------- Stats par spot (onglets SRP IP, Défense BB, SRP OOP, BvB, P3B OOP, P3B IP)
  // Un matchup = pot à deux au flop entre deux positions précises. Tableaux validés (spec « Mon jeu ») avec
  // colonnes TOI | REGS | GTO ; vue de ton adversaire (regs en face vs GTO), exploits chiffrés, tes leaks.
  const SPOT_TABS = { srp_ip: "SRP IP", bb_def: "Défense BB", srp_oop: "SRP OOP", bvb: "BvB", p3b_oop: "P3B OOP", p3b_ip: "P3B IP" };
  const SPOT_SUB = {
    srp_ip: "SRP · tu open, la BB call · tu es IP",
    bb_def: "SRP · tu es BB, tu call l'open",
    srp_oop: "SRP · tu open, un joueur call derrière toi · tu es OOP",
    bvb: "SRP · SB vs BB, des deux côtés",
    p3b_oop: "P3B · tu es OOP : tu 3-bet, ou tu call le 3-bet",
    p3b_ip: "P3B · tu es IP : tu 3-bet, ou tu call le 3-bet",
  };
  const spotF = {};   // par onglet : matchup choisi et vue
  // un joueur analysé à ta place, ou un adversaire exploité, garde ses propres choix (matchup, vue, street)
  const spotMemKey = (tabId) => (isMe() ? tabId + "|" + state.me : isOpp() ? tabId + "|vs|" + state.opp : tabId);
  const LL = (fr, enTxt) => (en() ? enTxt : fr);
  // Groupes de positions : « BTN* » = BTN + CO, « HJ* » = LJ + HJ. La position voisine est ajoutée pour avoir un sample
  // assez grand ; l'astérisque le rappelle partout dans l'app (demande de noah, 20/11).
  const STAR_OF = { "BTN + CO": "BTN*", "LJ + HJ": "HJ*", "UTG + HJ": "HJ*" };
  const starPos = (t) => (t || "").replace(/\(?\b(BTN \+ CO|LJ \+ HJ|UTG \+ HJ)\b\)?/g, (m, g) => STAR_OF[g]);
  const STAR_NOTE = () => LL("* BTN* = BTN + CO, HJ* = LJ + HJ : la position voisine est ajoutée pour avoir un sample assez grand.", "* BTN* = BTN + CO, HJ* = LJ + HJ: the neighbouring seat is added to get a large enough sample.");
  const starNote = (t) => (/\*/.test(t || "") ? el("span", { class: "star-note", title: STAR_NOTE() }, STAR_NOTE()) : null);
  const PLBL = (p) => starPos((p || "").split("+").map((x) => (x === "UTG" ? "LJ" : x)).join(" + "));

  // Mises en page validées par noah (spec_onglet_mon_jeu.md), par rôle préflop et position.
  function spotLayout(role, ip) {
    const ipPfrFlop = [{ title: "Flop", nodes: [
      { line: "", facing: "none", title: "C-bet", sub: LL("il check, tu es IP : c-bet (B) ou check back (X), par sizing", "he checks, you are IP: bet (B) or check (X), by size") },
      { line: "", facing: "bet", title: "Vs donk", sub: LL("il donk bet : F / C / R, par sizing de son bet", "he leads: F / C / R, by his size") },
      { line: "B", facing: "raise", full: true, title: "VS XR", sub: LL("ton c-bet se fait check-raise : BF / BC / BR, par sizing de ton bet", "your c-bet is check-raised: BF / BC / BR, by your size") }] }];
    const ipPfrTurn = [
      { title: "Turn · after c-bet", nodes: [
        { line: "B-", facing: "none", title: LL("Deux barrel", "Double barrel"), sub: LL("c-bet callé, il check : second barrel (B) ou check (X)", "c-bet called, he checks: barrel (B) or check (X)") },
        { line: "B-B", facing: "raise", title: "VS XR turn", sub: LL("ton second barrel se fait check-raise : F / C / R, par sizing de ton bet", "your barrel is check-raised: F / C / R, by your size") }] },
      { title: "Turn · after X flop", nodes: [
        { line: "X-", facing: "bet", title: "VS probe", sub: LL("tu as check back le flop, il probe : F / C / R, par sizing de son bet", "you checked back, he probes: F / C / R, by his size") },
        { line: "X-", facing: "none", title: "VS X", sub: LL("il check encore : delay c-bet (B) ou check (X)", "he checks again: delayed c-bet (B) or check (X)") }] }];
    const oopPfrFlop = [{ title: "Flop", subs: [
      { title: "C-bet", nodes: [
        { line: "", facing: "none", title: "C-bet", sub: LL("c-bet (B) ou check (X), par sizing de ton bet", "bet (B) or check (X), by your size") },
        { line: "B", facing: "raise", full: true, title: LL("Flop vs raise", "Flop vs raise"), sub: LL("ton c-bet se fait raise : BF / BC / BR, par sizing de ton bet", "your c-bet is raised: BF / BC / BR, by your size") }] },
      { title: "After check", nodes: [
        { line: "X", facing: "bet", full: true, title: LL("Vs stab", "Vs stab"), sub: LL("tu as check, l'IP stab : XF / XC / XR, par sizing de son bet", "you checked, IP stabs: XF / XC / XR, by his size") }] }] }];
    const oopPfrTurn = [{ title: "Turn", subs: [
      { title: "After c-bet", nodes: [
        { line: "B-", facing: "none", title: LL("Deux barrel", "Double barrel"), sub: LL("c-bet callé, tu parles en premier : second barrel (B) ou check (X)", "c-bet called, you act first: barrel (B) or check (X)") },
        { line: "B-X", facing: "bet", full: true, title: "Vs stab", sub: LL("tu check le turn, l'IP bet : XF / XC / XR, par sizing de son bet", "you check the turn, IP bets: XF / XC / XR") }] },
      { title: "After check flop", nodes: [
        { line: "X-", facing: "none", title: "Delay c-bet", sub: LL("flop check-check : delay c-bet (B) ou check (X)", "flop checked through: delayed c-bet (B) or check (X)") },
        { line: "X-X", facing: "bet", full: true, title: "Vs stab", sub: LL("flop check-check, tu check le turn, l'IP bet : XF / XC / XR", "flop checked through, you check, IP bets: XF / XC / XR") }] },
      { title: "After check-call", nodes: [
        { line: "XC-", facing: "none", title: "Lead vs check", sub: LL("tu as check-call le stab : lead (B) ou check (X)", "you check-called the stab: lead (B) or check (X)") },
        { line: "XC-X", facing: "bet", full: true, title: LL("Vs 2e barrel", "Vs 2nd barrel"), sub: LL("tu check le turn, l'IP second barrel : XF / XC / XR", "you check, IP barrels: XF / XC / XR") }] }] }];
    const ipPfc = [
      { title: "Flop", subs: [
        { title: "Vs check", nodes: [
          { line: "", facing: "none", title: "Bet vs check", sub: LL("le PFR check, tu es IP : stab (B) ou check back (X), par sizing", "the PFR checks: stab (B) or check back (X), by size") },
          { line: "B", facing: "raise", full: true, title: "Bet-fold / Bet-call / Bet-raise", sub: LL("il check-raise ton stab : BF / BC / BR, par sizing de ton bet", "he check-raises your stab: BF / BC / BR") }] },
        { title: "Vs c-bet", nodes: [
          { line: "", facing: "bet", title: "Fold vs c-bet", sub: LL("face au c-bet : F / C / R, par sizing du c-bet", "facing the c-bet: F / C / R, by c-bet size") }] }] },
      { title: "Turn", subs: [
        { title: "Vs check", nodes: [
          { line: "B-", facing: "none", title: "Bet-Bet / Bet-Check", sub: LL("tu as stab le flop, il a call et check : bet (B) ou check back (X)", "you stabbed, he called and checks: bet (B) or check (X)") },
          { line: "X-", facing: "none", title: "After check flop", sub: LL("check-check au flop, il check le turn : bet (B) ou check back (X)", "flop checked through, he checks: bet (B) or check (X)") },
          { line: "X-", facing: "bet", title: "After check flop vs bet", sub: LL("check-check au flop, il delay c-bet : F / C / R, par sizing", "flop checked through, he bets: F / C / R") }] },
        { title: "Vs c-bet", nodes: [
          { line: "C-", facing: "bet", title: LL("After call flop (vs 2e barrel)", "After call flop (vs 2nd barrel)"), sub: LL("tu as call le c-bet, il second barrel : F / C / R, par sizing", "you called, he barrels: F / C / R") }] }] }];
    const oopPfc = [
      { title: "Flop", subs: [
        { title: "", nodes: [
          { line: "", facing: "none", title: "Donk", sub: LL("tu parles en premier : donk bet (B) ou check (X), par sizing", "you act first: donk (B) or check (X), by size") }] },
        { title: "Vs c-bet", nodes: [
          { line: "X", facing: "bet", full: true, title: "Vs c-bet", sub: LL("tu as check, le PFR c-bet : XF / XC / XR, par sizing du c-bet", "you checked, the PFR c-bets: XF / XC / XR") }] }] },
      { title: "Turn", subs: [
        { title: "Turn after check-call", nodes: [
          { line: "XC-", facing: "none", title: "Lead", sub: LL("tu as check-call le c-bet : lead (B) ou check (X), par sizing", "you check-called: lead (B) or check (X)") },
          { line: "XC-X", facing: "bet", full: true, title: LL("Vs 2e barrel", "Vs 2nd barrel"), sub: LL("tu check, il second barrel : XF / XC / XR, par sizing", "you check, he barrels: XF / XC / XR") }] },
        { title: LL("Probe (flop check-check)", "Probe (flop checked through)"), nodes: [
          { line: "X-", facing: "none", title: "Probe", sub: LL("il a check back le flop : probe (B) ou check (X), par sizing", "he checked back: probe (B) or check (X)") },
          { line: "X-X", facing: "bet", full: true, title: "Vs delay c-bet", sub: LL("tu check encore, il delay c-bet : XF / XC / XR, par sizing", "you check again, he bets: XF / XC / XR") }] },
        { title: "Turn after check-raise", nodes: [
          { line: "XR-", facing: "none", title: "Turn after check-raise", sub: LL("tu as XR le c-bet, il a call : bet (B) ou check (X), par sizing", "you check-raised, he called: bet (B) or check (X)") }] }] }];
    if (role === "pfr") return ip ? [...ipPfrFlop, ...ipPfrTurn] : [...oopPfrFlop, ...oopPfrTurn];
    return ip ? ipPfc : oopPfc;
  }

  // titre court d'un nœud hors mise en page (river surtout) : ligne + situation
  function genericNodeTitle(nd, ip) {
    const seg = (nd.line || "").split("-").pop() || "";
    const ownBet = /[BR]$/.test(seg);
    const where = nd.facing === "none" ? (ip ? "vs X" : LL("1er à parler", "first to act"))
      : nd.facing === "bet" ? (ownBet ? LL("ton bet raisé", "your bet raised") : "vs bet")
        : (ownBet ? (ip ? "VS XR" : LL("ton bet raisé", "your bet raised")) : "vs raise");
    const ln = (nd.line || "").replace(/-$/, "");
    return (ln ? ln + " · " : "") + where;
  }

  // pos / opp d'un matchup, lus dans son id « tab:gi:POS-OPP »
  const mSeat = (m) => { const pair = ((m && m.id) || "").split(":")[2] || ""; const i = pair.indexOf("-"); return { pos: pair.slice(0, i), opp: pair.slice(i + 1) }; };
  // dans un groupe d'onglet : les matchups regroupés (BTN + CO…) avec les matchups seuls qu'ils couvrent, puis les autres
  function matchupTree(g) {
    const groups = g.matchups.filter((m) => m.group).map((m) => { const s = mSeat(m); return { m, pos: s.pos.split("+"), opp: s.opp.split("+"), kids: [] }; });
    const solo = [];
    g.matchups.filter((m) => !m.group).forEach((m) => {
      const s = mSeat(m);
      const par = groups.find((G) => G.pos.indexOf(s.pos) >= 0 && G.opp.indexOf(s.opp) >= 0);
      if (par) par.kids.push(m); else solo.push(m);
    });
    return { groups, solo };
  }
  const STREETS = [[1, "Flop"], [2, "Turn"], [3, "River"]];

  async function spotScreen(seq, tabId) {
    const ov = state.overview || await refreshOverview();
    setTitle(SPOT_TABS[tabId], SPOT_SUB[tabId] + LL(" · tables HU exclues", " · HU tables excluded"), subjectPicker("spots"));
    if (!ov.total_hands) return content(el("div", { class: "card muted" }, t("home.empty")));
    const xo = isOpp();                                          // tu exploites un joueur : il est en face dans chaque matchup
    const sum = await api("/api/spots", Object.assign({ site: state.site, variant: state.variant, pop: "reg" }, meP(), xo ? { opp: oppWho(state.opp) } : {}));
    if (!alive(seq)) return;
    const tab = (sum.tabs || []).find((x) => x.id === tabId);
    if (!tab) return content(el("div", { class: "card bad" }, "Onglet inconnu"));
    const memKey = spotMemKey(tabId);                            // un joueur analysé (ou exploité) garde ses propres choix
    const mem = spotF[memKey] || (spotF[memKey] = { view: xo ? "opp" : "hero", street: 1 });
    if (!mem.street) mem.street = 1;
    const all = tab.groups.flatMap((g) => g.matchups);
    const nOf = (m) => (xo ? m.opp || 0 : m.hero || 0);         // ses mains en face (exploiter), sinon les tiennes
    if (!mem.mid || !all.some((m) => m.id === mem.mid)) mem.mid = (all.slice().sort((a, b) => nOf(b) - nOf(a))[0] || {}).id;
    const trees = tab.groups.map(matchupTree);
    // le groupe (BTN + CO…) qui contient le matchup choisi, s'il y en a un
    const familyOf = (mid) => { for (const T of trees) for (const G of T.groups) if (G.m.id === mid || G.kids.some((k) => k.id === mid)) return G; return null; };
    const list = el("div", { class: "seclist" });
    const listBtn = (m, ids) => {
      const on = ids.indexOf(mem.mid) >= 0;
      const b = el("button", { class: "secbtn" + (on ? " on" : "") + (m.group ? " grouped" : ""), title: xo ? capF(oppShort()) + LL(" : " + fmtInt(m.opp) + " mains en face de ce siège · toi : " + fmtInt(m.hero), ": " + fmtInt(m.opp) + " hands opposite · you: " + fmtInt(m.hero)) : meName() + " : " + fmtInt(m.hero) + LL(" mains · regs en face : ", " hands · regs opposite: ") + fmtInt(m.regs) },
        el("span", null, vsLabel(m.label)), el("span", { class: "secmeta" },
          el("span", { class: "gto-mark " + (m.gto === "ok" ? "ok" : m.gto ? "approx" : "none"), title: m.gto === "ok" ? LL("GTO du bot", "bot GTO") : m.gto ? LL("GTO d'une ligne voisine", "GTO from a nearby line") : LL("pas de ligne GTO", "no GTO line") }, m.gto === "ok" ? "GTO" : m.gto ? "≈" : "—"),
          el("span", { class: "dim" + (xo ? " opp-n" : "") }, fmtInt(nOf(m)))));
      b.dataset.mid = m.id;
      b.onclick = () => { mem.mid = m.id; list.querySelectorAll(".secbtn").forEach((x) => x.classList.remove("on")); b.classList.add("on"); renderMatchup(); };
      return b;
    };
    tab.groups.forEach((g, gi) => {
      if (tab.groups.length > 1) list.append(el("div", { class: "seclist-grp" }, g.title));
      const T = trees[gi];
      T.groups.forEach((G) => list.append(listBtn(G.m, [G.m.id].concat(G.kids.map((k) => k.id)))));
      if (T.groups.length && T.solo.length) list.append(el("div", { class: "seclist-sep" }));
      T.solo.forEach((m) => list.append(listBtn(m, [m.id])));
    });
    const body = el("div", { class: "secbody stack" });
    const plo = (sum.variants || []).filter((v) => /^PLO/i.test(v));
    const note = !sum.gto_loaded ? el("div", { class: "card flat warn-box small" }, LL("Base GTO du bot pas encore importée : la colonne GTO reste vide. Importer des mains → Base GTO · HH du bot.", "Bot GTO base not imported yet: the GTO column stays empty. Import hands → GTO base · bot hands."))
      : !sum.gto_variant_ok ? el("div", { class: "card flat warn-box small" }, LL("La GTO du bot est du NLHE : elle ne s'affiche qu'avec le filtre Variante = NLHE (en bas à gauche). ", "The bot GTO is NLHE: it only shows with Variant = NLHE. ") + (plo.length ? LL("Ta base contient du " + plo.join(" et du ") + " : comparé ici aux regs, sans GTO.", "Your base has " + plo.join(", ") + ": compared to regs here, without GTO.") : "")) : null;
    content(subjectBanner(), oppBanner(), note, el("div", { class: "card" }, el("div", { class: "tree" }, list, body)));
    let gapsData = null;
    const badgeOf = (mid) => {
      const x = gapsData && gapsData.matchups ? gapsData.matchups[mid] : null;
      if (!x || !x.n) return [];
      if (xo) return [el("span", { class: "gap-badge opp", title: x.n + LL(" leak(s) " + pDe(state.opp, state.oppLabel) + " à exploiter dans ce matchup (" + x.net + " nets)", " leak(s) to exploit") }, "◎ " + x.n)];
      return [x.leaks ? el("span", { class: "gap-badge net", title: x.leaks + LL(" leak(s) établi(s) par Pio ou chiffré(s) au solver", " solver-established or costed leak(s)") }, "⚑ " + x.leaks) : null,
        x.good ? el("span", { class: "gap-badge ok", title: x.good + LL(" bon(s) écart(s) établi(s) par Pio", " solver-established good gap(s)") }, "✓ " + x.good) : null,
        x.test ? el("span", { class: "gap-badge test", title: x.test + LL(" écart(s) à tester : une raison mesurée chez lui, estimation de l'app", " to check or try (estimate)") }, "? " + x.test) : null].filter(Boolean);
    };
    (xo ? getOppGaps(state.opp) : getGaps(state.me)).then((g) => {
      if (!g || !g.matchups || !alive(seq)) return;
      gapsData = g;
      list.querySelectorAll(".secbtn[data-mid]").forEach((b) => { const meta = b.querySelector(".secmeta"); badgeOf(b.dataset.mid).reverse().forEach((x) => meta.prepend(x)); });
      body.querySelectorAll(".subtab[data-mid]").forEach((b) => { const meta = b.querySelector(".subtab-meta"); if (meta) badgeOf(b.dataset.mid).forEach((x) => meta.append(x)); });
    });

    async function renderMatchup() {
      body.innerHTML = "";
      body.append(el("p", { class: "muted small" }, LL("Chargement…", "Loading…")));
      const p = Object.assign({ site: state.site, variant: state.variant, pop: "reg", id: mem.mid }, meP());
      // l'adversaire : un joueur que tu exploites (menu Joueur en haut, ou Adversaire ci-dessous), sinon les regs d'en face
      const player = isMe() ? "" : state.opp || "";     // joueur analysé à ta place : ses adversaires sont les regs d'en face
      const [mh, mo, pl, pio0, cost0] = await Promise.all([api("/api/matchup", Object.assign({ side: "hero" }, p)), api("/api/matchup", Object.assign({ side: "opp", player }, p)),
        isMe() ? Promise.resolve({ players: [] }) : api("/api/matchup_players", p).catch(() => ({ players: [] })), api("/api/pio", { id: mem.mid, site: state.site, variant: state.variant, pop: "reg" }).catch(() => ({ available: false })),
        isMe() ? Promise.resolve({ available: false }) : api("/api/costs", p).catch(() => ({ available: false }))]);
      // v0.4.40 : le coût de ton écart contre la GTO à chaque nœud (tes cartes, table livrée) : tes mains seulement
      if (cost0 && cost0.available && mh && mh.nodes) mh.nodes.forEach((nd) => { const c = cost0.nodes[keyOf(nd)]; if (c) nd.cost = c; });
      // le calcul Pio est fait pour toi contre l'ensemble des regs : il ne vaut ni pour un joueur précis, ni pour un joueur analysé à ta place
      const pioOk = !isMe() && !player, pio = pioOk ? pio0 : null;
      if (!alive(seq) || p.id !== mem.mid || player !== (isMe() ? "" : state.opp || "")) return;
      body.innerHTML = "";
      if (mh.error) { body.append(el("p", { class: "bad" }, mh.error)); return; }
      // l'adversaire choisi : un reg, une personne (pseudos regroupés dans Aliases), un de tes groupes, les fish
      const plAll = ((pl && pl.groups) || []).concat((pl && pl.players) || []);
      const pLabel = player ? (state.oppLabel || (plAll.find((x) => (x.key || x.player) === player) || {}).label || player) : "";
      const pShortL = player ? pShort(player, pLabel) : "";
      mh.player = player || null; mo.player = player || null; mh.playerLabel = pShortL || null; mo.playerLabel = pShortL || null;
      const c = mh.counts, g = mh.gto;
      const gtoTxt = !g.line ? LL("pas de GTO pour ce spot", "no GTO for this spot") : !g.loaded ? LL("base GTO non importée", "GTO base not imported") : (g.approx ? "GTO ≈ " + g.line : "GTO : " + g.line);
      const vsH = mo.vs_hero ? ((mo.vs_hero["1||none"] || {}).n || 0) + ((mo.vs_hero["1||bet"] || {}).n || 0) : null;   // ses mains face à toi
      // Une ligne : la pastille du pot, le matchup, ses sous-onglets (BTN* | BTN seul | CO seul), puis les compteurs en petit
      const fam = familyOf(mem.mid);
      const sub = el("div", { class: "subtabs" });
      if (fam && fam.kids.length) {
        // « BTN seul » quand un seul côté est regroupé ; sinon le matchup entier (LJ vs CO…)
        const kidLbl = (m) => { const st = mSeat(m); return fam.pos.length > 1 && fam.opp.length === 1 ? PLBL(st.pos) + LL(" seul", " only") : fam.opp.length > 1 && fam.pos.length === 1 ? PLBL(st.opp) + LL(" seul", " only") : vsLabel(m.label); };
        const grpLbl = (m) => { const st = mSeat(m); return fam.pos.length > 1 && fam.opp.length === 1 ? PLBL(st.pos) : fam.opp.length > 1 && fam.pos.length === 1 ? PLBL(st.opp) : vsLabel(m.label); };
        [fam.m].concat(fam.kids).forEach((m, i) => {
          const b = el("button", { class: "subtab" + (m.id === mem.mid ? " on" : ""), title: vsLabel(m.label) + " · " + (xo ? capF(oppShort()) + LL(" : " + fmtInt(m.opp) + " mains en face", ": " + fmtInt(m.opp) + " hands opposite") : meName() + " : " + fmtInt(m.hero) + LL(" mains", " hands")) + (i === 0 ? " · " + STAR_NOTE() : "") },
            el("span", null, i === 0 ? grpLbl(m) : kidLbl(m)), el("span", { class: "subtab-meta" }, el("span", { class: "dim" }, fmtInt(nOf(m))), ...badgeOf(m.id)));
          b.dataset.mid = m.id;
          b.onclick = () => { mem.mid = m.id; renderMatchup(); };
          sub.append(b);
        });
      }
      const ttl = spotTitle(mh.label).replace(/^(SRP|P3B) : /, "");
      body.append(el("div", { class: "mh-top" }, el("h2", { class: "spot-h" }, potChip(mh.pot), el("span", null, ttl)), sub.childNodes.length ? sub : null),
        el("div", { class: "mh-sub" }, el("span", { class: "mh-counts" }, capF(meShort()) + " " + fmtInt(c.hero_matchup) + LL(" mains · ", " hands · "),
          isMe() ? LL("regs en face ", "regs opposite ") : el("span", { class: "mh-vs" }),
          fmtInt(mo.counts ? mo.counts.regs_matchup : c.regs_matchup) + (isMe() ? "" : LL(" mains", " hands"))
          + (player && vsH !== null ? LL(" (" + fmtInt(vsH) + " contre toi)", " (" + fmtInt(vsH) + " vs you)") : "") + " · " + starPos(gtoTxt)), /\*/.test(ttl) ? starNote(ttl) : null));
      // vue par joueur : l'adversaire devient un reg précis (sa vue, tes verdicts, les lines, ses mains)
      const optOf = (x) => el("option", { value: x.key || x.player, "data-label": x.label, selected: (x.key || x.player) === player ? true : null }, (x.saved ? "★ " : "") + x.label + " · " + fmtInt(x.hands) + LL(" mains ici · ", " hands here · ") + fmtInt(x.vs_hero) + LL(" contre toi", " vs you"));
      const grpOpts = ((pl && pl.groups) || []).filter((x) => x.hands);
      const savOpts = ((pl && pl.players) || []).filter((x) => x.saved), regOpts = ((pl && pl.players) || []).filter((x) => !x.saved);
      const psel = el("select", { class: "pp-sel" },
        el("option", { value: "" }, LL("tous les regs (≥ 1 000 mains)", "all regs (≥ 1,000 hands)")),
        grpOpts.length ? el("optgroup", { label: LL("Tes groupes (Aliases)", "Your groups") }, grpOpts.map(optOf)) : null,
        savOpts.length ? el("optgroup", { label: LL("★ Tes joueurs sauvegardés", "★ Saved players") }, savOpts.map(optOf)) : null,
        el("optgroup", { label: LL("Les regs assis en face", "Regs opposite") }, regOpts.map(optOf)));
      if (player && !plAll.some((x) => (x.key || x.player) === player)) psel.append(el("option", { value: player, "data-label": pLabel, selected: true }, pLabel));
      // un adversaire choisi ici vaut pour tous les onglets (comme le menu Joueur en haut)
      psel.onchange = () => {
        const o = psel.selectedOptions[0], v = psel.value || null;
        // choisi dans ce matchup : on y reste (ses choix de vue et de street repartent de là)
        const nk = v ? tabId + "|vs|" + v : tabId;
        const nm = spotF[nk] || (spotF[nk] = { view: v ? "opp" : "hero", street: mem.street || 1 });
        nm.mid = mem.mid;
        setOpp(v, o ? o.dataset.label || o.textContent : "");
      };
      psel.title = LL("Ton adversaire dans ce matchup : tous les regs d'en face, ou un joueur précis. Avec un joueur : sa vue, ses leaks, tes verdicts, les lines et les mains sont lus contre lui, dans tous les onglets ; ta colonne TOI reste toutes tes mains. Regrouper, classer, sauvegarder des joueurs : onglet Aliases.", "Your opponent in this matchup: all regs opposite, or one player.");
      psel.className = "pp-sel" + (player ? " on" : "");
      const vsSlot = body.querySelector(".mh-vs");
      if (vsSlot) vsSlot.append(LL("en face : ", "opposite: "), psel, " ");
      // ses écarts : chiffrés avec SES mains dans le siège d'en face (mo.counts), pas celles de tous les regs
      const exploits = collectDev(mo, "opp", mo.counts || c), leaks = collectDev(mh, "hero", c);
      const oppLk = (mo.gto || {}).available ? oppLeaks(exploits) : [];      // ses leaks : cadres bleus de sa vue, compteur, cartes
      // tes écarts jugés (leaks / bons écarts), calculés une fois : compteur en tête, cases encadrées, vue « Tes leaks »
      const gsAll = g.available ? matchupGaps({ mh, mo, pio }) : [];
      const nLeaks = g.available ? gsAll.filter((x) => toneOf(x) !== "watch").length : leaks.length;   // v0.4.41 : sans les écarts sans coût mesuré
      const pl3 = mePlural();
      const seg = segmented([{ value: "hero", label: isMe() ? capF(meShort()) + LL(" et les regs", " and the regs") : LL("Toi et les regs", "You and the regs") },
        { value: "opp", label: isMe() ? (pl3 ? LL("Leurs adversaires (regs)", "Their opponents (regs)") : LL("Ses adversaires (regs)", "His opponents (regs)")) : player ? LL("Ton adversaire (", "Your opponent (") + pShortL + ")" : LL("Ton adversaire (regs)", "Your opponent (regs)") },
        { value: "exploits", label: (player ? LL(pPlural(player) ? "Leurs leaks → tes exploits" : "Ses leaks → tes exploits", "His leaks → your exploits") : LL("Exploits chiffrés", "Quantified exploits")) + " (" + oppLk.length + ")" },
        { value: "leaks", label: (isMe() ? (pl3 ? LL("Leurs écarts", "Their gaps") : LL("Ses écarts", "His gaps")) : LL("Tes écarts", "Your gaps")) + " (" + nLeaks + ")" }]
        .concat(pioOn(pio) ? [{ value: "pio", label: "◆ " + LL("Calculé par Pio", "Solver") }] : []), mem.view, (v) => { mem.view = v; renderMatchup(); });
      if (mem.view === "pio" && !pioOn(pio)) mem.view = "hero";
      const ban = g.available && mem.view !== "pio" ? pioBanner(pio0, pioOk, mh.pot === "3BP", () => { mem.view = "pio"; renderMatchup(); }) : null;
      if (ban) body.append(ban);
      body.append(el("div", { class: "mh-views" }, seg));
      if (mem.view === "pio") { body.append(pioView(pio)); return; }
      const legend = el("p", { class: "dim small", style: "margin:0" }, g.available
        ? LL("B = bet, X = check, C = call, R = raise, F = fold ; « - » sépare les streets. Chiffres en % avec les occasions en indice. GTO = le bot dans le même siège. Case encadrée en rouge = leak établi, en vert = bon écart établi (par Pio ou par le coût vs GTO : un ordre), en orange pointillé = à tester (une estimation). Sans cadre : pas d'ordre. Clique sur une case pour lire le verdict et ses arguments.", "B = bet, X = check, C = call, R = raise, F = fold. Red frame = established leak, green = established good gap, orange = to try: click to read the verdict.")
        : LL("B = bet, X = check, C = call, R = raise, F = fold ; « - » sépare les streets. Chiffres en % avec les occasions en indice. Sans GTO, rouge et jaune comparent ton jeu à celui des regs.", "Without GTO, red and yellow compare you to the regs."));
      if (mem.view === "hero" || mem.view === "opp") {
        const ctx = { mh, mo, pio };
        const isHero = mem.view === "hero";
        const gs = isHero ? gsAll : [];
        const treeBox = el("div", { class: "stack" });
        const stTabs = el("div", { class: "street-tabs" });
        const bar = el("div", { class: "mh-bar" }, stTabs);
        let after = null;
        const nav = isHero ? gapNav(ctx, gs, (x) => goStreet(x.nd.street, x)) : oppNav(ctx, oppLk, (x) => goStreet(x.nd.street, x));
        const drawTabs = () => {
          stTabs.innerHTML = "";
          STREETS.forEach(([st, lbl]) => {
            const nl = gs.filter((x) => x.nd.street === st && isLeak(x)).length, ng = gs.filter((x) => x.nd.street === st && isGood(x)).length, nt = gs.filter((x) => x.nd.street === st && x.lvl === "test").length;
            const no = isHero ? 0 : oppLk.filter((x) => x.nd.street === st).length;
            const b = el("button", { class: "street-tab" + (st === mem.street ? " on" : "") }, lbl,
              nl ? el("span", { class: "gap-badge net" }, "⚑ " + nl) : null, ng ? el("span", { class: "gap-badge ok" }, "✓ " + ng) : null,
              nt ? el("span", { class: "gap-badge test", title: nt + LL(" à tester (estimation de l'app)", " to check or try (estimate)") }, "? " + nt) : null,
              no ? el("span", { class: "gap-badge opp" }, "◎ " + no) : null);
            b.onclick = () => goStreet(st);
            stTabs.append(b);
          });
        };
        // change de street, redessine les tableaux ; avec un écart, descend jusqu'à sa case et la fait clignoter
        function goStreet(st, x) {
          if (st !== mem.street || !treeBox.childNodes.length) {
            mem.street = st;
            drawTabs();
            treeBox.innerHTML = "";
            renderTree(treeBox, isHero ? mh : mo, isHero, ctx, st);
            if (isHero) markGaps(treeBox, gs); else markOpp(treeBox, oppLk);
          }
          if (x) {
            const td = treeBox.querySelector('td[data-gk="' + keyOf(x.nd) + "|" + x.act + "|" + (x.bucket || "") + '"]');
            if (td) { td.scrollIntoView({ block: "center", behavior: "smooth" }); td.classList.remove("gap-focus"); void td.offsetWidth; td.classList.add("gap-focus"); }
          }
        }
        if (isHero) {
          if (!g.available) body.append(el("div", { class: "card flat warn-box small" }, el("strong", null, LL("Pas de GTO pour ce spot. ", "No GTO for this spot. ")),
            LL("Le bot n'a pas joué cette ligne : l'app ne peut pas dire si un écart est un leak ou un bon exploit. Les cases en rouge et jaune montrent seulement où tu joues différemment des regs. Pour les juger, il faut des sims Pio de ce spot.", "The bot did not play this line: red and yellow only show where you differ from the regs.")));
          else bar.append(nav);
        } else { bar.append(nav); after = el("p", { class: "muted small", style: "margin:0" }, (player ? capF(pShortL) : LL("Les regs d'en face", "Regs opposite")) + LL(" : en ", ": in ") + PLBL(mh.opp) + ", " + (mo.ip ? "IP" : "OOP") +
          "." + (isMe() ? LL(" Leurs réponses sont lues face " + aMe() + " quand ils ne jouent pas pareil contre " + (mePlural() ? "eux" : "lui") + " et contre les autres.", " Their responses are read against " + meShort() + " when they adapt.") : "")); }
        [bar, after, treeBox, legend].filter(Boolean).forEach((n) => body.append(n));
        const fo = state.focus;
        if (isHero && fo && fo.mid === mem.mid && !fo.kind) {
          state.focus = null;
          const nd = (mh.nodes || []).find((n) => keyOf(n) === fo.node);
          const col = nd && nd.cols.find((cc) => cc.action === fo.action);
          if (nd && col) { goStreet(nd.street, { nd, act: fo.action, bucket: fo.bucket || null }); openResponse(ctx, nd, col, fo.bucket || null); }
          else goStreet(mem.street);
        } else if (!isHero && fo && fo.mid === mem.mid && fo.kind) {
          // depuis le leak finding : sa case (cadre bleu qui clignote), ou ta décision juste avant (pop-up du verdict)
          state.focus = null;
          const nd = (mo.nodes || []).find((n) => keyOf(n) === fo.node);
          const x = nd ? exploits.find((y) => y.nd === nd && y.act === fo.action && (y.bucket || null) === (fo.bucket || null)) || { nd, act: fo.action, bucket: fo.bucket || null, sizing: "Overall" } : null;
          if (nd) goStreet(nd.street, x); else goStreet(mem.street);
          if (x && fo.kind === "oppdec") openHeroFor(ctx, x);
        } else goStreet(mem.street);
      }
      else if (mem.view === "exploits") body.append(g.available ? oppCards(exploits, mo, { mh, mo, pio }, oppLk) : el("div", { class: "card flat warn-box small" }, el("strong", null, LL("Pas de GTO pour ce spot. ", "No GTO for this spot. ")),
        LL("Sans la GTO du bot dans le siège d'en face, on ne peut pas chiffrer ses déviations. Il faut des sims Pio de ce spot (ou des mains du bot) ; en attendant, « Ton adversaire » montre ses fréquences face à celles des autres regs.", "Needs Pio sims of this spot.")));
      else if (g.available) body.append(heroCards(gsAll, { mh, mo, pio }));
      else body.append(el("p", { class: "dim small", style: "margin:0" }, LL("Pas de GTO pour ce spot : tes écarts sont comparés aux regs.", "No GTO: your gaps vs the regs.")), devTable(leaks, "hero", mh));
    }
    if (mem.mid) renderMatchup(); else body.append(el("p", { class: "muted" }, "—"));
  }

  // En haut d'un matchup : le nombre de leaks et de bons écarts. Un clic descend jusqu'à la case (1 / 19, puis ▶ pour
  // le suivant), la case clignote ; un clic sur la case ouvre le verdict.
  function gapNav(ctx, gs, go) {
    const leaks = gs.filter(isLeak).sort((a, b) => b.bb100 - a.bb100), good = gs.filter(isGood).sort((a, b) => b.bb100 - a.bb100), test = gs.filter((x) => x.lvl === "test").sort((a, b) => b.bb100 - a.bb100);
    const box = el("div", { class: "gap-nav" });
    if (!gs.length) { box.append(el("span", { class: "small v-ok" }, "✓ " + LL("Aucun écart notable vs GTO dans ce matchup.", "No notable gap vs GTO in this matchup."))); return box; }
    const part = (xs, kind) => {
      const st = { i: -1 };
      const cur = el("span", { class: "gn-cur small" });
      const show = (d) => {
        st.i = (st.i + d + xs.length) % xs.length;
        const x = xs[st.i];
        const gp = Math.round(100 * x.gap);
        cur.innerHTML = "";
        cur.append(el("span", { class: "dim" }, (st.i + 1) + " / " + xs.length + " · "), el("button", { class: "linkbtn", title: LL("Lire le verdict", "Read the verdict"), onclick: () => { const c = x.nd.cols.find((cc) => cc.action === x.act); openResponse(ctx, x.nd, c, x.bucket || null); } },
          statTitle(x.nd, ctx.mh, x.act, x.bucket || null)), el("span", { class: "dim" }, " · " + pct(x.pct) + " vs GTO " + pct(x.ref) + " (" + (gp > 0 ? "+" : "") + gp + " pts)"));
        go(x);
      };
      const head = el("button", { class: "gn-count " + kind, title: LL("Aller à la case", "Go to the cell"), onclick: () => show(1) },
        (kind === "leak" ? "⚑ " + xs.length + " leak" + (xs.length > 1 ? "s" : "") + LL(" établi" + (xs.length > 1 ? "s" : ""), " established") : kind === "test" ? "? " + xs.length + LL(" à tester", " to try") : "✓ " + xs.length + LL(" bon" + (xs.length > 1 ? "s" : "") + " écart" + (xs.length > 1 ? "s" : "") + " établi" + (xs.length > 1 ? "s" : ""), " good gap" + (xs.length > 1 ? "s" : "")))
          + (ctx.mh.player ? LL(" face " + pA(ctx.mh.player, ctx.mh.playerLabel), " vs " + pShort(ctx.mh.player, ctx.mh.playerLabel)) : ""));
      return el("div", { class: "gn-part " + kind }, head,
        el("button", { class: "gn-arrow", title: LL("Précédent", "Previous"), onclick: () => show(-1) }, "◀"),
        el("button", { class: "gn-arrow", title: LL("Suivant", "Next"), onclick: () => show(1) }, "▶"), cur);
    };
    if (leaks.length) box.append(part(leaks, "leak"));
    if (good.length) box.append(part(good, "ok"));
    if (test.length) box.append(part(test, "test"));
    if (!leaks.length && !good.length) box.prepend(el("span", { class: "small dim" }, LL("Aucun leak établi ici.", "No established leak here.")));
    return box;
  }

  // ---------------------------------------------------------------- Ses leaks (vue « Ton adversaire ») : cadres bleus
  // Même règle que le leak finding (spots.opp_gaps) : ses écarts nets ou tendances vs GTO (≥ 3 pts), sizing par sizing face
  // à un bet, d'au moins 0,05 bb/100 ; pas le check d'un nœud bet / check ni le call face à un bet (compléments), pas un
  // sizing que la GTO ne joue jamais, pas un sizing seul qui répète l'Overall.
  function oppLeakKeep(x) {
    const f = x.nd.facing;
    if (f === "none" && x.act === "check") return false;
    if (f !== "none" && x.act === "call") return false;
    if (f === "none" && x.bucket && (x.act === "bet" || x.act === "raise") && (x.ref === null || x.ref === undefined || x.ref < 0.02)) return false;
    return true;
  }
  function oppLeaks(devs) {
    const xs = devs.filter((x) => x.bb100 >= 0.05 && x.refKind !== "regs" && oppLeakKeep(x));
    return xs.filter((x) => !(x.bucket && x.nd.facing === "none" && xs.some((y) => y !== x && !y.bucket && y.nd === x.nd && y.act === x.act && Math.abs(y.gap - x.gap) < 0.01)));
  }
  function markOpp(box, xs) {
    xs.forEach((x) => {
      const td = box.querySelector('td[data-gk="' + keyOf(x.nd) + "|" + x.act + "|" + (x.bucket || "") + '"]');
      if (!td) return;
      td.classList.add("gap-hl", "opp");
      const head = td.closest(".nd") && td.closest(".nd").querySelector(".nd-head strong");
      if (head && !head.querySelector(".gap-flag.opp")) head.prepend(el("span", { class: "gap-flag opp", title: LL("leak de ton adversaire vs GTO", "opponent leak") }, "◎ "));
    });
  }
  // en haut de sa vue : le nombre de ses leaks ; un clic descend jusqu'à la case (◀ ▶ pour les suivantes)
  function oppNav(ctx, xs, go) {
    const mo = ctx.mo;
    if (!mo.gto || !mo.gto.available) return null;
    const who = mo.player ? pDe(mo.player, mo.playerLabel) : LL("des regs", "of the regs");
    const box = el("div", { class: "gap-nav" });
    if (!xs.length) { box.append(el("span", { class: "small v-ok" }, "✓ " + LL("Aucun leak notable " + who + " vs GTO dans ce matchup (net ou tendance, ≥ 0,05 bb/100).", "No notable leak in this matchup."))); return box; }
    const list = xs.slice().sort((a, b) => b.bb100 - a.bb100);
    const st = { i: -1 };
    const cur = el("span", { class: "gn-cur small" });
    const show = (d) => {
      st.i = (st.i + d + list.length) % list.length;
      const x = list[st.i];
      const gp = Math.round(100 * x.gap);
      cur.innerHTML = "";
      cur.append(el("span", { class: "dim" }, (st.i + 1) + " / " + list.length + " · "), el("button", { class: "linkbtn", title: LL("Ce que ça veut dire et comment l'exploiter", "How to exploit it"), onclick: () => { const c = x.nd.cols.find((cc) => cc.action === x.act); openOppHands(ctx, x.nd, c, x.bucket || null, mo); } },
        statTitle(x.nd, mo, x.act, x.bucket || null)), el("span", { class: "dim" }, " · " + pct(x.pct) + " vs GTO " + pct(x.ref) + " (" + (gp > 0 ? "+" : "") + gp + " pts)"));
      go(x);
    };
    box.append(el("div", { class: "gn-part opp" }, el("button", { class: "gn-count opp", title: LL("Aller à la case", "Go to the cell"), onclick: () => show(1) }, "◎ " + xs.length + " leak" + (xs.length > 1 ? "s" : "") + " " + who),
      el("button", { class: "gn-arrow", title: LL("Précédent", "Previous"), onclick: () => show(-1) }, "◀"),
      el("button", { class: "gn-arrow", title: LL("Suivant", "Next"), onclick: () => show(1) }, "▶"), cur));
    return box;
  }

  const vCls = (v) => (v === "net" ? "v-net" : v === "tendance" ? "v-trend" : "");
  function cellTd(cell, cls, gto) {
    if (!cell || cell.pct === null || cell.pct === undefined || (!gto && !cell.n)) return el("td", { class: "num " + (cls || "") }, el("span", { class: "dim" }, "—"));
    const v = cell.pct * 100;
    const txt = v >= 9.5 || v === 0 ? Math.round(v) : v.toFixed(1);
    return el("td", { class: "num " + (cls || ""), title: cell.recomposed ? LL("recomposé avec les sizings de la colonne comparée", "re-weighted with the compared column's sizings") : "" },
      el("span", null, (cell.recomposed ? "≈" : "") + txt), gto ? null : el("sub", null, " " + fmtInt(cell.n)));
  }

  // Un écart est-il sûr ? « net » : z ≥ 3 avec 30 occ. ; « tendance » : z ≥ 2 (15 occ.) ; en dessous, pas encore sûr.
  // Au même écart, z grandit comme la racine des occasions : on dit vers combien d'occasions il deviendrait une tendance.
  function sigNote(a, v) {
    if (!a || a.pct === null || a.pct === undefined || !v) return "";
    const n = a.n || 0;
    if (v.verdict === "insuffisant" || n < 15) return LL(fmtInt(n) + " occ. : trop peu pour conclure (15 au minimum)", fmtInt(n) + " opp.: too few to conclude");
    if (v.gap === null || v.gap === undefined || v.z === null || v.z === undefined) return "";
    const gp = Math.round(100 * v.gap), az = Math.abs(v.z);
    const zs = az.toFixed(1).replace(".", en() ? "." : ",");
    const refR = v.ref === "regs" ? LL("les regs", "the regs") : LL("la GTO", "GTO");
    const ec = (gp > 0 ? "+" : "") + gp + LL(" pts vs ", " pts vs ") + refR;
    if (v.verdict === "net") return LL("Écart net : " + ec + " (z " + zs + ", " + fmtInt(n) + " occ.)", "Clear gap: " + ec);
    if (v.verdict === "tendance") return LL("Tendance : " + ec + " (z " + zs + ", " + fmtInt(n) + " occ.), à confirmer", "Trend: " + ec);
    if (Math.abs(v.gap) < 0.03) return LL("Comme " + refR + " (" + ec + ")", "Like " + refR);
    const need = az > 0.2 ? Math.ceil(n * Math.pow(2 / az, 2)) : null;
    return LL(ec + " sur " + fmtInt(n) + " occ. : pas encore sûr (z " + zs + " ; tendance dès 2, écart net dès 3)" + (need && need > n && need < 100000 ? ". Au même écart, tendance vers " + fmtInt(need) + " occ." : ""), ec + ": not sure yet (z " + zs + ")");
  }
  // l'Overall face à un bet mélange les sizings : la GTO ≈ est recomposée sur les sizings que le bot joue
  function overallNote(nd, c) {
    if (nd.facing === "none" || !nd.rows.length || !c.g || !c.g.recomposed || !c.a || !c.a.n) return "";
    const cov = nd.rows.reduce((t, r) => { const cc = r.cells[c.action]; return t + (cc && cc.g ? cc.n_a || 0 : 0); }, 0);
    return LL("\nOverall = tous les sizings mélangés : un écart se lit sizing par sizing (lignes du dessous). GTO ≈ recomposée avec les sizings rencontrés" + (cov < c.a.n ? ", sur " + fmtInt(cov) + " des " + fmtInt(c.a.n) + " occ. (les sizings que le bot ne joue pas n'ont pas de GTO)" : "") + ".", "\nOverall mixes sizings: read each sizing.");
  }

  // Tableau d'un nœud : colonnes = actions ; sous-colonnes TOI | REGS | GTO (vue toi) ou REGS | GTO (vue adversaire)
  function spotNodeTable(nd, spec, isHero, data, ctx) {
    // la bulle d'une case : l'écart et s'il est sûr (z, occasions), puis ce que fait le clic
    const clickable = (td, c, bucket) => {
      const sig = td.dataset.sig || "";
      if (!ctx) { if (sig) td.title = sig; return td; }
      td.classList.add("clickable");
      td.title = (sig ? sig + "\n" : "") + (isHero ? LL("Clique : sa réponse à ton ", "Click: his response to your ") + c.action : LL("Clique : ce que ça veut dire, comment l'exploiter, ses mains", "Click: how to exploit it, his hands"));
      td.onclick = () => (isHero ? openResponse(ctx, nd, c, bucket) : openOppHands(ctx, nd, c, bucket, data));
      return td;
    };
    const oppCol = data && data.player ? pCol(data.player, data.playerLabel) : "REGS";     // vue adversaire avec un joueur (ou un groupe) choisi
    const subs = isHero ? [["a", meCol()], ["b", "REGS"], ["g", "GTO"]] : [["a", oppCol], ["g", "GTO"]];
    // 1re colonne : ce que sont les lignes (ton sizing, ton bet raisé, son bet) ; les lignes ne gardent que le sizing
    const th = el("tr", null, el("th", null, "")), th2 = el("tr", null, el("th", { class: "nd-rowk" }, nd.rows.length ? rowKind(nd, isHero) : ""));
    nd.cols.forEach((c) => {
      const letter = spec ? (spec.full ? c.letter.split("-").pop() : c.letter.slice(nd.line.length)) : c.letter.split("-").pop();
      th.append(el("th", { colspan: subs.length, class: "nd-act" }, letter));
      subs.forEach(([k, l]) => th2.append(el("th", { class: "num dim", title: k === "a" && isHero && isMe() ? meName() : k === "a" && !isHero && data && data.player ? data.playerLabel : null }, l)));
    });
    const tb = el("tbody");
    const ov = el("tr", { class: "nd-overall" }, el("td", null, "Overall"));
    nd.cols.forEach((c) => subs.forEach(([k]) => {
      const td = cellTd(c[k], k === "a" ? vCls(c.va.verdict) : "", k === "g");
      if (k === "a") { td.dataset.gk = keyOf(nd) + "|" + c.action + "|"; td.dataset.sig = sigNote(c.a, c.va) + overallNote(nd, c); }
      // v0.5.4 : face à un bet, la GTO de l'Overall dépend des sizings rencontrés. ≈ du haut = recomposée avec TES
      // sizings ; les regs n'ont pas rencontré les mêmes : leur GTO (recomposée avec leurs sizings) s'affiche dessous
      if (isHero && k === "b" && c.b && c.b.n && c.vb && c.g_b && c.g_b.recomposed) td.title = sigNote(c.b, c.vb).replace(/^(Écart net|Tendance)/, "Regs · $1");
      if (isHero && k === "g" && c.g && c.g_b && c.g_b.recomposed && c.g.pct !== null && c.g_b.pct !== null && Math.abs(c.g.pct - c.g_b.pct) >= 0.01) {
        td.append(el("div", { class: "dim tiny", style: "white-space:nowrap" }, LL("regs ≈", "regs ≈") + Math.round(100 * c.g_b.pct)));
        td.title = LL("GTO recomposée avec les sizings rencontrés : ≈" + Math.round(100 * c.g.pct) + " pour toi, ≈" + Math.round(100 * c.g_b.pct) + " pour les regs (ils n'ont pas rencontré les mêmes sizings). Compare les regs à la 2e.",
          "GTO re-weighted with the sizings faced: ≈" + Math.round(100 * c.g.pct) + " for you, ≈" + Math.round(100 * c.g_b.pct) + " for the regs.");
      }
      ov.append(k === "a" ? clickable(td, c, null) : td);
    }));
    tb.append(ov);
    nd.rows.forEach((r) => {
      const tr = el("tr", null, rowLabelTd(r));
      nd.cols.forEach((c) => { const cc = r.cells[c.action]; subs.forEach(([k]) => {
        const td = cellTd(cc ? cc[k] : null, cc && k === "a" ? vCls(cc.va.verdict) : "", k === "g");
        if (k === "a") { td.dataset.gk = keyOf(nd) + "|" + c.action + "|" + r.bucket; if (cc) td.dataset.sig = sigNote(cc.a, cc.va); }
        tr.append(k === "a" && cc ? clickable(td, c, r.bucket) : td);
      }); });
      tb.append(tr);
    });
    const title = spec ? spec.title : genericNodeTitle(nd, data.ip);
    // les descriptions des mises en page sont écrites pour toi (« tu ») : en vue adversaire, on ne garde que le titre
    const sub = (spec && isHero ? spec.sub + " · " : (isHero ? "" : (data && data.player ? (data.playerLabel || "") : "regs") + " · ")) + fmtInt(nd.n_a) + " occ." + (isHero && nd.n_b ? " · regs " + fmtInt(nd.n_b) : "") + (nd.n_g ? " · GTO " + fmtInt(nd.n_g) : "");
    // F / C / R avec TOI | REGS | GTO = 9 colonnes de chiffres : le tableau prend toute la largeur (pas de barre de défilement)
    return el("div", { class: "nd" + (nd.cols.length * subs.length >= 8 ? " w3" : "") }, el("div", { class: "nd-head" }, el("strong", null, title), el("span", { class: "muted small" }, sub)), el("div", { class: "tscroll" }, el("table", { class: "t nd-t" }, el("thead", null, th, th2), tb)));
  }
  // « 1/3 pot (≤ 40 %) » → « 1/3 pot » + la fourchette en petit
  // vue adversaire : les lignes sont SES sizings, ou le bet qu'il a en face (le tien ou celui d'un autre joueur)
  function rowKind(nd, isHero) {
    if (isHero === false || isMe()) return nd.row_kind === "own" ? (nd.facing === "none" ? LL("Son sizing", "His size") : LL("Son bet", "His bet")) : LL("Bet en face", "Bet faced");
    return nd.row_kind === "own" ? (nd.facing === "none" ? LL("Ton sizing", "Your size") : LL("Ton bet", "Your bet")) : LL("Son bet", "His bet");
  }
  function rowLabelTd(r) {
    const m = /^(.*?)\s*\((.*)\)$/.exec(r.label || "");
    return el("td", { class: "rl", title: r.label }, m ? m[1] : r.label, m ? el("span", { class: "rng" }, m[2]) : null);
  }

  // street d'un groupe de la mise en page : longueur de la ligne de son premier nœud
  const grpStreet = (grp) => { const n = grp.nodes ? grp.nodes[0] : (grp.subs && grp.subs[0] && grp.subs[0].nodes[0]); return n ? n.line.split("-").length : 0; };
  // street = 1, 2 ou 3 : seulement les tableaux de cette street (onglets Flop / Turn / River) ; sans street, tout
  function renderTree(box, data, isHero, ctx, street) {
    const nodes = data.nodes || [];
    const layout = spotLayout(data.role, data.ip).filter((grp) => !street || grpStreet(grp) === street);
    const wrap = el("div", { class: "nodes wide" });
    const find = (spec) => nodes.find((n) => n.line === spec.line && n.facing === spec.facing && n.street === (spec.line.split("-").length));
    const emptyNode = (spec) => el("div", { class: "nd" }, el("div", { class: "nd-head" }, el("strong", null, spec.title), el("span", { class: "muted small" }, isHero ? spec.sub : "regs")), el("p", { class: "dim small" }, LL("Aucune occasion pour l'instant.", "No occurrence yet.")));
    const grid = (specs) => el("div", { class: "nodes" }, specs.map((sp) => { const nd = find(sp); return nd ? spotNodeTable(nd, sp, isHero, data, ctx) : emptyNode(sp); }));
    const stName = street ? ["", "Flop", "Turn", "River"][street] : null;
    layout.forEach((grp) => {
      // avec un onglet de street, le nom de la street ne se répète pas dans les titres (« Turn · after c-bet » → « After c-bet »)
      const ttl = stName ? grp.title.replace(new RegExp("^" + stName + "( · )?", "i"), "") : grp.title;
      // moins de titres : celui d'un groupe (ou d'un sous-groupe) qui répète le titre de son seul tableau ne s'affiche pas
      const same = (a, b) => (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase();
      const only = !grp.subs && grp.nodes.length === 1 ? grp.nodes[0] : grp.subs && grp.subs.length === 1 && grp.subs[0].nodes.length === 1 ? grp.subs[0].nodes[0] : null;
      if (ttl && !(only && same(ttl, only.title))) wrap.append(el("h3", { class: "grp-title" }, ttl.charAt(0).toUpperCase() + ttl.slice(1)));
      if (grp.subs) grp.subs.forEach((sg) => { if (sg.title && !(sg.nodes.length === 1 && same(sg.title, sg.nodes[0].title)) && !same(sg.title, ttl)) wrap.append(el("h4", { class: "sub-title" }, sg.title)); wrap.append(grid(sg.nodes)); });
      else wrap.append(grid(grp.nodes));
    });
    // river : toutes les lignes rencontrées, rangées vs check / vs bet / vs raise
    const river = (!street || street === 3) ? nodes.filter((n) => n.street === 3 && (n.n_a >= 10 || n.n_b >= 100 || n.n_g >= 500)) : [];
    if (river.length) {
      if (!street) wrap.append(el("h3", { class: "grp-title" }, "River"));
      [["none", "Vs check"], ["bet", "Vs bet"], ["raise", "Vs raise"]].forEach(([fc, ttl]) => {
        const part = river.filter((n) => n.facing === fc);
        if (!part.length) return;
        wrap.append(el("h4", { class: "sub-title" }, ttl));
        wrap.append(el("div", { class: "nodes" }, part.map((nd) => spotNodeTable(nd, null, isHero, data, ctx))));
      });
    }
    if (!wrap.childNodes.length) wrap.append(el("p", { class: "muted small" }, LL("Aucune occasion à cette street pour l'instant.", "No occurrence on this street yet.")));
    box.append(wrap);
  }

  // titre d'un nœud pour les listes : celui de la mise en page s'il existe
  // « SRP · BB vs BTN + CO » → « SRP : BB vs BTN* »
  const vsLabel = (t) => starPos(t || "");
  function spotTitle(label) {
    const parts = (label || "").split(" · ");
    return parts.length > 1 ? parts[0] + " : " + vsLabel(parts[1]) : vsLabel(label);
  }
  // nom court d'une stat : « Turn probe », « Turn probe 3/4 pot », « Flop vs c-bet 3/4 pot : fold »
  function statTitle(nd, data, action, bucket) {
    const st = ["", "Flop", "Turn", "River"][nd.street];
    const BL = { S: "1/3 pot", M: "1/2 pot", L: "3/4 pot", XL: "pot", OB: "overbet" };
    if (nd.facing === "none") {
      const what = action === "bet" ? heroBetName(nd.street, nd.line, data.role, data.ip).replace(new RegExp(" " + st.toLowerCase() + "$"), "") : action;
      // à la river, plusieurs lignes portent le même nom : on ajoute la ligne (« River probe (X-X) »)
      const ln = nd.street === 3 ? (nd.line || "").replace(/-$/, "") : "";
      return st + " " + what + (bucket && action === "bet" ? " " + BL[bucket] : "") + (ln ? " (" + ln + ")" : "");
    }
    const lt = layoutTitle(nd, data);
    let n;
    if (!lt) {                                                 // hors mise en page (river surtout) : la ligne, puis vs bet / vs raise
      const ln = (nd.line || "").replace(/-$/, "");
      n = (ln ? ln + " " : "") + (nd.facing === "raise" ? "vs raise" : "vs bet");
    } else {
      n = lt.replace(/^Fold vs/i, "vs").replace(/^VS /, "vs ").replace(/^Vs /, "vs ").replace(/^Bet-fold \/ Bet-call \/ Bet-raise$/, "vs XR").replace(/ turn$/, "");
      if (n.toLowerCase().indexOf(st.toLowerCase() + " ") === 0) n = n.slice(st.length + 1);
      if (!/^vs /.test(n)) n = n.charAt(0).toLowerCase() + n.slice(1);
    }
    const sz = bucket ? (nd.row_kind === "own" ? LL(" (ton bet ", " (your bet ") + BL[bucket] + ")" : " " + BL[bucket]) : "";
    return st + " " + n + sz + " : " + action;
  }

  function layoutTitle(nd, data) {
    for (const grp of spotLayout(data.role, data.ip)) for (const sg of (grp.subs || [{ nodes: grp.nodes }])) for (const sp of sg.nodes)
      if (sp.line === nd.line && sp.facing === nd.facing && nd.street === sp.line.split("-").length) return sp.title;
    return null;
  }
  function nodeName(nd, data) {
    return layoutTitle(nd, data) || genericNodeTitle(nd, data.ip);
  }

  // Déviations nettes / tendances vs GTO (ou vs regs sans GTO pour tes leaks), chiffrées en bb/100 (ordre de grandeur).
  function collectDev(data, side, counts) {
    const out = [];
    if (!data || !data.nodes) return out;
    const share = counts.hero_total ? counts.hero_matchup / counts.hero_total : 0;
    const reach = (n) => (side === "opp" ? (counts.regs_matchup ? n / counts.regs_matchup : 0) * share : (counts.hero_total ? n / counts.hero_total : 0));
    data.nodes.forEach((nd) => {
      const name = nodeName(nd, data);
      const street = ["", "Flop", "Turn", "River"][nd.street];
      const push = (c, cell, ref, v, sizing, n, bucket, e) => {
        // côté adversaire : s'il ne joue pas pareil contre toi et contre les autres, c'est sa réponse face à toi qui compte
        // (cellule effective, méthode 1 bis.6) : l'écart se juge sur elle, la fréquence du nœud reste celle de tous ses spots
        const eff = side === "opp" && e && e.src === "toi" && e.a && e.va;
        if (eff) { cell = e.a; ref = e.g; v = e.va; }
        if (!v || (v.verdict !== "net" && v.verdict !== "tendance") || v.gap === null || !cell) return;
        const bb100 = 100 * reach(n) * Math.abs(v.gap) * (nd.pot_a || 0);
        out.push({ street, name, nd, act: c.action, letter: c.letter.split("-").pop(), sizing, bucket: bucket || null, pct: cell.pct, ref: ref ? ref.pct : null, refKind: v.ref || "gto", gap: v.gap, z: v.z, n: eff ? cell.n || 0 : n, verdict: v.verdict, bb100, e: e || null, eff: !!eff });
      };
      // face à un bet (ou ton bet raisé) : la déviation se lit sizing par sizing (méthode, étape 6) ;
      // l'Overall ne sert que si aucun sizing n'est renseigné. Décision B / X : l'Overall, puis la part de chaque sizing.
      const bySizing = nd.facing !== "none" && nd.rows.length > 0;
      if (!bySizing) nd.cols.forEach((c) => push(c, c.a, c.g, c.va, "Overall", nd.n_a, null, c.e));
      nd.rows.forEach((r) => Object.entries(r.cells).forEach(([act, cc]) => {
        const c = nd.cols.find((x) => x.action === act);
        if (c) push(c, cc.a, cc.g, cc.va, r.label, nd.facing === "none" ? nd.n_a : cc.n_a, r.bucket, cc.e);
      }));
    });
    return out.sort((a, b) => b.bb100 - a.bb100 || Math.abs(b.z || 0) - Math.abs(a.z || 0));
  }

  // lecture d'une déviation de l'adversaire : ce qu'elle change pour toi
  function oppReading(x) {
    const up = x.gap > 0, f = x.nd.facing, ownRaised = x.nd.row_kind === "own" && f === "raise";
    if (f === "none") {
      if (x.act === "bet" || x.act === "raise") return up ? LL("il bet plus que la GTO : avec quoi ? lis ses showdowns avant de défendre plus large", "he bets more than GTO: read his showdowns before defending wider") : LL("son bet est plus fort : fold + vs son bet ; sa range de check est plus forte (stab −)", "his bet is stronger: fold more; his checking range is stronger");
      if (x.act === "check") return up ? LL("il check trop : stab / probe +", "he checks too much: stab / probe more") : LL("il check peu : sa range de check est cappée", "he rarely checks: his checking range is capped");
    }
    if (ownRaised) {
      if (x.act === "fold") return up ? LL("il bet-fold trop : raise + en bluff", "he bet-folds too much: raise more as a bluff") : LL("il bet-fold peu : raise en value seulement", "he rarely bet-folds: raise for value only");
      if (x.act === "raise") return up ? LL("il 3-bet trop : raise en value, moins de bluffs", "he re-raises too much: raise for value") : LL("son 3-bet = nuts", "his re-raise = nuts");
      return up ? LL("il call trop ton raise : raise en value plus large", "he calls your raise too much: raise wider for value") : LL("il call peu ton raise", "he rarely calls your raise");
    }
    if (x.act === "fold") return up ? LL("il fold trop : bluff + à ce sizing", "he folds too much: bluff more at this size") : LL("il fold trop peu : value +, bluff − à ce sizing", "he folds too little: more value, fewer bluffs");
    if (x.act === "raise") return up ? LL("il raise trop : bluff − à ce sizing (bet-call plus large seulement si ses showdowns montrent des bluffs)", "he raises too much: bluff less at this size") : LL("son raise = value : bet-fold +", "his raise = value: bet-fold more");
    if (x.act === "call") return up ? LL("il call trop : thin value +, bluff −", "he calls too much: thinner value, fewer bluffs") : LL("il call peu : regarde son fold et son raise", "he rarely calls: look at his fold and raise");
    return "";
  }

  // depuis un exploit (nœud de l'adversaire), ouvrir le pop-up de ta décision juste avant (pour l'ajouter à Mes exploits).
  // Le sizing ne passe que s'il répond à ton bet (son sizing à lui n'est pas le tien).
  function openFromOpp(ctx, x) {
    const target = keyOf(x.nd);
    for (const [hk, lk] of Object.entries(ctx.mh.links || {})) {
      for (const [act, ok] of Object.entries(lk.next || {})) {
        if (ok !== target) continue;
        const hn = (ctx.mh.nodes || []).find((n) => keyOf(n) === hk);
        const hc = hn && hn.cols.find((c) => c.action === act);
        if (hn && hc) {
          const bk = x.nd.facing !== "none" && x.sizing && x.sizing !== "Overall" ? ((hn.rows.find((r) => r.label === x.sizing && r.cells[act]) || {}).bucket || null) : null;
          return openResponse(ctx, hn, hc, bk);
        }
      }
    }
    toast(LL("Ta décision avant ce nœud n'est pas encore mesurée.", "Your decision before this node is not measured yet."));
  }
  // ta décision liée à son écart : face à son bet (il bet trop ou pas assez) → ta réponse à son bet, au même sizing ;
  // sinon (il fold, call ou raise face à ton bet) → ton bet juste avant
  function openHeroFor(ctx, x) {
    if (x.nd.facing === "none" && (x.act === "bet" || x.act === "raise")) {
      const lk = (ctx.mo.links || {})[keyOf(x.nd)];
      const hk = lk && lk.next ? lk.next.bet || lk.next.raise : null;
      const hn = hk ? (ctx.mh.nodes || []).find((n) => keyOf(n) === hk) : null;
      const hc = hn && (hn.cols.find((c) => c.action === "fold") || hn.cols[0]);
      if (hn && hc) return openResponse(ctx, hn, hc, x.bucket && hn.rows.some((r) => r.bucket === x.bucket && r.cells[hc.action]) ? x.bucket : null);
    }
    return openFromOpp(ctx, x);
  }

  function freqBar(p, g, cls) {
    if (p === null || p === undefined) return null;
    const max = Math.min(1, Math.max(0.08, p, g || 0) * 1.3);
    return el("div", { class: "xp-bar" }, el("div", { class: "xp-fill " + (cls || "") , style: "width:" + Math.min(100, 100 * p / max) + "%" }),
      g !== null && g !== undefined ? el("div", { class: "xp-gto", style: "left:" + Math.min(100, 100 * g / max) + "%", title: "GTO " + pct(g) }) : null);
  }
  // nom du bet que TU ferais ensuite (après son check) : stab, c-bet, probe…
  function heroNextBet(nd, role, ip) {
    const steps = storySteps(nd, role, ip);
    const hero = [];
    for (let s = 1; s <= nd.street; s++) hero.push(steps.filter((x) => x.st === s && x.who === "op").map((x) => x.c).join(""));
    const hRole = role === "pfr" ? "pfc" : "pfr", hIp = !ip;
    if (ip) return heroBetName(Math.min(3, nd.street + 1), hero.concat([""]).join("-"), hRole, hIp);   // il check back : tu bets à la street suivante
    return heroBetName(nd.street, hero.slice(0, -1).concat([""]).join("-"), hRole, hIp);
  }
  // une déviation des regs (nœud de l'adversaire) : sa décision en clair et l'exploit
  // ------------------------------------------------------------------ Calculé par Pio (nodelock) --------------------
  // Le catalogue (/api/pio) : pour un matchup de P3B, les écarts établis des regs imposés à Pio, et ta stratégie recalculée.
  // Même lecture que piocat.py (coach) : un changement compte à partir de 3 pts.
  const PIO_ACT = { x: "check", f: "fold", c: "call", r: "raise", b33: "bet 1/3", b66: "bet 2/3", b100: "bet pot" };
  const PIO_ORD = ["x", "b33", "b66", "b100", "f", "c", "r"];
  const PIO_BET = { S: "b33", M: "b66", L: "b66", XL: "b100", OB: "b100" };
  const PIO_BKG = { S: "S", M: "L", L: "L", XL: "XL", OB: "XL" };
  const PIO_MOVE = 0.03;
  const pioOn = (P) => !!(P && P.available);
  // v0.4.41 : un calcul partiel le dit partout où son nombre de flops s'affiche (SRP BTN vs BB : 6 flops sur 11, sans rainbow)
  const pioFlops = (P) => P.flops + " flops" + (P.partiel ? LL(" sur " + P.flops_prevus + ", " + P.partiel, " of " + P.flops_prevus + ", " + (P.partiel === "sans rainbow" ? "no rainbow" : "partial")) : "");
  // ---- Niveau de preuve d'un de tes écarts (jumeau de spots.level_of). Règle de l'app : pas d'ordre sans preuve.
  //  v0.4.41 : à l'écran, trois niveaux — « Établi » (pio, ou cout : le coût de ton écart contre la GTO), « À tester » (test),
  //        rien (watch : pas d'étiquette ni de cadre). Valeurs internes inchangées :
  //  pio = établi par Pio (même sens ou sens inverse de la stratégie calculée, sous toutes les hypothèses) : seul niveau
  //        qui donne un ordre et compte comme leak ou bon écart ; test = une raison mesurée chez lui, estimation : à vérifier
  //        (preuve ≥ 100 occ., « sûr » à ≥ 300 nettes) ou à tester (moins de 100 occ.), voir x.proof ; watch = simple écart
  //        vs GTO, rien de mesuré : à surveiller, pas un leak.
  const lvlOf = (rec, pioSt) => (pioSt === "same" || pioSt === "opp" ? "pio" : rec ? "test" : "watch");
  const toneOf = (x) => (x.lvl === "pio" ? (x.cls === "ok" ? "ok" : "leak") : x.lvl === "test" ? "test" : (x.lvl === "watch" || x.lvl === "sans") ? "watch" : (x.cls === "ok" ? "ok" : "leak"));
  const isLeak = (x) => toneOf(x) === "leak", isGood = (x) => toneOf(x) === "ok";
  const lowF = (t) => (t ? t.charAt(0).toLowerCase() + t.slice(1) : t);
  // v0.4.41 : trois niveaux — établi (Pio ou coût vs GTO), à tester, et rien (un écart sans coût mesuré n'a pas d'étiquette)
  const LVL_GRP = () => ({ leak: "⚑ " + LL("Leaks établis", "Established leaks"), ok: "✓ " + LL("Bons écarts établis", "Established good gaps"),
    test: LL("À tester : une raison mesurée chez lui, estimation de l'app", "To try: measured reason, app estimate") });
  const WATCH_HEAD = () => LL("Écart vs GTO sans preuve de coût : pas d'ordre", "Gap vs GTO with no proven cost: no order");
  // v0.4.40 : leak chiffré au solver (le coût de ton écart contre la GTO, sans gain mesuré chez lui)
  const bb2 = (v) => (v || 0).toFixed(2).replace(".", en() ? "." : ",");
  const COST_HEAD = (x) => LL("Reviens vers la GTO : ton écart coûte " + bb2(x.cost.bb100) + " bb/100 contre la GTO, rien chez lui ne le paie",
    "Back toward GTO: your gap costs " + bb2(x.cost.bb100) + " bb/100 vs GTO, nothing in his play pays for it");
  // v0.5 : accueil, exploits chiffrés contre tes regs : règles regroupées (simulateur) et river mesurée directement
  const SIM_TURN = () => ({ xx: LL("après turn check-check", "after turn checked through"), barrel: LL("après ton barrel turn payé", "after your called turn barrel"), il_bet: LL("après son bet turn payé", "after his called turn bet"), autre: "" });
  function simRuleLabel(x) {
    const st = x.famille.split(" ")[0], face = x.famille.endsWith("face"), p = x.action.split(" ");
    const verb = { bet: LL("ton bet", "your bet"), check: LL("ton check", "your check"), fold: LL("ton fold", "your fold"), call: LL("ton call", "your call"), raise: LL("ton raise", "your raise") }[p[0]] || p[0];
    const size = !face && p[0] === "bet" ? (p[1] ? " " + BLBL[p[1]] : LL(" (toutes tailles)", " (all sizes)")) : "";
    const vs = face && p[2] ? LL(" face à son bet " + BLBL[p[2]], " vs his " + BLBL[p[2]] + " bet") : "";
    return x.pot + " · " + st + " · " + verb + size + vs;
  }
  function fillSimHome(box, r) {
    const rules = (r.regles || []).filter((x) => x.level === "ordre" || x.level === "conseil");
    const riv = (r.river || []).filter((x) => x.retenu);
    box.append(el("h2", null, LL("Exploits chiffrés contre tes regs", "Quantified exploits vs your regs"), el("span", { class: "sub" }, LL("simulateur, calculé le " + r.date + " ; un même sens répété sur beaucoup de nœuds", "simulator, " + r.date))));
    if (!rules.length && !riv.length) box.append(el("p", { class: "muted small", style: "margin:0" }, LL("Aucune règle assez nette et assez grosse (≥ 0,05 bb/100 au pire) pour l'instant.", "No rule clear and large enough yet.")));
    rules.slice(0, 8).forEach((x) => box.append(el("div", { class: "sim-rule " + (x.level === "ordre" ? "ok" : "test") },
      el("strong", null, simRuleLabel(x) + " : " + (x.sens > 0 ? LL("plus", "more") : LL("moins", "less"))),
      el("span", { class: "small" }, " ≈ " + bb2(x.gain_bb100) + LL(" bb/100 (au moins ", " bb/100 (at least ") + bb2(x.borne_bb100) + ") · " + x.noeuds + LL(" nœuds dans ", " nodes in ") + x.matchups + LL(" matchups · ", " matchups · ") + simLevelTxt(x.famille_banc)))));
    riv.slice(0, 6).forEach((x) => box.append(el("div", { class: "sim-rule ok" },
      el("strong", null, x.pot + " · river " + SIM_TURN()[x.turn] + LL(" · ton bet " + BLBL[x.bk] + " : ", " · your " + BLBL[x.bk] + " bet: ") + (x.fold > x.gto ? LL("bluffe plus", "bluff more") : LL("bluffe moins", "bluff less"))),
      el("span", { class: "small" }, LL(" il fold " + pct(x.fold) + " (GTO " + pct(x.gto) + ", n " + fmtInt(x.n) + ") : " + (x.air_pot >= 0 ? "+" + bb2(x.air_pot) + " pot par bluff en plus" : "chaque bluff y perd " + bb2(-x.air_pot) + " pot de plus que contre la GTO") + " · mesure directe, sans modèle", " he folds " + pct(x.fold) + " (GTO " + pct(x.gto) + ")")))));
    box.append(el("p", { class: "dim tiny", style: "margin:0" }, LL("Conseil chiffré : à chaque spot, l'action qui gagne le plus monte et les autres baissent ; vérifié contre des calculs exacts sur des flops neufs (précision affichée), pas encore assez pour un ordre. Les calls restent à tester. Mesure directe : ses folds réels contre ceux de la GTO, faux positifs contrôlés à 10 %.", "")));
  }
  // v0.5 : ce que vaut ton écart contre tes regs, d'après le simulateur (mains du bot repondérées par leurs écarts et
  // leurs showdowns). Jumeau de simul.gap_verdict : (ta fréquence − GTO) × avantage de l'action × tes passages pour 100 mains ;
  // « sans_enjeu » si même la borne haute reste sous 0,05 bb/100 ; sinon le niveau de la famille si le sens est net.
  const SIM_FAM = (key) => { const p = key.split("|"); return ["", "flop", "turn", "river"][+p[0]] + " " + (p[2] === "none" ? "bet/check" : "face"); };
  // v0.5.5 (banc v4) : consigne « meilleure action » : à un nœud, l'action au plus grand avantage monte, les autres
  // baissent ; un écart qui gagne contre la GTO mais va contre cette consigne (une autre action gagne plus) reste « à
  // tester » ; les calls restent « à tester ». Jumeau de simul.gap_verdict / margins / level_for_action.
  const SIM_ACT = () => ({ x: LL("check", "check"), bet: LL("bet", "bet"), f: LL("fold", "fold"), c: LL("call", "call"), r: LL("raise", "raise") });
  const simActLabel = (a) => a.startsWith("bet:") ? LL("bet ", "bet ") + (BLBL[a.slice(4)] || a.slice(4)) : (SIM_ACT()[a] || a);
  function simVerdict(sim, x) {
    if (!sim || !sim.nodes || x.ref === null || x.ref === undefined || x.pct === null || x.pct === undefined) return null;
    const key = x.nd.street + "|" + x.nd.line + "|" + x.nd.facing, own = x.nd.facing === "none";
    const a = own ? (x.act === "check" ? "x" : x.bucket ? "bet:" + x.bucket : "bet") : ({ fold: "f", call: "c", raise: "r" })[x.act];
    const nd = sim.nodes.find((n) => n.node === key && (own ? n.bk === null && n.collapse === !x.bucket : n.bk === (x.bucket || null) && n.collapse === false));
    if (!nd || !a || !nd.acts[a]) return null;
    const s = nd.acts[a], d = x.pct - x.ref;
    const val = d * s.D * nd.per100, ub = Math.abs(d) * (Math.abs(s.D) + 2 * s.S) * nd.per100, lb = Math.abs(d) * Math.max(0, Math.abs(s.D) - 2 * s.S) * nd.per100;
    const fl = (sim.familles || {})[SIM_FAM(key)] || { level: "test" };
    const net = Math.abs(s.D) >= 2 * s.S && Math.abs(s.D) >= sim.min_bb;
    const best = Object.keys(nd.acts).reduce((m, b) => (m === null || nd.acts[b].D > nd.acts[m].D ? b : m), null);
    const sens = a === best ? 1 : -1, accord = (d > 0) === (sens > 0);
    let level = ub < sim.min_bb100 ? "sans_enjeu" : net && lb >= sim.min_bb100 && accord === (val > 0) ? fl.level : "test";
    if (a === "c" && (level === "ordre" || level === "conseil")) level = "test";
    return { level, gagne: val > 0, bb100: val, haute: ub, basse: lb, net, famille: fl, meilleure: best, sens, accord, call: a === "c" };
  }
  const SANS_HEAD = (sv) => LL("Sans enjeu contre tes regs : ton écart vaut au plus " + bb2(sv.haute) + " bb/100 (simulateur)", "No stake vs your regs: at most " + bb2(sv.haute) + " bb/100 (simulator)");
  const simLevelTxt = (fl) => (fl.level === "ordre" ? LL("ordre", "order") : fl.level === "conseil" ? LL("conseil chiffré, juste " + fl.justes + " fois sur " + fl.nettes + " au test", "quantified advice") : LL("à tester", "to try"));
  const pioKeys = (n) => PIO_ORD.filter((k) => n.gto && n.gto[k] !== undefined);
  const pioSrc = (s) => (s || "").replace(/b33/g, "1/3").replace(/b66/g, "2/3").replace(/b100/g, "pot").replace(/face à hero/g, "face à toi");
  // changement GTO → exploit d'une action sous chaque hypothèse de composition (jumeau de piocat._delta) :
  // move = toutes bougent d'au moins 3 pts dans le même sens (d = la plus petite), flat = aucune ne bouge, compo = elles ne s'accordent pas
  function pioDelta(n, act, bucket) {
    const g = n.gto || {};
    const ks = act === "bet" ? (PIO_BET[bucket] ? [PIO_BET[bucket]] : Object.keys(g).filter((k) => k[0] === "b")) : ({ check: ["x"], fold: ["f"], call: ["c"], raise: ["r"] }[act] || []);
    if (!ks.length || !ks.some((k) => g[k] !== undefined)) return null;
    return pioSpread(n, ks);
  }
  function pioSpread(n, ks) {
    const sum = (o) => ks.reduce((a, k) => a + ((o || {})[k] || 0), 0);
    const gto = sum(n.gto), xs = [n.exp].concat(n.alt || []).map(sum), ds = xs.map((x) => x - gto);
    const st = ds.every((d) => Math.abs(d) < PIO_MOVE) ? "flat" : ds.every((d) => Math.abs(d) >= PIO_MOVE) && (ds.every((d) => d > 0) || ds.every((d) => d < 0)) ? "move" : "compo";
    const d = st === "move" ? ds.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a)) : ds[0];
    return { st, d, gto, exp: xs[0], lo: Math.min.apply(null, xs), hi: Math.max.apply(null, xs), n: xs.length };
  }
  // « 35 % → 66 % », ou la fourchette entre hypothèses quand elles diffèrent d'au moins 5 pts
  const pioTo = (m) => pct(m.gto) + " → " + (m.n > 1 && m.hi - m.lo >= 0.05 ? Math.round(100 * m.lo) + LL(" à ", " to ") + pct(m.hi) : pct(m.exp));
  function pioHeroNode(P, key, bucket) {
    let ns = (P.hero || []).filter((n) => n.key === key);
    if (!ns.length) return null;
    if (ns[0].bk) {
      if (!bucket) return null;
      ns = ns.filter((n) => n.bk === PIO_BKG[bucket]);
      if (!ns.length) return null;
    }
    return ns.length === 1 ? ns[0] : pioMerge(ns);
  }
  // v0.4.39 : plusieurs chemins Pio mènent au même nœud de l'app (son second barrel après ton call de son c-bet 1/4 ou
  // de son c-bet 3/4) ; ta fréquence mélange les deux : moyenne pondérée par la fréquence de chaque chemin (« w »), et
  // chaque chemin compte comme une hypothèse de plus (sens établi seulement s'ils s'accordent). Jumeau de piocat._merge.
  function pioMerge(ns) {
    let ws = ns.map((n) => +n.w || 0);
    if (!ws.some((w) => w)) ws = ns.map(() => 1);
    const tw = ws.reduce((a, b) => a + b, 0);
    const mix = (ds) => { const o = {}; ds.forEach((d, i) => Object.keys(d || {}).forEach((k) => { o[k] = (o[k] || 0) + ws[i] * (d[k] || 0) / tw; })); return o; };
    const g = mix(ns.map((n) => n.gto)), x = mix(ns.map((n) => n.exp));
    const xf = ns.every((n) => n.exp_f) ? mix(ns.map((n) => n.exp_f)) : null;
    const shift = (gn, xn) => { const o = {}; new Set(Object.keys(g).concat(Object.keys(xn || {}))).forEach((k) => { o[k] = (g[k] || 0) + ((xn || {})[k] || 0) - ((gn || {})[k] || 0); }); return o; };
    const alt = [];
    ns.forEach((n) => { alt.push(shift(n.gto, n.exp)); (n.alt || []).forEach((a) => alt.push(shift(n.gto, a))); });
    const names = ns.map((n) => n.name || "");
    return Object.assign({}, ns[0], { gto: g, exp: x, exp_f: xf, alt, cats: [], name: names[0].replace(/ \(après bet [^)]*\)$/, ""),
      paths: ns.map((n, i) => ({ name: names[i], w: Math.round(1000 * ws[i] / tw) / 1000, gto: n.gto, exp: n.exp })) });
  }
  const pioAir = (n) => (n.cats || []).find((c) => c.cat === "air");
  // son écart est-il un de ceux imposés à Pio (n ≥ 30, écart ≥ 7 pts, |z| ≥ 3) ?
  function pioLock(P, x) {
    const key = keyOf(x.nd);
    return (P.locks || []).find((l) => {
      if (l.key !== key || (l.bk && x.bucket && l.bk !== PIO_BKG[x.bucket])) return false;
      const d = pioDelta({ gto: l.gto, exp: l.cible }, x.act, l.bk ? null : x.bucket);
      if (d) return Math.abs(d.d) >= 0.02;
      return x.act === "call" && ["f", "r"].some((k) => l.gto[k] !== undefined && Math.abs((l.cible[k] || 0) - l.gto[k]) >= 0.02);
    }) || null;
  }
  const pioPct = (v) => pct(v);
  const pioArrow = (a, b) => pioPct(a) + " → " + pioPct(b);
  // Une carte « son leak » : ce que Pio fait à ta décision liée, ou « estimation » si cet écart n'a pas été imposé à Pio
  function pioOppTag(P, x, hisIP) {
    if (!pioOn(P)) return null;
    const est = (why) => ({ chip: el("span", { class: "pio-chip est", title: why }, LL("estimation", "estimate")), line: null });
    const lock = pioLock(P, x);
    if (!lock) return est(LL("Cet écart n'a pas été imposé à Pio (garde-fous : n ≥ 30, écart ≥ 7 pts, |z| ≥ 3) : le conseil de cette carte est une estimation de l'app.", "Not locked in the solver: estimate."));
    const tg = heroTarget(x.nd, x.act, hisIP);
    const n = tg ? pioHeroNode(P, tg.hk, tg.t === "def" ? x.bucket : null) : null;
    const m = n ? pioDelta(n, tg.ha, tg.t === "bet" ? x.bucket : null) : null;
    if (!n || !m) return { chip: el("span", { class: "pio-chip", title: LL("Écart imposé à Pio ; ta décision liée n'est pas lue dans ce calcul.", "Locked in the solver.") }, "◆ " + LL("imposé à Pio", "locked")), line: null };
    const verb = tg.ha === "fold" ? "fold" : tg.ha === "raise" ? "raise" : "bet" + (tg.t === "bet" && PIO_BET[x.bucket] ? " " + PIO_ACT[PIO_BET[x.bucket]].slice(4) : "");
    const air = (tg.ha === "bet" || tg.ha === "raise") ? pioAir(n) : null;
    const am = air ? pioDelta(air, tg.ha, tg.t === "bet" ? x.bucket : null) : null;
    const robust = pioRobust(P, n, tg.ha, tg.t === "bet" ? x.bucket : null, m);
    const estab = m.st === "move" && Math.abs(m.d) >= 0.05 && !!P.sig && robust;      // établi : il bouge sous toutes les hypothèses, gain du matchup > précision, pas de « proportion » seule
    const chip = el("span", { class: "pio-chip " + (estab ? "on" : "flat"), title: LL("Calculé par Pio contre les écarts établis des regs (" + pioFlops(P) + ").", "Solver-computed.") },
      "◆ Pio : " + (m.st === "flat" ? LL("reste GTO", "stays GTO") : m.st === "compo" ? LL("dépend de ses mains", "depends on his hands") : !P.sig ? (pioMis(P) ? LL("autre pool", "other pool") : LL("gain non établi", "gain not established")) : Math.abs(m.d) < 0.05 ? LL("bouge peu", "barely moves")
        : !robust ? LL("hypothèse « en proportion » seule", "proportional hypothesis only") : verb + (m.d > 0 ? LL(" plus", " more") : LL(" moins", " less"))));
    if (estab) return { chip, est: true, order: cap(verb) + (m.d > 0 ? LL(" plus souvent", " more often") : LL(" moins souvent", " less often")) + " (" + n.name + ")",
      line: el("div", { class: "pio-line" }, el("div", null, el("span", { class: "pio-mark" }, "◆ " + LL("Établi", "Established")), LL(" · Pio · pourquoi :", " · solver · why:")), pioArgs(P, n, m, verb, { air: am, act: tg.ha, bucket: tg.t === "bet" ? x.bucket : null })) };
    const line = el("div", { class: "pio-line" }, el("span", { class: "pio-mark" }, "◆ " + LL("Calculé par Pio", "Solver")), " · " + n.name + " : " + verb + " " + pioTo(m) +
      (am && air.part >= 0.03 ? LL(" ; tes airs : ", "; your air: ") + pioTo(am) : "") + (m.st === "flat" ? LL(" — Pio ne change pas cette décision : pas d'exploit établi ici.", " — no change.")
        : m.st === "compo" ? LL(" — le sens dépend des mains avec lesquelles il dévie : pas d'exploit établi sur cette décision.", " — depends on his composition.")
        : !P.sig ? (pioMis(P) ? PIO_MIS() : PIO_WEAK())
        : !robust ? LL(" — calculé en supposant ses bets en plus pris « en proportion », donc avec des bluffs ; le pool ne bluffe pas autant que la GTO : pas d'exploit établi.", " — rests on the proportional hypothesis only.")
        : LL(" — Pio bouge de moins de 5 pts : trop peu pour établir un ordre.", " — moves under 5 pts.")));
    return { chip, line };
  }
  // Une carte « ton écart » : ton écart va-t-il dans le sens de la stratégie calculée ?
  // ton écart comparé à la stratégie calculée : same (même sens : bon exploit), opp (sens inverse : leak), gto (Pio ne dévie pas). Jumeau de piocat.judge_hero.
  function pioJudge(P, nd, act, bucket, gap, heroPct) {
    if (!pioOn(P)) return null;
    const n = pioHeroNode(P, keyOf(nd), nd.facing !== "none" ? bucket : null);
    const m = n ? pioDelta(n, act, n.bk ? null : bucket) : null;
    if (!n || !m) return null;
    let st = m.st === "flat" ? "gto" : m.st === "compo" ? "compo" : (m.d > 0) === (gap > 0) ? "same" : "opp";
    if ((st === "same" || st === "opp") && Math.abs(m.d) < 0.05) st = "small";       // 3 à 5 pts : trop peu pour établir un ordre
    // même sens, mais plus de 5 pts au-delà de l'exploit calculé : l'excès n'est pas établi
    if (st === "same" && heroPct !== undefined && heroPct !== null && ((m.d > 0 && heroPct > m.hi + 0.05) || (m.d < 0 && heroPct < m.lo - 0.05))) st = "over";
    if ((st === "same" || st === "opp" || st === "over") && !pioRobust(P, n, act, bucket, m)) st = "proportion";
    return { st: !P.sig && (st === "same" || st === "opp") ? "weak" : st, m, n };
  }
  // v0.4.39 (noah, 25/11) : le pool ne bluffe pas autant que la GTO. Un calcul où il bet ou raise plus que la GTO sous la seule
  // hypothèse « en proportion » (ses bets en plus pris dans tout le reste de sa range, donc des bluffs) ne prouve rien, sauf si
  // la phase « verrous du flop », sans ce défaut, donne déjà le même sens. Jumeau de piocat.judge_hero.
  function pioRobust(P, n, act, bucket, m) {
    if (P.compo_ok !== false) return true;
    if (!P.flop_ok || !n.exp_f) return false;
    const mf = pioDelta({ gto: n.gto, exp: n.exp_f }, act, n.bk ? null : bucket);
    return !!(mf && mf.st === "move" && (mf.d > 0) === (m.d > 0) && Math.abs(mf.d) >= 0.05);
  }
  const pioHead = (j) => (j.st === "same" ? LL("Bon exploit : confirmé par Pio (GTO " + pioTo(j.m) + ")", "Good exploit: solver-confirmed")
    : LL("Reviens vers la GTO : Pio va dans l'autre sens (GTO " + pioTo(j.m) + ")", "Back to GTO: the solver goes the other way"));
  function pioHeroTag(P, x) {
    if (!pioOn(P)) return null;
    const j = pioJudge(P, x.nd, x.act, x.bucket, x.gap, x.pct), n = j && j.n, m = j && j.m;
    if (!n || !m) return { chip: el("span", { class: "pio-chip est", title: LL("Ce nœud n'est pas lu dans le calcul Pio : verdict de l'app, à prendre comme une estimation.", "Not in the solver run: estimate.") }, LL("estimation", "estimate")), line: null };
    const prop = j.st === "proportion";
    const flat = j.st === "gto", weak = j.st === "weak", over = j.st === "over", small = j.st === "small", cmp = j.st === "compo" || weak || small || prop, same = j.st === "same" || over;
    const txt = flat ? LL("reste GTO", "stays GTO") : weak ? LL("gain non établi", "gain not established") : small ? LL("bouge peu", "barely moves") : prop ? LL("hypothèse « en proportion » seule", "proportional hypothesis only") : cmp ? LL("dépend de ses mains", "depends on his hands") : same ? (over ? LL("même sens, tu vas plus loin", "same way, you overshoot") : LL("même sens", "same way")) : LL("sens inverse", "opposite");
    const chip = el("span", { class: "pio-chip " + (flat || cmp || over ? "flat" : same ? "ok" : "ko"), title: LL("Stratégie calculée par Pio contre les écarts établis des regs (" + pioFlops(P) + ").", "Solver-computed.") }, "◆ Pio : " + txt);
    const line = el("div", { class: "pio-line" }, el("span", { class: "pio-mark" }, "◆ " + LL("Calculé par Pio", "Solver")), " · GTO " + pioTo(m).replace(" → ", LL(" → exploit ", " → exploit ")) + LL(" ; toi ", "; you ") + pct(x.pct) +
      (prop ? LL(" — calculé en supposant ses bets en plus pris « en proportion », donc avec des bluffs ; le pool ne bluffe pas autant que la GTO : pas d'ordre.", " — rests on the proportional hypothesis only: no order.") : small ? LL(" — Pio bouge de moins de 5 pts : trop peu pour établir un ordre.", " — moves under 5 pts.") : over ? LL(" — même sens, mais tu vas plus loin que l'exploit calculé : l'excès n'est pas établi.", " — same way, beyond the computed exploit.") : weak ? (pioMis(P) ? PIO_MIS() : PIO_WEAK()) : cmp ? LL(" — le sens dépend des mains avec lesquelles il dévie : pas d'exploit établi.", " — depends on his composition.") : ""));
    return { chip, line };
  }
  // v0.4.39 : nombre d'occurrences d'un écart des regs, lu dans la source du verrou (« …, n 56) ») ; sous 100 : « à confirmer »
  const pioN = (src) => { const mm = /\bn\s*([\d\s\u202f\u00a0]+)/.exec(String(src || "")); if (!mm) return null; const v = parseInt(mm[1].replace(/\D/g, ""), 10); return isNaN(v) ? null : v; };
  function pioArgs(P, n, m, verb, extra) {
    const multi = Object.keys(P.compos || {}).length > 1, g = P.gain, air = pioAir(n);
    const items = [];
    (P.locks || []).filter((l) => !/^amont figé/i.test(l.source || "")).forEach((l) => { const ks = PIO_ORD.filter((k) => l.gto[k] !== undefined && Math.abs((l.cible[k] || 0) - l.gto[k]) >= 0.02);
      const nOcc = pioN(l.source);
      items.push([LL("Ce que font les regs", "What the regs do"), LL("il · ", "he · ") + l.name + " : " + pioSrc(l.source) + (ks.length ? LL(" → imposé à Pio : ", " → locked: ") + ks.map((k) => PIO_ACT[k] + " " + pioArrow(l.gto[k], l.cible[k] || 0)).join(" ; ") : "")
        + (nOcc !== null && nOcc < 100 ? LL(" · à confirmer (" + nOcc + " occ., moins de 100)", " · to confirm (" + nOcc + " occurrences, under 100)") : "")]); });
    items.push([LL("Ta meilleure réponse calculée", "Your computed best response"), n.name + " : " + verb + " GTO " + pioTo(m).replace(" → ", LL(" → exploit ", " → exploit "))]);
    if (n.paths && n.paths.length > 1 && extra && extra.act) {
      items.push([LL("Chemins", "Paths"), LL(n.paths.length + " chemins mènent ici, pondérés par leur fréquence : ", n.paths.length + " paths lead here: ") +
        n.paths.map((p) => { const d = pioDelta({ gto: p.gto, exp: p.exp }, extra.act, extra.bucket || null); return p.name.replace(/^.*\(après /, "après ").replace(/\)$/, "") + " (" + pct(p.w) + ")" + (d ? " : " + pioTo(d) : ""); }).join(" ; ")]);
    }
    if (extra && extra.air && air && air.part >= 0.03) { const am = extra.air; items.push([LL("Avec tes airs", "With your air"), verb + " GTO " + pioTo(am).replace(" → ", LL(" → exploit ", " → exploit ")) + LL(" (" + pct(air.part) + " de ta range ici)", "")]); }
    items.push([LL("Gain", "Gain"), pioGainRange(P) + LL(" par spot arrivé au flop, contre la GTO · selon le flop : ", " per spot · by flop: ") + fbb(g.min) + LL(" à ", " to ") + fbb(g.max) + " bb · " + pioFlops(P) + LL(" · précision ± ", " · precision ± ") + nm(P.prec, 2) + " bb"]);
    items.push([LL("Solidité", "Robustness"), multi ? LL("même sens sous les " + Object.keys(P.compos).length + " hypothèses sur les mains avec lesquelles il dévie", "same direction under all composition hypotheses")
      : LL("une seule hypothèse calculée : il dévie avec les mêmes mains qu'à la GTO, en proportion", "one hypothesis computed: proportional")
      + (n.paths && n.paths.length > 1 && m.st === "move" ? LL(" ; même sens sur les " + n.paths.length + " chemins", "; same direction on all paths") : "")]);
    if (P.approx) items.push([LL("Limite", "Limit"), LL("calcul fait sur " + P.approx.replace(/^(P3B|SRP) · /, "") + ", appliqué à ce groupe de positions", "computed on " + P.approx)]);
    else if (P.sim && /\+/.test(P.mid || "")) items.push([LL("Limite", "Limit"), LL("calcul fait avec les ranges de la sim " + P.sim + ", appliqué à tout le groupe de positions", "computed with the " + P.sim + " sim ranges, applied to the whole group")]);
    if (extra && extra.you !== undefined && extra.you !== null) items.push([LL("Toi", "You"), pct(extra.you) + (extra.youTxt ? " : " + extra.youTxt : "")]);
    const argCls = (k) => (/regs/i.test(k) ? "a-opp" : /meilleure|best|airs|air\b/i.test(k) ? "a-pio" : /^gain/i.test(k) ? "a-gain" : /solidit|robust|limit/i.test(k) ? "a-meta" : "a-you");
    return el("ol", { class: "pio-args" }, items.map(([k, v]) => el("li", { class: argCls(k) }, el("strong", null, k + " : "), v)));
  }
  const pioGainTxt = (g) => fbb(g.mean) + " bb";
  const pioGainRange = (P) => (Object.keys(P.compos || {}).length > 1 && P.hi - P.lo >= 0.05 ? fbb(P.lo) + LL(" à ", " to ") + fbb(P.hi) + " bb" : pioGainTxt(P.gain));
  function pioBanner(P, applicable, isP3, go) {
    if (!applicable) return null;
    if (!pioOn(P)) return el("div", { class: "pio-ban est" }, el("span", { class: "pio-chip est" }, LL("estimation", "estimate")),
      el("span", null, isP3 ? LL("Ce matchup n'a pas de calcul Pio (aucun écart des regs n'y passe les garde-fous, ou la ligne n'a pas de sim) : les conseils et les bb sont des estimations de l'app.", "No solver run for this matchup: estimates only.")
        : LL("Pas encore de calcul Pio pour ce matchup SRP (calculs en cours) : les conseils et les bb sont des estimations de l'app.", "No solver run for this SRP matchup yet: estimates only.")));
    const depth = P.depth === "turn" ? LL("flop + turn", "flop + turn") : LL("flop", "flop");
    return el("div", { class: "pio-ban" + (P.sig ? "" : " weak") }, el("span", { class: "pio-mark" }, "◆ " + LL("Calculé par Pio", "Solver-computed")),
      el("span", null, P.sig ? el("strong", null, pioGainRange(P) + LL(" par spot", " per spot")) : el("strong", { title: pioMis(P) ? pioMisList(P) : "" }, pioMis(P) ? LL("calcul fait contre un autre pool : pas d'ordre sur ta base", "computed against another pool: no order on your base") : LL("pas d'exploit établi", "no established exploit")),
        P.sig ? LL(" contre les écarts établis des regs (" + depth + ", " + pioFlops(P) + ")", " vs the regs' established gaps")
          : LL(" : gain " + pioGainTxt(P.gain) + ", dans la précision du solver (± " + nm(P.prec, 2) + " bb). Joue GTO ici.", ": within solver precision."),
        P.approx ? LL(" · calcul fait sur " + P.approx.replace(/^(P3B|SRP) · /, ""), " · computed on " + P.approx) : "",
        P.sig && P.compo_ok === false ? LL(" · une seule hypothèse : ses bets en plus pris « en proportion », donc avec des bluffs ; le pool ne bluffe pas autant que la GTO, ce calcul ne donne un ordre que là où les seuls verrous du flop vont déjà dans le même sens",
          " · proportional hypothesis only: orders only where the flop-only locks agree") : ""),
      el("button", { class: "btn ghost sm", onclick: go }, LL("Voir la stratégie →", "See the strategy →")));
  }
  function pioFreqRow(label, part, n, keys, strong) {
    return el("tr", { class: strong ? "pio-all" : "" }, el("td", { class: "pio-cat" }, label), el("td", { class: "pio-part dim" }, part === null ? "" : pct(part)),
      keys.map((k) => { const m = pioSpread(n, [k]), big = Math.max(Math.abs(m.lo - m.gto), Math.abs(m.hi - m.gto)) >= 0.05;
        const cls = m.st === "move" && Math.abs(m.d) >= 0.05 ? (m.d > 0 ? " up" : " down") : m.st === "compo" && big ? " mix" : "";
        const to = m.n > 1 && m.hi - m.lo >= 0.05 ? Math.round(100 * m.lo) + "–" + pct(m.hi) : pct(m.exp);
        return el("td", { class: "pio-cell" + cls, title: m.st === "compo" && big ? LL("Le sens dépend des mains avec lesquelles il dévie", "Depends on his composition") : "" }, el("span", { class: "dim" }, pct(m.gto) + " → "), el("strong", null, to)); }));
  }
  function pioNodeCard(n) {
    const keys = pioKeys(n);
    const cats = (n.cats || []).filter((c) => c.part >= 0.03);
    const tbl = el("table", { class: "pio-t" }, el("thead", null, el("tr", null, el("th", null, LL("Type de main", "Hand type")), el("th", null, LL("part", "share")), keys.map((k) => el("th", null, PIO_ACT[k])))),
      el("tbody", null, pioFreqRow(LL("Toute ta range", "Whole range"), null, n, keys, true), cats.map((c) => pioFreqRow(c.cat, c.part, c, keys, false))));
    return el("div", { class: "pio-node" }, el("h3", null, n.name), el("div", { class: "pio-scroll" }, tbl));
  }
  function pioView(P) {
    const g = P.gain, box = el("div", { class: "stack pio-view" });
    const depth = P.depth === "turn" ? LL("flop et turn", "flop and turn") : LL("flop", "flop");
    const compos = Object.keys(P.compos || {});
    const figs = [
      LL("Gain : ", "Gain: ") + pioGainTxt(g) + LL(" par spot arrivé au flop, contre la GTO (écarts des regs imposés au " + depth + ")", " per spot reaching the flop"),
      LL("Selon le flop : de ", "By flop: ") + fbb(g.min) + LL(" à ", " to ") + fbb(g.max) + " bb (" + P.flops + LL(" flops calculés" + (P.partiel ? " sur " + P.flops_prevus : "") + ")", " flops" + (P.partiel ? " of " + P.flops_prevus : "") + ")"),
      P.depth === "turn" && P.gain_flop ? LL("Avec les écarts du flop seuls : ", "Flop gaps only: ") + pioGainTxt(P.gain_flop) : null,
      LL("Précision du solver : ± ", "Solver precision: ± ") + nm(P.prec, 2) + " bb",
      compos.length > 1 ? LL("Selon les mains avec lesquelles il bet en plus ou en moins (en proportion, faibles d'abord, fortes d'abord) : de ", "By composition: ") + fbb(P.lo) + LL(" à ", " to ") + fbb(P.hi) + LL(" bb. « Gain » et « Selon le flop » sont ceux de l'hypothèse en proportion.", " bb.")
        : LL("Hypothèse : il dévie avec les mêmes mains qu'à la GTO, en proportion. Les deux autres hypothèses (mains faibles d'abord, mains fortes d'abord) ne sont pas encore calculées.", "Assumption: proportional composition."),
    ].filter(Boolean);
    box.append(el("div", { class: "card flat pio-head" }, el("h2", null, el("span", { class: "pio-mark" }, "◆ "), P.sig ? LL("Exploit calculé par Pio : ", "Solver exploit: ") + pioGainRange(P) + LL(" par spot", " per spot") : (pioMis(P) ? LL("Calcul fait contre un autre pool : pas d'ordre sur ta base", "Computed against another pool: no order on your base") : LL("Pas d'exploit établi : joue GTO", "No established exploit: play GTO"))),
      pioMis(P) ? el("p", { class: "small", style: "margin:6px 0 0" }, LL("Ce calcul a été fait contre des regs qui dévient autrement que les tiens. Ce qui ne colle pas : ", "This was computed against regs who deviate differently. What does not match: ") + pioMisList(P) + LL(". La stratégie ci-dessous reste lisible, mais elle ne vaut pas pour ta base.", ".")) : null,
      el("ul", { class: "pio-figs" }, figs.map((f) => el("li", null, f))),
      P.partiel ? el("p", { class: "small warn" }, LL("Calcul partiel : " + P.flops + " flops sur " + P.flops_prevus + (P.partiel === "sans rainbow" ? ", les " + (P.flops_prevus - P.flops) + " flops rainbow manquent (mémoire du PC). Les chiffres valent pour les flops bicolores et monocolores." : "."),
        "Partial run: " + P.flops + " of " + P.flops_prevus + " flops.")) : null,
      P.approx ? el("p", { class: "dim small" }, LL("Calcul fait sur " + P.approx.replace(/^(P3B|SRP) · /, "") + " : à lire comme une approximation pour ce groupe.", "Computed on " + P.approx))
        : P.sim && /\+/.test(P.mid || "") ? el("p", { class: "dim small" }, LL("Calcul fait avec les ranges de la sim " + P.sim + ", appliqué à tout le groupe de positions.", "Computed with the " + P.sim + " sim ranges.")) : null));
    box.append(el("div", { class: "card flat" }, el("h3", null, LL("Ce que font les regs (imposé à Pio)", "What the regs do (locked)")),
      el("div", { class: "pio-locks" }, (P.locks || []).map((l) => { const ks = PIO_ORD.filter((k) => l.gto[k] !== undefined && Math.abs((l.cible[k] || 0) - l.gto[k]) >= 0.02);
        return el("div", { class: "pio-lock" }, el("strong", null, LL("Il · ", "He · ") + l.name), " : ", ks.length ? ks.map((k) => PIO_ACT[k] + " " + pioArrow(l.gto[k], l.cible[k] || 0)).join(" ; ") : LL("fréquences GTO", "GTO frequencies"),
          el("div", { class: "dim small" }, LL("mesuré : ", "measured: ") + pioSrc(l.source) + LL(" — cible rapprochée de la GTO selon l'échantillon", " — target shrunk toward GTO")
            + (pioN(l.source) !== null && pioN(l.source) < 100 ? LL(" · à confirmer (" + pioN(l.source) + " occ., moins de 100)", " · to confirm (under 100 occurrences)") : ""))); }))));
    const moved = (n) => pioKeys(n).some((k) => pioSpread(n, [k]).st !== "flat");
    [[1, "Flop"], [2, "Turn"]].forEach(([st, lbl]) => {
      const ns = (P.hero || []).filter((n) => n.st === st);
      if (!ns.length) return;
      const mv = ns.filter(moved), same = ns.filter((n) => !moved(n));
      box.append(el("div", { class: "card flat" }, el("h2", null, LL("Ta stratégie · ", "Your strategy · ") + lbl), el("p", { class: "dim small", style: "margin-bottom:8px" }, LL("GTO → exploit, en %. Vert / rouge : au moins 5 pts de plus / de moins, quelles que soient les mains avec lesquelles il dévie. Orange : le sens dépend de ces mains (fourchette entre les trois hypothèses), pas d'exploit établi.", "GTO → exploit, %. Green / red: robust change ≥ 5 pts. Amber: depends on his composition.")),
        mv.map(pioNodeCard), same.length ? el("p", { class: "muted small" }, LL("Reste GTO (moins de 3 pts de changement) : ", "Stays GTO: ") + same.map((n) => n.name).join(" ; ")) : null));
    });
    box.append(el("p", { class: "dim small" }, LL("À retenir : Pio recalcule ta meilleure stratégie contre ces écarts, le reste de son jeu restant GTO ; c'est une borne basse du gain. La river n'est pas nodelockée. Les fréquences sont des moyennes sur les " + P.flops + " flops calculés : elles donnent la direction par type de main, pas une stratégie flop par flop.",
      "The solver recomputes your best strategy against these gaps; a lower bound. River not locked. Averages over the " + P.flops + " computed flops.")));
    return box;
  }

  function oppDev(x, data) {
    const nd = x.nd, role = data.role, ip = !!data.ip, up = x.gap > 0, bk = x.bucket;
    const sz = bk ? " " + BLBL[bk] : "";
    const steps = storySteps(nd, role, ip);
    const heroAct = steps.filter((s) => s.who === "op" && s.st === nd.street).pop();
    const seg = ((nd.line || "").split("-").pop() || "");
    if (nd.facing === "none") {
      const his = heroBetName(nd.street, nd.line, role, ip);
      if ((x.act === "bet" || x.act === "raise") && bk && (x.ref === null || x.ref === undefined || x.ref < 0.02)) return { what: LL("Il ", "He ") + his + sz,
        todo: LL("Sizing que la GTO ne joue pas : lis ses showdowns", "A size GTO never uses: read his showdowns"),
        why: LL("sa range à ce sizing n'a pas de référence GTO ; ouvre « Ton adversaire » et revois ses mains montrées.", "no GTO reference for this size.") };
      if (x.act === "bet" || x.act === "raise") return { what: LL("Il ", "He ") + his + sz,
        todo: up ? LL("Lis ses showdowns avant de défendre plus large face à son " + his + sz, "Read his showdowns before defending wider") : LL("Fold plus face à son " + his + sz + " (à vérifier sur ses showdowns)", "Fold more (check his showdowns)"),
        why: up ? LL("il le joue plus souvent que la GTO, mais sa fréquence ne dit pas avec quelles mains : le pool ne bluffe pas autant que la GTO, ses bets en plus sont souvent des mains moyennes ou de la value.", "he bets more than GTO, often with medium hands or value.")
          : LL("il le joue moins souvent que la GTO : le pool retire d'abord ses bluffs, sa range y est sans doute plus forte.", "he bets less than GTO: probably fewer bluffs.") };
      const nb = heroNextBet(nd, role, ip);
      if (x.act === "check") return { what: ip ? LL("Il check back", "He checks back") : LL("Il check", "He checks"),
        todo: up ? cap(nb) + LL(" plus souvent quand il check", " more when he checks") : LL("Quand il check, " + nb + " plus souvent", "When he checks, bet more"),
        why: up ? LL("il check plus souvent que la GTO : sa range de check est plus large.", "he checks more than GTO.") : LL("il check rarement : sa range de check est cappée.", "he rarely checks: his checking range is capped.") };
    }
    const hb = heroAct ? heroAct.name : "bet";
    if (nd.facing === "raise" && /[BR]/.test(seg)) {                       // il a bet, tu l'as raise
      const his = heroBetName(nd.street, (nd.line || "").split("-").slice(0, -1).concat([""]).join("-"), role, ip) + sz;
      const vs = LL("face à ton raise (son " + his + ")", "vs your raise");
      if (x.act === "fold") return { what: LL("Il fold ", "He folds ") + vs, todo: up ? LL("Raise plus souvent en bluff face à son " + his, "Raise more as a bluff") : LL("Raise seulement en value face à son " + his, "Raise for value only"), why: up ? LL("il bet-fold trop souvent.", "he bet-folds too much.") : LL("il bet-fold rarement.", "he rarely bet-folds.") };
      if (x.act === "raise") return { what: LL("Il re-raise ", "He re-raises ") + vs, todo: up ? LL("Raise en value, moins de bluffs", "Raise for value") : LL("Son re-raise = nuts : fold", "His re-raise = nuts"), why: up ? LL("il re-raise plus que la GTO.", "he re-raises more than GTO.") : LL("il re-raise moins que la GTO.", "he re-raises less than GTO.") };
      return { what: LL("Il call ", "He calls ") + vs, todo: up ? LL("Raise en value plus large", "Raise wider for value") : LL("Raise moins en value fine", "Fewer thin value raises"), why: up ? LL("il call trop ton raise.", "he calls your raise too much.") : LL("il call peu ton raise.", "he rarely calls your raise.") };
    }
    const vs = LL("face à ton " + hb + sz, "vs your " + hb + sz);
    if (x.act === "fold") return { what: LL("Il fold ", "He folds ") + vs, todo: up ? LL("Bluffe plus avec ton " + hb + sz, "Bluff more") : LL("Value plus large, moins de bluffs avec ton " + hb + sz, "More value, fewer bluffs"), why: up ? LL("il fold plus que la GTO.", "he folds more than GTO.") : LL("il fold moins que la GTO.", "he folds less than GTO.") };
    if (x.act === "raise") { const r = /X/.test(seg) ? "check-raise" : "raise"; return { what: LL("Il " + r + " ", "He " + r + "s ") + vs, todo: up ? LL(cap(hb) + sz + " : moins de bluffs (bet-call plus large seulement si ses showdowns montrent des bluffs)", "Fewer bluffs") : LL("Son " + r + " = value : bet-fold plus souvent", "His raise = value: bet-fold more"), why: up ? LL("il " + r + " plus que la GTO.", "he raises more than GTO.") : LL("il " + r + " moins que la GTO.", "he raises less than GTO.") }; }
    return { what: LL("Il call ", "He calls ") + vs, todo: up ? LL("Value plus fine, moins de bluffs avec ton " + hb + sz, "Thinner value, fewer bluffs") : LL("Il call peu : regarde son fold et son raise", "He rarely calls"), why: up ? LL("il call plus que la GTO.", "he calls more than GTO.") : LL("il call moins que la GTO.", "he calls less than GTO.") };
  }
  // la liste par street : onglets Flop / Turn / River avec le nombre de cartes, puis les cartes
  function streetCards(items, mk, emptyTxt, groupOf) {
    const box = el("div", { class: "stack" });
    const tabs = el("div", { class: "street-tabs" }), list = el("div", { class: "sc-list" });
    const by = { 1: [], 2: [], 3: [] };
    items.forEach((x) => by[x.street] && by[x.street].push(x));
    let cur = [1, 2, 3].find((s) => by[s].length) || 1;
    const draw = () => {
      tabs.innerHTML = ""; list.innerHTML = "";
      STREETS.forEach(([s, lbl]) => {
        const xs = by[s];
        const badges = groupOf ? [["leak", "net", "⚑ "], ["ok", "ok", "✓ "], ["test", "test", "? "]].map(([g, c, ico]) => { const n = xs.filter((x) => groupOf(x) === g).length; return n ? el("span", { class: "gap-badge " + c }, ico + n) : null; })
          : [xs.length ? el("span", { class: "gap-badge neutral" }, String(xs.length)) : null];
        const b = el("button", { class: "street-tab" + (s === cur ? " on" : "") }, lbl, ...badges);
        b.onclick = () => { cur = s; draw(); };
        tabs.append(b);
      });
      if (!by[cur].length) list.append(el("p", { class: "muted small" }, emptyTxt));
      let last = null;
      by[cur].forEach((x) => {
        const gk = groupOf ? groupOf(x) : null;
        if (gk && gk !== last) list.append(el("div", { class: "xp-grp " + gk }, LVL_GRP()[gk] || gk));
        last = gk;
        list.append(mk(x));
      });
    };
    draw();
    box.append(tabs, list);
    return box;
  }
  // Le corps d'une carte « son leak ». Établi par Pio : l'ordre et ses arguments chiffrés, l'estimation de l'app repliée.
  // Sinon : le conseil de l'app est « à tester » (estimation), jamais un ordre.
  function oppBody(t, R, PT) {
    const nodes = readNodes(t, R);
    if (PT && PT.est) return [el("div", { class: "xp-do" }, el("strong", null, "→ " + PT.order)), PT.line,
      el("details", { class: "lines-more" }, el("summary", null, LL("L'estimation de l'app, pour comparer", "The app's estimate, to compare")), nodes)];
    const st = nodes[0] && nodes[0].querySelector && nodes[0].querySelector("strong");
    if (st && /^→ /.test(st.textContent)) { st.textContent = "→ " + LL("À tester : ", "To try: ") + lowF(st.textContent.slice(2)); nodes[0].classList.add("test"); }
    return (PT && PT.line ? [PT.line] : []).concat(nodes);
  }
  function oppCards(items, data, ctx, main) {
    const who = data.player ? pShort(data.player, data.playerLabel) : LL("les regs", "the regs");
    if (!items.length) return el("p", { class: "muted small" }, LL("Aucune déviation nette ou tendance " + (data.player ? pDe(data.player, data.playerLabel) : "des regs") + " pour l'instant (≥ 15 occasions, ≥ 3 pts).", "No clear deviation yet."));
    // ses leaks d'abord (même liste que les cadres bleus de sa vue) ; le reste replié : petits écarts, compléments, sizings sans GTO
    const big = main || items.filter((x) => x.bb100 >= 0.05), small = items.filter((x) => big.indexOf(x) < 0);
    const whoL = data.player ? (pPlural(data.player) ? LL("eux", "them") : LL("lui", "him")) : "regs";
    const mk = (x) => {
      const t = oppDev(x, data);
      // lu sur toute la line (méthode, étape 4) : la conclusion tient compte de ce qu'il fait ensuite, le reste en petit
      let R = null;
      if (ctx) { try { R = readText(oppRead(ctx, x), x, data.role, !!data.ip); } catch (e) { console.error(e); R = null; } }
      const path = cap(storyShort(x.nd, data.role, !!data.ip, LL("il", "he"), LL("tu", "you")));
      let PT = null;
      if (ctx && ctx.pio) { try { PT = pioOppTag(ctx.pio, x, !!data.ip); } catch (e) { console.error(e); PT = null; } }
      return statCard({ tone: "opp", bb100: x.bb100, tip: LL("ordre de grandeur : part de tes mains × fréquence du nœud × écart × pot", "order of magnitude"),
        title: t.what, tags: [].concat(oppTags(x) || [], PT ? [PT.chip] : []), path: path || LL("Il parle en premier", "He acts first"), who: whoL, pct: x.pct, ref: x.ref, extraFreq: oppExtraFreq(x), body: oppBody(t, R, PT),
        actions: ctx ? [el("button", { class: "btn ghost sm", title: LL("ta décision liée : ta réponse à son bet, ou ton bet juste avant ; verdict et ajout à Mes exploits", "your related decision"), onclick: () => openHeroFor(ctx, x) }, LL("Ta décision →", "Your decision →"))] : null });
    };
    const box = el("div", { class: "stack" },
      el("p", { class: "dim small", style: "margin:0" }, (data.player ? LL("Ce que " + who + " " + (pPlural(data.player) ? "font" : "fait") + " autrement que la GTO (◆) en face de toi.", "What " + who + " does differently from GTO.")
        : LL("Ce que les regs d'en face font autrement que la GTO (◆).", "What the regs do differently from GTO.")) +
        LL(" Le bb/100 classe les écarts : un ordre de grandeur, pas un gain garanti.", " The bb/100 ranks the gaps: an order of magnitude.")),
      streetCards(big.map((x) => Object.assign(x, { street: x.nd.street })), mk, LL("Rien de notable à cette street.", "Nothing notable on this street.")));
    if (small.length) box.append(el("details", { class: "lines-more" }, el("summary", null, LL("Autres écarts : petits (< 0,05 bb/100), son check ou son call (compléments du bet et du fold), sizings que la GTO ne joue pas", "Other gaps") + " (" + small.length + ")"), el("div", { class: "sc-list" }, small.map(mk))));
    return box;
  }
  // tes écarts jugés (même verdict que le pop-up) : leaks puis bons écarts ; un clic ouvre le verdict
  function heroCards(gs, ctx) {
    const mh = ctx.mh;
    const mk = (x) => {
      const c = x.nd.cols.find((cc) => cc.action === x.act);
      const ok = x.cls === "ok";
      const path = cap(storyShort(x.nd, mh.role, !!mh.ip, LL("tu", "you"), LL("il", "he")));
      const head = (x.head || "").replace(/\.$/, "");
      const k = head.indexOf(" : ");
      let PT = null;
      if (ctx.pio) { try { PT = pioHeroTag(ctx.pio, x); } catch (e) { console.error(e); PT = null; } }
      const tone = toneOf(x), ico = tone === "ok" ? "✓ " : "→ ";
      return statCard({ tone, bb100: x.bb100, onclick: () => openResponse(ctx, x.nd, c, x.bucket || null), tip: LL("Ouvrir le verdict, ses arguments et le calcul", "Open the verdict"), body: PT && PT.line ? [PT.line] : null,
        title: statTitle(x.nd, mh, x.act, x.bucket || null), tags: [].concat(x.n < 100 ? [el("span", { class: "xp-tag warn" }, LL("à confirmer : ", "to confirm: ") + fmtInt(x.n) + " occ.")] : [], PT ? [PT.chip] : []),
        path: path || LL("Tu parles en premier", "You act first"), who: isMe() ? meShort() : LL("toi", "you"), pct: x.pct, ref: x.ref,
        dirNode: head ? el("span", { class: "sc-todo " + tone }, ico + (k > 0 ? head.slice(0, k) : head)) : null, reason: k > 0 ? head.slice(k + 3) : null });
    };
    const ORD = { leak: 0, ok: 1, test: 2 };
    const grp = (x) => toneOf(x);
    const all = gs.filter((x) => toneOf(x) !== "watch").sort((a, b) => (grp(a) === grp(b) ? b.bb100 - a.bb100 : ORD[grp(a)] - ORD[grp(b)])).map((x) => Object.assign(x, { street: x.nd.street }));
    return el("div", { class: "stack" }, el("p", { class: "dim small", style: "margin:0" },
      LL("Rouge / vert = établi (par Pio ou par le coût de ton écart contre la GTO) : leak ou bon écart, c'est un ordre. Orange = à tester : une raison mesurée chez lui, estimation de l'app. Un écart sans preuve de coût n'a pas d'étiquette et n'est pas listé. ◆ = la GTO. Clique une carte : le verdict, ses arguments chiffrés et le calcul.",
        "Red / green = established (solver or cost vs GTO), amber = to try (estimate). Gaps with no measured cost are not listed. Click a card for the verdict.")),
      streetCards(all, mk, LL("Aucun écart notable à cette street.", "No notable gap on this street."), grp));
  }

  function devTable(items, side, data, ctx) {
    if (!items.length) return el("p", { class: "muted small" }, LL("Aucune déviation nette ou tendance pour l'instant (≥ 15 occasions, |z| ≥ 2, ≥ 3 pts).", "No clear deviation or trend yet."));
    const isOpp = side === "opp";
    const refLbl = data.gto.available ? "GTO" : "regs";
    const head = ["Spot", "Action", "Sizing", { l: (isOpp ? "Regs" : LL("Toi", "You")) + " vs " + refLbl, cls: "num" }, { l: "n · z", cls: "num" }, { l: LL("En jeu", "At stake"), cls: "num" }, "Verdict"].concat(isOpp && ctx ? [""] : []);
    const rows = items.map((x) => el("tr", null, el("td", null, el("div", { class: "nowrap" }, x.street + " · " + x.name), isOpp ? el("div", { class: "small read" }, oppReading(x)) : null), el("td", null, x.letter), el("td", { class: "dim nowrap" }, x.sizing),
      el("td", { class: "num nowrap" }, el("span", { class: vCls(x.verdict) }, pct(x.pct)), el("span", { class: "dim" }, " vs " + pct(x.ref) + " "), el("span", null, "(" + (x.gap > 0 ? "+" : "") + Math.round(100 * x.gap) + ")")),
      el("td", { class: "num dim nowrap" }, fmtInt(x.n) + " · " + (x.z === null ? "—" : x.z.toFixed(1))),
      el("td", { class: "num nowrap" }, (x.bb100 >= 0.05 ? x.bb100.toFixed(2) : "< 0,05") + " bb/100"),
      el("td", null, badge(x.verdict)), isOpp && ctx ? el("td", null, el("button", { class: "btn ghost small", onclick: () => openHeroFor(ctx, x) }, LL("Ta décision →", "Your decision →"))) : null));
    const expl = isMe() ? (isOpp ? LL("Ses adversaires = les regs (≥ 1 000 mains) assis en face " + deMe() + ", comparés au bot GTO dans le même siège. « En jeu » ≈ part de ses mains dans ce matchup × fréquence du nœud × écart × pot moyen.", "His opponents = regs opposite " + meName() + " vs the GTO bot.")
      : LL("Les fréquences " + deMe() + " dans ce matchup comparées au bot GTO dans son siège (aux autres regs quand il n'y a pas de ligne GTO). « En jeu » ≈ fréquence du nœud pour lui × écart × pot moyen.", meName() + "'s frequencies vs the GTO bot in his seat."))
      : isOpp ? LL("Ton adversaire = les regs (≥ 1 000 mains) dans le siège d'en face, comparés au bot GTO dans le même siège. « En jeu » ≈ part de tes mains dans ce matchup × fréquence du nœud × écart × pot moyen : un ordre de grandeur pour classer, pas un gain garanti. Avant d'appliquer : vérifie le sizing et la composition (showdowns).", "Your opponent = regs (≥ 1,000 hands) in the opposite seat vs the GTO bot in the same seat. « At stake » is an order of magnitude for ranking.")
      : LL("Tes fréquences dans ce matchup comparées au bot GTO dans ton siège (aux regs quand il n'y a pas de ligne GTO). « En jeu » ≈ fréquence du nœud pour toi × écart × pot moyen.", "Your frequencies in this matchup vs the GTO bot in your seat (vs regs when there is no GTO line).");
    return el("div", { class: "stack" }, el("p", { class: "dim small", style: "margin:0" }, expl), el("div", { class: "tscroll" }, el("table", { class: "t devt" }, el("thead", null, el("tr", null, head.map((h) => el("th", { class: typeof h === "object" ? h.cls : "" }, typeof h === "object" ? h.l : h)))), el("tbody", null, rows))));
  }

  // ---------------------------------------------------------------- Clic sur une de tes stats : la réponse de l'adversaire
  // Ton action à un nœud → ce que les regs d'en face font juste après (sa réponse) et juste avant (ce qui t'a amené là),
  // face à toi, face aux autres, et le bot GTO dans le même siège. Puis un verdict : ta déviation est-elle la bonne ?
  const sigDir = (v) => (v && (v.verdict === "net" || v.verdict === "tendance") && v.gap !== null ? (v.gap > 0 ? 1 : -1) : 0);
  const keyOf = (n) => n.street + "|" + n.line + "|" + n.facing;
  // sa réponse effective (méthode, point 9 b) : face à toi s'il ne joue pas pareil contre toi et contre les autres
  // (|z| ≥ 2, ≥ 3 pts), sinon tous ses spots. Calculée par le serveur (cellule « e ») ; sans elle, la cellule telle quelle.
  const ef = (c) => (c && c.e) || c;
  const ACT_FR = { bet: "bet", check: "check", call: "call", fold: "fold", raise: "raise" };

  function splitCell(cnt, act, bucket, own) {
    if (!cnt) return null;
    if (bucket && own) {   // décision bet / check : part des décisions du nœud jouées à ce sizing
      if (act !== "bet" && act !== "raise") return null;
      const b = (cnt.buckets || {})[bucket];
      return cnt.n ? { pct: ((b && b.acts[act]) || 0) / cnt.n, n: cnt.n } : null;
    }
    if (bucket) { const b = (cnt.buckets || {})[bucket]; return b && b.n ? { pct: (b.acts[act] || 0) / b.n, n: b.n } : null; }
    return cnt.n ? { pct: (cnt.acts[act] || 0) / cnt.n, n: cnt.n } : null;
  }

  // analyse d'une de tes stats : ta déviation, la sienne juste avant / après, les lines pour exploiter, et un verdict
  function analyzeStat(ctx, nd, col, bucket) {
    const { mh, mo } = ctx;
    const key = keyOf(nd);
    const lk = (mh.links || {})[key] || { next: {}, prev: null };
    const findOpp = (k) => (k ? (mo.nodes || []).find((n) => keyOf(n) === k) : null);
    const nxt = findOpp(lk.next[col.action]);
    const pp = lk.prev ? lk.prev.split("|") : null;
    const prv = pp ? findOpp(pp.slice(0, 3).join("|")) : null;
    const prvAct = pp ? pp[3] : null;
    const row = bucket ? nd.rows.find((r) => r.bucket === bucket) : null;
    const heroCell = row ? (row.cells[col.action] || {}) : { a: col.a, g: col.g, va: col.va };
    const kind = col.action === "check" ? "check" : (col.action === "call" || col.action === "fold") ? "def" : "aggr";
    let hd = sigDir(heroCell.va);
    let od = 0, odRaw = 0, reason = null, extra = "";
    if (kind === "def") {
      const fcol = nd.cols.find((c) => c.action === "fold");
      const fcell = row && fcol ? row.cells.fold : fcol;
      hd = sigDir(fcell && fcell.va);                 // on lit ton fold
      if (prv && prvAct) {
        const pc = prv.cols.find((c) => c.action === prvAct);
        const pr = row && pc ? (prv.rows.find((r) => r.bucket === row.bucket) || { cells: {} }).cells[prvAct] : null;
        // m1 : sa range de bet se lit sur sa fréquence totale. Il bet plus : il ajoute des mains de sa range de check,
        // plus faibles. Il bet moins, ou il déplace ses bets d'un sizing à l'autre : rien de mesurable sur sa force.
        const src = ef(MECH.m1 ? pc : (pr || pc));
        od = evOk(src) ? sigDir(src.va) : 0;
        if (MECH.m1 && od < 0) od = 0;
        odRaw = evOk(src) ? sigDir(src.va) : 0;           // son écart de fréquence, pour le dire sans en tirer de sens
        if (!MECH.freq) od = 0;
        if (pc && src) reason = { node: keyOf(prv), action: prvAct, bucket: pr && !MECH.m1 ? row.bucket : null, regs: src.a.pct, gto: src.g ? src.g.pct : null, letter: pc.letter.split("-").pop(), src: src.src, h: src.h, o: src.o };
      }
    } else if (nxt) {
      const want = kind === "check" ? "bet" : "fold";
      const oc = nxt.cols.find((c) => c.action === want);
      const orow = row && nxt.facing !== "none" ? (nxt.rows.find((r) => r.bucket === row.bucket) || { cells: {} }).cells[want] : null;
      const src = ef(orow || oc);
      od = evOk(src) ? sigDir(src.va) : 0;
      if (oc) reason = { node: keyOf(nxt), action: want, bucket: orow ? row.bucket : null, regs: src.a.pct, gto: src.g ? src.g.pct : null, letter: oc.letter.split("-").pop(), src: src.src, h: src.h, o: src.o };
      if (kind === "aggr") {
        const rc = ef(nxt.cols.find((c) => c.action === "raise"));
        const rd = sigDir(rc && rc.va);
        if (rd > 0) extra = LL("Attention : il raise plus que la GTO, ton bet-fold doit être plus serré.", "Careful: he raises more than GTO.");
        if (rd < 0) extra = LL("Il raise moins que la GTO : ses raises sont value, bet-fold plus.", "He raises less than GTO: his raises are value.");
      }
    }
    let X = null, dT = null, fv = null;
    // nœud bet / check : un seul plan pour le nœud (bet, chaque sizing, check), les lines liées entre elles
    if (mh.gto.available && nd.facing === "none" && (col.action === "bet" || col.action === "check")) {
      const P = nodePlan(ctx, nd);
      if (P) {
        try { X = exploitLines(ctx, nd, col, row, kind); } catch (e) { console.error(e); X = null; }
        // v0.4.40 : l'ampleur au coût de ton écart (jumeau de spots.judge) : le plan donne le sens, la courbe des regrets
        // dit si tes airs en plus vont déjà assez loin (tiens) ou trop loin (reviens un peu)
        const mg = MECH.cost ? magnitude(P, nd) : null;
        let recN = P.rec, clsN = P.cls;
        // v0.4.41 : « tu y es, tiens » reste un bon écart à tester (le sens du plan est gardé) : jumeau de spots.judge
        const hold = !!mg && mg.rec === 0 && P.rec !== 0 && P.dtot === P.rec;
        if (hold) clsN = "ok";
        else if (mg && mg.rec !== P.rec) {
          recN = mg.rec;
          clsN = recN === 0 && P.dtot === P.rec ? "ok" : (recN && P.dtot === -recN ? "bad" : clsN);
        }
        let cls = clsN, rec = recN;
        if (col.action === "check") rec = -recN;
        else if (row) {
          const x = P.st[row.bucket];
          let rb = x ? x.rec : 0;
          if (mg && !hold && x && rb === P.rec && P.rec > 0 && row.bucket === P.best) rb = mg.rec;      // le sizing du plan
          cls = x ? (rb === x.rec ? x.s : clsN) : "eq"; rec = rb;
        }
        const fv2 = planVerdict(ctx, nd, P, { act: col.action, bucket: row ? row.bucket : null }, undefined);
        fv2.rec = rec; fv2.cls = cls;
        if (mg) fv2.mag = mg;
        return { nxt, prv, prvAct, row, heroCell, kind, hd, od, reason, extra, X, dT: null, fv: fv2, rec, cls, plan: P, mag: mg, sizingOnly: !row && col.action === "bet" && P.sizingOnly };
      }
    }
    if (mh.gto.available) {
      try { X = exploitLines(ctx, nd, col, row, kind); } catch (e) { console.error(e); X = null; }
      dT = kind === "def" && X ? defTarget(X, nd, row, od, reason) : null;
      const fcol0 = nd.cols.find((cc) => cc.action === "fold"), fc0 = row && fcol0 ? row.cells.fold : fcol0;
      const info = { facing: nd.facing, bucket: row ? row.bucket : null, st: nd.street, act: col.action,
        h: heroCell.a ? heroCell.a.pct : null, hg: heroCell.g ? heroCell.g.pct : null,
        hF: fc0 && fc0.a ? fc0.a.pct : null, gF: fc0 && fc0.g ? fc0.g.pct : null,
        heroBet: nd.facing === "none" ? heroBetName(nd.street, nd.line, mh.role, mh.ip) : null, odRaw,
        heroPrev: nd.facing === "raise" ? heroBetName(nd.street, (nd.line || "").slice(0, -1), mh.role, mh.ip) : null, ip: !!mh.ip, oppRole: mo.role, oppIP: !!mo.ip,
        oppBet: kind === "def" || (kind === "aggr" && nd.facing === "bet") ? (nd.facing === "raise" ? (mh.ip ? "check-raise" : "raise") : prv && prvAct ? oppActLabel(prv, prvAct, mo.role, mo.ip) : "bet") : (kind === "check" && nxt ? oppActLabel(nxt, "bet", mo.role, mo.ip) : "bet") };
      fv = finalVerdict(kind, hd, od, X, dT, reason, extra, nd.facing, info);
    }
    return { nxt, prv, prvAct, row, heroCell, kind, hd, od, reason, extra, X, dT, fv, rec: fv ? fv.rec : 0, cls: fv ? fv.cls : null };
  }

  // le conseil de l'app et sa preuve, au maillon faible (jumeau de spots.judge_levels) : conseil avec les preuves ≥ 100 occ.
  // (verif) ; sûr s'il tient avec les seules preuves ≥ 300 occ. nettes ; sinon, avec les petites preuves : à tester (thin)
  function analyzeLv(ctx, nd, col, bucket) {
    const v = withEV(EV_VERIF, () => analyzeStat(ctx, nd, col, bucket)).r;
    if (v.rec) {
      const s = withEV(EV_SUR, () => analyzeStat(ctx, nd, col, bucket));
      v.proof = s.r.rec === v.rec && s.hits ? "sur" : "verif";
      return v;
    }
    const t = withEV(EV_THIN, () => analyzeStat(ctx, nd, col, bucket)).r;
    if (t.rec) { t.proof = "thin"; return t; }
    v.proof = null;
    return v;
  }
  // v0.4.41 : un seul mot, « À tester » ; la solidité de l'estimation tient en une ligne (occurrences)
  const PROOF = () => ({ sur: { head: LL("À tester : ", "To try: "), chip: LL("estimation de l'app, ≥ 300 occ. nettes", "app estimate, ≥ 300 clear occ."),
      box: LL("À tester · estimation de l'app sur au moins 300 occurrences nettes", "To try · app estimate, ≥ 300 clear occ.") },
    verif: { head: LL("À tester : ", "To try: "), chip: LL("estimation de l'app, ≥ 100 occ.", "app estimate, ≥ 100 occ."), box: LL("À tester · estimation de l'app sur au moins 100 occurrences", "To try · app estimate, ≥ 100 occ.") },
    thin: { head: LL("À tester : ", "To try: "), chip: LL("moins de 100 occ.", "under 100 occ."), box: LL("À tester · moins de 100 occurrences : à confirmer", "To try · under 100 occ.") } });
  const proofOf = (p) => PROOF()[p || "verif"] || PROOF().verif;

  // ta range par type de main à un nœud (toi et la GTO), gardée en mémoire le temps de la session
  const rangeCompCache = {};
  function loadRangeComp(ctx, nd) {
    const k = [state.site, state.variant, ctx.mh.id, keyOf(nd), (state.overview || {}).total_hands || 0].join("|");
    if (!rangeCompCache[k]) rangeCompCache[k] = api("/api/range_comp", { site: state.site, variant: state.variant, id: ctx.mh.id, node: keyOf(nd) }).then((r) => (r && !r.error ? r : null)).catch(() => null);
    return rangeCompCache[k];
  }
  // Applique le niveau de preuve à la boîte de verdict de l'app : sans preuve Pio, son titre n'est jamais un ordre.
  //  · plan d'un nœud (bet / check) : le titre parle du nœud → « À tester : … », ou « Écart vs GTO sans coût mesuré » ;
  //  · autre stat : watch → titre neutre ; test → « À tester : … » (un bon écart reste vert, marqué estimation).
  function levelize(box, L, proof) {
    if (!box || !L || box.dataset.lvl) return box;
    const PF = proofOf(proof);
    box.dataset.lvl = L;
    const t = box.querySelector(".rv-title"), tn = t && t.firstChild && t.firstChild.nodeType === 3 ? t.firstChild : null;
    if (!tn) return box;
    const txt = tn.nodeValue.replace(/^[✓✗→=]\s*/, "");
    const setCls = (c) => { ["ok", "bad", "lead", "eq", "watch"].forEach((k) => box.classList.remove(k)); box.classList.add(c); };
    const chip = (label) => t.append(el("span", { class: "rv-chip eq" }, label));
    const isPlan = !!box.plan;
    const nodeL = isPlan ? (/^(Reviens vers la GTO|Écart vs GTO)/.test(txt) ? "watch" : /^Rien à changer/.test(txt) ? null : "test") : L;
    if (L === "pio") return box;
    if (nodeL === "watch") {
      setCls("watch");
      tn.nodeValue = LL("Écart vs GTO sans preuve de coût : pas d'ordre.", "Gap vs GTO with no proven cost: no order.");
      t.querySelectorAll(".rv-chip").forEach((c) => c.remove());
    } else if (nodeL === "test") {
      const good = box.classList.contains("ok") && !isPlan;
      if (!good) setCls("lead");
      tn.nodeValue = (good ? "✓ " + LL("À tester : bon écart estimé, ", "To try: estimated good gap, ") : "→ " + PF.head) + lowF(txt);
      chip(PF.chip);
    }
    if (L === "watch") box.headTxt = WATCH_HEAD();
    else if (L === "test") box.headTxt = (box.cls === "ok" ? LL("À tester : bon écart estimé, ", "To try: estimated good gap, ") : PF.head) + lowF(box.headTxt || "");
    return box;
  }
  function openResponse(ctx, nd, col, bucket) {
    const { mh, mo } = ctx;
    const an = analyzeLv(ctx, nd, col, bucket);
    const { nxt, prv, prvAct, row, heroCell, kind, hd, od, reason, X, dT } = an;
    const refLbl = heroCell.va && heroCell.va.ref === "regs" ? "regs" : "GTO";
    const street = ["", "Flop", "Turn", "River"][nd.street];
    const name = nodeName(nd, mh);
    const letter = col.letter.split("-").pop();
    const sizing = row ? " · " + row.label : "";
    const box = el("div", { class: "stack resp" });
    box.append(el("div", { class: "resp-title" }, el("h2", null, spotTitle(mh.label)), el("div", { class: "resp-stat" }, statTitle(nd, mh, col.action, row ? row.bucket : null))));
    if (isMe()) box.append(el("p", { class: "small subject-line" }, el("strong", null, LL("Analyse " + deMe(), "Analysing " + meShort())),
      LL(" : le verdict est écrit à " + (mePlural() ? "leur" : "sa") + " place, « tu » = " + meShort() + ", « il » = le joueur en face.", ": the verdict is written for them.")));
    box.append(el("p", { class: "small" }, isMe() ? capF(meShort()) + " : " : LL("Toi : ", "You: "), el("strong", null, pct(heroCell.a && heroCell.a.pct)),
      " vs " + refLbl + " " + pct(heroCell.g ? heroCell.g.pct : (heroCell.b && heroCell.b.pct)) +
      (heroCell.va && heroCell.va.gap !== null && heroCell.va.gap !== undefined ? " (" + (heroCell.va.gap > 0 ? "+" : "") + Math.round(100 * heroCell.va.gap) + " pts)" : "") +
      " · " + fmtInt(heroCell.a ? heroCell.a.n : 0) + " occ. · ", badge(heroCell.va ? heroCell.va.verdict : "aucun")));

    // calculé par Pio : la stratégie recalculée à ce nœud prime sur l'estimation qui suit
    const pj = ctx.pio && heroCell.va && heroCell.va.gap !== null && heroCell.va.gap !== undefined && refLbl === "GTO" ? pioJudge(ctx.pio, nd, col.action, row ? row.bucket : null, heroCell.va.gap, heroCell.a && heroCell.a.pct) : null;
    const pjTxt = pj && pj.st === "over" ? LL(". Pio va dans ton sens (" + pj.n.name + " : GTO " + pioTo(pj.m) + ") mais tu vas plus loin (" + pct(heroCell.a.pct) + ") : l'excès n'est pas établi", ". The solver goes your way but you go further")
      : pj && pj.st === "compo" ? LL(". Pio : le sens dépend des mains avec lesquelles il dévie (GTO " + pioTo(pj.m) + ")", "") : pj && pj.st === "gto" ? LL(". Pio, contre les écarts établis des regs, ne change pas cette décision (GTO " + pioTo(pj.m) + ")", "")
      : pj && pj.st === "small" ? LL(". Pio bouge de moins de 5 pts ici (GTO " + pioTo(pj.m) + ") : trop peu pour établir un ordre", "")
      : pj && pj.st === "weak" ? LL(". Pio : gain du matchup dans la précision du solver", "")
      : pj && pj.st === "proportion" ? LL(". Pio (GTO " + pioTo(pj.m) + ") suppose ses bets en plus pris « en proportion », donc avec des bluffs ; le pool ne bluffe pas autant que la GTO : pas d'ordre", "") : "";
    // le niveau de preuve de cette stat : il décide de ce que le pop-up a le droit de dire
    const hasGap = !!(heroCell.va && sigDir(heroCell.va));
    let L = refLbl !== "GTO" ? null : pj && (pj.st === "same" || pj.st === "opp") ? "pio" : an.rec ? "test" : (hasGap ? "watch" : null);
    // v0.4.40 : le coût de ton écart contre la GTO (tes mains, table livrée) ; sans raison mesurée chez lui, un coût solide
    // fait de l'écart un leak chiffré (jumeau de spots.gaps)
    const gapV = heroCell.va && heroCell.va.gap !== null && heroCell.va.gap !== undefined ? heroCell.va.gap : null;
    const nOcc = nd.facing === "none" || !row ? nd.n_a : ((row.cells[col.action] || {}).n_a || (heroCell.a ? heroCell.a.n : 0));
    const ci = gapV !== null && nd.cost && refLbl === "GTO" ? costItem(nd.cost, nd, col.action, row ? row.bucket : null, gapV, nOcc, (mh.counts || {}).hero_total) : null;
    const cl = L === "watch" ? costLevel(ci, nOcc, heroCell.va && heroCell.va.verdict) : null;
    if (cl) L = cl === "thin" ? "costthin" : "cout";
    const costTxt = (c) => LL(bb2(c.bb100) + " bb/100 au plancher (tes mains en plus les moins chères d'abord), " + bb2(c.bb100_rand) + " si elles sont prises au hasard ; " +
      (100 * c.pot_frac).toFixed(1).replace(".", ",") + " % du pot par spot" + (c.approx ? " (ligne GTO approchée)" : "") + (c.non_mesure >= 0.05 ? " ; " + Math.round(100 * c.non_mesure) + " % de tes décisions vont dans une action que la GTO ne joue jamais ici : non comptées" : ""),
      bb2(c.bb100) + " bb/100 at the floor, " + bb2(c.bb100_rand) + " at random; " + (100 * c.pot_frac).toFixed(1) + " % of the pot per spot");
    if (L === "cout" || L === "costthin") {
      const dirW = gapV > 0 ? LL("moins souvent", "less often") : LL("plus souvent", "more often");
      box.append(el("div", { class: "lvl-box " + (L === "cout" ? "pio bad" : "test") },
        el("div", { class: "lvl-h" }, L === "cout"
          ? [el("span", { class: "pio-mark" }, "◆ " + LL("Établi", "Established")), LL(" · coût vs GTO · leak : ", " · cost vs GTO · leak: ") + statTitle(nd, mh, col.action, row ? row.bucket : null).toLowerCase() + " " + dirW + LL(", vers la GTO.", ", toward GTO.")]
          : LL("À tester · le coût vs GTO est mesuré, mais ton sample a moins de " + COST.nVerif + " occurrences.", "To try · cost measured, sample under " + COST.nVerif + " occ.")),
        el("div", { class: "lvl-sub" }, LL("Pourquoi, chiffres à l'appui :", "Why, with figures:")),
        el("ul", { class: "small" },
          el("li", null, LL("Ton écart : ", "Your gap: ") + pct(heroCell.a && heroCell.a.pct) + " vs GTO " + pct(heroCell.g && heroCell.g.pct) + " (" + (gapV > 0 ? "+" : "") + Math.round(100 * gapV) + " pts), " + fmtInt(nOcc) + " occ."),
          el("li", null, LL("Son coût contre la GTO : ", "Its cost vs GTO: ") + costTxt(ci)),
          el("li", null, LL("Ce qu'il te rapporte : rien de mesuré chez lui ne le justifie" + (pjTxt || "") + ".", "What it earns: nothing measured in his play justifies it.")),
          el("li", { class: "dim" }, LL("Le coût suppose qu'il joue la GTO ensuite. Regrets GTO lus sur les sims Pio, par segment de main, contre tes mains réelles à ce nœud.", "Assumes he plays GTO afterwards.")))));
    } else if (ci && (ci.bb100 >= 0.01 || ci.bb100_rand >= 0.02) && L) box.append(el("p", { class: "small cost-line" }, el("strong", null, LL("Coût de ton écart contre la GTO : ", "Cost of your gap vs GTO: ")), costTxt(ci)));
    // l'ampleur (v0.4.40) : jusqu'où aller avec tes airs, au coût de ton écart
    if (an.mag && L !== "pio") {
      const mg = an.mag, sA = mg.segs.air || mg.segs.weak_draw;
      const aW = mg.action === "check" ? LL("au check", "to check") : LL("au bet " + (BLBL[mg.action.split(":")[1]] || ""), "to bet");
      if (sA) box.append(el("div", { class: "lvl-box " + (mg.rec === 0 ? "ok" : mg.rec === an.plan.rec ? "test" : "bad") }, el("div", { class: "lvl-h" }, LL("Ampleur : ", "Size of the exploit: ") +
        (mg.rec === 0 ? LL("tu y es, tiens ta fréquence.", "you are there.") : mg.rec === an.plan.rec ? LL("continue.", "keep going.") : LL("trop loin, reviens un peu.", "too far, come back a bit."))),
        el("p", { class: "small", style: "margin:4px 0 0" }, LL("Tes airs " + aW + " : cible " + pct(sA.cible) + " (GTO " + pct(sA.gto) + ", toi " + pct(sA.toi) + "). Son écart rapporte " + (100 * mg.gain).toFixed(1).replace(".", ",") +
          " % du pot par main ; au-delà de la cible, la main suivante coûte plus que ça contre la GTO.", "Your air " + aW + ": target " + pct(sA.cible) + " (GTO " + pct(sA.gto) + ", you " + pct(sA.toi) + ")."))));
    }
    if (L === "pio") {
      const verbP = col.action === "bet" && row ? "bet " + BLBL[row.bucket] : col.action;
      const airM = (col.action === "bet" || col.action === "raise") && pioAir(pj.n) ? pioDelta(pioAir(pj.n), col.action, pj.n.bk ? null : (row ? row.bucket : null)) : null;
      box.append(el("div", { class: "lvl-box pio " + (pj.st === "same" ? "ok" : "bad") },
        el("div", { class: "lvl-h" }, el("span", { class: "pio-mark" }, "◆ " + LL("Établi", "Established")), LL(" · Pio · ", " · solver · ") + (pj.st === "same"
          ? LL("Bon exploit : continue. Ton écart va dans le sens de la stratégie calculée.", "Good exploit: keep going.")
          : LL("Leak : " + verbP + (pj.m.d > 0 ? " plus souvent" : " moins souvent") + ". Ton écart va dans le sens inverse de la stratégie calculée.", "Leak: your gap goes the other way."))),
        el("div", { class: "lvl-sub" }, LL("Pourquoi, chiffres à l'appui :", "Why, with figures:")),
        pioArgs(ctx.pio, pj.n, pj.m, verbP, { air: airM, act: col.action, bucket: pj.n.bk ? null : (row ? row.bucket : null), you: heroCell.a && heroCell.a.pct, youTxt: pj.st === "same" ? LL("même sens que l'exploit", "same direction") : LL("sens inverse de l'exploit", "opposite direction") })));
    } else if (L === "test") box.append(el("div", { class: "lvl-box test" }, el("div", { class: "lvl-h" }, proofOf(an.proof).box),
      el("div", { class: "lvl-sub" }, LL("Pourquoi pas un ordre : un écart mesuré chez lui, chiffré par l'app" + (pjTxt || ", sans calcul qui l'établisse") + ".",
        "Why not an order: a measured gap in his play, estimated by the app, not established."))));
    else if (L === "watch") {
      // v0.4.41 : avec la table des coûts, le silence a un chiffre : ce que ton écart coûte contre un joueur GTO
      const potP = (x) => (100 * x < 0.1 ? LL("moins de 0,1", "under 0.1") : (100 * x).toFixed(1).replace(".", en() ? "." : ",")) + " %";
      const cTxt = ci ? LL(" Contre un joueur GTO, ton écart coûte " + potP(ci.pot_frac) + " du pot par spot au plancher (" + potP(ci.rand_frac) + " si tes mains en plus sont prises au hasard), soit " +
        bb2(ci.bb100) + " à " + bb2(ci.bb100_rand) + " bb/100 : trop peu pour un ordre.", " Vs a GTO player, your gap costs " + potP(ci.pot_frac) + " of the pot per spot at the floor (" +
        potP(ci.rand_frac) + " at random): too little for an order.") : "";
      box.append(el("p", { class: "small dim" }, LL("Pas d'ordre : tu joues autrement que la GTO ici, mais rien de mesuré chez lui ne le justifie ni ne le punit" + pjTxt + ".",
        "No order: nothing measured in his play justifies or punishes this gap.") + cTxt));
    }
    // v0.5 : ce que vaut ton écart contre tes regs (simulateur), sous le niveau de preuve
    if (L && L !== "pio" && mh.simul && heroCell.a && heroCell.g) {
      const sv = simVerdict(mh.simul, { nd, act: col.action, bucket: row ? row.bucket : null, pct: heroCell.a.pct, ref: heroCell.g.pct });
      if (sv) box.append(el("p", { class: "small sim-line" }, el("strong", null, LL("Contre tes regs (simulateur) : ", "Vs your regs (simulator): ")),
        LL("ton écart " + (sv.gagne ? "gagne" : "coûte") + " ≈ " + bb2(Math.abs(sv.bb100)) + " bb/100 (au plus " + bb2(sv.haute) + ")" +
          (sv.level === "sans_enjeu" ? " : sans enjeu."
            : sv.gagne && !sv.accord ? " contre la GTO, mais " + simActLabel(sv.meilleure) + " gagne plus ici : à tester."
            : sv.call && sv.net ? " : les calls restent à tester (le banc ne les valide pas)."
            : sv.level === "test" ? " : pas assez net pour un conseil." : " · " + simLevelTxt(sv.famille) + ".") +
          (sv.level !== "sans_enjeu" && sv.meilleure ? " Meilleure action contre eux : " + simActLabel(sv.meilleure) + "." : "") +
          (mh.simul.groupe ? " Chiffré sur le groupe " + mh.simul.groupe.split(":")[2].replace(/-/, " vs ") + "." : ""),
          "your gap " + (sv.gagne ? "earns" : "costs") + " ≈ " + bb2(Math.abs(sv.bb100)) + " bb/100 (at most " + bb2(sv.haute) + ").")));
    }
    // tableau d'un nœud de l'adversaire : face à toi | face aux autres | GTO, Overall puis par sizing
    const oppTable = (on, title, sub, focusBucket) => {
      const okey = keyOf(on);
      const vh = (mo.vs_hero || {})[okey], vo = (mo.vs_others || {})[okey];
      const th = el("tr", null, el("th", null, "")), th2 = el("tr", null, el("th", null, ""));
      const vsMe = !isMe() ? LL("vs toi", "vs you") : mePlural() ? LL("vs eux", "vs them") : LL("vs lui", "vs him");
      on.cols.forEach((c) => { th.append(el("th", { colspan: 3, class: "nd-act" }, c.letter.split("-").pop())); [vsMe, LL("vs autres", "vs others"), "GTO"].forEach((l) => th2.append(el("th", { class: "num dim" }, l))); });
      const tb = el("tbody");
      const line = (label, b, isFocus) => {
        const tr = el("tr", { class: isFocus ? "resp-focus" : (b ? "" : "nd-overall") }, el("td", { class: b ? "dim" : "" }, label));
        on.cols.forEach((c) => {
          const rc = b ? (on.rows.find((r) => r.bucket === b) || { cells: {} }).cells[c.action] : null;
          const g = b ? (rc ? rc.g : null) : c.g;
          const v = b ? (rc ? rc.va : null) : c.va;
          const own = on.facing === "none";
          const cell0 = b ? rc : c, eff = cell0 && cell0.e;
          const tdh = cellTd(splitCell(vh, c.action, b, own), eff && eff.src === "toi" ? "eff " + vCls(eff.va && eff.va.verdict) : "");
          if (eff && eff.src === "toi") tdh.title = isMe() ? LL("Réponse retenue pour le verdict : face " + aMe() + " (il ne joue pas pareil contre " + (mePlural() ? "eux" : "lui") + " et contre les autres)", "Used for the verdict: vs " + meShort()) : LL("Réponse retenue pour le verdict : face à toi (il ne joue pas pareil contre toi et contre les autres)", "Used for the verdict: vs you");
          tr.append(tdh, cellTd(splitCell(vo, c.action, b, own), vCls(v && v.verdict)), cellTd(g, "", true));
        });
        tb.append(tr);
      };
      line("Overall", null, false);
      on.rows.forEach((r) => line((on.facing === "none" ? "sizing " : "vs ") + r.label, r.bucket, r.bucket === focusBucket));
      return el("div", { class: "nd" }, el("div", { class: "nd-head" }, el("strong", null, title), el("span", { class: "muted small" }, sub)),
        el("div", { class: "tscroll" }, el("table", { class: "t nd-t" }, el("thead", null, th, th2), tb)));
    };

    let rec = 0;
    const fopts = {};
    if (mh.gto.available) {
      rec = L === "watch" ? 0 : (L === "cout" || L === "costthin") ? (gapV > 0 ? -1 : 1) : an.rec;
      levelize(an.fv, L === "cout" || L === "costthin" ? "watch" : L, an.proof);
      // établi par Pio, ou chiffré au solver : l'estimation de l'app passe en second, repliée
      const holder = L === "pio" || L === "cout" ? el("details", { class: "lines-more" }, el("summary", null, LL("L'estimation de l'app à ce nœud, pour comparer", "The app's estimate at this node, to compare"))) : null;
      if (holder) { holder.append(an.fv); box.append(holder); } else box.append(an.fv);
      // ta range par type de main : chargée après coup (1 à 3 s la première fois), puis le verdict est réécrit avec.
      // Un autre joueur analysé : ses cartes ne sont connues qu'au showdown, pas de composition de range.
      if (an.plan && !isMe()) {
        let cur = an.fv;
        loadRangeComp(ctx, nd).then((comp) => {
          if (!cur.isConnected) return;
          const nb = planVerdict(ctx, nd, an.plan, { act: col.action, bucket: row ? row.bucket : null }, comp || null);
          levelize(nb, L === "cout" || L === "costthin" ? "watch" : L, an.proof);
          cur.replaceWith(nb); cur = nb;
          fopts.plan = nb.headTxt; fopts.why = nb.explainTxt;
        });
      }
      if (X && ((X.lines || []).length || (X.alt || []).length)) box.append(linesBlock(ctx, nd, col, kind, X));
    } else {
      box.append(el("div", { class: "resp-verdict eq" }, (mh.gto.loaded && !mh.gto.variant_ok ? LL("Pas de GTO pour cette variante (le bot joue du NLHE) : ", "No GTO for this variant (the bot plays NLHE): ") : LL("Pas de ligne GTO pour ce matchup : ", "No GTO line for this matchup: ")) + LL("compare sa réponse face à toi et face aux autres regs (la couleur ne s'affiche qu'avec une référence GTO).", "compare his response vs you and vs others.")));
    }
    const oppSeat = PLBL(mh.opp);
    if (nxt) box.append(oppTable(nxt, LL("Sa réponse à ton ", "His response to your ") + ACT_FR[col.action],
      (mh.player ? (mh.playerLabel || mh.player) + LL(" en ", " in ") : LL("les regs en ", "regs in ")) + oppSeat + " · " + genericNodeTitle(nxt, mo.ip) + " · " + fmtInt(nxt.n_a) + " occ.", row ? row.bucket : (X && X.size && X.size.b && X.size.b.bluff > 0 ? X.size.b.bk : null)));
    else if (kind !== "def") box.append(el("p", { class: "muted small" }, LL("Pas de réponse mesurée après cette action (la main s'arrête, ou pas encore d'occasion).", "No measured response after this action.")));
    if (prv && (kind === "def" || nd.facing !== "none")) box.append(oppTable(prv, LL("Ce qu'il a fait avant", "What he did before"),
      (mh.player ? (mh.playerLabel || mh.player) + LL(" en ", " in ") : LL("les regs en ", "regs in ")) + oppSeat + " · " + genericNodeTitle(prv, mo.ip) + " · " + fmtInt(prv.n_a) + " occ.", row && prv.facing === "none" ? row.bucket : null));
    const srcs = [{ label: (isMe() ? LL("Mains " + deMe() + " · ", meShort() + "'s hands · ") : LL("Tes mains · ", "Your hands · ")) + name, side: "hero", node: keyOf(nd), actions: nodeActions(nd), action: col.action, bucket: row ? row.bucket : null }];
    const sameB = (on, ok) => (row && ok && on.rows.some((r) => r.bucket === row.bucket) ? row.bucket : null);
    if (nxt) srcs.push({ label: LL("Ses mains · sa réponse (", "His hands · response (") + genericNodeTitle(nxt, mo.ip) + ")", side: "opp", node: keyOf(nxt), actions: nodeActions(nxt), action: "", bucket: sameB(nxt, nxt.facing !== "none"), shown: true });
    if (prv) srcs.push({ label: LL("Ses mains · avant (", "His hands · before (") + genericNodeTitle(prv, mo.ip) + ")", side: "opp", node: keyOf(prv), actions: nodeActions(prv), action: prvAct || "", bucket: sameB(prv, prv.facing === "none"), shown: true });
    box.append(handsReview(ctx, srcs, LL("Revoir des mains", "Review hands")));
    const tgt = kind === "def" && dT && Math.abs(dT.hF - dT.T) >= 0.02 ? dT.T : null;
    Object.assign(fopts, { dir: rec, target: tgt, plan: an.fv ? an.fv.headTxt : null, why: an.fv ? an.fv.explainTxt : null, spot: spotTitle(mh.label) + " · " + statTitle(nd, mh, col.action, row ? row.bucket : null) });
    if (!isMe()) box.append(addExploitForm(ctx, nd, col, row, kind, hd, od, 0, reason, name, street, fopts));   // tes post-its : ton jeu seulement
    box.append(el("p", { class: "dim small", style: "margin:0" }, (isMe()
      ? LL("vs " + (mePlural() ? "eux" : "lui") + " = les regs dans les mains contre " + meShort() + " ; vs autres = les mêmes regs contre les autres joueurs, toi compris (couleur = déviation vs GTO) ; GTO = le bot dans le même siège. ", "vs " + (mePlural() ? "them" : "him") + " = regs in hands against " + meName() + "; vs others = the same regs against other players; GTO = the bot in the same seat. ")
      : LL("vs toi = les regs dans les mains contre toi ; vs autres = les mêmes regs contre les autres joueurs (couleur = déviation vs GTO) ; GTO = le bot dans le même siège. ", "vs you = regs in hands against you; vs others = the same regs against other players; GTO = the bot in the same seat. ")) +
      LL("Face à un bet, l'Overall GTO (≈) est la moyenne des lignes par sizing, pondérée par les bets qu'il a reçus : pour juger un sizing, lis sa ligne (surlignée quand le verdict la cite). Une déviation ne compte que si elle est nette ou tendance (≥ 3 pts).", "")));
    openModal(box);
  }

  // ---------------------------------------------------------------- Lines pour exploiter (méthode d'exploit, étapes 4 et 5)
  // On suit les lines réalistes après ta décision : tu call, check ou bet (jamais de raise), il répond avec les
  // fréquences mesurées des regs. Partout où tu bets, on lit sa réponse au sizing : overfold (fold > GTO) = line de
  // bluff, overcall (call > GTO) = line de value, seulement si l'écart est net ou tendance. Écart en bb : bluff =
  // écart de fold × pot après ton bet ; value = écart de call × ton bet. EV du spot = écart × % du temps où tu
  // arrives dans la line (ses fréquences sur le chemin).
  const STREET = ["", "flop", "turn", "river"];
  const VERB = { bet: "bet", check: "check", call: "call", fold: "fold", raise: "raise" };
  const BFRAC = { S: 0.33, M: 0.5, L: 0.75, XL: 1, OB: 1.5 };
  const BLBL = { S: "1/3 pot", M: "1/2 pot", L: "3/4 pot", XL: "pot", OB: "overbet" };
  const AU_STREET = ["", "au flop", "au turn", "à la river"];
  const fbb = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(2).replace(".", en() ? "." : ",");
  const n1 = (v) => v.toFixed(1).replace(".", en() ? "." : ",");

  // nom forum d'une action de l'adversaire selon sa ligne : c-bet, second barrel, delay, probe, lead…
  function oppActLabel(on, act, role, ip) {
    if (on.facing !== "none" || act !== "bet") return VERB[act] || act;
    const segs = on.line.split("-");
    const prev = segs.length >= 2 ? segs[segs.length - 2] : "";
    if (on.street === 1) return role === "pfr" ? "c-bet" : (ip ? "stab" : "donk");
    if (/[BR]$/.test(prev)) {
      if (on.street === 2) return "second barrel";
      return /[BR]$/.test(segs[segs.length - 3] || "") ? "triple barrel" : "barrel river";
    }
    if (/C$/.test(prev)) return ip ? "stab" : "lead";
    if (role === "pfr") return on.street === 2 ? "delay c-bet" : "bet river";
    return ip ? "stab" : "probe";
  }

  // ligne de l'adversaire sur une rue, déduite de la tienne (OOP parle en premier)
  function oppStreet(h, heroIP, last, facing) {
    let o = "", i = 0, out = false, turn = heroIP ? "O" : "H";
    for (let guard = 0; guard < 12; guard++) {
      if (turn === "H") {
        if (i >= h.length) return o;
        const c = h[i++];
        if (c === "C" || c === "F") return o;
        if (c === "B" || c === "R") out = true;
        else if (c === "X" && heroIP) return o;
        turn = "O";
      } else {
        if (i < h.length) {
          const n = h[i];
          if (n === "C" || n === "F" || n === "R") { o += out ? "R" : "B"; out = true; } else o += "X";
        } else if (last) {
          if (facing === "bet" || facing === "raise") o += out ? "R" : "B";
          else if (heroIP) o += "X";
          return o;
        } else { o += out ? "C" : "X"; return o; }
        turn = "H";
      }
    }
    return o;
  }
  const skey = (s, lines) => s.st + "|" + lines.join("-") + "|" + s.facing;
  const cpS = (s, ch) => Object.assign({}, s, { hl: s.hl.slice(), ol: s.ol.slice() }, ch || {});
  const isSig = (v) => v && (v.verdict === "net" || v.verdict === "tendance") && v.gap !== null && v.gap !== undefined;
  // v0.4.39 (option B, moteur sans sims) : la preuve d'un écart des regs (même réglage que spots.EV). n = occurrences
  // minimales de son nœud ; net = écart net exigé, sinon net ou tendance. MECH : m1 = sa force se lit sur sa fréquence totale
  // (il bet plus = plus faible ; il bet moins ou change de sizing = rien) ; m2 = il attaque ton check plus que la GTO : check plus.
  const EV = { n: 15, net: false, gap: 0, big: null };
  // freq (noah, 25/11) : sa fréquence de bet ne dit pas avec quelles mains il bet (« il bet plus, donc plus de bluffs » est
  // faux pour le pool, qui ne bluffe pas autant que la GTO) : sans composition mesurée, aucun sens pour ta défense. Jumeau de spots.MECH.
  const MECH = { m1: true, m2: true, shift: true, freq: false, cost: true };
  const ATT_MIN = 0.05;
  // ---- v0.4.40 : le coût de ton écart contre la GTO (noah, 25/11 : « c'est ce qui corrige le silence de l'app et l'ampleur »).
  // Le serveur lit tes mains à chaque nœud contre la table livrée (regrets GTO lus une fois sur les sims Pio, gtocost.py) et
  // renvoie le coût par nœud et par sizing (/api/costs) ; ici, les mêmes règles que spots.cost_item / cost_level / _magnitude.
  const COST = { minBB100: 0.03, minPot: 0.005, nVerif: 100, nSur: 300 };
  const MAG = { segs: ["air", "weak_draw"], dz: 0.05 };
  const CBK = ["S", "M", "L", "XL", "OB"];
  const nearBk = (bk, have) => {
    if (!bk || !have.length) return null;
    if (have.indexOf(bk) >= 0) return bk;
    const i = CBK.indexOf(bk);
    if (i < 0) return null;
    const c = have.filter((h) => CBK.indexOf(h) >= 0).map((h) => [Math.abs(CBK.indexOf(h) - i), -CBK.indexOf(h), h]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    return c.length ? c[0][2] : null;
  };
  const mapCostAct = (act, acts) => {
    if (acts.indexOf(act) >= 0) return act;
    if (act.indexOf("bet:") === 0) { const b = nearBk(act.slice(4), acts.filter((a) => a.indexOf("bet:") === 0).map((a) => a.slice(4))); return b ? "bet:" + b : null; }
    return null;
  };
  // masse (fraction du segment) qu'on peut ajouter à une action tant que le regret des mains déplacées reste sous g (gtocost.room)
  function costRoom(flat, g) {
    if (!flat || g === null || g === undefined) return 0;
    const tr = [];
    for (let i = 0; i < flat.length; i += 3) tr.push([flat[i], flat[i + 1], flat[i + 2]]);
    tr.sort((a, b) => a[0] - b[0]);
    let out = 0;
    for (const [, m, c] of tr) { if (m <= 0) continue; if (c / m >= g) break; out += m; }
    return out;
  }
  // le coût de l'écart d'une de tes stats (jumeau de spots.cost_item) : ton surplus dans l'action si tu la joues plus que la
  // GTO, dans les autres actions si tu la joues moins ; au plancher (les mains les moins chères d'abord) et au hasard
  function costItem(cm, nd, act, bucket, gap, n, heroTotal) {
    const c = cm ? cm[nd.facing !== "none" ? (bucket || "") : ""] : null;
    if (!c || !heroTotal) return null;
    const acts = Object.keys(c.acts || {});
    let mine;
    if (nd.facing === "none") {
      if (act === "bet" && bucket) { const a = mapCostAct("bet:" + bucket, acts); mine = a ? [a] : []; }
      else if (act === "bet") mine = acts.filter((a) => a.indexOf("bet:") === 0);
      else mine = acts.indexOf("check") >= 0 ? ["check"] : [];
    } else mine = acts.indexOf(act) >= 0 ? [act] : [];
    if (!mine.length) return null;
    const sel = gap > 0 ? mine : acts.filter((a) => mine.indexOf(a) < 0);
    let fl = sel.reduce((t, a) => t + ((c.acts[a] || {}).floor || 0), 0), rd = sel.reduce((t, a) => t + ((c.acts[a] || {}).rand || 0), 0);
    if (gap <= 0) {
      // tu la joues moins : ton surplus ailleurs se partage entre les actions qui manquent, selon ce qui manque à chacune
      const dt = acts.reduce((t, a) => t + ((c.acts[a] || {}).deficit || 0), 0), dm = mine.reduce((t, a) => t + ((c.acts[a] || {}).deficit || 0), 0);
      const q = dt > 1e-9 ? dm / dt : 1;
      fl *= q; rd *= q;
    }
    const pot = nd.pot_a || 0, k = 100 * n / heroTotal;
    return { pot_frac: fl, rand_frac: rd, bb: fl * pot, bb100: k * fl * pot, bb100_rand: k * rd * pot, node_bb100: k * (c.floor || 0) * pot, n: c.n,
      approx: !!c.approx, non_mesure: c.non_mesure || 0, acts: sel };
  }
  // un coût qui suffit à un ordre « reviens vers la GTO » (jumeau de spots.cost_level) : sur / verif / thin, ou null
  function costLevel(ci, n, verdict) {
    if (!ci || ci.bb100 < COST.minBB100 || ci.pot_frac < COST.minPot) return null;
    if (n >= COST.nSur && verdict === "net") return "sur";
    return n >= COST.nVerif ? "verif" : "thin";
  }
  // jusqu'où aller (jumeau de spots._magnitude) : la cible de tes airs pour l'action du plan, là où le regret GTO de la main
  // suivante égale ce que son écart rapporte par main ; rec = sens du plan (continue), 0 (tu y es), sens inverse (trop loin)
  function magnitude(P, nd) {
    const c = (nd.cost || {})[""];
    const pot = nd.pot_a || 0;
    if (!c || !c.segs || !P || !P.rec || !pot || !P.bets || !Object.keys(P.bets).length) return null;
    const acts = Object.keys(c.acts || {});
    let a = null, gain;
    if (P.rec > 0) { if (!P.best) return null; a = mapCostAct("bet:" + P.best, acts); gain = (P.bets[P.best].dv - P.vx) / pot; }
    else { a = acts.indexOf("check") >= 0 ? "check" : null; gain = (P.vx - Math.max(...Object.values(P.bets).map((b) => b.dv))) / pot; }
    if (!a || !(gain > 0)) return null;
    let num = 0, den = 0;
    const segs = {};
    MAG.segs.forEach((sg) => {
      const x = c.segs[sg];
      if (!x || !(x.acts || {})[a] || !(x.h || {})[a]) return;
      const u = x.acts[a].toi, g = x.acts[a].gto, t = Math.min(1, g + costRoom(x.h[a], gain));
      num += x.part * (t - u); den += x.part;
      segs[sg] = { toi: u, gto: g, cible: t, n: x.n };
    });
    if (den <= 0) return null;
    const d = num / den;
    return { rec: d > MAG.dz ? P.rec : (d < -MAG.dz ? -P.rec : 0), action: a, gain, d, segs };
  }
  // niveaux de preuve sans Pio (noah, 25/11), jumeaux de spots.EV_SUR / EV_VERIF / EV_THIN : sûr = ≥ 300 occ. et écart net
  // (≥ 7 pts) ; à vérifier = ≥ 100 occ., ou moins avec un écart ≥ 15 pts ; à tester = moins de 100 occ., le sample manque
  const EV_SUR = { n: 300, net: true, gap: 0.07, big: null }, EV_VERIF = { n: 100, net: false, gap: 0, big: 0.15 }, EV_THIN = { n: 15, net: false, gap: 0, big: null };
  let evCur = null;
  const evOk = (c) => {
    if (!c || !c.a || !isSig(c.va)) return false;
    const ev = evCur ? evCur.ev : EV, n = c.a.n || 0, gap = Math.abs(c.va.gap);
    if (n < 15 || gap < (ev.gap || 0)) return false;
    const ok = (n >= ev.n && (!ev.net || c.va.verdict === "net")) || (!!ev.big && gap >= ev.big);
    if (ok && evCur) evCur.hits++;
    return ok;
  };
  const withEV = (ev, fn) => { const prev = evCur, lv = { ev, hits: 0 }; evCur = lv; try { return { r: fn(), hits: lv.hits }; } finally { evCur = prev; } };
  function mainBucket(nd, act) {
    let best = null, bv = 0;
    ((nd && nd.rows) || []).forEach((r) => { const c = r.cells[act]; const v = c && c.a ? c.a.k || 0 : 0; if (v > bv) { bv = v; best = r.bucket; } });
    return best;
  }
  function mainFacing(nd) {
    let best = null, bv = 0;
    ((nd && nd.rows) || []).forEach((r) => { const v = Math.max(0, ...Object.values(r.cells).map((c) => c.n_a || 0)); if (v > bv) { bv = v; best = r.bucket; } });
    return best;
  }
  const freqOf = (on, act) => { const c = ef(on.cols.find((x) => x.action === act)); return c && c.a && c.a.n >= 15 ? c.a.pct : (c && c.g ? c.g.pct : 0); };

  // sa réponse à ton bet, sizing par sizing : la meilleure line de bluff et la meilleure line de value à ce nœud
  // strict : seulement les sizings mesurés (pas de repli sur l'Overall) ; cellules effectives (face à toi s'il s'adapte)
  // real : la réalisation de tes airs à ce nœud (mesurée sur le bot, posée par le serveur). Un fold de plus te rapporte le
  // pot ; un call de plus te coûte ta mise, mais tes airs récupèrent ensuite une part du pot (backdoors, barrels, river) :
  // l'écart de fold vaut (pot + bet − ce qu'ils récupèrent). Chaque écart passe par le garde-fou d'occurrences n ÷ (n + k).
  // Même calcul que spots._read_response (Python).
  const shrinkOf = (c, st) => { const n = (c && c.a && c.a.n) || 0; return n ? n / (n + (st === 1 ? 11 : K_FAR)) : 0; };
  function readResponse(onF, P, onlyBucket, strict, real) {
    const opts = [];
    const rows = (onF.rows || []).filter((r) => (!onlyBucket || r.bucket === onlyBucket) && r.cells.fold && r.cells.fold.a && r.cells.fold.a.n >= 20);
    const st = onF.street || 1;
    const take = (bk, cf0, cc0, n) => {
      const cf = ef(cf0), cc = ef(cc0);
      const f = BFRAC[bk] || 0.66, B = f * P, pot = P + B;
      const ec = real && real["bet:" + bk] !== null && real["bet:" + bk] !== undefined ? real["bet:" + bk] * P : 0;
      opts.push({ bk, B, pot, n, fold: cf, call: cc, thr: B / pot, pcall: cc && cc.a ? cc.a.pct || 0 : 0, ec,
        bluff: evOk(cf) ? cf.va.gap * shrinkOf(cf, st) * (pot - ec) : 0, value: evOk(cc) ? cc.va.gap * shrinkOf(cc, st) * B : 0,
        bluffRaw: cf && cf.va && cf.va.gap !== null && cf.va.gap !== undefined ? cf.va.gap * (pot - ec) : 0 });
    };
    rows.forEach((r) => take(r.bucket, r.cells.fold, r.cells.call, r.cells.fold.a.n));
    if (!opts.length && !strict) {
      const cf = onF.cols.find((c) => c.action === "fold"), cc = onF.cols.find((c) => c.action === "call");
      if (cf && cf.a && cf.a.n >= 15) take(onlyBucket || mainFacing(onF) || "M", cf, cc, cf.a.n);
    }
    return opts;
  }

  // Le reste de la line après ton call face à son bet (méthode, étape 4 : arbre vers l'avant), à ses nœuds :
  //  · next : son bet à la street suivante (second barrel, barrel river, lead…) ; riverX : sa river après check-check ;
  //  · riverB : sa river après son barrel payé ; xr : son fold face à ton raise, au sizing de son bet.
  // Réalisation R : tes calls les plus faibles foldent face à ses barrels et réalisent quand il check ; R = produit, sur le
  // chemin check-check, de (1 − son bet) / (1 − bet GTO), seulement là où son écart est net ou tendance. R > 1 : il te laisse
  // réaliser plus que la GTO ; R < 1 : il te chasse. Garde-fou d'occurrences (méthode, règle du 13/11) : sa fréquence est
  // d'abord rapprochée de la GTO, GTO + (mesure − GTO) × n ÷ (n + 36) au turn et à la river : un écart vu 23 fois ne pèse
  // que 39 %. Même calcul que spots._line_facts (Python).
  const K_FAR = 36;
  function lineFacts(O, st, ol, bucket) {
    const base = ol.join("-");
    const fact = (key, act, path) => {
      const on = O[key];
      const c0 = on ? on.cols.find((c) => c.action === act) : null;
      const c = ef(c0);
      if (!c || !c.a || c.a.pct === null || c.a.pct === undefined || (c.a.n || 0) < 15) return null;     // moins de 15 occasions : pas encore mesuré
      return { key, node: on, act, path, x: c.a.pct, g: c.g ? c.g.pct : null, n: c.a.n || 0, d: evOk(c) ? sigDir(c.va) : 0, src: c.src || "tous" };
    };
    const nxt = st < 3 ? fact((st + 1) + "|" + base + "-|none", "bet", "next") : null;
    const rivX = st === 1 ? fact("3|" + base + "-X-|none", "bet", "riverX") : null;
    const rivB = st === 1 ? fact("3|" + base + "-B-|none", "bet", "riverB") : null;
    let xr = null;
    const onR = O[st + "|" + base + "|raise"];
    if (onR) {
      const rr = bucket ? onR.rows.find((r) => r.bucket === bucket && r.cells.fold && r.cells.fold.a && r.cells.fold.a.n >= 15) : null;
      const c = ef(rr ? rr.cells.fold : onR.cols.find((cc) => cc.action === "fold"));
      if (c && c.a && c.a.pct !== null && c.a.pct !== undefined && (c.a.n || 0) >= 15)
        xr = { key: keyOf(onR), node: onR, act: "fold", path: "xr", x: c.a.pct, g: c.g ? c.g.pct : null, n: c.a.n || 0, d: evOk(c) ? sigDir(c.va) : 0, src: c.src || "tous",
          bucket: rr ? bucket : null, ev: evOk(c) && onR.pot_a ? c.va.gap * onR.pot_a : 0 };
    }
    let R = 1;
    [nxt, rivX].forEach((x) => { if (x && x.d && x.g !== null) { const xs = x.g + (x.x - x.g) * x.n / (x.n + K_FAR); R *= (1 - xs) / (1 - Math.min(0.9, x.g)); } });
    return { R: Math.max(0, Math.min(3, R)), facts: { next: nxt, riverX: rivX, riverB: rivB, xr } };
  }

  // ce que valent tes airs après ton check (bb), et ce que son bet en plus ou en moins de la GTO juste après leur prend ou
  // leur rend (même calcul que spots._real_chk / _real_term)
  const realChk = (hn) => (hn && hn.real && hn.real.check !== null && hn.real.check !== undefined ? hn.real.check * (hn.pot_a || 0) : 0);
  function realTerm(on, s) {
    const vx = s.vx || 0;
    const cb = ef(on.cols.find((c) => c.action === "bet"));
    if (!vx || !cb || !cb.a || !cb.g || !evOk(cb) || (cb.a.n || 0) < 15) return 0;
    const g = cb.g.pct || 0, x = cb.a.pct || 0, n = cb.a.n;
    const xs = g + (x - g) * n / (n + (s.st === 1 ? 11 : K_FAR));
    return -(xs - g) * vx / Math.max(0.3, 1 - g);
  }
  function exploitLines(ctx, nd, col, row, kind) {
    if (nd.facing === "raise") return null;
    if (kind === "aggr" && (col.action !== "bet" || nd.facing !== "none")) return null;
    if (kind === "plan" && nd.facing !== "none") return null;
    if (kind === "def" && nd.facing !== "bet") return null;
    // une même line peut être trouvée par plusieurs chemins : on garde la plus probable
    const uniq = (arr) => { const seen = {}; return arr.filter((l) => { const k = l.type + "|" + l.key + "|" + l.o.bk + "|" + l.path.map((x) => x.who + x.act).join(""); if (seen[k]) return false; seen[k] = 1; return true; }).sort((a, b) => b.ev - a.ev); };
    const H = {}, O = {};
    (ctx.mh.nodes || []).forEach((n) => { H[keyOf(n)] = n; });
    (ctx.mo.nodes || []).forEach((n) => { O[keyOf(n)] = n; });
    const E = { H, O, ip: !!ctx.mh.ip, role: ctx.mo.role, oip: !!ctx.mo.ip };
    const hl = (nd.line || "").split("-");
    if (hl.length !== nd.street) return null;
    const ol = hl.map((h, i) => oppStreet(h, E.ip, i === hl.length - 1, nd.facing));
    const lines = [], avoid = [];

    const next = (s, reach, path, depth) => {
      if (s.st >= 3) return 0;
      const ns = cpS(s, { st: s.st + 1, toAct: E.ip ? "O" : "H", facing: "none" });
      ns.hl.push(""); ns.ol.push("");
      return walk(ns, reach, path, depth + 1);
    };
    // ton bet à un nœud « facing none » : lit sa réponse, puis continue quand il call
    const betOption = (s, reach, path, depth, onlyBucket, strict) => {
      const okey = s.st + "|" + s.ol.join("-") + "|bet";
      const onF = O[okey];
      if (!onF) return { dv: 0 };
      const hn = H[skey(s, s.hl)];
      const P = hn && hn.pot_a ? hn.pot_a : (onF.pot_a ? onF.pot_a / (1 + (BFRAC[mainFacing(onF)] || 0.5)) : null);
      if (!P) return { dv: 0 };
      const opts = readResponse(onF, P, onlyBucket, strict, hn && hn.real);
      if (!opts.length) return { dv: 0 };
      const bestB = opts.reduce((a, b) => (b.bluff > a.bluff ? b : a), opts[0]);
      const bestV = opts.reduce((a, b) => (b.value > a.value ? b : a), opts[0]);
      const base = { st: s.st, reach, path, onF, key: okey };
      if (bestB.bluff > 0) lines.push(Object.assign({}, base, { type: "bluff", o: bestB, per: bestB.bluff, ev: reach * bestB.bluff }));
      if (bestV.value > 0) lines.push(Object.assign({}, base, { type: "value", o: bestV, per: bestV.value, ev: reach * bestV.value }));
      opts.forEach((o) => { if (o.bluff < 0) avoid.push(Object.assign({}, base, { type: "nobluff", o, per: o.bluff, ev: reach * o.bluff })); });
      // tes airs continuent avec le sizing de bluff le plus rentable (ou ton sizing habituel), puis barrel si ça paie
      const use = bestB.bluff > 0 ? bestB : (opts.find((o) => o.bk === (onlyBucket || mainBucket(hn, "bet"))) || opts[0]);
      const ns = cpS(s, { vx: 0 }); ns.hl[s.st - 1] += "B"; ns.ol[s.st - 1] += "C";
      const stepH = { who: "H", st: s.st, act: "bet", bk: use.bk }, stepO = { who: "O", st: s.st, act: "call", p: use.pcall };
      const after = depth < 10 && use.pcall > 0.02 ? next(ns, reach * use.pcall, path.concat([stepH, stepO]), depth) : 0;
      return { dv: use.bluff + use.pcall * after, use };
    };
    const walk = (s, reach, path, depth) => {
      if (depth > 12 || reach < 0.01) return 0;
      if (s.toAct === "H") {
        if (s.facing === "none") {
          const nc = cpS(s, { vx: realChk(H[skey(s, s.hl)]) }); nc.hl[s.st - 1] += "X";
          const pc = path.concat([{ who: "H", st: s.st, act: "check" }]);
          let dvC;
          if (E.ip) dvC = next(nc, reach, pc, depth); else { nc.toAct = "O"; dvC = walk(nc, reach, pc, depth + 1); }
          const dvB = betOption(s, reach, path, depth).dv;
          return Math.max(dvC, dvB);
        }
        // face à son bet : tes airs foldent, ou call pour bluffer plus loin (jamais de raise)
        const ncl = cpS(s); ncl.hl[s.st - 1] += "C";
        return Math.max(0, next(ncl, reach, path.concat([{ who: "H", st: s.st, act: "call" }]), depth));
      }
      // son nœud « facing none » : check ou bet avec les fréquences mesurées des regs
      const on = O[skey(s, s.ol)];
      if (!on) return 0;
      const pB = freqOf(on, "bet"), pX = freqOf(on, "check");
      const tot = pB + pX || 1;
      let dv = realTerm(on, s);
      if (pX > 0) {
        const nx = cpS(s, { vx: 0 }); nx.ol[s.st - 1] += "X";
        const px = path.concat([{ who: "O", st: s.st, act: "check", p: pX / tot, node: on }]);
        dv += (pX / tot) * (!E.ip ? next(nx, reach * pX / tot, px, depth) : walk(Object.assign(nx, { toAct: "H" }), reach * pX / tot, px, depth + 1));
      }
      if (pB > 0) {
        const nb = cpS(s, { toAct: "H", facing: "bet", vx: 0 }); nb.ol[s.st - 1] += "B";
        dv += (pB / tot) * walk(nb, reach * pB / tot, path.concat([{ who: "O", st: s.st, act: "bet", p: pB / tot, node: on }]), depth + 1);
      }
      return dv;
    };

    const s0 = { st: nd.street, hl, ol, toAct: "H", facing: nd.facing };
    const out = { lines, avoid };
    if (kind === "def") {
      const ncl = cpS(s0); ncl.hl[s0.st - 1] += "C";
      out.dAir = Math.max(0, next(ncl, 1, [{ who: "H", st: s0.st, act: "call" }], 0));
      const bk = (row && row.bucket) || mainFacing(nd) || "M";
      const f = BFRAC[bk];
      out.B = nd.pot_a ? nd.pot_a * f / (1 + f) : null;
      out.pot = nd.pot_a;
      // le reste de la line après ton call : te laisse-t-il réaliser (ses barrels), sa river, sa réponse à ton raise
      Object.assign(out, lineFacts(O, s0.st, ol, row ? row.bucket : null));
    } else if (kind === "plan") {
      // tes airs à ce nœud : chaque sizing mesuré (line complète) et le check, en écart vs GTO, avec les lines de chaque branche
      const branch = (fn) => { const L = lines.length, A = avoid.length; const r = fn(); const sub = uniq(lines.slice(L)); lines.length = L; avoid.length = A; return { r, lines: sub }; };
      const P0 = nd.pot_a, onF0 = O[s0.st + "|" + s0.ol.join("-") + "|bet"];
      const bets = {}, vals = {};
      // marge GTO du bet contre le check à ce sizing (Pio, posée par le serveur), en bb : ajoutée à l'écart de la line de bet
      const mgOf = (bk) => (nd.mg && nd.mg[bk] ? nd.mg[bk] * P0 : 0);
      if (onF0 && P0) {
        readResponse(onF0, P0, null, true, nd.real).forEach((o) => {
          const b = branch(() => betOption(s0, 1, [], 0, o.bk, true));
          bets[o.bk] = { dv: b.r.dv + mgOf(o.bk), mg: mgOf(o.bk), use: b.r.use || o, lines: b.lines };
          vals[o.bk] = o.value;
        });
        if (!Object.keys(bets).length) {                       // aucun sizing mesuré : sa réponse tous sizings, à ton sizing habituel
          const bk = mainBucket(nd, "bet") || "M";
          const opts = readResponse(onF0, P0, bk, false, nd.real);
          if (opts.length) { const b = branch(() => betOption(s0, 1, [], 0, bk)); bets[bk] = { dv: b.r.dv + mgOf(bk), mg: mgOf(bk), use: b.r.use || opts[0], lines: b.lines }; vals[bk] = opts[0].value; }
        }
      }
      const c = branch(() => { const nc = cpS(s0, { vx: realChk(nd) }); nc.hl[s0.st - 1] += "X"; const pc = [{ who: "H", st: s0.st, act: "check" }]; return E.ip ? next(nc, 1, pc, 0) : walk(Object.assign(nc, { toAct: "O" }), 1, pc, 1); });
      out.chk = { dv: c.r, lines: c.lines };
      out.bets = bets; out.vals = vals;
      out.st = nd.street; out.line = nd.line; out.heroRole = ctx.mh.role; out.pot = nd.pot_a;
    } else {
      // on ne garde que les lines qui suivent ta décision cliquée ; l'autre branche sert seulement à comparer
      const doBet = () => betOption(s0, 1, [], 0, kind === "aggr" && row ? row.bucket : null);
      const doChk = () => { const nc = cpS(s0, { vx: realChk(nd) }); nc.hl[s0.st - 1] += "X"; const pc = [{ who: "H", st: s0.st, act: "check" }]; return E.ip ? next(nc, 1, pc, 0) : walk(Object.assign(nc, { toAct: "O" }), 1, pc, 1); };
      const r1 = kind === "aggr" ? doBet() : doChk();
      const L = lines.length, A = avoid.length;
      const r2 = kind === "aggr" ? doChk() : doBet();
      const first = kind === "aggr" ? r1.dv : r1, other = kind === "aggr" ? r2 : r2.dv;
      const altLines = lines.slice(L);                        // lines de l'autre décision : pour l'expliquer quand elle rapporte plus
      lines.length = L; avoid.length = A;
      out.dEV = first - other;                                // ta décision cliquée moins l'autre, pour tes airs, en écart vs GTO
      out.vFirst = first; out.vOther = other;
      out.st = nd.street; out.line = nd.line; out.heroRole = ctx.mh.role; out.bucket = row ? row.bucket : null;
      out.betUse = (kind === "aggr" ? r1 : r2).use || null;   // sa réponse à ton bet ici, au sizing retenu
      out.altRaw = altLines;
      out.pot = nd.pot_a;
      // sizing : sa réponse à chaque sizing de ton bet ici
      const onF0 = O[s0.st + "|" + s0.ol.join("-") + "|bet"];
      if (onF0 && nd.pot_a) {
        const all = readResponse(onF0, nd.pot_a, null, false, nd.real);
        if (all.length) out.size = { b: all.reduce((x, y) => (y.bluff > x.bluff ? y : x), all[0]), v: all.reduce((x, y) => (y.value > x.value ? y : x), all[0]) };
      }
    }
    out.lines = uniq(lines);
    out.alt = out.altRaw ? uniq(out.altRaw) : [];
    delete out.altRaw;
    out.avoid = avoid.sort((a, b) => a.ev - b.ev);
    const nSpots = row ? Math.max(0, ...Object.values(row.cells).map((c) => c.n_a || 0)) : nd.n_a;
    out.per100 = ctx.mh.counts && ctx.mh.counts.hero_total ? 100 * nSpots / ctx.mh.counts.hero_total : null;
    out.E = E;
    return out;
  }

  function linePathText(E, l) {
    const parts = [];
    let last = null;
    const add = (st, t) => { const name = STREET[st]; if (name !== last) { parts.push(name + " : " + t); last = name; } else parts[parts.length - 1] += ", " + t; };
    l.path.forEach((x) => {
      if (x.who === "H") add(x.st, LL("tu ", "you ") + VERB[x.act] + (x.act === "bet" && x.bk ? " " + BLBL[x.bk] : ""));
      else add(x.st, LL("il ", "he ") + (x.node ? oppActLabel(x.node, x.act, E.role, E.oip) : VERB[x.act]) + (x.p !== undefined ? " (" + pct(x.p) + ")" : ""));
    });
    add(l.st, LL("tu bet ", "you bet ") + BLBL[l.o.bk]);
    return parts.join(" · ");
  }

  // nom forum de ton bet selon ta ligne : c-bet, stab, donk, second barrel, lead, delay c-bet, probe…
  function heroBetName(st, line, role, ip) {
    const segs = (line || "").split("-");
    const prev = segs.length >= 2 ? segs[segs.length - 2] : "";
    if (st === 1) return role === "pfr" ? "c-bet" : (ip ? "stab" : "donk");
    if (/R$/.test(prev) && st === 2) return LL("bet après raise", "bet after raise");
    if (/[BR]$/.test(prev)) return st === 2 ? "second barrel" : (/[BR]$/.test(segs[segs.length - 3] || "") ? "triple barrel" : "barrel river");
    if (/C$/.test(prev)) return ip ? "stab" : "lead";
    if (role === "pfr") return st === 2 ? "delay c-bet" : "bet river";
    return ip ? "stab" : "probe";
  }
  const cap = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);

  // ---------------------------------------------------------------- Un spot raconté en clair
  // À partir de la ligne de celui qui décide (ses actions par street, « - » entre les streets), on retrouve celles de
  // l'autre (OOP parle en premier) et on nomme chaque action avec le vocabulaire forum : c-bet, second barrel, probe,
  // check-raise, check back… « me » = celui qui décide au nœud, « op » = l'autre.
  const STREET_CAP = ["", "Flop", "Turn", "River"];
  function storySteps(node, role, ip) {
    const segs = (node.line || "").split("-");
    const oRole = role === "pfr" ? "pfc" : "pfr", oIp = !ip;
    const mine = [], theirs = [], steps = [];
    const name = (c, st, lineBefore, rl, isIp, ownSoFar, otherSoFar) => c === "B" ? heroBetName(st, lineBefore, rl, isIp)
      : c === "R" ? (/X/.test(ownSoFar) ? "check-raise" : "raise") : c === "C" ? "call" : c === "F" ? "fold"
        : (isIp && /X/.test(otherSoFar) ? "check back" : "check");
    for (let s = 1; s <= node.street; s++) {
      const my = segs[s - 1] || "", last = s === node.street;
      const op = oppStreet(my, ip, last, last ? node.facing : null);
      const myBefore = mine.concat([""]).join("-"), opBefore = theirs.concat([""]).join("-");
      mine.push(my); theirs.push(op);
      let i = 0, j = 0, turnMe = !ip, a = "", b = "";
      for (let guard = 0; guard < 12 && (i < my.length || j < op.length); guard++) {
        if (turnMe && i < my.length) { const c = my[i++]; steps.push({ st: s, who: "me", c, name: name(c, s, myBefore, role, ip, a, b) }); a += c; }
        else if (!turnMe && j < op.length) { const c = op[j++]; steps.push({ st: s, who: "op", c, name: name(c, s, opBefore, oRole, oIp, b, a) }); b += c; }
        else break;
        turnMe = !turnMe;
      }
    }
    return steps;
  }
  // une street jouée, en deux ou trois mots : « check-check », « ton c-bet callé », « tu check-call son c-bet »
  function streetShort(acts, meW, opW) {
    if (!acts.length) return "";
    if (acts.every((x) => x.c === "X")) return "check-check";
    const agg = acts.filter((x) => x.c === "B" || x.c === "R").pop();
    const end = acts[acts.length - 1];
    if (!agg) return acts.map((x) => (x.who === "me" ? meW : opW) + " " + x.name).join(", ");
    const mineAgg = agg.who === "me";
    const pos = mineAgg ? (meW === "tu" ? LL("ton ", "your ") : LL("son ", "his ")) : (meW === "tu" ? LL("son ", "his ") : LL("ton ", "your "));
    if (end.c === "C") {
      if (mineAgg) return pos + agg.name + LL(" callé", " called");
      const caller = acts.filter((x) => x.who === "me");
      const xc = caller.length >= 2 && caller[0].c === "X";
      return meW + " " + (xc ? "check-call " : "call ") + pos + agg.name;
    }
    return acts.map((x) => (x.who === "me" ? meW : opW) + " " + x.name).join(", ");
  }
  // le chemin jusqu'à la décision, court : « ton c-bet callé au flop, il check » (meW = « tu » pour tes nœuds, « il » pour les siens)
  function storyShort(node, role, ip, meW, opW) {
    const steps = storySteps(node, role, ip);
    const parts = [], prev = [];
    for (let s = 1; s < node.street; s++) {
      const t = streetShort(steps.filter((x) => x.st === s), meW, opW);
      if (!t) continue;
      const last = prev[prev.length - 1];
      if (last && last.t === t) last.sts.push(s); else prev.push({ t, sts: [s] });     // « check-check au flop et au turn »
    }
    prev.forEach((p) => parts.push(p.t + " " + p.sts.map((s, i) => (i ? AU_STREET[s].replace(/^(au|à la) /, (m) => m) : AU_STREET[s])).join(LL(" et ", " and "))));
    const cur = steps.filter((x) => x.st === node.street).map((x) => (x.who === "me" ? meW : opW) + " " + x.name);
    if (cur.length) parts.push(cur.join(", "));
    return parts.join(", ");
  }
  // le nom de la décision à ce nœud pour celui qui décide : « c-bet », « fold face à son probe 3/4 pot »…
  function vsBetText(x) {
    const steps = storySteps(x, x.role, x.ip);
    const lastOp = steps.filter((s) => s.who === "op" && s.st === x.street).pop();
    const segs = (x.line || "").split("-");
    const ownBefore = /[BR]/.test(segs[segs.length - 1] || "");
    const vs = lastOp ? lastOp.name : (x.facing === "raise" ? "raise" : "bet");
    let sz = "";
    if (x.bucket) {
      if (x.facing === "raise" && ownBefore) sz = " (" + LL("ton ", "your ") + heroBetName(x.street, segs.slice(0, -1).concat([""]).join("-"), x.role, x.ip) + " " + BLBL[x.bucket] + ")";
      else sz = " " + BLBL[x.bucket];
    }
    return LL("face à son ", "vs his ") + vs + sz;
  }
  // l'action à faire, courte et en clair : « C-bet 3/4 pot plus souvent », « Fold moins face à son c-bet 3/4 pot »
  // x = { street, line, facing, action, bucket, role, ip, direction }
  function planText(x) {
    const up = x.direction > 0;
    const more = up ? LL(" plus souvent", " more often") : LL(" moins souvent", " less often");
    if (x.facing === "none") {
      if (x.action === "bet") return cap(heroBetName(x.street, x.line, x.role, x.ip)) + (x.bucket ? " " + BLBL[x.bucket] : "") + more;
      if (x.action === "check") return (x.ip ? "Check back" : "Check") + more;
    }
    const vs = vsBetText(x);
    if (x.action === "fold") return (up ? LL("Fold plus ", "Fold more ") : LL("Fold moins ", "Fold less ")) + vs;
    if (x.action === "call") return "Call" + more + " " + vs;
    if (x.action === "raise") { const seg = ((x.line || "").split("-").pop() || ""); return (/X/.test(seg) ? "Check-raise" : "Raise") + more + " " + vs; }
    return cap(x.action || "") + more;
  }
  const nodeOf = (key) => { const p = (key || "").split("|"); return { street: Number(p[0]) || 1, line: p[1] || "", facing: p[2] || "none" }; };
  const faceAu = (bk) => (bk === "OB" ? "face à l'overbet" : "face au " + BLBL[bk]);
  const faceAuBet = (bk) => (bk === "OB" ? "face à l'overbet" : "face au bet " + BLBL[bk]);
  // ce qui se passe entre ta décision et ton bluff : « il check 57 % du temps », « il call 50 % du temps, puis tu check… »
  function lineSteps(E, l) {
    return l.path.slice(1).map((x) => x.who === "H"
      ? LL("tu ", "you ") + VERB[x.act] + (x.act === "bet" && x.bk ? " " + BLBL[x.bk] : "") + " " + AU_STREET[x.st]
      : LL("il ", "he ") + (x.act === "check" && E.oip ? "check back" : x.node ? oppActLabel(x.node, x.act, E.role, E.oip) : VERB[x.act]) + (x.st !== l.path[0].st ? " " + AU_STREET[x.st] : "") + (x.p !== undefined ? " " + pct(x.p) + LL(" du temps", " of the time") : "")).join(LL(", puis ", ", then "));
  }

  // une line : chemin, sa réponse au sizing de ton bet, écart × pot, % du temps où tu y arrives
  function lineItem(E, l) {
    const o = l.o, isB = l.type === "bluff";
    const c = isB ? o.fold : o.call;
    const gapPts = Math.round(100 * c.va.gap);
    return el("div", { class: "resp-later " + (isB ? "plus" : "value") },
      el("div", null, el("strong", null, (isB ? "Bluff" : "Value") + " · " + fbb(l.ev) + LL(" bb par spot", " bb per spot"))),
      el("div", { class: "small" }, linePathText(E, l)),
      el("div", { class: "small dim" }, LL(faceAu(o.bk) + ", il ", "facing " + BLBL[o.bk] + ", he ") + (isB ? "fold " : "call ") + pct(c.a.pct) + " vs GTO " + pct(c.g && c.g.pct) + " (" + (gapPts > 0 ? "+" : "") + gapPts + " pts, " + fmtInt(o.n) + " occ." + (isB ? LL(" ; un bluff est rentable à partir de ", " ; a bluff breaks even at ") + pct(o.thr) : "") + ") → " +
        (gapPts > 0 ? "+" : "") + gapPts + " pts × " + (isB ? (o.ec ? LL("(pot ", "(pot ") + n1(o.pot) + LL(" − ce que tes airs récupèrent après son call ", " − what your air recovers after his call ") + n1(o.ec) + ")" : LL("pot ", "pot ") + n1(o.pot)) : LL("ton bet ", "your bet ") + n1(o.B)) + " bb" +
        (shrinkOf(c, l.st) < 0.9 ? LL(" × " + pct(shrinkOf(c, l.st)) + " (peu d'occasions)", " × " + pct(shrinkOf(c, l.st)) + " (few spots)") : "") + " = " + fbb(l.per) + (isB ? LL(" bb par bluff", " bb per bluff") : LL(" bb par value bet", " bb per value bet")) +
        " · " + LL("tu es dans cette line ", "you reach this line ") + pct(l.reach) + LL(" du temps", " of the time") + " → " + fbb(l.ev) + LL(" bb par spot", " bb per spot")));
  }

  function linesBlock(ctx, nd, col, kind, X) {
    const title = kind === "def" ? (col.action === "fold" ? LL("Si tu call au lieu de fold : les lines pour exploiter", "If you call instead of folding: lines to exploit") : LL("Après ton call : les lines pour exploiter", "After your call: lines to exploit"))
      : LL("Après ton " + VERB[col.action] + " : les lines pour exploiter", "After your " + VERB[col.action] + ": lines to exploit");
    // replié : le verdict en tête donne déjà la meilleure line ; ici, toutes les lines en détail
    const box = el("details", { class: "lines-more" }, el("summary", null, title + " (" + (X.lines || []).length + ")"));
    const shown = X.lines.slice(0, 5);
    if (!shown.length) box.append(el("p", { class: "muted small", style: "margin:0" }, LL("Aucune line ne profite d'un overfold ou d'un overcall net ou tendance plus loin (ou pas encore assez d'occasions).", "No line uses a clear overfold or overcall further on.")));
    shown.forEach((l) => box.append(lineItem(X.E, l)));
    // l'autre décision (check au lieu de bet, ou l'inverse) quand elle rapporte plus : c'est elle qui fait le verdict
    if (kind !== "def" && X.alt && X.alt.length && X.dEV < 0) {
      const altAct = kind === "aggr" ? "check" : "bet";
      box.append(el("h3", { class: "sub-title", style: "margin:8px 0 0" }, LL("Si tu " + altAct + " à la place : " + fbb(X.vOther) + " bb par spot vs GTO, contre " + fbb(X.vFirst) + " en " + VERB[col.action], "If you " + altAct + " instead: " + fbb(X.vOther) + " bb per spot")));
      X.alt.slice(0, 3).forEach((l) => box.append(lineItem(X.E, l)));
    }
    const av = X.avoid.filter((a) => a.ev < -0.02).slice(0, 2);
    if (av.length) box.append(el("p", { class: "small", style: "margin:0" }, el("strong", null, LL("Pas de bluff : ", "No bluff: ")), av.map((a) => linePathText(X.E, a) + LL(", il fold ", ", he folds ") + pct(a.o.fold.a.pct) + " vs GTO " + pct(a.o.fold.g && a.o.fold.g.pct) + " (" + fbb(a.per) + LL(" bb par bluff)", " bb per bluff)")).join(" ; ") + "."));
    box.append(el("p", { class: "dim small", style: "margin:0" }, LL("Lines réalistes seulement : tu call, check ou bet, jamais de raise. Bluff = écart de fold × (pot après ton bet − ce que tes airs récupèrent quand il call : backdoors, barrels, river, mesuré sur les mains du bot) ; value = écart de call × ton bet ; seulement ses écarts nets ou tendances, au sizing, réduits quand il y a peu d'occasions (n ÷ (n + 11) au flop, n ÷ (n + 36) ensuite). Après ton check : son bet en plus ou en moins de la GTO prend ou rend à tes airs ce qu'ils réalisent. Ce sont des écarts vs GTO, pas des EV : 0 = il joue comme la GTO après cette action. « Par spot » = écart × % du temps où tu arrives dans la line (ses fréquences sur le chemin), pour chaque fois que tu prends cette décision.", "Realistic lines only: call, check or bet, never raise. Bluff = fold gap × pot after your bet; value = call gap × your bet; per spot = gap × % of the time you reach the line.")));
    return box;
  }

  // verdict unique en tête du pop-up : sa fréquence juste avant / après ton action et les lines pour exploiter,
  // lues ensemble (pas de « leak » qui serait corrigé plus bas)
  function defTarget(X, nd, row, od, reason) {
    // combien call en plus. Contre la GTO, ta range de fold va régulièrement des airs (qui perdent tout le call) à la main
    // marginale (EV 0). Contre les regs : tes airs gagnent leur meilleure line de bluff (dAir) ; les bluff-catchers ne gagnent
    // que si od ≠ 0 (MECH.freq), sa fréquence de bet ne disant pas avec quelles mains il bet (v0.4.39, noah : le pool ne bluffe
    // pas autant que la GTO).
    const fcol = nd.cols.find((c) => c.action === "fold");
    const fc = row ? row.cells.fold : fcol;
    const gF = fc && fc.g ? fc.g.pct : null, hF = fc && fc.a ? fc.a.pct : null;
    if (!gF || hF === null || !X.B || !X.pot) return null;
    const B = X.B, P = Math.max(0.01, X.pot - B), bg = B / (P + 2 * B);
    let dBC = 0, br = null;
    if (od && reason && reason.regs !== null && reason.regs !== undefined && reason.gto) {
      const x = reason.regs, g = reason.gto;
      br = x > g ? (bg * g + 0.5 * (x - g)) / x : Math.max(0, bg * g - 0.5 * (g - x)) / Math.max(x, 1e-6);
      dBC = br * (P + B) - (1 - br) * B;
    }
    const dAir = X.dAir || 0, R = X.R === undefined || X.R === null ? 1 : X.R;
    // ta main marginale : elle gagne dBC à l'abattage, mais n'y arrive que s'il te laisse réaliser (R, le reste de la line)
    const mid = R * (B + dBC) - B;
    const a = -B + dAir, b = (mid + B - dAir) / gF;
    const T = Math.max(0, Math.min(1, b > 0 ? -a / b : (a < 0 ? 1 : 0)));
    const F = (x) => a * x + b * x * x / 2;
    const d = { gF, hF, T, dAir, dBC, br, bg, R, dReal: mid - dBC, B, pot: X.pot, facts: X.facts || null, gainSpot: F(hF) - F(T) };
    d.bb100 = X.per100 !== null ? d.gainSpot * X.per100 : null;
    return d;
  }

  // ---------------------------------------------------------------- Le reste de la line, lu avec son exploit
  // Méthode, étape 4 (arbre vers l'avant) : un exploit se juge sur toute la line, jamais sur une seule street. Face à son
  // bet, après ton call : te laisse-t-il réaliser (ses barrels à la street suivante, sa river après check-check),
  // underbluff-t-il la river après son barrel payé, fold-t-il trop face à ton raise ? La cible de fold (defTarget) en tient
  // compte : tes calls les plus faibles foldent face à ses barrels et réalisent quand il check (R). Ici, les mêmes faits
  // écrits pour le joueur : une conclusion (« il underbarrel turn, donc l'overcall est bon »), puis le reste de la line en petit.
  const nodeOfKey = (k) => { const p = (k || "").split("|"); return { street: Number(p[0]), line: p[1] || "", facing: p[2] || "none" }; };
  const stOfKey = (k) => Number((k || "").split("|")[0]) || 0;
  const STW = ["", "flop", "turn", "river"];
  const factName = (f, role, oip) => oppActLabel(f.node || nodeOfKey(f.key), "bet", role, oip);
  const fNum = (f) => pct(f.x) + (f.g !== null && f.g !== undefined ? " vs GTO " + pct(f.g) : "") + " (" + fmtInt(f.n) + " occ." + (f.src === "toi" ? LL(", face à toi", ", vs you") : "") + ")";
  const fVs = (f) => pct(f.x) + " vs " + pct(f.g);
  const fUnsure = (f) => (f.g !== null && f.g !== undefined && Math.abs(f.x - f.g) >= 0.05 ? LL("pas encore sûr", "not sure yet") : LL("comme la GTO", "like GTO"));
  // les faits d'une défense face à son bet. N : { role, oip (lui), hIP (toi), st }
  function factLines(F, N) {
    if (!F) return [];
    const out = [];
    const nxtName = F.next ? factName(F.next, N.role, N.oip) : "barrel";
    if (F.next) {
      const f = F.next, s1 = stOfKey(f.key);
      out.push({ k: "next", d: f.d, label: cap(STW[s1]) + LL(", après ton call", ", after your call"), body: LL("il " + nxtName + " ", "he " + nxtName + "s ") + fNum(f),
        read: f.d < 0 ? LL("il te laisse réaliser ; son " + nxtName + " est plus fort", "he lets you realize; his " + nxtName + " is stronger")
          : f.d > 0 ? LL("tes calls faibles se font chasser ; ce qui tient " + LE_STREET[s1] + " gagne plus", "your weak calls get chased; what holds the " + STW[s1] + " wins more") : fUnsure(f) });
    }
    if (F.riverX) {
      const f = F.riverX;
      out.push({ k: "riverX", d: f.d, label: LL("River, après check-check au turn", "River, after turn check-check"), body: LL("il bet ", "he bets ") + fNum(f),
        read: f.d < 0 ? LL("il te laisse voir l'abattage", "he lets you see the showdown") : f.d > 0 ? LL("il attaque après check-check : tes calls faibles n'y arrivent pas", "he attacks after check-check") : fUnsure(f) });
    }
    if (F.riverB) {
      const f = F.riverB, nm = factName(f, N.role, N.oip);
      out.push({ k: "riverB", d: f.d, label: LL("River, après son " + nxtName + " payé", "River, after his called " + nxtName), body: LL("il " + nm + " ", "he bets ") + fNum(f),
        read: f.d < 0 ? LL("underbluff probable : fold plus face à son " + nm, "likely under-bluffed: fold more") : f.d > 0 ? LL("overbluff probable : paie plus son " + nm, "likely over-bluffed: call more") : fUnsure(f) });
    }
    if (F.xr) {
      const f = F.xr, rn = N.hIP ? "raise" : "check-raise", same = xrSame(f, N);
      out.push({ k: "xr", d: same ? f.d : 0, label: LL("Ton " + rn, "Your " + rn) + (f.bucket ? "" : LL(" (tous sizings)", " (all sizes)")), body: LL("il fold ", "he folds ") + fNum(f),
        read: !same ? LL("pas encore mesuré à ce sizing", "not measured at this size yet") : f.d > 0 ? LL(rn + " tes airs" + (f.ev ? " (" + fbb(f.ev) + " bb par " + rn + ")" : ""), rn + " your air") : f.d < 0 ? LL("pas de " + rn + " bluff", "no bluff " + rn) : fUnsure(f) });
    }
    out.forEach((l) => { if (l.d) { const f = F[l.k]; if (f && f.n < 100) l.read += LL(" · à confirmer", " · to confirm"); } });
    return out;
  }
  // son fold face à ton raise ne vaut que pour le sizing où il est mesuré (un leak peut exister face au 1/3 pot et pas au 3/4)
  const xrSame = (f, N) => !N.bk || f.bucket === N.bk;
  // La conclusion d'une défense face à son bet, lue sur toute la line, à la façon de noah : « il underbarrel turn, donc
  // l'overcall est bon » ; « il c-bet trop, mais il overbarrel turn : l'overcall ne tient pas, fold plus dès le flop ».
  // d : la cible (defTarget, ou spots._def_target côté serveur) et ses faits ; bet : sa fréquence de bet { x, g, d } ;
  // N : { ob (son bet), szI (« en 1/3 pot »), role, oip, hIP, st }
  function defWhy(d, bet, N) {
    const F = d.facts || {}, st = N.st;
    const oRaw = bet && bet.d ? bet.d : 0;
    const o = MECH.freq ? oRaw : 0;          // v0.4.39 : sa fréquence de bet ne dit pas avec quelles mains (noah, 25/11)
    const R = d.R === undefined || d.R === null ? 1 : d.R, r = R > 1.02 ? 1 : R < 0.98 ? -1 : 0;
    const hasT = d.T !== null && d.T !== undefined && d.gF;
    const rec = hasT ? (d.T < d.gF - 0.02 ? -1 : d.T > d.gF + 0.02 ? 1 : 0) : -o;
    const T = hasT ? pct(d.T) : "";
    // ce qui change la réalisation de tes calls faibles, dans le sens de R : son barrel à la street suivante, sa river
    // après check-check ; « over / underbarrel » à partir de 5 pts d'écart, sinon « un peu trop / un peu moins »
    const drvs = r ? [["next", F.next], ["riverX", F.riverX]].filter(([, f]) => f && f.d && (f.d < 0) === (r > 0)) : [];
    const drv = drvs.length ? drvs[0][1] : null;
    const dTxt = ([k, f]) => {
      const big = Math.abs(f.x - f.g) >= 0.05, sw = STW[stOfKey(f.key)];
      const nums = " (" + fVs(f) + (f.n < 100 ? ", " + fmtInt(f.n) + LL(" occ. : à confirmer", " occ.: to confirm") : "") + ")";
      if (k === "riverX") return LL("bet " + (f.d > 0 ? (big ? "trop" : "un peu trop") : (big ? "peu" : "un peu moins")) + " la river après check-check", "bets the river " + (f.d > 0 ? "too much" : "rarely") + " after check-check") + nums;
      return (big ? (f.d > 0 ? "overbarrel " : "underbarrel ") + sw : LL("barrel un peu " + (f.d > 0 ? "trop" : "moins") + " " + LE_STREET[stOfKey(f.key)], "barrels the " + sw + " a bit " + (f.d > 0 ? "too much" : "less"))) + nums;
    };
    const D = drvs.length ? LL("il ", "he ") + drvs.map(dTxt).join(LL(" et ", " and ")) : "";
    const nx = F.next;
    const both = !r ? [["next", F.next], ["riverX", F.riverX]].filter(([, f]) => f && f.d) : [];
    const far = st >= 3 ? "" : both.length ? LL("plus loin, ses écarts se compensent (" + both.map(([k, f]) => (k === "riverX" ? "bet river après check-check " : factName(f, N.role, N.oip) + " ") + fVs(f)).join(", ") + ")", "later his gaps cancel out")
      : !nx ? LL("le reste de la line n'est pas encore mesuré", "the rest of the line is not measured yet")
      : nx.g !== null && nx.g !== undefined && Math.abs(nx.x - nx.g) >= 0.05 ? LL("plus loin, rien de net pour l'instant (" + factName(nx, N.role, N.oip) + " " + fVs(nx) + ", " + fmtInt(nx.n) + " occ.)", "nothing clear later yet")
        : LL("plus loin, il joue comme la GTO (" + factName(nx, N.role, N.oip) + " " + fVs(nx) + ")", "later he plays like GTO");
    const bx = bet && bet.x !== null && bet.x !== undefined ? " (" + pct(bet.x) + (bet.g !== null && bet.g !== undefined ? " vs " + pct(bet.g) : "") + ")" : "";
    const BtUp = LL("Il " + N.ob + " trop" + (N.szI || "") + bx, "He " + N.ob + "s too much" + bx), BtDn = LL("Il " + N.ob + " peu" + (N.szI || "") + bx, "He rarely " + N.ob + "s" + bx);
    const des = st === 1 ? LL(" dès le flop", " from the flop") : st === 2 ? LL(" dès le turn", " from the turn") : "";
    const air = (d.dAir || 0) > (d.pot ? Math.max(0.1, 0.02 * d.pot) : 0.1);
    const S = [];
    const freqTxt = !MECH.freq && oRaw ? (oRaw > 0 ? BtUp : BtDn) + LL(" : avec quelles mains, sa fréquence ne le dit pas. Le pool ne bluffe pas autant que la GTO : sans ses showdowns, l'app ne compte pas ses bets en plus comme des bluffs.",
      ": his frequency doesn't say with which hands. The pool doesn't bluff as much as GTO: without his showdowns, his extra bets are not counted as bluffs.") : "";
    if (rec < 0) {
      if (o > 0) S.push(BtUp + LL(" : plus de bluffs dans son bet.", ": more bluffs in his bet."));
      else if (o < 0) S.push(BtDn + LL(" : son bet est plus fort.", ": his bet is stronger."));
      if (r > 0 && drv) S.push(o < 0 ? LL("Mais " + D + " : il te laisse réaliser, l'overcall reste bon" + (T ? " jusqu'à ≈ " + T + " de fold" : "") + ".", "But he lets you realize: overcalling still works.")
        : LL(cap(D) + " : il te laisse réaliser, donc l'overcall est bon.", "He lets you realize, so overcalling is right."));
      else if (r < 0 && drv) S.push(LL(cap(D) + " : tes calls faibles se font chasser, mais pas assez pour annuler ; l'overcall reste bon" + (T ? " jusqu'à ≈ " + T + " de fold" : "") + ".", "Your weak calls get chased, but overcalling still works."));
      else if (o > 0) S.push(far ? LL(cap(far) + " : l'overcall est bon" + (nx ? "" : ", à confirmer") + ".", "Overcalling is right.") : LL("Paie plus large.", "Call wider."));
      else if (air) S.push(LL("Tes airs gagnent à floater (" + fbb(d.dAir) + " bb par call) : paie plus large.", "Your air hands gain from floating: call wider."));
      else S.push(LL("Contre ces fréquences, payer plus rapporte.", "Calling more wins."));
    } else if (rec > 0) {
      if (o > 0 && r < 0 && drv) S.push(LL(BtUp + ", mais " + D + " : l'overcall ne tient pas, fold plus" + des + ".", BtUp + ", but he chases you: fold more" + des + "."));
      else {
        if (o < 0) S.push(BtDn + LL(" : son bet est plus fort.", ": his bet is stronger."));
        if (r < 0 && drv) S.push(LL(cap(D) + " : tes calls faibles se font chasser, fold plus" + des + ".", "Your weak calls get chased: fold more."));
        else if (r > 0 && drv) S.push(LL(cap(D) + ", sans compenser : fold plus.", "Not enough to compensate: fold more."));
        else if (o < 0) S.push(far ? LL(cap(far) + " : fold plus.", "Fold more.") : LL("Fold plus face à lui.", "Fold more against it."));
        else S.push(LL("Contre ces fréquences, tes calls les plus faibles perdent.", "Your weakest calls lose."));
      }
    } else if (o > 0 && r < 0 && drv) S.push(LL(BtUp + ", mais " + D + " : les deux s'annulent, défends comme la GTO.", "The two cancel out: defend like GTO."));
    else if (o < 0 && r > 0 && drv) S.push(LL(BtDn + ", mais " + D + " : les deux s'annulent, défends comme la GTO.", "The two cancel out: defend like GTO."));
    else if (o || (r && drv)) S.push((o > 0 ? BtUp : o < 0 ? BtDn : cap(D)) + LL(" : pas assez pour changer ta défense" + (hasT ? ", reste autour de " + pct(d.gF) + " de fold" : "") + ".", ": not enough to change your defence."));
    else S.push(oRaw ? LL("Rien d'autre de mesuré sur la line : défends comme la GTO.", "Nothing else measured on the line: defend like GTO.")
      : LL("Il joue comme la GTO ici" + (st < 3 ? " et plus loin" : "") + " : défends comme la GTO.", "He plays like GTO: defend like GTO."));
    if (freqTxt) S.unshift(freqTxt);
    const xr = F.xr && F.xr.d && xrSame(F.xr, N) ? F.xr : null, rn = N.hIP ? "raise" : "check-raise";
    const xrTxt = !xr ? "" : xr.d > 0 ? LL((S.length ? "Et il" : "Il") + " fold trop face à ton " + rn + " (" + fVs(xr) + ", " + fmtInt(xr.n) + " occ.) : " + rn + " tes airs plutôt que de les fold.", "He over-folds to your " + rn + ": " + rn + " your air.")
      : LL("Face à ton " + rn + ", il fold seulement " + fVs(xr) + " (" + fmtInt(xr.n) + " occ.) : pas de " + rn + " bluff.", "No bluff " + rn + ".");
    return { rec, S, xrTxt, air, text: S.concat(xrTxt ? [xrTxt] : []).join(" ") };
  }

  // ---------------------------------------------------------------- Son écart lu sur toute la line (cartes, pop-up, leak finding)
  // un fait = une de ses fréquences à un nœud : { key, x, g, n, d (net / tendance : ±1), gap, src, bk }
  function cellFact(c0, key, extra) {
    const c = ef(c0);
    if (!c || !c.a || c.a.pct === null || c.a.pct === undefined) return null;
    return Object.assign({ key, x: c.a.pct, g: c.g ? c.g.pct : null, n: c.a.n || 0, d: sigDir(c.va), gap: c.va && c.va.gap !== null && c.va.gap !== undefined ? c.va.gap : null, src: c.src || "tous" }, extra || {});
  }
  // sa réponse face à un bet, lue par sizing (méthode, étape 6) : au sizing demandé, sinon le sizing net ou tendance le
  // plus marqué (prefer : dans ce sens d'abord), sinon le plus fréquent ; l'Overall seulement sans sizing renseigné
  function respFact(on, act, bucket, prefer) {
    if (!on) return null;
    const key = keyOf(on);
    if (bucket) {
      const r = on.rows.find((x) => x.bucket === bucket);
      const f = r && r.cells[act] ? cellFact(r.cells[act], key, { bk: bucket }) : null;
      if (f && f.n >= 15) return f;
    }
    const cands = on.rows.map((r) => (r.cells[act] ? cellFact(r.cells[act], key, { bk: r.bucket }) : null)).filter((f) => f && f.n >= 20);
    const rank = (a, b) => Math.abs(b.gap) - Math.abs(a.gap) || b.n - a.n || (a.bk < b.bk ? -1 : 1);
    const sig = cands.filter((f) => f.d);
    const pref = prefer ? sig.filter((f) => f.d === prefer) : [];
    if (pref.length) return pref.sort(rank)[0];
    if (sig.length) return sig.sort(rank)[0];
    if (cands.length) return cands.sort((a, b) => b.n - a.n || (a.bk < b.bk ? -1 : 1))[0];
    const c = on.cols.find((x) => x.action === act);
    const f = c ? cellFact(c, key, { bk: null }) : null;
    return f && f.n >= 15 ? f : null;
  }
  function betFact(on) {
    if (!on) return null;
    const f = cellFact(on.cols.find((c) => c.action === "bet"), keyOf(on), { bk: null });
    return f && f.n >= 15 ? f : null;
  }
  // Ta décision liée à son écart, retrouvée par les lignes (comme spots._hero_target) : son bet → ta réponse à son bet ;
  // sa réponse à ton bet → ton bet ; sa réponse à ton raise → ton raise ; son check → ton bet derrière lui.
  function heroTarget(nd, act, hisIP) {
    const segs = (nd.line || "").split("-");
    if (segs.length !== nd.street) return null;
    const hl = segs.map((s, i) => oppStreet(s, hisIP, i === segs.length - 1, nd.facing));
    const st = nd.street, last = hl[st - 1] || "";
    if (nd.facing === "none") {
      if (act === "bet" || act === "raise") return { t: "def", hk: st + "|" + hl.join("-") + "|bet", ha: "fold" };
      if (act !== "check") return null;
      if (!hisIP) return { t: "check", hk: st + "|" + hl.join("-") + "|none", ha: "bet" };
      return st < 3 ? { t: "check", hk: (st + 1) + "|" + hl.join("-") + "-|none", ha: "bet" } : null;
    }
    const cut = hl.slice(0, -1).concat([last.slice(0, -1)]).join("-");
    if (nd.facing === "bet" && /B$/.test(last)) return { t: "bet", hk: st + "|" + cut + "|none", ha: "bet" };
    if (nd.facing === "raise" && /R$/.test(last)) return { t: "raise", hk: st + "|" + cut + "|" + (/[BR]/.test(last.slice(0, -1)) ? "raise" : "bet"), ha: "raise" };
    return null;
  }
  // La lecture complète d'un de ses écarts : les chiffres seulement (le texte est écrit par readText). Même calcul que
  // spots._opp_read (Python), qui sert le leak finding : les cartes d'un matchup et le leak finding disent la même chose.
  //  · def   : son bet → ta cible de fold avec la réalisation (R), et le reste de la line (lineFacts) ;
  //  · bet   : sa réponse à ton bet → ce que rapporte la line complète avec un air à ce sizing contre le check (nodePlan),
  //            puis s'il call : son fold face à ton barrel, son bet si tu check ; après son raise payé : son bet ;
  //  · raise : sa réponse à ton raise → son bet juste avant (sa range), puis s'il call : son fold face à ton barrel ;
  //  · check : son check → sa réponse à ton bet derrière lui.
  function oppRead(ctx, x) {
    const mh = ctx.mh, mo = ctx.mo;
    if (!mh || !mo || !mh.gto || !mh.gto.available || !mo.gto || !mo.gto.available) return null;
    if (!ctx._H) { ctx._H = {}; ctx._O = {}; ctx._plans = {}; (mh.nodes || []).forEach((n) => { ctx._H[keyOf(n)] = n; }); (mo.nodes || []).forEach((n) => { ctx._O[keyOf(n)] = n; }); }
    const H = ctx._H, O = ctx._O, nd = x.nd, st = nd.street, hisIP = !!mo.ip;
    const tg = heroTarget(nd, x.act, hisIP);
    if (!tg) return null;
    const hn = H[tg.hk] || null;
    const segs = (nd.line || "").split("-");
    const withLast = (c) => segs.slice(0, -1).concat([segs[segs.length - 1] + c]);
    const nextKeys = (ol) => { const base = ol.join("-"); return { first: (st + 1) + "|" + base + "-|none", bar: (st + 1) + "|" + base + (hisIP ? "-|bet" : "-X|bet") }; };
    const own = (act, bucket) => { const r = bucket ? nd.rows.find((rr) => rr.bucket === bucket) : null; return cellFact(r ? r.cells[act] : nd.cols.find((c) => c.action === act), keyOf(nd), { bk: r ? bucket : null }); };
    const b = x.bucket || null;
    const rd = { t: tg.t, hk: tg.hk, ha: tg.ha, hb: null, st, act: x.act, up: x.gap > 0 };
    if (tg.t === "def") {
      const bet = own(x.act, b);
      // tu n'as pas encore affronté ce sizing : pas de cible chiffrée (les faits de la line restent)
      const row = hn && b ? hn.rows.find((r) => r.bucket === b && r.cells.fold && r.cells.fold.a && r.cells.fold.a.n) || null : null;
      const usable = !!hn && (!b || !!row) && !!bet;
      rd.hb = row ? b : null; rd.bet = bet;
      let d = null;
      if (usable) {
        let X = null;
        try { X = exploitLines(ctx, hn, hn.cols.find((c) => c.action === "fold") || { action: "fold" }, row, "def"); } catch (e) { console.error(e); X = null; }
        d = X ? defTarget(X, hn, row, MECH.freq ? bet.d : 0, { regs: bet.x, gto: bet.g }) : null;
        if (X && !d) { rd.facts = X.facts || null; rd.R = X.R; }
      }
      if (d) Object.assign(rd, { facts: d.facts, R: d.R, gF: d.gF, hF: d.hF, T: d.T, dReal: d.dReal, dBC: d.dBC, dAir: d.dAir, B: d.B, pot: d.pot, rec: d.T < d.gF - 0.02 ? -1 : d.T > d.gF + 0.02 ? 1 : 0 });
      else {
        if (!rd.facts) { const lf = lineFacts(O, st, withLast("B"), b); rd.facts = lf.facts; rd.R = lf.R; }
        Object.assign(rd, { T: null, gF: null, hF: null, dAir: 0, rec: bet && MECH.freq ? -bet.d : 0 });
      }
      return rd;
    }
    rd.hb = b;
    rd.resp = { fold: own("fold", b), call: own("call", b), raise: own("raise", b) };
    if (tg.t === "bet") {
      let P = null;
      if (hn) {
        if (!(tg.hk in ctx._plans)) { try { ctx._plans[tg.hk] = nodePlan(ctx, hn); } catch (e) { console.error(e); ctx._plans[tg.hk] = null; } }
        P = ctx._plans[tg.hk];
      }
      // le plan ne vaut pour cet écart que s'il lit la même case : le sizing mesuré (≥ 20 occ., comme readResponse),
      // ou sa réponse tous sizings quand aucun sizing n'est renseigné à son nœud
      const ks = P ? Object.keys(P.bets) : [];
      const rowB = b ? nd.rows.find((r) => r.bucket === b) : null;
      const rowN = rowB && rowB.cells.fold && rowB.cells.fold.a ? rowB.cells.fold.a.n || 0 : 0;
      const pb = P ? (b && P.bets[b] && rowN >= 20 ? b : (!b && !nd.rows.length && ks.length === 1 ? ks[0] : null)) : null;
      rd.plan = null;
      if (pb) {
        const f = rd.resp.fold, pot = (hn.pot_a || 0) * (1 + (BFRAC[pb] || 0.66));
        const imm = f && f.d ? f.gap * pot : 0;
        rd.plan = { bk: pb, dv: P.bets[pb].dv, vx: P.vx, thr: P.thr, imm, mg: P.bets[pb].mg || 0, rest: P.bets[pb].dv - imm - (P.bets[pb].mg || 0), val: P.vals[pb] || 0, best: P.best, bestDv: P.best ? P.bets[P.best].dv : null, air: P.air };
      }
      const kC = nextKeys(withLast("C")), kR = nextKeys(withLast("R"));
      // au flop, s'il call : la river après check-check au turn (ton bluff retardé), et après ton second barrel payé
      const baseC = withLast("C").join("-");
      const kRiv = st === 1 ? "3|" + baseC + (hisIP ? "-X-|bet" : "-X-X|bet") : null;
      const kTri = st === 1 ? "3|" + baseC + (hisIP ? "-C-|bet" : "-XC-X|bet") : null;
      // si tu checkes ici au lieu de bet : son fold face à ton bet à la street suivante (il a check lui aussi)
      const kChk = st < 3 ? (st + 1) + "|" + (hisIP ? withLast("X").join("-") + "-|bet" : segs.join("-") + "-X|bet") : null;
      rd.facts = st < 3 ? { barF: respFact(O[kC.bar], "fold", null, 1), after: betFact(O[kC.first]), triF: kTri ? respFact(O[kTri], "fold", null, 1) : null,
        rivF: kRiv ? respFact(O[kRiv], "fold", null, 1) : null, chkF: respFact(O[kChk], "fold", null, 1), xrNext: betFact(O[kR.first]) }
        : { barF: null, after: null, triF: null, rivF: null, chkF: null, xrNext: null };
      return rd;
    }
    if (tg.t === "raise") {
      const f = rd.resp.fold, lastSeg = segs[segs.length - 1];
      rd.ev = f && f.d && nd.pot_a ? f.gap * nd.pot_a : 0;
      const pk = nd.row_kind === "own" && /B$/.test(lastSeg) ? st + "|" + segs.slice(0, -1).concat([lastSeg.slice(0, -1)]).join("-") + "|none" : null;
      const pn = pk ? O[pk] : null, pr = pn && b ? pn.rows.find((r) => r.bucket === b) : null;
      rd.bet = pn ? cellFact(pr ? pr.cells.bet : pn.cols.find((c) => c.action === "bet"), pk, { bk: pr ? b : null }) : null;
      const kC = nextKeys(withLast("C"));
      rd.facts = st < 3 ? { barF: respFact(O[kC.bar], "fold", null, 1), after: betFact(O[kC.first]) } : { barF: null, after: null };
      return rd;
    }
    // son check : sa réponse à ton bet derrière lui (même street s'il est OOP, street suivante s'il check back)
    const olX = withLast("X").join("-");
    const kb = hisIP ? (st < 3 ? (st + 1) + "|" + olX + "-|bet" : null) : st + "|" + olX + "|bet";
    rd.hb = null;
    rd.facts = { foldB: respFact(kb ? O[kb] : null, "fold", null, 1), raiseB: respFact(kb ? O[kb] : null, "raise", null, 0) };
    return rd;
  }
  // Le texte d'une lecture : l'exploit en gras (todo), la conclusion qui tient compte de toute la line (why), puis le
  // reste de la line en petit (lines). x : son écart (nd, act, bucket) ; role / hisIP : son siège.
  function readText(rd, x, role, hisIP) {
    if (!rd) return null;
    const nd = x.nd, st = nd.street, hRole = role === "pfr" ? "pfc" : "pfr", hIP = !hisIP;
    const hp = (rd.hk || "").split("|"), hst = Number(hp[0]) || st, hline = hp[1] || "";
    const sz = x.bucket ? " " + BLBL[x.bucket] : "", szI = x.bucket ? " " + szIn(x.bucket) : "";
    const rn = hIP ? "raise" : "check-raise", rr = hisIP ? "raise" : "check-raise";      // ton raise, le sien
    const nxtSt = st < 3 ? STW[st + 1] : "";
    const un = (f) => fUnsure(f);
    if (rd.t === "def") {
      const ob = oppActLabel(nd, "bet", role, hisIP);
      const N = { ob, szI, role, oip: hisIP, hIP, st, bk: x.bucket || null };
      const W = defWhy(rd, rd.bet, N);
      const face = LL("face à son ", "facing his ") + ob + sz;
      const hasT = rd.T !== null && rd.T !== undefined;
      const aim = !hasT ? "" : rd.T >= 0.9 ? LL(" : ne paie qu'avec tes mains fortes", ": call only strong hands") : rd.T <= 0.05 ? LL(" : paie presque tout", ": call almost everything") : LL(" : vise ≈ " + pct(rd.T) + " de fold", ": aim ≈ " + pct(rd.T) + " fold");
      const todo = W.rec < 0 ? LL("Fold moins " + face + aim, "Fold less " + face + aim) : W.rec > 0 ? LL("Fold plus " + face + aim, "Fold more " + face + aim)
        : LL("Défends comme la GTO " + face + (hasT && rd.gF ? " (≈ " + pct(rd.gF) + " de fold)" : ""), "Defend like GTO " + face);
      const lines = factLines(rd.facts, N);
      if (hasT && rd.R !== undefined && rd.R !== null && Math.abs(rd.R - 1) >= 0.02 && Math.abs(rd.dReal || 0) >= 0.01) lines.push({ k: "R", d: 1, label: LL("Tes calls les plus faibles", "Your weakest calls"),
        body: LL("ils voient l'abattage " + (rd.R > 1 ? "plus" : "moins") + " souvent que contre la GTO (× " + rd.R.toFixed(2).replace(".", ",") + ")", "reach showdown ×" + rd.R.toFixed(2)), read: fbb(rd.dReal) + LL(" bb par call", " bb per call") });
      const bt = rd.bet;
      // sizing que la GTO ne joue pas : pas de référence (le texte simple le dit) ; sizing qu'il ne joue presque jamais : rien à défendre
      if (x.bucket && bt && (bt.g === null || bt.g === undefined || bt.g < 0.02)) return null;
      const seen = x.bucket && bt ? Math.round(bt.x * bt.n) : null;
      if (x.bucket && bt && !rd.up && (bt.x < 0.03 || seen < 5)) return { t: "def", rec: 0, hasT: false, lines: [],
        todo: LL("Il ne joue presque jamais ce sizing : rien à défendre ici", "He almost never uses this size: nothing to defend here"),
        why: LL("Il " + ob + sz + " " + pct(bt.x) + " du temps, la GTO " + pct(bt.g) + " : ces mains partent en check ou dans un autre sizing. Lis son " + ob + " tous sizings et ses autres sizings à ce nœud.", "These hands go to a check or another size.") };
      const warn = seen !== null && seen < 30 ? LL("À confirmer : il n'a joué ce sizing que " + fmtInt(seen) + " fois.", "To confirm: only " + fmtInt(seen) + " bets at this size.") : "";
      return { t: "def", todo, why: W.text, lines, rec: W.rec, hasT, warn };
    }
    const f = rd.resp ? rd.resp.fold : null, c = rd.resp ? rd.resp.call : null, rs = rd.resp ? rd.resp.raise : null;
    const F = rd.facts || {}, lines = [];
    if (rd.t === "bet") {
      const name = heroBetName(st, hline, hRole, hIP), verb = betVerb(name), chkW = hIP && st < 3 ? "check back" : "check";
      const nextBar = st < 3 ? heroBetName(st + 1, hline + "B-", hRole, hIP) : "";
      const p = rd.plan, sIn = x.bucket ? szIn(x.bucket) : p ? szIn(p.bk) : "";
      const vsBet = LL("face à ton ", "vs your ") + name + sz;
      let todo = null, why = "";
      const pl = p ? LL("avec un air, la line rapporte " + fbb(p.dv) + " bb par spot vs GTO, contre " + fbb(p.vx) + " en " + chkW, "with air: " + fbb(p.dv) + " bb per spot vs " + fbb(p.vx) + " checking") : "";
      const airRec = p ? (p.dv - p.vx >= p.thr ? 1 : p.vx - p.dv >= p.thr ? -1 : 0) : 0;
      const bar = F.barF && F.barF.d ? F.barF : null, riv = F.rivF && F.rivF.d > 0 ? F.rivF : null, tri = F.triF && F.triF.d > 0 ? F.triF : null, chk = F.chkF && F.chkF.d > 0 ? F.chkF : null;
      const occ = (ff) => (ff.n < 100 ? ", " + fmtInt(ff.n) + " occ." : "");
      // d'où vient la suite s'il call : son fold face à ton barrel, face au triple barrel, ou à la river après check-check au turn
      const conts = [bar && bar.d > 0 ? LL("il lâche encore " + AU_STREET[st + 1] + " face à ton " + nextBar + " (" + fVs(bar) + occ(bar) + ")", "he folds again to your " + nextBar) : "",
        tri ? LL("il lâche à la river face à ton triple barrel (" + fVs(tri) + occ(tri) + ")", "he folds the river to your triple barrel") : "",
        riv ? LL("il lâche à la river après check-check au turn (" + fVs(riv) + occ(riv) + ")", "he folds the river after a turn check-check") : ""].filter(Boolean);
      const contTxt = conts.length ? LL(", et s'il call ", ", and if he calls ") + conts.join(LL(" ; ", "; ")) : "";
      const chkTxt = chk ? LL(" (" + fVs(chk) + occ(chk) + " face à ton bet " + AU_STREET[st + 1] + " après " + (hIP ? "ton check back" : "check-check") + ")", "") : "";
      const better = p && p.best && p.best !== p.bk && p.bestDv - p.dv >= p.thr ? LL(" Encore mieux " + szIn(p.best) + " : " + fbb(p.bestDv) + " bb par spot.", " Even better " + szIn(p.best) + ".") : "";
      if (rd.act === "fold" && f) {
        if (rd.up) {
          if (!p || airRec > 0) {
            todo = p ? cap(verb) + LL(" tes airs ", " your air hands ") + sIn : LL("Bluffe plus avec ton " + name + sz, "Bluff more with your " + name + sz);
            why = LL("Il y fold trop (" + fVs(f) + ")" + (p ? " : " + fbb(p.imm) + " bb par bluff" + (p.rest >= p.thr ? (contTxt || ", et la suite de la line rapporte encore " + fbb(p.rest) + " bb")
              : p.rest <= -p.thr ? ", mais s'il call la suite coûte " + fbb(p.rest) + " bb" : "") + ". " + cap(pl) + "." + better : "."), "He over-folds (" + fVs(f) + ").");
          } else if (airRec < 0 && p.air > 0 && p.best && p.best !== p.bk) {
            todo = LL("Bluffe plutôt " + szIn(p.best) + " : ce sizing rapporte plus", "Bluff " + szIn(p.best) + " instead");
            why = LL("Il fold trop " + vsBet + " (" + fVs(f) + "), mais avec un air le " + name + " " + BLBL[p.best] + " rapporte " + fbb(p.bestDv) + " bb par spot, contre " + fbb(p.dv) + " ici et " + fbb(p.vx) + " en " + chkW + ".", "He over-folds, but another size earns more.");
          } else if (airRec < 0) {
            const alt = p.best && p.best !== p.bk && p.bestDv - p.dv >= p.thr;      // un autre sizing fait aussi bien que le check
            todo = LL(cap(chkW) + " plutôt tes airs" + (alt ? ", ou bluffe " + szIn(p.best) : " : le " + chkW + " rapporte plus"), "Check your air hands instead");
            why = LL("Il fold trop " + vsBet + " (" + fVs(f) + "), mais il lâche encore plus ensuite" + chkTxt + " : " + pl + (alt ? " et " + fbb(p.bestDv) + " " + szIn(p.best) : "") + ".", "He over-folds, but even more later.");
          } else {
            todo = LL("Bluffe plus avec ton " + name + sz, "Bluff more with your " + name + sz);
            why = LL("Il y fold trop (" + fVs(f) + ") ; avec un air, " + name + " et " + chkW + " rapportent pareil (" + fbb(p.dv) + " vs " + fbb(p.vx) + " bb par spot).", "He over-folds; bet and check earn the same with air.");
          }
        } else if (p && airRec > 0) {
          todo = LL(cap(verb) + " quand même tes airs " + sIn + (st < 3 ? ", et continue " + AU_STREET[st + 1] : ""), "Still " + verb + " your air hands " + sIn);
          why = LL("Il paie trop ton " + name + sz + " (fold " + fVs(f) + ")" + (conts.length ? ", mais " + conts.join(" ; ") : ", mais la suite de la line rapporte") + " : " + pl + ".", "He calls too much, then folds later.");
        } else if (p && airRec < 0) {
          todo = LL("Pas de bluff " + sIn + " : " + chkW + " tes airs" + (p.val >= p.thr ? ", value plus large" : ""), "No bluff " + sIn + ": check your air hands");
          why = LL("Il fold seulement " + fVs(f) + " " + vsBet + (bar && bar.d < 0 ? " et ne lâche pas plus " + AU_STREET[st + 1] + " (" + fVs(bar) + ")" : "") + " : " + pl + "." + (p.val >= p.thr && c ? " Il paie " + fVs(c) + " : value plus fine à ce sizing." : ""), "He does not fold enough.");
        } else {
          todo = LL("Value plus large, moins de bluffs avec ton " + name + sz, "More value, fewer bluffs with your " + name + sz);
          why = LL("Il y fold seulement " + fVs(f) + (bar && bar.d > 0 ? " ; il lâche ensuite " + AU_STREET[st + 1] + " (" + fVs(bar) + "), sans compenser" : st < 3 ? " ; la suite de la line ne compense pas" : "") + (p ? " : " + pl : "") + ".", "He does not fold enough.");
        }
      } else if (rd.act === "raise" && rs) {
        const xn = F.xrNext;
        if (rd.up && xn && xn.d < 0) { todo = LL("Bet-call plus large face à son " + rr + " : il give up " + AU_STREET[st + 1], "Bet-call wider vs his " + rr); why = LL("Il " + rr + " trop ton " + name + sz + " (" + fVs(rs) + "), puis abandonne " + AU_STREET[st + 1] + " (il bet " + fVs(xn) + ") : paie et laisse-le lâcher.", "He raises too much, then gives up."); }
        else if (rd.up && xn && xn.d > 0) { todo = LL("Face à son " + rr + ", ne paie qu'avec ce qui tient " + LE_STREET[st + 1], "Vs his " + rr + ", only call what holds the " + nxtSt); why = LL("Il " + rr + " trop ton " + name + sz + " (" + fVs(rs) + ") et continue fort " + AU_STREET[st + 1] + " (il bet " + fVs(xn) + ") : moins de bluffs à ce sizing.", "He raises too much and keeps betting."); }
        else if (rd.up) { todo = LL(cap(name) + sz + " : bet-call plus large, moins de bluffs", "Bet-call wider, fewer bluffs"); why = LL("Il " + rr + " plus que la GTO (" + fVs(rs) + ")" + (xn ? " ; ensuite, rien de net " + AU_STREET[st + 1] + " (il bet " + fVs(xn) + ", " + fmtInt(xn.n) + " occ.)" : st < 3 ? " ; la suite de sa line n'est pas encore mesurée" : "") + ".", "He raises more than GTO."); }
        else { todo = LL("Son " + rr + " = value : bet-fold plus souvent", "His " + rr + " = value: bet-fold more"); why = LL("Il " + rr + " moins que la GTO " + vsBet + " (" + fVs(rs) + ")" + (f && f.d > 0 ? ", et il fold trop (" + fVs(f) + ") : bluffe plus à ce sizing" : "") + ".", "He raises less than GTO."); }
      }
      // le reste de la line : sa réponse immédiate (hors l'écart lui-même), puis s'il call, puis après son raise
      if (rd.act !== "fold" && f) lines.push({ d: f.d, n: f.n, label: LL("Son fold " + vsBet, "His fold " + vsBet), body: fNum(f), read: f.d > 0 ? LL("il overfold : bluffe à ce sizing", "he over-folds") : f.d < 0 ? LL("il fold peu : pas de bluff à ce sizing", "he rarely folds") : un(f) });
      if (rd.act !== "raise" && rs) lines.push({ d: rs.d, n: rs.n, label: LL("Son " + rr + " " + vsBet, "His " + rr), body: fNum(rs), read: rs.d > 0 ? LL("il raise trop : bet-fold plus serré", "he raises too much") : rs.d < 0 ? LL("ses raises = value : bet-fold", "his raises = value") : un(rs) });
      if (F.barF) lines.push({ d: F.barF.d, n: F.barF.n, label: cap(nxtSt) + LL(", s'il call", ", if he calls"), body: LL("face à ton " + nextBar + (F.barF.bk ? " " + BLBL[F.barF.bk] : "") + ", il fold ", "vs your " + nextBar + ", he folds ") + fNum(F.barF),
        read: F.barF.d > 0 ? LL("continue : " + betVerb(nextBar) + " tes airs", "keep barrelling") : F.barF.d < 0 ? LL("give up : il ne lâche plus", "give up") : un(F.barF) });
      if (F.after) { const nm = factName(F.after, role, hisIP);
        lines.push({ d: F.after.d, n: F.after.n, label: cap(nxtSt) + (hisIP ? LL(", s'il call puis tu check", ", if he calls and you check") : LL(", s'il call", ", if he calls")), body: LL("il " + nm + " ", "he " + nm + "s ") + fNum(F.after),
          read: hisIP ? (F.after.d > 0 ? LL("il attaque ton check : check-call, check-raise", "he attacks your check") : F.after.d < 0 ? LL("il check back souvent : carte gratuite", "he checks back a lot") : un(F.after))
            : (F.after.d > 0 ? LL("il lead trop : sa range de lead est large", "he leads too much") : F.after.d < 0 ? LL("il lead peu", "he rarely leads") : un(F.after)) }); }
      // les branches plus lointaines : seulement si son écart y est net ou tendance
      if (F.triF && F.triF.d) lines.push({ d: F.triF.d, n: F.triF.n, label: LL("River, s'il call flop et turn", "River, if he calls flop and turn"), body: LL("face à ton triple barrel" + (F.triF.bk ? " " + BLBL[F.triF.bk] : "") + ", il fold ", "vs your triple barrel, he folds ") + fNum(F.triF),
        read: F.triF.d > 0 ? LL("va au bout : triple barrel tes airs", "fire the third barrel") : LL("pas de triple barrel bluff", "no triple-barrel bluff") });
      if (F.rivF && F.rivF.d) lines.push({ d: F.rivF.d, n: F.rivF.n, label: LL("River, s'il call et que le turn est check-check", "River, if he calls and the turn checks through"), body: LL("face à ton bet" + (F.rivF.bk ? " " + BLBL[F.rivF.bk] : "") + ", il fold ", "vs your bet, he folds ") + fNum(F.rivF),
        read: F.rivF.d > 0 ? LL("bluffe la river après check-check", "bluff the river after check-check") : LL("pas de bluff river : il ne lâche pas", "no river bluff") });
      if (F.chkF && F.chkF.d) lines.push({ d: F.chkF.d, n: F.chkF.n, label: cap(nxtSt) + LL(", si tu " + chkW + " ici", ", if you check here"), body: LL("face à ton bet" + (F.chkF.bk ? " " + BLBL[F.chkF.bk] : "") + ", il fold ", "vs your bet, he folds ") + fNum(F.chkF),
        read: F.chkF.d > 0 ? LL("le bluff retardé passe aussi", "the delayed bluff works too") : LL("pas de bluff retardé", "no delayed bluff") });
      if (F.xrNext && (rd.act === "raise" || (rs && rs.d))) lines.push({ d: F.xrNext.d, n: F.xrNext.n, label: cap(nxtSt) + LL(", après son " + rr + " payé", ", after his called " + rr), body: LL("il bet ", "he bets ") + fNum(F.xrNext),
        read: F.xrNext.d < 0 ? LL("il give up : paie son " + rr + " plus large", "he gives up") : F.xrNext.d > 0 ? LL("il continue fort : paie avec du solide", "he keeps betting") : un(F.xrNext) });
      if (p) lines.push({ d: 1, label: LL("Avec un air", "With air"), body: name + " " + BLBL[p.bk] + " " + fbb(p.dv) + LL(" bb par spot vs GTO", " bb per spot vs GTO") + (Math.abs(p.rest) > 0.02 ? LL(" (" + fbb(p.imm) + " tout de suite, " + fbb(p.rest) + " avec la suite)", "") : "") + " · " + chkW + " " + fbb(p.vx), read: "" });
      return { t: "bet", todo, why, lines: confirmLow(lines) };
    }
    if (rd.t === "raise") {
      const segs = (nd.line || "").split("-"), lastSeg = segs[segs.length - 1] || "";
      const ob = nd.row_kind === "own" && /B$/.test(lastSeg) ? heroBetName(st, segs.slice(0, -1).concat([lastSeg.slice(0, -1)]).join("-"), role, hisIP) : "bet";
      const his = ob + (nd.row_kind === "own" ? sz : "");
      let todo = null, why = "";
      if (rd.act === "fold" && f) {
        if (rd.up) { todo = LL(cap(rn) + " tes airs face à son " + his, cap(rn) + " your air vs his " + his);
          why = LL("Il bet-fold trop (" + fVs(f) + ")" + (rd.ev ? " : " + fbb(rd.ev) + " bb par " + rn : "") + (rd.bet && rd.bet.d > 0 ? " ; et il " + ob + " trop (" + fVs(rd.bet) + "), sa range y est large" : rd.bet && rd.bet.d < 0 ? " ; attention, il " + ob + " peu (" + fVs(rd.bet) + ") : range de bet plus forte, regarde ses showdowns" : "") + ".", "He bet-folds too much."); }
        else { todo = LL(cap(rn) + " seulement en value face à son " + his, cap(rn) + " for value only"); why = LL("Il bet-fold rarement (" + fVs(f) + ")" + (rd.bet && rd.bet.d > 0 ? ", alors qu'il " + ob + " trop (" + fVs(rd.bet) + ") : paie plus large plutôt que de " + rn + " en bluff" : "") + ".", "He rarely bet-folds."); }
      }
      if (rd.bet) lines.push({ d: rd.bet.d, n: rd.bet.n, label: LL("Son " + his, "His " + his), body: fNum(rd.bet), read: rd.bet.d > 0 ? LL("range plus large que la GTO", "wider than GTO") : rd.bet.d < 0 ? LL("range plus forte que la GTO", "stronger than GTO") : un(rd.bet) });
      if (rd.act !== "fold" && f) lines.push({ d: f.d, n: f.n, label: LL("Son fold face à ton " + rn, "His fold vs your " + rn), body: fNum(f), read: f.d > 0 ? LL(rn + " tes airs", rn + " your air") : f.d < 0 ? LL("pas de " + rn + " bluff", "no bluff " + rn) : un(f) });
      if (rd.act !== "raise" && rs) lines.push({ d: rs.d, n: rs.n, label: LL("Son re-raise", "His re-raise"), body: fNum(rs), read: rs.d > 0 ? LL("il re-raise trop : " + rn + " en value", "he re-raises too much") : rs.d < 0 ? LL("son re-raise = nuts", "his re-raise = nuts") : un(rs) });
      if (F.barF) lines.push({ d: F.barF.d, n: F.barF.n, label: cap(nxtSt) + LL(", s'il call ton " + rn, ", if he calls your " + rn), body: LL("face à ton bet" + (F.barF.bk ? " " + BLBL[F.barF.bk] : "") + ", il fold ", "vs your bet, he folds ") + fNum(F.barF),
        read: F.barF.d > 0 ? LL("continue : barrel tes airs", "keep barrelling") : F.barF.d < 0 ? LL("give up : il ne lâche plus", "give up") : un(F.barF) });
      return { t: "raise", todo, why, lines: confirmLow(lines) };
    }
    if (F.foldB) lines.push({ d: F.foldB.d, n: F.foldB.n, label: LL("Face à ton bet" + (F.foldB.bk ? " " + BLBL[F.foldB.bk] : "") + " après son check", "Vs your bet after his check"), body: LL("il fold ", "he folds ") + fNum(F.foldB), read: F.foldB.d > 0 ? LL("bluffe : il lâche trop", "bluff: he folds too much") : F.foldB.d < 0 ? LL("value seulement : il ne lâche pas", "value only") : un(F.foldB) });
    if (F.raiseB) lines.push({ d: F.raiseB.d, n: F.raiseB.n, label: LL("Son " + rr + (F.raiseB.bk ? " face au " + BLBL[F.raiseB.bk] : ""), "His " + rr), body: fNum(F.raiseB), read: F.raiseB.d > 0 ? LL("il " + rr + " trop : bet-fold plus serré", "he raises too much") : F.raiseB.d < 0 ? LL("ses raises = value", "his raises = value") : un(F.raiseB) });
    return { t: "check", todo: null, why: "", lines: confirmLow(lines) };
  }
  const confirmLow = (lines) => { lines.forEach((l) => { if (l.d && l.n !== undefined && l.n < 100 && l.read) l.read += LL(" · à confirmer", " · to confirm"); }); return lines; };
  // l'exploit d'une carte : en gras ce qu'il faut faire, la conclusion sur toute la line, puis le reste de la line en petit
  function readNodes(T, R, noTodo) {
    const todo = R && R.todo ? R.todo : T.todo, why = R && R.todo ? R.why : T.why;
    const out = noTodo ? (R && R.todo ? [] : [el("div", { class: "xp-why" }, cap(why))]) : [el("div", { class: "xp-do" }, el("strong", null, "→ " + todo), R && R.todo ? null : el("span", { class: "dim" }, " : " + why))];
    if (R && R.todo && why) out.push(el("div", { class: "xp-why" }, why));
    if (R && R.todo && R.warn) out.push(el("div", { class: "xp-warn" }, R.warn));
    if (R && R.lines && R.lines.length) out.push(el("div", { class: "xp-line" }, el("div", { class: "xp-line-h" }, LL("Le reste de la line", "The rest of the line")),
      R.lines.map((l) => el("div", { class: "xp-line-r" + (l.d ? " sig" : "") }, el("span", { class: "xl-lbl" }, l.label + " : "), l.body, l.read ? el("span", { class: "xl-read" }, " → " + l.read) : null))));
    return out;
  }


  function finalVerdict(kind, hdT, od, X, d, reason, extra, facing, info) {
    const thr = X && X.pot ? Math.max(0.1, 0.02 * X.pot) : 0.1;
    const recImm = kind === "def" ? -od : od;
    const recLine = kind !== "def" && X && X.dEV !== undefined && Math.abs(X.dEV) >= thr ? (X.dEV > 0 ? 1 : -1) : 0;
    let rec;
    if (kind === "def") rec = d ? (d.T < d.gF - 0.02 ? -1 : d.T > d.gF + 0.02 ? 1 : 0) : recImm;
    else if (kind === "check") rec = recImm || recLine;
    else rec = recLine || recImm;
    const ACT = { def: [LL("fold plus", "fold more"), LL("fold moins, call plus", "fold less, call more")], aggr: [LL("bet plus", "bet more"), LL("bet moins", "bet less")], check: [LL("check plus", "check more"), LL("check moins, bet plus", "check less, bet more")] };
    const doTxt = (dd) => (dd > 0 ? ACT[kind][0] : ACT[kind][1]);
    const youTxt = (dd) => kind === "def" ? (dd > 0 ? LL("tu fold plus que la GTO", "you fold more than GTO") : LL("tu fold moins que la GTO", "you fold less than GTO"))
      : kind === "aggr" ? (dd > 0 ? LL("tu bet plus que la GTO", "you bet more than GTO") : LL("tu bet moins que la GTO", "you bet less than GTO"))
      : (dd > 0 ? LL("tu check plus que la GTO", "you check more than GTO") : LL("tu check moins que la GTO", "you check less than GTO"));
    const rs = reason && reason.regs !== null && reason.regs !== undefined ? pct(reason.regs) + (reason.gto !== null && reason.gto !== undefined ? " vs GTO " + pct(reason.gto) : "") : "";
    const bv = facing === "raise" ? "raise" : "bet";
    const rsz = reason && reason.bucket ? LL(", " + faceAu(reason.bucket), "") : LL(", tous sizings", "");
    const bcTxt = d && d.br !== null ? (d.dBC >= 0 ? LL(" : plus de bluffs, tes bluff-catchers gagnent " + fbb(d.dBC) + " bb par call", ": more bluffs") : LL(" : moins de bluffs, tes bluff-catchers perdent " + Math.abs(d.dBC).toFixed(2).replace(".", ",") + " bb par call", ": fewer bluffs")) : "";
    const immTxt = !od ? "" : kind === "def" ? (od > 0 ? LL("il " + bv + " plus que la GTO avant (" + rs + ", range plus large)" + bcTxt, "he bets more than GTO before") : LL("il " + bv + " moins que la GTO avant (" + rs + ", range plus forte)" + bcTxt, "he bets less than GTO before"))
      : kind === "aggr" ? (od > 0 ? LL("il fold trop face à ton bet (" + rs + rsz + ")", "he over-folds to your bet") : LL("il fold moins que la GTO face à ton bet (" + rs + rsz + ")", "he folds less than GTO"))
      : (od > 0 ? LL("il bet trop derrière ton check (" + rs + ")", "he bets too much behind your check") : LL("il bet peu derrière ton check (" + rs + ")", "he rarely bets behind your check"));
    const best = X && X.lines && X.lines.length ? X.lines[0] : null;
    const airTxt = kind === "def" && d && d.dAir > thr ? LL("tes airs gagnent à floater (" + fbb(d.dAir) + " bb par call, lines en dessous)", "your air hands gain from floating") : "";
    // les deux décisions côte à côte : ce que chacune rapporte vs GTO, et la line qui fait la différence
    const lineResp = (l) => { const c = l.type === "bluff" ? l.o.fold : l.o.call; return LL(faceAu(l.o.bk) + ", il " + (l.type === "bluff" ? "fold " : "call ") + pct(c.a.pct) + " vs GTO " + pct(c.g && c.g.pct) + ", " + fmtInt(l.o.n) + " occ.", "he " + l.type); };
    const branch = (act, v, top) => LL("en " + act + ", ", "on " + act + ", ") + fbb(v) + LL(" bb par spot vs GTO", " bb per spot vs GTO") + (top ? " (" + linePathText(X.E, top) + " ; " + lineResp(top) + ")" : LL(" (aucun écart des regs à exploiter)", ""));
    let lineTxt = "";
    if (recLine) {
      const me = kind === "aggr" ? "bet" : "check", alt = kind === "aggr" ? "check" : "bet";
      const bMe = branch(me, X.vFirst, X.lines && X.lines[0]), bAlt = branch(alt, X.vOther, X.alt && X.alt[0]);
      lineTxt = LL("avec des airs, le " + (X.dEV > 0 ? me : alt) + " rapporte plus que le " + (X.dEV > 0 ? alt : me) + " : " + (X.dEV > 0 ? bMe + " ; " + bAlt : bAlt + " ; " + bMe),
        "with air hands, " + (X.dEV > 0 ? me : alt) + " beats " + (X.dEV > 0 ? alt : me) + " by " + fbb(Math.abs(X.dEV)) + " bb");
    }
    const recAir = airTxt ? -1 : 0;
    const agree = [], against = [];
    // en bet, sa réponse immédiate est déjà dans la comparaison des deux décisions
    const useImm = !(kind === "aggr" && recLine);
    [[useImm ? recImm : 0, immTxt], [recAir, airTxt], [recLine, lineTxt]].forEach(([r, t]) => { if (r && t) (r === rec ? agree : against).push(t); });
    if (rec && !agree.length && best) agree.push(LL("la meilleure line (" + best.type + ") rapporte " + fbb(best.ev) + " bb par spot", "the best line wins " + fbb(best.ev) + " bb per spot"));
    const ag = against.join(" ; ");
    const why = agree.join(" ; ") + (against.length ? (en() ? " (even though " + ag + ")" : (/^il/.test(ag) ? " (même s'" : " (même si ") + ag + ")") : "");
    const tgt = kind === "def" && d && Math.abs(d.hF - d.T) >= 0.02 ? (d.T < 0.05 ? LL(" Contre ces fréquences, même tes airs purs gagnent à call.", " Even pure air hands profit from calling.") : LL(" Cible ≈ " + pct(d.T) + " de fold.", " Target ≈ " + pct(d.T) + " fold.")) : "";
    let cls, txt;
    if (rec && hdT === rec) { cls = "ok"; txt = LL("Bon sens : ", "Right direction: ") + youTxt(hdT) + LL(", et ", ", and ") + why + "." + tgt; }
    else if (rec && hdT === -rec) { cls = "bad"; txt = LL("À corriger : ", "To fix: ") + youTxt(hdT) + (en() ? " while " + why : (/^[aeiouyéèàâîôûh]/i.test(why) ? " alors qu'" : " alors que ") + why) + " → " + doTxt(rec) + "." + tgt; }
    else if (rec) { cls = "lead"; txt = LL("Piste : ", "Lead: ") + doTxt(rec) + LL(", car ", ", because ") + why + "." + tgt; }
    else if (hdT) { cls = "bad"; txt = LL("Il joue comme la GTO ici et plus loin : ta déviation (", "He plays like GTO here and later: your deviation (") + youTxt(hdT) + LL(") n'est pas justifiée.", ") is not justified."); }
    else { cls = "eq"; txt = LL("Proche de la GTO des deux côtés, ici et plus loin dans l'arbre.", "Close to GTO on both sides."); }
    let sizeTxt = "";
    if (kind === "aggr" && X && X.size) {
      const b = X.size.b, v = X.size.v;
      if (b.bluff > 0) sizeTxt += LL(" Quand tu bluffes : " + BLBL[b.bk] + " (" + faceAu(b.bk) + ", il fold ", " Bluff sizing: " + BLBL[b.bk] + " (he folds ") + pct(b.fold.a.pct) + " vs GTO " + pct(b.fold.g && b.fold.g.pct) + ").";
      if (v.value > 0) sizeTxt += LL(" Pour la value : " + BLBL[v.bk] + " (" + faceAu(v.bk) + ", il call ", " Value sizing: " + BLBL[v.bk] + " (he calls ") + pct(v.call.a.pct) + " vs GTO " + pct(v.call.g && v.call.g.pct) + ").";
    }
    const ico = { ok: "✓", bad: "✗", lead: "→", eq: "=" }[cls];
    let box = null;
    if (kind !== "def" && recLine && rec === recLine && X.E && X.st) {
      try { box = compareVerdict(kind, cls, rec, X, extra); } catch (e) { console.error(e); box = null; }
    }
    if (!box && info) {
      try { box = simpleVerdict(kind, cls, rec, hdT, od, X, d, reason, [sizeTxt.trim(), extra].filter(Boolean).join(" "), info, hdT ? youTxt(hdT) : ""); } catch (e) { console.error(e); box = null; }
    }
    if (!box) { box = el("div", { class: "resp-verdict " + cls }, el("strong", null, ico + " "), txt, sizeTxt, extra ? " " + extra : ""); box.headTxt = txt; }
    box.rec = rec;
    box.cls = cls;
    return box;
  }

  // Même forme pour tous les verdicts : l'action en gras (le problème ou l'exploit), une ou deux phrases simples pour
  // dire pourquoi, « À confirmer » si l'échantillon est petit, puis le calcul replié.
  const LE_STREET = ["", "le flop", "le turn", "la river"];
  const JUSQU_A = ["", "jusqu'au flop", "jusqu'au turn", "jusqu'à la river"];
  function vBox(cls, title, explain, warn, rows, note, opt) {
    const ico = { ok: "✓", bad: "✗", lead: "→", eq: "=" }[cls];
    const tg = opt && opt.tag !== undefined ? opt.tag : { txt: cls === "ok" ? LL("tu le fais déjà : continue", "you already do it: keep going") : cls === "lead" ? LL("à tester", "to try") : "", cls };
    const tag = tg ? tg.txt : "";
    const calcRows = (rows || []).filter(Boolean);
    // le calcul reste toujours visible sous l'explication (demande de noah : ne pas avoir à le déplier)
    const calc = calcRows.length || note ? el("div", { class: "rv-calc open" }, el("div", { class: "rv-calc-h" }, LL("Le calcul", "The numbers")),
      calcRows.map((r) => el("div", { class: "rv-row" + (r.best ? " best" : "") + (r.focus ? " focus" : "") + (r.dim ? " dimrow" : "") + (r.tip ? " tipped" : ""), title: r.tip || null }, el("strong", null, r.label + " : "), r.body,
        r.val ? el("strong", { class: "rv-val" }, r.val) : null, r.best && r.tag ? el("span", { class: "rv-tag" }, LL("le plus rentable", "most profitable")) : null)),
      note ? el("div", { class: "rv-note" }, note) : null) : null;
    const box = el("div", { class: "resp-verdict rvc " + cls },
      el("div", { class: "rv-title" }, ico + " " + title, tag ? el("span", { class: "rv-chip " + (tg.cls || cls) }, tag) : null),
      opt && opt.lead ? el("div", { class: "rv-lead" }, opt.lead) : null,
      explain ? (Array.isArray(explain) ? el("div", { class: "rv-explain-l" }, explain.map((t) => (typeof t === "string" ? el("p", { class: "rv-explain" }, t)
        : el("div", { class: "rv-do" + (t.ok ? " ok" : t.watch ? " watch" : "") }, el("div", { class: "rv-do-h" }, t.h, t.ok ? el("span", { class: "rv-do-ok" }, LL("✓ tu le fais déjà", "✓ already done")) : t.watch ? el("span", { class: "rv-do-watch" }, LL("pas d'ordre", "no order")) : null), el("ul", { class: "rv-do-l" }, t.l.filter(Boolean).map((x) => el("li", null, x))))))) : el("p", { class: "rv-explain" }, explain)) : null,
      warn ? el("div", { class: "rv-warn" }, warn) : null,
      opt && opt.mid ? opt.mid : null,
      calc);
    box.headTxt = title; box.explainTxt = Array.isArray(explain) ? explain.map((t) => (typeof t === "string" ? t : t.h + " : " + t.l.filter(Boolean).join(" ; ") + ".")).join(" ") : (explain || "");
    return box;
  }
  // le verbe d'un bet : « c-bet tes airs », « barrel tes airs », « probe tes airs »
  const betVerb = (name) => (/barrel/.test(name) ? "barrel" : /^bet /.test(name) ? "bet" : name);
  // ce qui se passe avant ton bluff, en clair : « check-check au turn », « bet-call au flop et au turn »
  function pathCtx(l) {
    const by = {};
    l.path.forEach((x) => { (by[x.st] = by[x.st] || []).push(x); });
    const parts = [];
    Object.keys(by).map(Number).sort((a, b) => a - b).forEach((st) => {
      if (st >= l.st) return;
      const acts = by[st].map((x) => x.act);
      const b = by[st].find((x) => x.act === "bet");
      const lbl = acts.every((a) => a === "check") ? "check-check" : (b && acts.indexOf("call") >= 0 ? (b.who === "H" ? "bet-call" : LL("il bet, tu call", "he bets, you call")) : acts.join("-"));
      const last = parts[parts.length - 1];
      if (last && last.lbl === lbl) last.sts.push(st); else parts.push({ lbl, sts: [st] });
    });
    return parts.map((p) => p.lbl + " " + p.sts.map((s) => AU_STREET[s]).join(LL(" et ", " and "))).join(LL(", puis ", ", then "));
  }
  const foldVs = (c) => pct(c.a.pct) + " vs " + pct(c.g && c.g.pct);

  // Verdict quand une seule lecture décide : sa fréquence juste avant ou juste après ton action (fold / call face à
  // son bet, ton bet ou ton check sans line plus rentable ailleurs), ou rien à exploiter.
  function simpleVerdict(kind, cls, rec, hdT, od, X, d, reason, noteTxt, info, you) {
    const has = (v) => v !== null && v !== undefined;
    const x = reason && has(reason.regs) ? pct(reason.regs) : null, g = reason && has(reason.gto) ? pct(reason.gto) : null;
    const xg = x ? x + (g ? " vs " + g + LL(" en GTO", " at GTO") : "") : "";
    const xv = x ? x + (g ? " vs " + g : "") : "";     // après « que la GTO » : sans répéter « en GTO »
    const rs = reason && has(reason.regs) ? pct(reason.regs) + (has(reason.gto) ? " vs GTO " + pct(reason.gto) : "") : "";
    const rb = reason && reason.bucket ? " " + BLBL[reason.bucket] : "";
    const name = info.heroBet, ob = info.oppBet || "bet", st = info.st;
    const sz = info.bucket ? " " + BLBL[info.bucket] : "";
    const h = has(info.h) ? pct(info.h) : null, hg = has(info.hg) ? pct(info.hg) : null;
    const rows = [];
    let title = "", explain = "", warn = "", note = noteTxt || "";
    if (kind === "def") {
      const thr = X && X.pot ? Math.max(0.1, 0.02 * X.pot) : 0.1;
      const top = X && X.lines ? X.lines.find((l) => l.type === "bluff") : null;
      const air = !!(d && d.dAir > thr && top), bc = !!(d && d.br !== null && d.dBC > 0.02), bcNeg = !!(d && d.br !== null && d.dBC < -0.02);
      const hF = d ? pct(d.hF) : has(info.hF) ? pct(info.hF) : null, gF = d ? pct(d.gF) : has(info.gF) ? pct(info.gF) : null;
      const T = d ? pct(d.T) : gF;
      const more = d ? d.hF - d.T : 0;
      const gainTxt = d && d.bb100 !== null && Math.abs(d.bb100) >= 0.005 ? LL(" (≈ ", " (≈ ") + fbb(d.bb100) + " bb/100)" : "";
      // face à un raise, le sizing de la ligne est celui de ton bet : « face à son check-raise (ton c-bet 1/3 pot) »
      const mine = info.facing === "raise" && info.heroPrev ? " (" + LL("ton ", "your ") + info.heroPrev + rb + ")" : null;
      const face = LL("face à son ", "facing his ") + ob + (mine !== null ? mine : rb);
      const obWhat = mine !== null ? ob + LL(" ton ", " your ") + info.heroPrev + rb : ob + rb;
      if (rs) rows.push({ label: LL("Son ", "His ") + ob + (mine !== null ? mine : rb),
        body: LL("il " + obWhat + " ", "he bets ") + rs + (od > 0 ? LL(", donc plus de bluffs que la GTO", ", so more bluffs") : od < 0 ? LL(", donc moins de bluffs que la GTO", ", so fewer bluffs")
          : info.odRaw ? LL(" : avec quelles mains, sa fréquence ne le dit pas (le pool ne bluffe pas autant que la GTO)", ": his frequency doesn't say with which hands") : LL(", comme la GTO", ", like GTO")) + " → ",
        val: od && d && d.br !== null ? (d.dBC >= 0 ? LL("tes bluff-catchers gagnent ", "your bluff-catchers win ") : LL("tes bluff-catchers perdent ", "your bluff-catchers lose ")) + Math.abs(d.dBC).toFixed(2).replace(".", en() ? "." : ",") + LL(" bb par call", " bb per call")
          : od ? LL(od > 0 ? "call plus large" : "call plus serré", od > 0 ? "call wider" : "call tighter") : info.odRaw ? LL("rien de compté sans ses showdowns", "nothing counted without his showdowns") : LL("rien à changer", "nothing to change") });
      // le reste de la line après ton call (ses barrels, sa river, ton raise) : mesuré, dans le calcul
      const NL = { ob, szI: reason && reason.bucket ? " " + szIn(reason.bucket) : "", role: info.oppRole, oip: !!info.oppIP, hIP: !!info.ip, st, bk: info.bucket || null };
      const flines = d && info.facing === "bet" ? factLines(d.facts, NL) : [];
      flines.forEach((fl) => rows.push({ label: fl.label, body: fl.body + " → ", val: fl.read, dim: !fl.d }));
      if (d && d.R !== undefined && Math.abs(d.R - 1) >= 0.02 && Math.abs(d.dReal || 0) >= 0.01) rows.push({ label: LL("Tes calls les plus faibles", "Your weakest calls"),
        body: LL("ils foldent face à ses barrels et réalisent quand il check : ils voient l'abattage " + (d.R > 1 ? "plus" : "moins") + " souvent que contre la GTO (× " + d.R.toFixed(2).replace(".", ",") + ") → ", "your weakest calls realize ×" + d.R.toFixed(2) + " → "),
        val: fbb(d.dReal) + LL(" bb par call", " bb per call") });
      if (d) {
        const lbl = LL("Tes airs, si tu call", "Your air hands, if you call");
        if (top && d.dAir > 0) {
          const steps = lineSteps(X.E, top), c = top.o.fold;
          rows.push({ label: lbl, body: (steps ? steps + ". " : "") + cap(AU_STREET[top.st]) + LL(", " + faceAuBet(top.o.bk) + ", il fold ", ", facing a " + BLBL[top.o.bk] + " bet, he folds ") + pct(c.a.pct) + " vs GTO " + pct(c.g && c.g.pct) + " → " + fbb(top.per) + LL(" bb par bluff × ", " bb per bluff × ") + pct(top.reach) + " = ",
            val: fbb(top.ev) + LL(" bb par call", " bb per call"), best: air });
          if (air && top.o.n < 100) warn = LL("À confirmer : cette line de bluff ne compte que " + fmtInt(top.o.n) + " occ. pour l'instant.", "To confirm: only " + fmtInt(top.o.n) + " occurrences so far.");
        } else rows.push({ label: lbl, body: LL("pas de line de bluff rentable plus loin → ", "no profitable bluff line later → "), val: LL("rien à ajouter", "nothing to add") });
        rows.push({ label: LL("Ton fold", "Your fold"), body: LL("tu fold " + hF + ", la GTO " + gF + " ; contre ces fréquences, la bonne fréquence est ≈ ", "you fold " + hF + "; target ≈ "), val: T });
        note = [LL("Ordre de grandeur : sa fréquence de bet ne dit pas avec quelles mains il bet (le pool ne bluffe pas autant que la GTO), ses bets en plus ne sont donc pas comptés comme des bluffs ; tes calls les plus faibles foldent face à ses barrels et réalisent quand il check ; seuls ses écarts nets ou tendances comptent, rapprochés de la GTO quand ils sont vus peu de fois (n ÷ (n + 36)).", "Order of magnitude."), note].filter(Boolean).join(" ");
      }
      const airTxt = air ? LL("En payant, tes airs peuvent aussi bluffer " + AU_STREET[top.st] + (pathCtx(top) ? " après " + pathCtx(top) : "") + " : il y fold " + foldVs(top.o.fold) + ".", "Calling, your air hands can bluff later.") : "";
      const youTxt2 = d && Math.abs(more) >= 0.02 ? LL("Tu fold " + hF + " : " + (more > 0 ? "call " : "fold ") + Math.round(100 * Math.abs(more)) + " pts de plus" + gainTxt + ".", "You fold " + hF + ".") + (d.T < 0.05 && more > 0 ? LL(" Commence par tes backdoors et tes overcards.", "") : "") : "";
      const aim = !d ? "" : d.T >= 0.9 ? LL(" : ne paie qu'avec tes mains fortes", ": call only with strong hands") : d.T <= 0.05 ? LL(" : paie presque tout", ": call almost everything") : LL(" : vise ≈ " + T + " de fold", ": aim ≈ " + T + " fold");
      // la conclusion de toute la line (« il underbarrel turn, donc l'overcall est bon »), puis ton raise s'il paie
      const W = d && info.facing === "bet" ? defWhy(d, { x: reason ? reason.regs : null, g: reason ? reason.gto : null, d: od }, NL) : null;
      if (rec < 0) {
        title = LL("Fold moins " + face + aim, "Fold less " + face + aim);
        explain = (W ? [W.S.join(" "), W.air && !/floater/.test(W.S.join(" ")) ? airTxt : "", W.xrTxt, youTxt2]
          : [bc || (!d && od > 0) ? LL("Il " + ob + " plus souvent que la GTO (" + xv + ") : son " + ob + " contient plus de bluffs, tes mains moyennes gagnent à payer.", "He bets more than GTO: more bluffs.") : !air ? LL("Contre ces fréquences, payer plus rapporte.", "Calling more wins.") : "", airTxt, youTxt2]).filter(Boolean).join(" ");
        // (avec MECH.freq faux, od vaut 0 : la phrase « plus de bluffs » ne sort plus ; le sens vient de la suite de la line)
      } else if (rec > 0) {
        title = LL("Fold plus " + face + aim, "Fold more " + face + aim);
        explain = (W ? [W.S.join(" "), W.xrTxt, youTxt2]
          : [bcNeg || (!d && od < 0) ? LL("Il " + ob + " moins souvent que la GTO (" + xv + ") : son " + ob + " est plus fort, tes mains moyennes perdent à payer.", "He bets less than GTO: his bet is stronger.") : LL("Contre ces fréquences, tes calls les plus faibles perdent.", "Your weakest calls lose."), youTxt2]).filter(Boolean).join(" ");
      } else if (hdT > 0) {
        title = LL("Fold moins " + face + " : tu overfold", "Fold less " + face + ": you over-fold");
        explain = LL("Tu fold " + hF + " contre " + gF + " en GTO, et rien chez lui ne le justifie" + (x ? " : il " + obWhat + " aussi souvent que la GTO (" + xv + ")" : "") + ". Pas de preuve de coût : pas un leak établi. Repère GTO : " + T + " de fold.", "You fold " + hF + " vs " + gF + " at GTO and nothing justifies it.");
      } else if (hdT < 0) {
        title = LL("Fold plus " + face + " : tu paies trop", "Fold more " + face + ": you call too much");
        explain = LL("Tu fold " + hF + " contre " + gF + " en GTO" + (x ? ", alors qu'il " + obWhat + " comme la GTO (" + xv + ")" : "") + " : pas de preuve de coût, pas un leak établi. Repère GTO : " + T + " de fold.", "You fold " + hF + " vs " + gF + " at GTO: your extra calls lose.");
      } else {
        title = LL("Rien à changer ici", "Nothing to change here");
        explain = LL("Ton fold (" + hF + ") est proche de la GTO (" + gF + ") et il joue comme la GTO, ici et plus loin dans le coup.", "Close to GTO on both sides.");
      }
    } else if (kind === "aggr") {
      const nm = name || (info.facing === "none" ? "bet" : "raise");
      // face à son bet, le sizing est le sien : « Raise moins souvent face à son donk 1/3 pot »
      const nmE = info.facing === "none" ? nm + sz : info.facing === "raise" ? "re-raise" + LL(" face à son ", " vs his ") + (info.ip ? "check-raise" : "raise")
        : (info.ip ? "raise" : "check-raise") + LL(" face à son ", " vs his ") + ob + sz;
      const MS = (more) => (more ? LL(" plus souvent", " more") : LL(" moins souvent", " less"));
      const TT = (more) => info.facing === "none" ? cap(nm) + sz + MS(more) + " " + AU_STREET[st]
        : info.facing === "raise" ? "Re-raise" + MS(more) + LL(" face à son ", " vs his ") + (info.ip ? "check-raise" : "raise") + (info.heroPrev ? " (" + LL("ton ", "your ") + info.heroPrev + sz + ")" : "")
          : (info.ip ? "Raise" : "Check-raise") + MS(more) + LL(" face à son ", " vs his ") + ob + sz;
      if (rs) rows.push({ label: LL("Ton ", "Your ") + nm + rb, body: LL("il fold ", "he folds ") + rs + (rb ? "" : LL(" (tous sizings)", " (all sizes)")) + " → ",
        val: od > 0 ? LL("il overfold", "he over-folds") : od < 0 ? LL("il fold moins que la GTO", "he folds less than GTO") : LL("comme la GTO", "like GTO") });
      if (h && hg) rows.push({ label: LL("Toi", "You"), body: LL("ton " + nm + sz + " " + h + " du temps, la GTO " + hg, "your " + nm + " " + h + ", GTO " + hg), val: "" });
      const bs = X && X.size && X.size.b && X.size.b.bluff > 0 ? X.size.b : null;
      const sizeHint = bs && !info.bucket ? LL(" Meilleur sizing pour bluffer : " + BLBL[bs.bk] + " (il fold " + foldVs(bs.fold) + ").", " Best bluff size: " + BLBL[bs.bk] + ".") : "";
      if (rec > 0) {
        title = LL(TT(true) + " : il overfold", cap(nm) + " more: he over-folds");
        explain = LL("Face à ton " + nm + sz + ", il fold " + xg + " : tes bluffs passent plus souvent. Ajoute des airs à ton " + nm + ".", "Your bluffs work more often.") + sizeHint;
      } else if (rec < 0) {
        title = LL(TT(false) + " : il ne fold pas assez", cap(nm) + " less: he does not fold enough");
        explain = LL("Face à ton " + nm + sz + ", il fold seulement " + xg + " : tes bluffs passent moins. Garde ton " + nm + " pour la value.", "Your bluffs work less: keep it for value.");
      } else if (hdT > 0 && info.bucket && has(info.hg) && info.hg < 0.005) {
        title = LL(TT(false) + " : la GTO ne joue pas ce sizing", cap(nm) + " less: GTO never uses this size");
        explain = LL("Tu fais ton " + nmE + " " + h + " du temps, la GTO jamais, et rien chez lui ne le justifie" + (x ? " (il fold " + x + ")" : "") + ". Pas de preuve de coût : pas d'ordre.", "GTO never uses this size.");
      } else if (hdT > 0) {
        title = LL(TT(false) + " : tu en fais trop", cap(nm) + " less: you overdo it");
        explain = LL((h && hg ? "Tu fais ton " + nmE + " " + h + " du temps contre " + hg + " en GTO, et rien" : "Rien") + " chez lui ne le justifie" + (x ? " (il fold " + xv + ")" : "") + " : pas de preuve de coût, pas d'ordre.", "Nothing he does justifies it: your extra bets win nothing.");
      } else if (hdT < 0) {
        title = LL(TT(true) + " : tu n'en fais pas assez", cap(nm) + " more: you underdo it");
        explain = LL((h && hg ? "Tu fais ton " + nmE + " " + h + " du temps contre " + hg + " en GTO, et rien" : "Rien") + " chez lui ne justifie de t'en priver" + (x ? " (il fold " + xv + ")" : "") + " : pas de preuve de coût, pas d'ordre.", "Nothing he does justifies it: go back to GTO.");
      } else {
        title = LL("Rien à changer ici", "Nothing to change here");
        explain = LL((h && hg ? "Ton " + nm + sz + " (" + h + " du temps, GTO " + hg + ")" : "Ton " + nm) + " est proche de la GTO, et il répond comme la GTO.", "Close to GTO on both sides.");
      }
    } else {
      const bn = name || "bet";
      if (rs) rows.push({ label: LL("Après ton check", "After your check"), body: LL("il " + ob + " ", "he bets ") + rs + " → ",
        val: od > 0 ? LL("il bet trop", "he bets too much") : od < 0 ? LL("il bet peu", "he rarely bets") : LL("comme la GTO", "like GTO") });
      if (h && hg) rows.push({ label: LL("Toi", "You"), body: LL("tu checkes " + h + " du temps, la GTO " + hg, "you check " + h + ", GTO " + hg), val: "" });
      const ipx = !!info.ip && st < 3;      // en position : check back, il parle en premier à la street suivante
      if (rec > 0) {
        title = ipx ? LL("Check back plus souvent " + AU_STREET[st] + " : il " + ob + " trop " + AU_STREET[st + 1], "Check back more: he bets too much next street")
          : LL("Check plus souvent " + AU_STREET[st] + " : il bet trop derrière toi", "Check more: he bets too much behind you");
        explain = ipx ? LL("Quand tu check back, il " + ob + " " + AU_STREET[st + 1] + " " + xg + " : laisse-le miser. Check back plus tes mains moyennes et tes bluff-catchers.", "Let him bet.")
          : LL("Après ton check, il " + ob + " " + xg + " : laisse-le miser. Check plus tes mains fortes et tes bluff-catchers.", "Let him bet.");
      } else if (rec < 0) {
        title = ipx ? LL(cap(bn) + " plus souvent " + AU_STREET[st] + " : quand tu check back, il " + ob + " peu " + AU_STREET[st + 1], cap(bn) + " more: he rarely bets after your check back")
          : LL(cap(bn) + " plus souvent " + AU_STREET[st] + " : il ne bet pas assez derrière ton check", cap(bn) + " more: he does not bet enough behind your check");
        explain = ipx ? LL("Quand tu check back, il " + ob + " seulement " + xg + " " + AU_STREET[st + 1] + " : il ne met pas de pression. Mise toi-même ta value et tes bluffs " + AU_STREET[st] + ".", "He puts no pressure: bet yourself.")
          : LL("Après ton check, il " + ob + " seulement " + xg + " : il te laisse des cartes gratuites. Bet toi-même ta value et tes bluffs.", "He gives you free cards: bet yourself.");
      } else if (hdT > 0) {
        title = LL("Check moins souvent " + AU_STREET[st] + " : tu checkes trop", "Check less: you check too much");
        explain = LL((h && hg ? "Tu checkes " + h + " du temps contre " + hg + " en GTO, et il" : "Il") + " joue comme la GTO derrière : rien ne justifie ces checks en plus.", "He plays like GTO behind.");
      } else if (hdT < 0) {
        title = LL("Check plus souvent " + AU_STREET[st] + " : trop de " + bn, "Check more: too many bets");
        explain = LL((h && hg ? "Tu checkes seulement " + h + " du temps contre " + hg + " en GTO, et il" : "Il") + " joue comme la GTO derrière : pas de preuve de coût, pas d'ordre.", "He plays like GTO: your extra bets win nothing.");
      } else {
        title = LL("Rien à changer ici", "Nothing to change here");
        explain = LL("Tu checkes comme la GTO" + (h && hg ? " (" + h + ", GTO " + hg + ")" : "") + ", et il joue comme la GTO derrière.", "Close to GTO on both sides.");
      }
    }
    return vBox(cls, title + ".", explain, warn, rows, note);
  }

  // Verdict quand tes deux décisions (bet ou check) ne rapportent pas pareil avec tes airs : quoi faire, pourquoi en
  // une ou deux phrases, puis ce que rapporte chacune (replié).
  function compareVerdict(kind, cls, rec, X, extra) {
    const E = X.E, st = X.st;
    const name = heroBetName(st, X.line, X.heroRole, E.ip), verb = betVerb(name);
    const topB = (arr) => (arr || []).find((l) => l.type === "bluff") || null;
    const bet = kind === "aggr" ? { v: X.vFirst, top: topB(X.lines) } : { v: X.vOther, top: topB(X.alt) };
    const chk = kind === "aggr" ? { v: X.vOther, top: topB(X.alt) } : { v: X.vFirst, top: topB(X.lines) };
    const chkWins = chk.v > bet.v;
    const rest = (b) => (b.top && Math.abs(b.v - b.top.ev) > 0.05 ? fbb(b.top.ev) + LL(" bb, et ", " bb, and ") + fbb(b.v - b.top.ev) + LL(" bb avec la suite de la line = ", " bb with the rest of the line = ") : "");
    const diffTxt = Math.abs(X.dEV).toFixed(2).replace(".", en() ? "." : ",");
    const foldTxt = (c) => LL("il fold ", "he folds ") + pct(c.a.pct) + " vs GTO " + pct(c.g && c.g.pct);
    const rowBody = (b) => {
      if (!b.top) {
        const u = b === bet ? X.betUse : null, c = u && u.fold;
        const nums = c && c.a && c.g ? foldTxt(c) : "";
        if (b.v < -0.02) return (nums ? nums + LL(" : tes bluffs y perdent → ", ": your bluffs lose → ") : LL("il fold moins que la GTO, tes bluffs y perdent → ", "he folds less than GTO → "));
        return (nums ? nums + LL(", pas d'overfold à exploiter → ", ", no over-fold → ") : LL(b === bet ? "pas d'overfold à exploiter → " : "rien de plus à exploiter ensuite → ", "nothing more to exploit → "));
      }
      const c = b.top.o.fold;
      if (!b.top.path.length) return foldTxt(c) + " → " + rest(b);
      const resp = LL(faceAuBet(b.top.o.bk) + ", ", "facing a " + BLBL[b.top.o.bk] + " bet, ") + foldTxt(c);
      const steps = lineSteps(E, b.top);
      return (steps ? steps + ". " : "") + cap(AU_STREET[b.top.st]) + ", " + resp + " → " + fbb(b.top.per) + LL(" bb par bluff × ", " bb per bluff × ") + pct(b.top.reach) + " = " + rest(b);
    };
    const betSize = bet.top ? (bet.top.path.length ? (bet.top.path[0].bk || null) : bet.top.o.bk) : (X.betUse ? X.betUse.bk : null);
    const sz = betSize ? " " + BLBL[betSize] : "";
    const rowSz = X.bucket ? " " + BLBL[X.bucket] : "";          // la ligne de sizing cliquée
    const row = (label, b, best) => ({ label, body: rowBody(b), val: fbb(b.v) + LL(" bb par spot", " bb per spot"), best, tag: true });
    // sa réponse immédiate à ton bet (au sizing de la line, sinon à ton sizing habituel)
    const imm = bet.top && !bet.top.path.length ? bet.top.o : X.betUse;
    const immTxt = imm && imm.fold && imm.fold.a && imm.fold.g ? foldVs(imm.fold) : null;
    const ct = chk.top, cctx = ct ? pathCtx(ct) : "";
    const chkWhere = ct ? AU_STREET[ct.st] + (cctx ? LL(" après ", " after ") + cctx : "") : "";
    let title, explain;
    if (chkWins) {
      title = LL(cap(name) + rowSz + " moins souvent " + AU_STREET[st] + " : check tes airs" + (ct ? " et bluffe " + LE_STREET[ct.st] : ""), cap(name) + " less: check your air hands");
      if (bet.top && bet.top.ev > 0.02) explain = LL("Il fold un peu trop face à ton " + name + (immTxt ? " (" + immTxt + " en GTO)" : "") + ", mais encore plus " + chkWhere + (ct ? " (" + foldVs(ct.o.fold) + ")" : "") + ". Avec tes airs, attendre rapporte plus : " + fbb(chk.v) + " bb par spot, contre " + fbb(bet.v) + " pour le " + name + ".", "He over-folds to your " + name + ", but even more later.");
      else if (bet.v < -0.02) explain = LL("Face à ton " + name + ", il fold moins que la GTO" + (immTxt ? " (" + immTxt + ")" : "") + " : tes bluffs y perdent." + (ct ? " Il lâche plus " + chkWhere + " (" + foldVs(ct.o.fold) + ") : bluffe plutôt là." : " Garde ton " + name + " pour la value."), "Your bluffs lose here.");
      else explain = LL("Face à ton " + name + ", " + (imm && imm.fold && imm.fold.a && imm.fold.g && Math.abs(imm.fold.a.pct - imm.fold.g.pct) >= 0.03 ? "pas d'overfold net" : "il fold comme la GTO") + (immTxt ? " (" + immTxt + ")" : "") + " : rien à gagner en bluff ici." + (ct ? " Il lâche plus " + chkWhere + " (" + foldVs(ct.o.fold) + ") : c'est là que tes airs rapportent (" + fbb(chk.v) + " bb par spot)." : ""), "Nothing to gain bluffing here.");
    } else {
      const bt = bet.top, multi = bt && bt.path.length > 0;
      title = LL(cap(name) + rowSz + " plus souvent " + AU_STREET[st] + " : " + verb + " tes airs" + (!X.bucket && sz ? " en" + sz : "") + (multi && bt.st > st ? ", et continue " + JUSQU_A[bt.st] : ""), cap(name) + " more: bet your air hands");
      const chkPart = ct && ct.ev > 0.02 ? LL(" Après ton check, il overfold aussi, mais moins.", " After your check he over-folds too, but less.") : "";
      if (multi) explain = LL("Il paie souvent ton " + name + sz + (immTxt ? " (fold " + immTxt + ")" : "") + ", puis lâche " + AU_STREET[bt.st] + (pathCtx(bt) ? " après " + pathCtx(bt) : "") + " (" + foldVs(bt.o.fold) + ")." + chkPart + " Avec tes airs, cette line rapporte " + diffTxt + " bb de plus par spot que le check.", "He calls, then folds later.");
      else explain = LL("Face à ton " + name + sz + ", il fold trop" + (immTxt ? " (" + immTxt + " en GTO)" : "") + " : tes bluffs passent plus souvent." + chkPart + " Avec tes airs, le " + name + " rapporte " + diffTxt + " bb de plus par spot que le check.", "He over-folds: your bluffs work more often.");
    }
    const win = chkWins ? chk : bet;
    const warn = win.top && win.top.o.n < 100 ? LL("À confirmer : cette line ne compte que " + fmtInt(win.top.o.n) + " occ. pour l'instant.", "To confirm: only " + fmtInt(win.top.o.n) + " occurrences so far.") : "";
    let sizeV = "";
    if (kind === "aggr" && X.size && X.size.v && X.size.v.value > 0) {
      const v = X.size.v;
      sizeV = LL("Pour la value : " + BLBL[v.bk] + " (" + faceAu(v.bk) + ", il call ", "Value sizing: " + BLBL[v.bk] + " (he calls ") + pct(v.call.a.pct) + " vs GTO " + pct(v.call.g && v.call.g.pct) + ").";
    }
    return vBox(cls, title + ".", explain, warn, [row(LL("Ton ", "Your ") + name + sz, bet, !chkWins), row("Check " + STREET[st], chk, chkWins)],
      [sizeV, extra].filter(Boolean).join(" "));
  }

  // ---------------------------------------------------------------- Plan d'un nœud bet / check : les lines liées entre elles
  // Méthode, points 2, 9 et 10. À un nœud où tu bets ou checkes, un seul plan pour toute ta range, le même dans le pop-up du
  // bet, de chaque sizing et du check (le check est le complément du bet) :
  //  · tes airs vont là où ils rapportent le plus vs GTO : chaque sizing mesuré (line complète) ou le check et la suite ;
  //  · chaque sizing où tu dévies est jugé : justifié (ok), à corriger (rien ne le justifie, ou dans le mauvais sens), à faire ;
  //  · sa réponse est lue face à toi quand il ne joue pas pareil contre toi et contre les autres (cellule effective) ;
  //  · avec ta range par type de main (tes cartes et celles du bot sont connues) : quelles mains bougent, et sa réponse
  //    après ton check jugée contre ta vraie range de check, pas contre celle de la GTO.
  // Même logique que spots._node_plan (Python) : les listes de leaks et le pop-up disent la même chose.
  const SZ_IN = { S: "en 1/3 pot", M: "en 1/2 pot", L: "en 3/4 pot", XL: "à taille pot", OB: "en overbet" };
  const SZ_IN_EN = { S: "at 1/3 pot", M: "at 1/2 pot", L: "at 3/4 pot", XL: "pot-sized", OB: "as an overbet" };
  const szIn = (b) => (en() ? SZ_IN_EN[b] : SZ_IN[b]) || "";
  function nodePlan(ctx, nd) {
    if (!nd || nd.facing !== "none" || !ctx.mh.gto || !ctx.mh.gto.available) return null;
    let X = null;
    try { X = exploitLines(ctx, nd, { action: "bet" }, null, "plan"); } catch (e) { console.error(e); return null; }
    if (!X || !X.chk) return null;
    const pot = nd.pot_a || 0, thr = Math.max(0.1, 0.02 * pot);
    // un sizing que la GTO ne joue jamais à ce nœud n'a pas de référence : il ne justifie rien
    const never = {};
    nd.rows.forEach((r) => { const c = r.cells.bet; if (c && c.g && c.g.pct !== null && c.g.pct !== undefined && c.g.pct < 0.02) never[r.bucket] = true; });
    const bets = {}, vals = {};
    Object.keys(X.bets).forEach((b) => { if (!never[b]) { bets[b] = X.bets[b]; vals[b] = X.vals[b] || 0; } });
    const vx = X.chk.dv, keys = Object.keys(bets);
    const best = keys.length ? keys.reduce((a, b) => (bets[b].dv > bets[a].dv ? b : a), keys[0]) : null;
    const maxB = best ? bets[best].dv : null;
    const air = best && maxB - vx >= thr ? 1 : (keys.length && vx - maxB >= thr ? -1 : 0);
    const recB = {};
    // les sizings se comparent aussi entre eux (point 2) : une line qui rapporte nettement moins que la meilleure perd ses bets
    keys.forEach((b) => { let r = 0; if (bets[b].dv - vx >= thr) r = 1; else if (vx - bets[b].dv >= thr) r = -1;
      if (MECH.shift && best && b !== best && bets[best].dv - bets[b].dv >= thr) r = -1;
      if ((vals[b] || 0) >= thr) r = 1; recB[b] = r; });
    const st = {};
    nd.rows.forEach((r) => {
      const c = r.cells.bet; if (!c) return;
      const d = sigDir(c.va), rb = recB[r.bucket] || 0;
      st[r.bucket] = { d, dev: d ? c.va.gap : 0, rec: rb, s: d ? (rb === d ? "ok" : "bad") : (rb ? "lead" : "eq"), never: !!never[r.bucket],
        h: c.a ? c.a.pct : null, g: c.g ? c.g.pct : null };
    });
    const sv = Object.values(st);
    const J = sv.filter((x) => x.s === "ok").reduce((a, x) => a + Math.abs(x.dev), 0);
    const U = sv.filter((x) => x.s === "bad").reduce((a, x) => a + Math.abs(x.dev), 0);
    const bc = nd.cols.find((c) => c.action === "bet");
    const dtot = sigDir(bc && bc.va);
    let rec, cls;
    if (!sv.length) { rec = air; cls = rec && dtot ? (rec === dtot ? "ok" : "bad") : (rec ? "lead" : (dtot ? "bad" : "eq")); }
    else if (dtot) {
      // la correction nette est petite devant les écarts : le problème est le sizing, pas la fréquence
      if (U > J) {
        const net = sv.filter((x) => x.s === "bad").reduce((a, x) => a + x.dev, 0); rec = Math.abs(net) >= U / 2 ? (net > 0 ? -1 : 1) : 0; cls = "bad";
        // point 2 : un sizing à jouer plus et un autre moins = un déplacement de sizing, pas de sens pour le total
        if (MECH.shift && sv.some((x) => !x.never && x.rec === 1) && sv.some((x) => !x.never && x.rec === -1)) rec = 0;
      }
      else { rec = dtot; cls = "ok"; }
    } else if (U >= 0.05) { rec = 0; cls = "bad"; }
    else if (air) { rec = air; cls = "lead"; }
    else { rec = 0; cls = "eq"; }
    // m2 : il attaque ton check plus que la GTO (probe, stab, delay c-bet, c-bet) : check plus, avec toutes tes mains.
    // Constat Pio 4 cas sur 4, dont 2 sous les trois hypothèses de composition ; ne pas en conclure que ses attaques en plus sont des bluffs.
    const att = MECH.m2 ? attackAfterCheck(ctx, nd) : null;
    let J2 = J, U2 = U;
    if (att && att.dx >= ATT_MIN) {
      Object.keys(recB).forEach((b) => { recB[b] = -1; });
      sv.forEach((x) => { x.rec = -1; x.s = x.d ? (x.d === -1 ? "ok" : "bad") : "lead"; });
      rec = -1;
      cls = dtot ? (dtot === -1 ? "ok" : "bad") : "lead";
      J2 = sv.filter((x) => x.s === "ok").reduce((a, x) => a + Math.abs(x.dev), 0);
      U2 = sv.filter((x) => x.s === "bad").reduce((a, x) => a + Math.abs(x.dev), 0);
    }
    return { X, thr, pot, vx, bets, vals, best, air, recB, st, J: J2, U: U2, dtot, rec, cls, never, att: att && att.dx >= ATT_MIN ? att : null,
      sizingOnly: sv.length > 0 && !!dtot && cls === "bad" && rec === 0 };
  }
  // son bet juste après ton check (même street si tu es OOP, street suivante si tu es IP), rapproché de la GTO selon ses
  // occurrences : { dx, x, g, n, xs, on } ; null sans preuve (EV). Même calcul que spots._attack_after_check (Python).
  function attackAfterCheck(ctx, nd) {
    const lk = (ctx.mh.links || {})[keyOf(nd)] || { next: {} };
    const k = lk.next && lk.next.check;
    const on = k ? (ctx.mo.nodes || []).find((n) => keyOf(n) === k) : null;
    if (!on || on.facing !== "none") return null;
    const c = ef(on.cols.find((cc) => cc.action === "bet"));
    if (!c || !c.g || !evOk(c)) return null;
    const g = c.g.pct || 0, x = c.a.pct || 0;
    const xs = g + (x - g) * shrinkOf(c, on.street || nd.street);
    return { dx: xs - g, x, g, n: c.a.n, xs, on, key: keyOf(on) };
  }

  // ce qu'il fait juste après ton check (sa probe, son stab ou son bet derrière toi), lu face à toi, et ta range de check
  // contre celle de la GTO (méthode, point 9 : sa réponse se juge contre ta vraie range)
  const SEG_GROUPS = [
    { id: "value", segs: ["value", "top"], fr: "Value (top pair et mieux)", en: "Value (top pair+)", w: "ta value", wen: "your value", pr: "la" },
    { id: "draw", segs: ["draw"], fr: "Gros tirages", en: "Big draws", w: "tes gros tirages", wen: "your big draws", pr: "les" },
    { id: "sdv", segs: ["sdv"], fr: "Mains moyennes", en: "Medium hands", w: "tes mains moyennes", wen: "your medium hands", pr: "les" },
    { id: "air", segs: ["weak_draw", "air"], fr: "Airs et petits tirages", en: "Air and small draws", w: "tes airs", wen: "your air hands", pr: "les" },
  ];
  const sumV = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
  function rangeShares(cnt) {
    const t = sumV(cnt) || 0;
    const f = (ks) => (t ? ks.reduce((a, k) => a + ((cnt || {})[k] || 0), 0) / t : 0);
    return { n: t, weak: f(["air", "weak_draw"]), strong: f(["value", "top"]), mid: f(["sdv"]), draw: f(["draw"]) };
  }
  function checkRead(ctx, nd, comp) {
    const { mh, mo } = ctx;
    const lk = (mh.links || {})[keyOf(nd)] || { next: {} };
    const k = lk.next && lk.next.check;
    const on = k ? (mo.nodes || []).find((n) => keyOf(n) === k) : null;
    if (!on || on.facing !== "none") return null;
    const bc = on.cols.find((c) => c.action === "bet");
    if (!bc || !bc.a || !bc.a.n) return null;
    const e = ef(bc);
    let rng = null;
    if (comp && comp.g && comp.a && comp.a.check && comp.g.check) {
      const H = rangeShares(comp.a.check), G = rangeShares(comp.g.check);
      // plus faible : plus d'airs ; cappée : moins de value (sans moins d'airs) ; plus forte : l'inverse
      const kind = H.n < 30 ? null : (H.weak - G.weak >= 0.05 && H.strong <= G.strong + 0.02) ? "weaker"
        : (G.strong - H.strong >= 0.05 && H.weak >= G.weak - 0.02) ? "capped"
          : ((H.strong - G.strong >= 0.05 && H.weak <= G.weak + 0.02) || (G.weak - H.weak >= 0.05 && H.strong >= G.strong - 0.02)) ? "stronger" : "same";
      rng = { H, G, kind };
    }
    return { on, e, name: oppActLabel(on, "bet", mo.role, mo.ip), d: sigDir(e.va), rng, st: on.street, same: on.street === nd.street };
  }

  // ta range par type de main : pour chaque groupe, toi et la GTO réparties sur check / chaque sizing
  const ACT_ORDER = ["check", "bet:S", "bet:M", "bet:L", "bet:XL", "bet:OB", "bet"];
  const actLbl = (k) => (k === "check" ? "check" : k === "bet" ? "bet" : BLBL[k.split(":")[1]] || k);
  function groupDist(cnt, segs) {
    const out = {}; let t = 0;
    Object.entries(cnt || {}).forEach(([ak, sg]) => { const v = segs.reduce((a, s) => a + ((sg || {})[s] || 0), 0); if (v) { out[ak] = v; t += v; } });
    Object.keys(out).forEach((ak) => { out[ak] /= t || 1; });
    return { d: out, n: t };
  }
  const betShare = (d) => Object.entries(d).filter(([k]) => k !== "check").reduce((a, [, v]) => a + v, 0);
  // plan par groupe de mains (texte), à partir du plan du nœud, de sa réponse après ton check et de ta range
  function segPlan(ctx, nd, P, comp, cr) {
    if (!comp || !comp.g || !comp.a) return null;
    const name = heroBetName(nd.street, nd.line, ctx.mh.role, !!ctx.mh.ip), verb = betVerb(name);
    const ipx = !!ctx.mh.ip;
    const chkW = ipx ? "check back" : "check";
    const probeOver = !!(cr && cr.d > 0 && (!cr.rng || (cr.rng.kind !== "weaker" && cr.rng.kind !== "capped")));
    const out = [];
    SEG_GROUPS.forEach((G) => {
      const h = groupDist(comp.a, G.segs), g = groupDist(comp.g, G.segs);
      if (h.n < 20 || g.n < 50) { out.push({ G, h, g, s: "few" }); return; }
      const hb = betShare(h.d), gb = betShare(g.d);
      let target = null, why = "";
      if (G.id === "air" || G.id === "draw") {
        if (P.air > 0 && P.best) { target = "bet:" + P.best; why = "line"; }
        else if (P.air < 0 && G.id === "air") { target = "check"; why = "line"; }
      } else if (G.id === "sdv") {
        if (probeOver) { target = "check"; why = "probe"; }
      } else if (G.id === "value") {
        const vb = Object.keys(P.vals || {}).filter((b) => (P.vals[b] || 0) >= P.thr).sort((a, b) => P.vals[b] - P.vals[a])[0];
        if (vb) { target = "bet:" + vb; why = "value"; } else if (probeOver) { target = "check"; why = "trap"; }
      }
      // ton sizing principal avec ces mains, et sa réponse à ce sizing (son call vs GTO)
      let mk = null, mv = -1;
      ACT_ORDER.forEach((k) => { if (k === "check" || k === "bet") return; if ((h.d[k] || 0) > mv) { mv = h.d[k] || 0; mk = k; } });
      const bk = mk ? mk.split(":")[1] : null, Bk = bk ? P.bets[bk] : null, call = Bk && Bk.use && Bk.use.call && Bk.use.call.a ? Bk.use.call : null;
      let s, fix = null, reason = "";
      if (target) {
        const ht = h.d[target] || 0, gt = g.d[target] || 0;
        s = ht >= gt + 0.03 ? "ok" : "todo";
      } else {
        const dd = hb - gb;
        if (Math.abs(dd) >= 0.10) {
          fix = dd > 0 ? "check" : "bet";
          // « à corriger » seulement avec une raison mesurée chez lui ; sinon l'écart n'a pas de coût chiffré : « à surveiller »
          if (G.id === "value" && dd > 0 && bk && (P.vals[bk] || 0) <= -P.thr) reason = "paid_less";        // il paie moins : ta value bet gagne moins
          else if (G.id === "value" && dd < 0 && cr && cr.d < 0) reason = "no_probe";                       // il attaque peu ton check : ta value checkée ne gagne rien
          s = reason ? "fix" : "watch";
        } else s = "eq";
      }
      // le sizing où ce groupe dévie le plus (pour dire « surtout en 1/3 pot »)
      let mainK = null, mainD = 0;
      ACT_ORDER.forEach((k) => { if (k === "check") return; const dd = (h.d[k] || 0) - (g.d[k] || 0); if (Math.abs(dd) > Math.abs(mainD)) { mainD = dd; mainK = k; } });
      out.push({ G, h, g, hb, gb, target, why, s, fix, reason, mainK, mainD, bk, call });
    });
    // le titre : l'exploit des airs, puis la plus grosse correction par type de main
    const clauses = [];
    const air = out.find((x) => x.G.id === "air");
    if (air && air.target) clauses.push(air.target === "check" ? LL(cap(chkW) + " tes airs", "Check your air hands") : cap(verb) + LL(" tes airs ", " your air hands ") + szIn(air.target.split(":")[1]));
    const fixes = out.filter((x) => x.s === "fix" || (x.s === "todo" && x.G.id !== "air")).sort((a, b) => Math.abs(b.hb - b.gb) * b.h.n - Math.abs(a.hb - a.gb) * a.h.n);
    // les mains qui vont en check (ou en bet) sont regroupées : « Check plus souvent tes airs et ta value »
    const chkG = [], betG = [], szG = [];
    if (air && air.target === "check") chkG.push(air);
    fixes.slice(0, air && air.target ? 1 : 2).forEach((x) => {
      if ((x.s === "todo" && x.target === "check") || (x.s === "fix" && x.fix === "check")) chkG.push(x);
      else if (x.s === "fix") betG.push(x);
      else szG.push(x);
    });
    const W = (arr) => arr.map((x) => (en() ? x.G.wen : x.G.w)).join(LL(" et ", " and "));
    if (air && air.target && air.target !== "check") { /* clause des airs déjà posée */ } else clauses.length = 0;
    if (chkG.length) clauses.push(LL(chkW + " plus souvent " + W(chkG), "check " + W(chkG) + " more"));
    if (betG.length) clauses.push(LL(verb + " plus souvent " + W(betG), "bet " + W(betG) + " more"));
    szG.forEach((x) => clauses.push(LL(verb + " " + (en() ? x.G.wen : x.G.w) + " " + szIn(x.target.split(":")[1]), "bet " + (en() ? x.G.wen : x.G.w))));
    return { groups: out, title: clauses.length ? cap(clauses.join(", ")) : null, probeOver, chkW, verb };
  }
  // barres empilées : check (vert) puis les sizings du plus petit (rouge clair) au plus gros (rouge foncé), comme GTO Wizard
  const ACT_COLOR = themed({ fold: ["--act-fold", "#5597E9"], check: ["--act-check", "#5DCCA3"], "bet:S": ["--act-s", "#DF825E"], "bet:M": ["--act-m", "#D66547"], "bet:L": ["--act-l", "#CC4434"],
    "bet:XL": ["--act-xl", "#B8282C"], "bet:OB": ["--act-ob", "#A00C2A"], bet: ["--act-l", "#CC4434"] });
  function stackBar(d) {
    const bar = el("div", { class: "rg-bar" });
    ACT_ORDER.forEach((k) => {
      const v = d[k] || 0; if (v < 0.005) return;
      const c = ACT_COLOR[k];
      bar.append(el("div", { class: "rg-seg " + inkOn(c), style: "width:" + (100 * v).toFixed(1) + "%;background:" + c, title: actLbl(k) + " " + pct(v) }, v >= 0.09 ? pct(v) : ""));
    });
    return bar;
  }
  function rangeBlock(ctx, nd, SPn) {
    const box = el("div", { class: "rg" });
    box.append(el("div", { class: "rg-h" }, el("strong", null, LL("Ta range ici, par type de main", "Your range here, by hand type")),
      el("span", { class: "dim small" }, LL(" · toi (en haut) et la GTO (en bas), tes cartes connues", " · you (top) and GTO (bottom)"))));
    const leg = el("div", { class: "rg-leg small dim" });
    ACT_ORDER.forEach((k) => { if (k === "bet") return; leg.append(el("span", null, el("i", { style: "background:" + ACT_COLOR[k] }), actLbl(k))); });
    box.append(leg);
    const chip = { ok: ["ok", LL("tu le fais", "you do it")], todo: ["lead", LL("à faire", "to do")], fix: ["bad", LL("à corriger", "to fix")], watch: ["eq", LL("pas d'ordre", "no order")], eq: ["eq", LL("comme la GTO", "like GTO")], few: ["eq", LL("peu de mains", "few hands")] };
    SPn.groups.forEach((x) => {
      const c = chip[x.s] || chip.eq;
      const w = en() ? x.G.wen : x.G.w;
      let todo = "";
      if (x.target) todo = x.target === "check" ? SPn.chkW : SPn.verb + " " + szIn(x.target.split(":")[1]);
      else if (x.s === "fix") todo = x.fix === "check" ? SPn.chkW + LL(" plus", " more") : SPn.verb + LL(" plus", " more");
      else if (x.s === "watch") todo = LL("écart sans preuve de coût", "gap with no proven cost");
      box.append(el("div", { class: "rg-row" },
        el("div", { class: "rg-lbl" }, el("strong", null, en() ? x.G.en : x.G.fr), el("span", { class: "dim small" }, " " + fmtInt(Math.round(x.h.n)) + LL(" mains", " hands")),
          el("div", null, el("span", { class: "rv-chip " + c[0] }, c[1]), todo ? el("span", { class: "small" }, " → " + todo) : null)),
        el("div", { class: "rg-bars" }, el("div", { class: "rg-who" }, LL("toi", "you")), stackBar(x.h.d), el("div", { class: "rg-who" }, "GTO"), stackBar(x.g.d))));
    });
    return box;
  }

  // la stat cliquée dans le plan du nœud : une ligne en tête (« ✗ Ton c-bet 3/4 pot (7 % vs 13 %) : fais-en plus… ») et le
  // titre court de la stat pour les listes et les post-its
  function planFocus(P, focus, name, chkW, bc, title, SPn) {
    const MS = (more) => (more ? LL(" plus souvent", " more often") : LL(" moins souvent", " less often"));
    if (focus.act === "check") {
      const h = bc && bc.a ? 1 - bc.a.pct : null, g = bc && bc.g ? 1 - bc.g.pct : null;
      const head = title;
      // avec ta range par type de main : quelles mains doivent passer en check (ou en sortir)
      const toChk = SPn ? SPn.groups.filter((x) => (x.s === "fix" && x.fix === "check") || (x.s === "todo" && x.target === "check")) : [];
      // en bet : seulement les mains que tu bets moins que la GTO (un sizing à changer n'est pas un check en moins)
      const fromChk = SPn ? SPn.groups.filter((x) => (x.s === "fix" && x.fix === "bet") || (x.s === "todo" && x.target && x.target !== "check" && x.hb < x.gb)) : [];
      const W = (arr) => arr.map((x) => (en() ? x.G.wen : x.G.w)).join(LL(" et ", " and "));
      const ico = toChk.length || fromChk.length ? "→" : { ok: "✓", bad: "✗", lead: "→", eq: "=" }[P.cls];
      const mix = toChk.length || fromChk.length ? LL("même plan : " + [toChk.length ? chkW + " plus souvent avec " + W(toChk) : "", fromChk.length ? name + " plus souvent avec " + W(fromChk) : ""].filter(Boolean).join(", ") + ".", "same plan.") : null;
      const line = h !== null && g !== null ? ico + " " + LL("Ton " + chkW + " (" + pct(h) + " vs " + pct(g) + " en GTO) est le complément de ton " + name + " : ", "Your " + chkW + " is the complement of your " + name + ": ") +
        (mix || (P.cls === "ok" ? LL("même verdict, bon sens.", "same verdict, right direction.") : P.cls === "bad" ? (P.rec ? LL("même lecture, à tester (" + chkW + MS(P.rec < 0) + ").", "same reading, to try.") : LL("écart vs GTO sans preuve de coût, pas d'ordre.", "gap with no proven cost.")) : P.cls === "lead" ? LL("même verdict, à tester.", "same verdict, to try.") : LL("comme la GTO.", "like GTO."))) : "";
      return { head, line };
    }
    if (!focus.bucket) return { head: title, line: "" };
    const b = focus.bucket, x = P.st[b];
    if (!x) return { head: title, line: "" };
    const nm = cap(name) + " " + BLBL[b];
    const nums = " : " + pct(x.h) + (x.g !== null && x.g !== undefined ? " (GTO " + pct(x.g) + ")" : "");
    const you = LL("Ton ", "Your ") + name + " " + BLBL[b] + nums;
    let head, line;
    if (x.s === "ok") { head = nm + MS(x.d > 0) + (x.d > 0 ? LL(" : ça rapporte", ": it pays") : LL(" : bien vu", ": good")); line = "✓ " + you + LL(". Bon écart estimé.", ". Estimated good gap."); }
    else if (x.s === "bad" && x.never) { head = nm + MS(false) + LL(" : la GTO ne le joue pas", ": GTO never uses it"); line = "= " + you + LL(". La GTO ne joue pas ce sizing. Pas de preuve de coût : pas d'ordre.", ". GTO never uses this size."); }
    else if (x.s === "bad" && x.rec) { head = nm + MS(x.rec > 0) + (x.rec > 0 ? LL(" : il y lâche trop", ": he folds too much there") : LL(" : le " + chkW + " rapporte plus", ": checking earns more")); line = "→ " + you + LL(". À tester : " + (x.rec > 0 ? "fais-en plus." : "fais-en moins."), ". To try."); }
    else if (x.s === "bad") { head = nm + MS(x.d < 0) + LL(" : rien ne le justifie", ": nothing justifies it"); line = "= " + you + LL(". Rien chez lui ne le justifie ni ne le punit : écart sans preuve de coût, pas d'ordre.", ". No measured cost."); }
    else if (x.s === "lead") { head = nm + MS(x.rec > 0) + LL(" : à tester", ": to try"); line = "→ " + you + LL(". À tester : " + (x.rec > 0 ? "fais-en plus." : "fais-en moins."), ". To try."); }
    else { head = title; line = "= " + you + LL(". Comme la GTO.", ". Like GTO."); }
    return { head, line };
  }
  // le verdict du nœud (même boîte pour le bet, chaque sizing et le check) ; comp = ta range par type de main si chargée
  function planVerdict(ctx, nd, P, focus, comp) {
    const { mh } = ctx;
    const st = nd.street, ipx = !!mh.ip;
    const name = heroBetName(st, nd.line, mh.role, ipx), verb = betVerb(name);
    const chkW = ipx && st < 3 ? "check back" : "check";
    const cr = checkRead(ctx, nd, comp);
    const SPn = segPlan(ctx, nd, P, comp, cr);
    const bk = Object.keys(P.bets).sort((a, b) => P.bets[b].dv - P.bets[a].dv);
    const foldTxt = (c) => (c && c.a && c.g ? LL("il fold ", "he folds ") + pct(c.a.pct) + (c.src === "toi" ? LL(" face à toi", " vs you") : "") + " (GTO " + pct(c.g.pct) + ")" : "");
    // une branche : sa réponse immédiate au sizing, puis la suite de la line qui rapporte le plus
    const contOf = (B) => (B.lines || []).filter((l) => l.type === "bluff" && l.path.length).sort((a, b) => b.ev - a.ev)[0] || null;
    const rowBet = (b) => {
      const B = P.bets[b], u = B.use || {}, imm = u.bluff || 0, rest = B.dv - imm - (B.mg || 0), cont = contOf(B);
      const f = u.fold, fg = f && f.a && f.g ? f.a.pct - f.g.pct : 0;
      const nn = !isSig(f && f.va) && Math.abs(fg) >= 0.03 ? LL(" (écart pas encore net : " + fmtInt(u.n) + " occ.)", " (not clear yet)") : "";
      let body = foldTxt(f) + nn + " → " + fbb(imm) + " bb";
      if (u.value && u.value >= 0.05 && u.call) body = LL("value : il paie ", "value: he calls ") + pct(u.call.a.pct) + " vs GTO " + pct(u.call.g && u.call.g.pct) + " → " + fbb(u.value) + LL(" bb par value bet ; airs : ", " bb per value bet; air: ") + body;
      if (Math.abs(rest) > 0.02) body += LL(" ; la suite ", " ; later streets ") + fbb(rest) + " bb";
      if (Math.abs(B.mg || 0) > 0.02) body += LL(" ; marge GTO du bet ", " ; GTO margin ") + fbb(B.mg) + " bb";
      const tip = cont ? LL("La suite : ", "Later: ") + lineSteps(P.X.E, cont) + " ; " + AU_STREET[cont.st] + ", " + faceAuBet(cont.o.bk) + ", " + foldVs(cont.o.fold) : null;
      return { label: cap(name) + " " + BLBL[b], body: body + " = ", val: fbb(B.dv) + LL(" bb par spot", " bb per spot"), best: P.air > 0 && b === P.best, tag: true, focus: focus.act === "bet" && focus.bucket === b, tip };
    };
    const rows = bk.map(rowBet);
    Object.keys(P.never).forEach((b) => { const x = P.st[b]; if (x && x.d > 0) rows.push({ label: cap(name) + " " + BLBL[b], body: LL("la GTO ne joue pas ce sizing (tu le fais " + pct(x.h) + " du temps) : pas de référence, ", "GTO never uses this size: "), val: LL("rien ne le justifie", "nothing justifies it"), focus: focus.bucket === b, dim: true }); });
    const ct = (P.X.chk.lines || []).filter((l) => l.type === "bluff").sort((a, b) => b.ev - a.ev)[0] || null;
    rows.push({ label: cap(chkW) + " " + STREET[st], tip: ct ? lineSteps(P.X.E, ct) + ". " + cap(AU_STREET[ct.st]) + ", " + faceAuBet(ct.o.bk) + ", " + foldVs(ct.o.fold) : null,
      body: (ct ? LL("bluff " + LE_STREET[ct.st] + " (il fold " + pct(ct.o.fold.a.pct) + ", GTO " + pct(ct.o.fold.g && ct.o.fold.g.pct) + ") : ", "bluff later: ") + fbb(ct.per) + LL(" bb par bluff × ", " bb per bluff × ") + pct(ct.reach) + LL(" du temps = ", " of the time = ")
      : (Math.abs(P.vx) > 0.02 && cr && cr.e && cr.e.a && cr.e.g
        ? LL("il " + cr.name + " " + pct(cr.e.a.pct) + " (GTO " + pct(cr.e.g.pct) + ") : tes airs réalisent " + (P.vx > 0 ? "plus" : "moins") + " qu'en GTO → ",
          "behind your check he bets " + pct(cr.e.a.pct) + " vs GTO " + pct(cr.e.g.pct) + ": your air realizes " + (P.vx > 0 ? "more" : "less") + " → ")
        : LL("rien à exploiter ensuite → ", "nothing to exploit later → "))),
      val: fbb(P.vx) + LL(" bb par spot", " bb per spot"), best: P.air < 0, tag: true, focus: focus.act === "check" });
    // le titre : l'action, courte
    let title;
    const sv = P.st;
    const bads = Object.entries(sv).filter(([, x]) => x.s === "bad").sort((a, b) => Math.abs(b[1].dev) - Math.abs(a[1].dev));
    const fixB = bads.filter(([b, x]) => !x.never && !(P.air > 0 && b === P.best));
    const szN = (b) => (b === "OB" ? name + LL(" en overbet", " overbet") : name + " " + BLBL[b]);
    const fixC = fixB.length && P.U >= 0.05 ? (() => { const [b, x] = fixB[0]; const more = x.rec ? x.rec > 0 : x.dev < 0; return LL((more ? "plus de " : "moins de ") + szN(b), (more ? "more " : "less ") + szN(b)); })() : "";
    const vb = Object.keys(P.vals).filter((b) => (P.vals[b] || 0) >= P.thr).sort((a, b) => P.vals[b] - P.vals[a])[0] || null;
    const cl = [];
    if (P.air > 0) cl.push(cap(verb) + LL(" tes airs ", " your air hands ") + szIn(P.best));
    else if (P.air < 0) cl.push(LL(cap(chkW) + " tes airs" + (ct ? " et bluffe " + LE_STREET[ct.st] : ""), "Check your air hands"));
    if (vb && !(P.air > 0 && vb === P.best)) cl.push(LL(verb + " ta value " + szIn(vb) + " (il paie trop)", "value bet " + szIn(vb)));
    if (fixC && cl.length < 2) cl.push(fixC);
    if (SPn && SPn.title) title = SPn.title;
    else if (cl.length) title = cap(cl.join(", "));
    else if (bads.length) { const nb = bads.filter(([, x]) => !x.never); const [b, x] = (nb.length ? nb : bads)[0]; title = LL("Écart vs GTO : " + (x.never ? name + " " + BLBL[b] + " (la GTO ne le joue pas)" : (x.dev > 0 ? "plus de " : "moins de ") + name + " " + BLBL[b] + " que la GTO"), "Gap vs GTO: " + (x.dev > 0 ? "less " : "more ") + name + " " + BLBL[b]); }
    else if (P.dtot) title = LL("Écart vs GTO : tu " + (P.dtot > 0 ? verb + " plus que la GTO" : chkW + " plus que la GTO"), "Gap vs GTO");
    else title = LL("Rien à changer ici", "Nothing to change here");
    // l'explication : un bloc par chose à faire (le titre du bloc = l'action), puis un chiffre par ligne
    const ex = [];
    const bc = nd.cols.find((c) => c.action === "bet");
    const vsG = (h, g) => pct(h) + (g !== null && g !== undefined ? " (GTO " + pct(g) + ")" : "");
    const foldL = (c) => (c && c.a ? vsG(c.a.pct, c.g && c.g.pct) : "");
    const airG = SPn ? SPn.groups.find((x) => x.G.id === "air" && x.s !== "few") : null;
    let airMine = null, airDone = false;
    if (airG && airG.target) {
      const tk = airG.target, tl = tk === "check" ? chkW : szIn(tk.split(":")[1]);
      const inW = tk === "check" ? LL("en ", "") + chkW : szIn(tk.split(":")[1]);
      airMine = [LL("Toi " + inW + " : ", "You " + inW + ": ") + vsG(airG.h.d[tk] || 0, airG.g.d[tk] || 0)];
      if (airG.mainK && airG.mainK !== tk && airG.mainD >= 0.10) airMine.push(LL("Toi " + szIn(airG.mainK.split(":")[1]) + " : ", "You " + szIn(airG.mainK.split(":")[1]) + ": ") + vsG(airG.h.d[airG.mainK], airG.g.d[airG.mainK] || 0));
      airDone = airG.s === "ok";
    }
    if (P.air > 0) {
      const B = P.bets[P.best], u = B.use || {}, cont = contOf(B), l = [];
      l.push(LL("Estimation de l'app : " + fbb(B.dv) + " bb par spot, contre " + fbb(P.vx) + " en " + chkW, fbb(B.dv) + " bb per spot, vs " + fbb(P.vx) + " checking"));
      if ((u.bluff || 0) > 0.02 && u.fold && u.fold.a) l.push(LL("Il fold trop : ", "He over-folds: ") + foldL(u.fold) + (u.n ? " · " + fmtInt(u.n) + " occ." : ""));
      else if (cont) l.push(LL("Il paie, puis fold trop " + AU_STREET[cont.st] + " : ", "He calls, then over-folds later: ") + foldL(cont.o.fold));
      if (airMine) l.push(...airMine);
      ex.push({ h: LL("Tes airs : " + verb + " " + szIn(P.best), "Your air: " + verb + " " + szIn(P.best)), l, ok: airDone });
    } else if (P.air < 0) {
      const l = [LL(fbb(P.vx) + " bb par spot en " + chkW + ", contre " + fbb(P.bets[P.best].dv) + " en " + name + " au mieux", fbb(P.vx) + " bb per spot checking")];
      if (ct) l.push(LL("Il fold trop " + AU_STREET[ct.st] + " : ", "He over-folds later: ") + foldL(ct.o.fold));
      if (airMine) l.push(...airMine);
      ex.push({ h: LL("Tes airs : " + chkW + (ct ? ", puis bluffe " + LE_STREET[ct.st] : ""), "Your air: check"), l, ok: airDone });
    } else ex.push({ h: LL("Tes airs : rien à exploiter", "Your air: nothing to exploit"), l: [LL(cap(name) + " et " + chkW + " rapportent pareil vs GTO", "Betting and checking earn the same")] });
    let probeShown = false;
    if (SPn) {
      // tes autres mains : un bloc par type de main que tu joues autrement que la GTO, avec le pourquoi chiffré
      const wt = (x) => Math.abs((x.hb || 0) - (x.gb || 0)) * x.h.n;
      // d'abord ce qu'il faut changer (les mains du titre), puis les écarts « à surveiller » : 3 blocs au plus
      const pick = (f, k) => SPn.groups.filter((x) => (x.G.id !== "air" || !x.target) && f(x)).sort((a, b) => wt(b) - wt(a)).slice(0, k);
      const act = pick((x) => x.s === "fix" || x.s === "todo", 2), gs = act.concat(pick((x) => x.s === "watch", 3 - act.length));
      const Wd = (x) => cap(en() ? x.G.wen : x.G.w);
      const nmG = (x) => (en() ? x.G.en : x.G.fr.replace(/ \(.*\)$/, ""));
      const probeL = (tail) => (cr && cr.e && cr.e.a ? LL("Derrière ton " + chkW + ", il " + cr.name + " " + vsG(cr.e.a.pct, cr.e.g && cr.e.g.pct) + tail, "Behind your check he bets " + vsG(cr.e.a.pct, cr.e.g && cr.e.g.pct)) : null);
      gs.forEach((x) => {
        const more = x.hb > x.gb, l = [nmG(x) + " : " + verb + " " + vsG(x.hb, x.gb)];
        if (x.s === "todo") {
          if (x.target === "check") {
            l.push(probeL(LL(" : il attaque trop", ": he attacks too much")));
            probeShown = true;
            l.push(x.why === "trap" ? LL("→ Checke ta value pour le piéger", "→ Check your value to trap") : LL("→ Laisse-le miser et paie", "→ Let him bet and call"));
            ex.push({ h: Wd(x) + " : " + chkW + LL(" plus souvent", " more often"), l });
          } else {
            const b = x.target.split(":")[1], c = P.bets[b] && P.bets[b].use && P.bets[b].use.call;
            if (x.why === "value" && c && c.a) l.push(LL("Il paie ton " + name + " " + BLBL[b] + " : " + vsG(c.a.pct, c.g && c.g.pct) + " : ta value y gagne plus qu'en GTO", "He calls your " + BLBL[b] + " bet too much"));
            if (x.why === "line") l.push(LL("Même plan que tes airs", "Same plan as your air"));
            ex.push({ h: Wd(x) + " : " + verb + " " + szIn(b), l: [LL("Toi " + szIn(b) + " : ", "You " + szIn(b) + ": ") + vsG(x.h.d[x.target] || 0, x.g.d[x.target] || 0)].concat(l.slice(1)) });
          }
          return;
        }
        // l'écart sans cible : sa réponse à ton sizing, ce que la GTO fait de ces mains et pourquoi, ce qu'il fait derrière ton check
        const c = x.call;
        if (x.G.id === "value" && c) l.push(LL("Il paie ton " + name + " " + BLBL[x.bk] + " : " + vsG(c.a.pct, c.g && c.g.pct) + (x.reason === "paid_less" ? " : ta value y est moins payée qu'en GTO" : " : ta value y gagne autant qu'en GTO"), "He calls your " + BLBL[x.bk] + " bet " + vsG(c.a.pct, c.g && c.g.pct)));
        if (x.G.id === "value") l.push(more ? LL("Pourquoi la GTO en garde " + pct(1 - x.gb) + " en " + chkW + " : pour protéger son " + chkW + ", sinon il probe sans risque", "GTO checks some value to protect its checking range")
          : LL("La GTO en bet " + pct(x.gb) + " : sa value est payée", "GTO bets its value: it gets paid"));
        else if (x.G.id === "sdv") l.push(more ? LL("Pourquoi la GTO en garde " + pct(1 - x.gb) + " en " + chkW + " : elles vont au showdown sans payer de raise", "GTO checks them to reach showdown cheaply")
          : LL("La GTO en bet " + pct(x.gb) + " : elles sont payées par pire", "GTO bets them for thin value"));
        else l.push(LL("Avec ces mains, " + name + " et " + chkW + " rapportent pareil vs GTO", "Betting and checking earn the same"));
        if (x.G.id !== "draw" && x.G.id !== "air" && !probeShown) { const pl = probeL(cr && cr.d > 0 ? LL(" : il en profite", ": he exploits it") : cr && cr.d < 0 ? LL(" : il attaque peu", ": he rarely attacks") : LL(" : il n'en profite pas", ": he doesn't exploit it")); if (pl) { l.push(pl); probeShown = true; } }
        if (x.s === "fix") {
          l.push(x.reason === "paid_less" ? LL("→ " + cap(chkW) + " plus souvent ta value : bet, elle gagne moins qu'en GTO", "→ Check more value") : LL("→ " + cap(verb) + " plus souvent ta value : checkée, elle ne gagne rien", "→ Bet more value"));
          ex.push({ h: Wd(x) + " : " + (x.fix === "check" ? chkW : verb) + LL(" plus souvent", " more often"), l });
        } else {
          l.push(more ? LL("Pas de preuve de coût : pas un leak. Si son " + (cr ? cr.name : "bet") + " passe au-dessus de la GTO, " + chkW + " plus " + (en() ? x.G.wen : x.G.w) + ".", "No measured cost: not a leak. Watch his attacks behind your check.")
            : LL("Pas de preuve de coût : pas un leak. Si son " + (cr ? cr.name : "bet") + " passe sous la GTO, " + verb + " plus " + (en() ? x.G.wen : x.G.w) + ".", "No measured cost: not a leak."));
          const pr = x.G.pr === "la" ? "la" : "les";
          ex.push({ h: Wd(x) + " : " + (more ? LL("tu " + pr + " " + verb + " plus que la GTO", "you bet them more than GTO") : LL("tu " + pr + " " + chkW + " plus que la GTO", "you check them more than GTO")), l, watch: true });
        }
      });
    }
    if (cr) {
      const rk = cr.rng ? cr.rng.kind : null, e = cr.e;
      const where = cr.same ? "" : cap(AU_STREET[cr.st]) + ", ";
      const his = (where ? where + "il " : "Il ") + cr.name + " " + pct(e.a.pct) + (e.src === "toi" ? LL(" face à toi", " vs you") : "") + (e.g && e.g.pct !== null && e.g.pct !== undefined ? " (GTO " + pct(e.g.pct) + ")" : "");
      const l = [his];
      if (e.src === "toi" && e.o) l.push(LL("Face aux autres : " + pct(e.o.pct) + " (il ne joue pas pareil contre toi)", "Vs others: " + pct(e.o.pct)));
      const rng = rk === "weaker" ? LL("Ta range de " + chkW + " est plus faible que la GTO : " + pct(cr.rng.H.weak) + " d'airs (GTO " + pct(cr.rng.G.weak) + ")", "Your checking range is weaker than GTO's")
        : rk === "capped" ? LL("Ta range de " + chkW + " est cappée : " + pct(cr.rng.H.strong) + " de value (GTO " + pct(cr.rng.G.strong) + ")", "Your checking range is capped")
        : rk === "stronger" ? LL("Ta range de " + chkW + " est plus forte que la GTO : " + pct(cr.rng.H.strong) + " de value (GTO " + pct(cr.rng.G.strong) + ")", "Your checking range is stronger than GTO's") : "";
      const hd = LL("Après ton " + chkW + " : ", "After your check: ");
      if (cr.d > 0 && (rk === "weaker" || rk === "capped")) ex.push({ h: hd + LL("mets plus de " + (rk === "capped" ? "value" : "mains moyennes") + " dans ton " + chkW, "protect your check"), l: l.concat([rng, LL("Il attaque plus, c'est la réponse normale à ta range", "His extra attacks are the normal answer")]) });
      else if (cr.d > 0) ex.push({ h: hd + LL(chkW + " plus tes mains moyennes", "check more medium hands"), l: l.concat(rng ? [rng] : [], [LL("Il attaque plus que la GTO : avant de payer plus large, lis ses showdowns (le pool ne bluffe pas autant que la GTO)", "He attacks more than GTO: read his showdowns before calling wider")]) });
      else if (cr.d < 0) ex.push({ h: hd + LL("ton " + chkW + " prend des cartes gratuites", "your check gets free cards"), l: l.concat(rng ? [rng] : [], [LL("Il attaque peu", "He rarely attacks")]) });
      else if (!probeShown || rng) ex.push({ h: hd + LL("rien à changer", "nothing to change"), l: (probeShown ? [] : l).concat(rng ? [rng] : []) });
    }
    // l'étiquette : bon sens, à ajuster, à tester
    let tag;
    if (P.cls === "ok") tag = P.U >= 0.05 || (SPn && SPn.groups.some((x) => x.s === "fix")) ? { txt: LL("bonne direction, à ajuster", "right direction, adjust"), cls: "lead" } : { txt: LL("tu le fais déjà : continue", "you already do it: keep going"), cls: "ok" };
    else if (P.cls === "lead") tag = { txt: LL("à tester", "to try"), cls: "lead" };
    else tag = null;
    const decisive = P.air > 0 ? (P.bets[P.best].use || {}) : null;
    const warn = decisive && decisive.n && decisive.n < 100 ? LL("À confirmer : sa réponse à ce sizing ne compte que " + fmtInt(decisive.n) + " occ. pour l'instant.", "To confirm: only " + fmtInt(decisive.n) + " occurrences so far.") : "";
    // la stat cliquée (un sizing, ou le check) : sa place dans le plan, en une ligne
    const fh = planFocus(P, focus, name, chkW, bc, title, SPn);
    const boxCls = P.cls === "ok" && tag && tag.cls === "lead" ? "lead" : P.cls;
    const box = vBox(boxCls, title + ".", ex, warn, rows, LL("Par spot = ce que rapporte la line vs GTO avec un air, chaque fois que tu es à ce nœud (ses fréquences sur le chemin). Sa réponse est lue face à toi quand il joue autrement contre toi que contre les autres.", "Per spot = what the line earns vs GTO with an air hand."),
      { tag, lead: fh.line, mid: SPn ? rangeBlock(ctx, nd, SPn) : (comp === undefined && !isMe() ? el("div", { class: "rg rg-wait small dim" }, LL("Ta range par type de main : chargement…", "Your range by hand type: loading…")) : null) });
    box.headTxt = fh.head;
    box.plan = P;
    return box;
  }

  // ---------------------------------------------------------------- Revoir des mains d'une stat
  // Quelques mains du nœud cliqué : tes décisions, ou celles des regs d'en face (mains montrées d'abord), avec les cartes
  // connues, le board, les actions des deux joueurs rue par rue et le résultat. Historique brut à la demande.
  const ACT_SHORT = { check: "check", bet: "bet", call: "call", raise: "raise", fold: "fold" };
  function handItem(h, side) {
    const me = h.players.find((p) => p.player === h.player) || {};
    const other = h.players.find((p) => p.player !== h.player) || {};
    const maxSt = Math.max(1, ...h.actions.map((a) => a.street));
    const bd = (h.board || "").split(" ").filter(Boolean);
    const boardParts = [bd.slice(0, 3), maxSt >= 2 ? bd.slice(3, 4) : [], maxSt >= 3 ? bd.slice(4, 5) : []].filter((x) => x.length);
    const meW = isMe() ? h.player : LL("toi", "you"), otherW = isMe() ? LL("son adversaire", "his opponent") : LL("lui", "him");   // joueur analysé : son pseudo dans la main, puis son adversaire
    const who = (a) => (a.me ? (side === "hero" ? meW : "reg") : (side === "hero" ? otherW : LL("son adversaire", "his opponent"))) + " (" + PLBL(a.pos) + ")";
    const actTxt = (a) => {
      let t = ACT_SHORT[a.action] || a.action;
      if ((a.action === "bet" || a.action === "raise") && a.amount_bb) t += " " + n1(a.amount_bb) + " bb" + (a.size ? " (" + Math.round(100 * a.size) + " %)" : "");
      return t;
    };
    const streets = [1, 2, 3].filter((st) => h.actions.some((a) => a.street === st)).map((st) => {
      const acts = h.actions.filter((a) => a.street === st);
      return el("div", { class: "small" }, el("span", { class: "dim" }, STREET[st].replace(/^./, (x) => x.toUpperCase()) + " (" + n1(acts[0].pot_bb || 0) + " bb) : "),
        ...acts.map((a, i) => el("span", { class: a.me ? "hl-act" : "" }, (i ? " · " : "") + who(a) + " " + actTxt(a))));
    });
    const cardsOf = (p) => (p.cards || "").split(" ").filter(Boolean);
    // le replayer remplace le texte brut (gardé, replié, dans le replayer) ; il s'ouvre sur la décision revue (⚑)
    const rawBox = el("div");
    const rawBtn = el("button", { class: "btn small rp-open", title: LL("rejouer la main comme en jeu", "replay the hand") }, "▶ " + LL("Rejouer", "Replay"));
    rawBtn.onclick = () => openReplayer(h.hand_id, { seq: h.seq, tags: h.leaks ? (h.leaks || []).map(leakTag) : null });
    const net = me.net_bb;
    return el("div", { class: "hand-item" },
      el("div", { class: "row", style: "gap:14px;align-items:center;flex-wrap:wrap" },
        el("div", null, el("div", { class: "tiny dim" }, (side === "hero" ? meW : "reg") + " · " + PLBL(me.position || "")), cardsOf(me).length ? cardsRow(cardsOf(me), true) : el("span", { class: "dim small" }, LL("cartes non montrées", "cards not shown"))),
        el("div", null, el("div", { class: "tiny dim" }, (side === "hero" ? otherW : LL("son adversaire", "opponent")) + " · " + PLBL(other.position || "")), cardsOf(other).length ? cardsRow(cardsOf(other), true) : el("span", { class: "dim small" }, "?")),
        el("div", null, el("div", { class: "tiny dim" }, "Board"), el("div", { class: "row", style: "gap:6px" }, boardParts.map((x) => cardsRow(x, true)))),
        el("div", { class: "num" }, el("div", { class: "tiny dim" }, LL("Résultat", "Result")), el("strong", { class: net > 0 ? "good" : net < 0 ? "bad" : "" }, net === null || net === undefined ? "—" : fbb(net) + " bb")),
        el("div", { class: "tiny dim", style: "margin-left:auto" }, localDT(h.ts) + " · " + siteName(h.site)), rawBtn),
      el("div", { class: "stack", style: "gap:2px" }, streets), rawBox);
  }

  // sources = [{ label, side, node (clé), actions: [{ act, label }], action, bucket, shown }]
  function handsReview(ctx, sources, title) {
    const box = el("div", { class: "stack hands-review" });
    if (title) box.append(el("h3", { class: "sub-title", style: "margin:4px 0 0" }, title));
    const st = { src: 0, action: sources[0].action || "", order: "recent", shown: !!sources[0].shown, offset: 0 };
    const controls = el("div", { class: "row", style: "gap:8px;flex-wrap:wrap;align-items:center" });
    const list = el("div", { class: "stack" });
    const more = el("button", { class: "btn ghost small" }, LL("10 de plus", "10 more"));
    const info = el("span", { class: "dim small" });
    const load = async (append) => {
      const s = sources[st.src];
      if (!append) { st.offset = 0; list.innerHTML = ""; list.append(el("p", { class: "muted small" }, LL("Chargement…", "Loading…"))); }
      const d = await api("/api/spot_hands", Object.assign({ site: state.site, variant: state.variant, pop: "reg", player: ctx.mh.player || "", id: ctx.mh.id, side: s.side, node: s.node, action: st.action, bucket: s.bucket || "", order: st.order, shown: st.shown ? 1 : "", limit: 10, offset: st.offset }, meP()));
      if (!append) list.innerHTML = "";
      if (d.error) { list.append(el("p", { class: "bad small" }, d.error)); return; }
      (d.hands || []).forEach((h) => list.append(handItem(h, s.side)));
      st.offset += (d.hands || []).length;
      info.textContent = fmtInt(Math.min(st.offset, d.total)) + " / " + fmtInt(d.total) + LL(" mains", " hands");
      more.style.display = st.offset < d.total ? "" : "none";
      if (!d.total) list.append(el("p", { class: "muted small" }, LL("Aucune main avec ces filtres.", "No hand with these filters.")));
    };
    more.onclick = () => load(true);
    const render = () => {
      controls.innerHTML = "";
      const s = sources[st.src];
      if (sources.length > 1) controls.append(el("select", { class: "input", style: "width:auto", onchange: (e) => { st.src = Number(e.target.value); const n = sources[st.src]; st.action = n.action || ""; st.shown = !!n.shown; render(); load(false); } },
        sources.map((x, i) => el("option", { value: String(i), selected: i === st.src ? true : null }, x.label))));
      controls.append(pills([{ value: "", label: LL("Toutes", "All") }].concat(s.actions.map((a) => ({ value: a.act, label: a.label }))), st.action, (v) => { st.action = v; render(); load(false); }, true));
      controls.append(el("select", { class: "input", style: "width:auto", onchange: (e) => { st.order = e.target.value; load(false); } },
        [["recent", LL("Récentes", "Recent")], ["pot", LL("Gros pots", "Big pots")], ["random", LL("Au hasard", "Random")]].map(([v, l]) => el("option", { value: v, selected: v === st.order ? true : null }, l))));
      controls.append(el("label", { class: "small row", style: "gap:4px;align-items:center" }, el("input", { type: "checkbox", checked: st.shown ? true : null, onchange: (e) => { st.shown = e.target.checked; load(false); } }), s.side === "hero" ? LL("showdown de l'adversaire", "opponent showed") : LL("mains montrées", "shown hands")));
      controls.append(info);
    };
    // pour toi, « mains montrées » = l'adversaire a montré ses cartes ; côté regs, ce sont les cartes du reg
    render();
    const startBtn = el("button", { class: "btn" }, LL("Voir les mains", "Show hands"));
    startBtn.onclick = () => { startBtn.remove(); box.append(list, more); load(false); };
    box.append(controls, startBtn);
    return box;
  }

  // un clic dans sa vue : sa fréquence et si l'écart est sûr ; si c'est un écart net ou une tendance, ce que ça veut dire
  // et comment l'exploiter (même texte que les cartes), avec ta décision juste avant (verdict chiffré contre lui) ; ses mains
  function openOppHands(ctx, nd, col, bucket, data) {
    const row = bucket ? nd.rows.find((r) => r.bucket === bucket) : null;
    const box = el("div", { class: "stack resp" });
    const whoK = ctx.mh.player, whoL = whoK ? capF(pShort(whoK, ctx.mh.playerLabel)) : LL("Les regs", "Regs");
    box.append(el("div", { class: "resp-title" }, el("h2", null, spotTitle(ctx.mh.label)),
      el("div", { class: "resp-stat" }, whoL + LL(" en ", " in ") + PLBL(ctx.mh.opp) + " · " + statTitle(nd, data, col.action, row ? row.bucket : null))));
    const cell = row ? (row.cells[col.action] || {}) : col;
    box.append(el("p", { class: "small" }, whoL + " : ", el("strong", null, pct(cell.a && cell.a.pct)), (cell.g ? " vs GTO " + pct(cell.g.pct) : "") + " · " + fmtInt(cell.a ? cell.a.n : 0) + " occ. · ", badge(cell.va ? cell.va.verdict : "aucun")));
    const x = (data.gto || {}).available ? collectDev(data, "opp", data.counts || ctx.mh.counts).find((y) => y.nd === nd && y.act === col.action && (y.bucket || null) === (bucket || null)) : null;
    if (x) {
      const T = oppDev(x, data);
      const e = x.e;
      let R = null;
      try { R = readText(oppRead(ctx, x), x, data.role, !!data.ip); } catch (err) { console.error(err); R = null; }
      box.append(el("div", { class: "card flat opp-x stack", style: "gap:6px" },
        el("div", null, el("strong", null, T.what + " : "), el("strong", { class: x.verdict === "net" ? "v-net" : "v-trend" }, pct(x.pct)), el("span", { class: "dim" }, " · GTO " + pct(x.ref)),
          x.eff && e.o ? el("span", { class: "dim" }, LL(" face à toi (" + fmtInt(x.n) + " occ.) · face aux autres ", " vs you · vs others ") + pct(e.o.pct)) : e && e.h && e.h.n >= 30 ? el("span", { class: "dim" }, LL(" · face à toi ", " · vs you ") + pct(e.h.pct) + " (" + fmtInt(e.h.n) + " occ.)") : null,
          e && e.src === "toi" ? el("span", { class: "xp-tag warn" }, LL("il joue autrement face à toi : le leak est lu face à toi", "different vs you")) : null,
          x.verdict === "tendance" ? el("span", { class: "xp-tag" }, LL("tendance", "trend")) : null, x.n < 100 ? el("span", { class: "xp-tag warn" }, LL("à confirmer : ", "to confirm: ") + fmtInt(x.n) + " occ.") : null),
        readNodes(T, R),
        R && R.lines && R.lines.length ? el("p", { class: "dim small", style: "margin:0" }, LL("Chaque ligne est mesurée contre la GTO du même nœud (les streets suivantes, tous sizings confondus) ; seuls ses écarts nets ou tendances changent la conclusion, et un écart vu peu de fois pèse moins (n ÷ (n + 36)). Ce que contient son bet (value ou bluffs) ne se voit qu'à l'abattage : vérifie dans « Revoir ses mains ».", "Each line is measured against GTO at the same node; only clear gaps or trends change the conclusion, and low-sample gaps weigh less.")) : null,
        el("div", { class: "row", style: "gap:8px;flex-wrap:wrap" }, el("button", { class: "btn primary sm", onclick: () => openHeroFor(ctx, x) }, x.nd.facing === "none" && (x.act === "bet" || x.act === "raise") ? LL("Ta réponse à son bet →", "Your response to his bet →") : x.nd.facing === "raise" ? LL("Ton raise →", "Your raise →") : x.nd.facing === "none" ? LL("Ton bet derrière son check →", "Your bet after his check →") : LL("Ton bet juste avant →", "Your bet just before →")),
          el("span", { class: "small dim" }, LL("le verdict de ta décision, chiffré contre " + (whoK ? (pPlural(whoK) ? "eux" : "lui") : "eux") + " : ton fold comparé à la cible, le calcul ligne par ligne", "your decision's verdict against him")))));
    } else {
      const sn = sigNote(cell.a, cell.va);
      const mixed = !row && nd.facing !== "none" && nd.rows.length;     // Overall face à un bet : il se lit sizing par sizing
      if (mixed) box.append(el("p", { class: "small dim" }, (sn ? "Overall : " + sn.charAt(0).toLowerCase() + sn.slice(1) + ". " : "") + overallNote(nd, col).trim()));
      else if (sn) box.append(el("p", { class: "small dim" }, LL("Pas un leak démontré ici : ", "Not a proven leak: ") + sn.charAt(0).toLowerCase() + sn.slice(1) + "."));
    }
    box.append(handsReview(ctx, [{ label: LL("Ses mains", "His hands"), side: "opp", node: keyOf(nd), actions: nodeActions(nd), action: col.action, bucket, shown: true }], LL("Revoir ses mains", "Review his hands")));
    openModal(box);
  }

  function nodeActions(nd) {
    return (nd ? nd.cols : []).map((c) => ({ act: c.action, label: c.letter.split("-").pop() }));
  }

  // ---------------------------------------------------------------- Écarts notables vs GTO (tous les matchups)
  // Un écart notable = ta déviation vs GTO nette ou tendance, d'au moins 5 pts. Badges dans le menu (écarts nets par
  // onglet) et dans la liste des matchups, carte « Tes écarts notables » à l'accueil, bandeau en tête de chaque matchup ;
  // l'icône ↗ ouvre directement le pop-up de la stat.
  // un cache par joueur analysé (toi, ou un alias / groupe…) ; l'accueil, Mes exploits et Sessions restent les tiens
  let gapsCache = {};
  function getGaps(me) {
    const who = me || "hero";
    const key = state.site + "|" + state.variant + "|" + ((state.overview || {}).total_hands || 0);
    const c = gapsCache[who];
    if (!c || c.key !== key) gapsCache[who] = { key, p: api("/api/gaps", Object.assign({ site: state.site, variant: state.variant, pop: "reg" }, who !== "hero" ? { me: who } : {})).catch(() => null) };
    return gapsCache[who].p;
  }
  // leak finding d'un adversaire (alias, groupe, ★, fish, les regs) : un cache par joueur, comme tes écarts
  let oppGapsCache = {};
  function getOppGaps(k) {
    const who = oppWho(k || "reg");
    const key = state.site + "|" + state.variant + "|" + ((state.overview || {}).total_hands || 0);
    const c = oppGapsCache[who];
    if (!c || c.key !== key) oppGapsCache[who] = { key, p: api("/api/opp_gaps", { site: state.site, variant: state.variant, pop: "reg", who }).catch(() => null) };
    return oppGapsCache[who].p;
  }
  let badgesFor = "hero";
  async function paintGapBadges() {
    const want = isOpp() ? "opp:" + state.opp : state.me;
    if (badgesFor !== want) document.querySelectorAll("#nav .nav-badge").forEach((b) => b.remove());   // pas de pastilles d'un autre joueur
    badgesFor = want;
    const g = isOpp() ? await getOppGaps(state.opp) : await getGaps(state.me);
    if (want !== (isOpp() ? "opp:" + state.opp : state.me)) return;   // le joueur choisi a changé entre-temps
    document.querySelectorAll("#nav a[data-screen]").forEach((a) => {
      // même nombre que l'accueil : les leaks vs GTO de l'onglet (écarts que les regs ne justifient pas) ;
      // en mode « l'exploiter » : ses leaks dans l'onglet (pastille bleue)
      const bt = g && g.by_tab ? g.by_tab[a.dataset.screen] : null;
      const n = bt ? (isOpp() ? bt.n : bt.leaks) || 0 : 0;
      let b = a.querySelector(".nav-badge");
      if (!n) { if (b) b.remove(); return; }
      if (!b) { b = el("span", { class: "nav-badge" }); a.append(b); }
      b.classList.toggle("opp", isOpp());
      b.textContent = String(n);
      b.title = isOpp() ? n + LL(" leak(s) " + pDe(state.opp, state.oppLabel) + " dans cet onglet, à exploiter", " leak(s) to exploit in this tab")
        : n + LL(" leak(s) établi(s) dans cet onglet (par Pio ou par le coût vs GTO)", " established leak(s) in this tab");
    });
    // un groupe replié (SRP, P3B) porte la somme de ses onglets
    document.querySelectorAll("#nav .nav-grp").forEach((gr) => {
      const tot = [...gr.querySelectorAll(".nav-sub .nav-badge")].reduce((a, x) => a + (Number(x.textContent) || 0), 0);
      const sm = gr.querySelector(".nav-sum");
      if (!sm) return;
      sm.textContent = tot ? String(tot) : "";
      sm.classList.toggle("opp", isOpp());
    });
  }
  function goToGap(x, keep) {
    // Mes exploits et Sessions parlent de toi face aux regs ; l'accueil suit le joueur choisi (keep)
    if (!keep && (isMe() || isOpp())) { state.me = "hero"; state.meLabel = ""; state.opp = null; state.oppLabel = ""; paintSubjects(); paintGapBadges(); }
    const mk = keep ? spotMemKey(x.tab) : x.tab;
    const mem = spotF[mk] || (spotF[mk] = { view: "hero" });
    mem.mid = x.mid; mem.view = "hero";
    state.focus = { mid: x.mid, node: x.node, action: x.action, bucket: x.bucket || null };
    $("#modal").classList.add("hidden");
    if (location.hash === "#" + x.tab) route(); else location.hash = "#" + x.tab;
  }
  function gapText(x, withMatchup) {
    const nd = { street: x.street, line: x.line, facing: x.facing };
    const name = nodeName(nd, { role: x.role, ip: x.ip });
    const gp = Math.round(100 * x.gap);
    return (withMatchup ? (x.pot_type === "3BP" ? "P3B" : "SRP") + " : " + vsLabel(x.label) + " · " : "") + statTitle(nd, { role: x.role, ip: x.ip }, x.action, x.bucket || null);
  }
  // un écart de la liste des gaps, écrit comme un post-it : le spot, le chemin, l'action à faire (ou à garder)
  function gapPlan(x) {
    const nd = { street: x.street, line: x.line, facing: x.facing };
    const dir = x.cls === "ok" ? (x.gap > 0 ? 1 : -1) : (x.rec || (x.gap > 0 ? -1 : 1));
    const big = planText(Object.assign({}, nd, { action: x.action, bucket: x.bucket || null, role: x.role, ip: !!x.ip, direction: dir }));
    const spot = (x.pot_type === "3BP" ? "P3B" : "SRP") + " : " + vsLabel(x.label) + " · " + STREET_CAP[x.street];
    const path = x.street > 1 || x.facing !== "none" ? cap(storyShort(nd, x.role, !!x.ip, LL("tu", "you"), LL("il", "he"))) : "";
    return { big, spot, path, dir };
  }
  // dans un matchup : les écarts notables de ta vue, en bandeau cliquable, et les cases correspondantes surlignées
  function matchupGaps(ctx) {
    const mh = ctx.mh;
    if (!mh.gto || !mh.gto.available) return [];
    const all = collectDev(mh, "hero", mh.counts).filter((x) => x.refKind !== "regs" && x.ref !== null && x.ref !== undefined && Math.abs(x.gap) >= 0.05 && x.bb100 >= 0.05
      && !(x.nd.facing === "none" && x.act === "check") && !(x.nd.facing !== "none" && x.act === "call") && !(x.nd.facing === "none" && x.bucket && x.ref < 0.02));
    // décision bet / check avec un seul sizing : l'écart du sizing répète celui de l'Overall
    const kept = all.filter((x) => !(x.bucket && x.nd.facing === "none" && all.some((y) => y !== x && !y.bucket && y.nd === x.nd && y.act === x.act && Math.abs(y.gap - x.gap) < 0.01)));
    kept.forEach((x) => { try { const c = x.nd.cols.find((cc) => cc.action === x.act); const an = analyzeLv(ctx, x.nd, c, x.bucket || null); x.cls = an.cls; x.rec = an.rec || 0; x.proof = an.proof || null; x.head = an.fv ? an.fv.headTxt : null; x.skip = !!an.sizingOnly; } catch (e) { x.cls = null; x.rec = 0; } });
    // un calcul Pio prime sur l'estimation de l'app : même sens que la stratégie calculée = bon exploit, sens inverse = leak
    if (pioOn(ctx.pio)) kept.forEach((x) => { const j = pioJudge(ctx.pio, x.nd, x.act, x.bucket || null, x.gap, x.pct); if (j && (j.st === "same" || j.st === "opp")) { x.cls = j.st === "same" ? "ok" : "bad"; x.head = pioHead(j); x.skip = false; x.pio = j.st; } });
    // le niveau de preuve de chaque écart, et son titre : un ordre seulement s'il est établi par Pio
    const ht = (mh.counts || {}).hero_total || 0;
    kept.forEach((x) => {
      x.lvl = lvlOf(x.rec, x.pio);
      // v0.4.40 : le coût de ton écart contre la GTO ; sans raison mesurée chez lui, un coût solide est un leak chiffré
      x.cost = x.nd.cost ? costItem(x.nd.cost, x.nd, x.act, x.bucket, x.gap, x.n, ht) : null;
      if (x.lvl === "watch" && !x.skip) {
        const cl = costLevel(x.cost, x.n, x.verdict);
        if (cl) { x.cls = "bad"; x.rec = x.gap > 0 ? -1 : 1; x.lvl = cl === "thin" ? "test" : "cout"; x.proof = cl; x.cost.order = true; }
      }
      // v0.5 : le simulateur chiffre ton écart contre tes regs ; sous 0,05 bb/100 même au pire, il est « sans enjeu »
      if (x.lvl === "test" || x.lvl === "watch") { const sv = simVerdict(mh.simul, x); if (sv) { x.sim = sv; if (sv.level === "sans_enjeu") { x.lvl = "sans"; x.proof = null; } } }
      if (x.lvl === "cout") x.head = COST_HEAD(x);
      else if (x.lvl === "test") x.head = (x.cls === "ok" ? LL("À tester : bon écart estimé, ", "To try: estimated good gap, ") : proofOf(x.proof).head) + lowF(x.lvl === "test" && x.cost && x.cost.order ? COST_HEAD(x) : (x.head || ""));
      else if (x.lvl === "watch") x.head = WATCH_HEAD();
      else if (x.lvl === "sans") x.head = SANS_HEAD(x.sim);
    });
    // décision bet / check dont le problème est le sizing : les lignes par sizing le disent, pas l'Overall
    return kept.filter((x) => !x.skip);
  }
  function markGaps(box, gs) {
    gs.forEach((x) => {
      const td = box.querySelector('td[data-gk="' + keyOf(x.nd) + "|" + x.act + "|" + (x.bucket || "") + '"]');
      if (!td) return;
      const tone = toneOf(x), ok = tone === "ok";
      if (tone === "watch") return;                              // v0.4.41 : sans coût mesuré, pas de cadre (pas d'étiquette)
      td.classList.add("gap-hl", tone);
      if (tone === "test") return;                               // pas de drapeau de leak sur la carte du nœud sans preuve
      const card = td.closest(".nd");
      if (!card) return;
      const head = card.querySelector(".nd-head strong");
      const flag = head && head.querySelector(".gap-flag");
      if (ok) {
        if (card.classList.contains("has-gap") || card.classList.contains("has-good")) return;
        card.classList.add("has-good");
        if (head) head.prepend(el("span", { class: "gap-flag ok", title: LL("bon écart vs GTO (exploit)", "good gap") }, "✓ "));
      } else {
        card.classList.remove("has-good");
        card.classList.add("has-gap");
        if (flag) flag.remove();
        if (head && !head.querySelector(".gap-flag.net")) head.prepend(el("span", { class: "gap-flag net", title: LL("leak vs GTO", "leak vs GTO") }, "⚑ "));
      }
    });
  }


  // ---------------------------------------------------------------- Mains du jour à revoir
  // Tes mains du dernier jour importé jouées dans un spot où tu as un leak (rouge), dans le sens du leak, plus gros pots d'abord.
  function leakTag(l) {
    const gp = Math.round(100 * l.gap);
    return el("button", { class: "gap-chip leak", title: LL("Ouvrir la stat", "Open the stat"), onclick: () => goToGap(l) },
      "⚑ " + gapText(l, true) + " · " + pct(l.pct) + " vs GTO " + pct(l.gto) + " (" + (gp > 0 ? "+" : "") + gp + " pts) ↗");
  }
  function dailyItem(h) {
    return el("div", { class: "stack", style: "gap:4px" }, el("div", { class: "row", style: "gap:6px;flex-wrap:wrap" }, (h.leaks || []).map(leakTag)), handItem(h, "hero"));
  }

  // ---------------------------------------------------------------- Ajouter un exploit (depuis le pop-up)
  function suggestDir(kind, hd, od, ds) {
    if (kind === "def") {          // on suit ton fold
      if (od) return -od;           // il bet plus → fold moins
      if (ds) return ds > 0 ? -1 : 1;
      return hd ? -hd : 0;
    }
    if (od) return od;              // il fold trop → bet plus ; il bet trop derrière ton check → check plus
    if (ds) return ds > 0 ? 1 : -1;
    return hd ? -hd : 0;
  }

  function addExploitForm(ctx, nd, col, row, kind, hd, od, ds, reason, name, street, opts) {
    const { mh } = ctx;
    const trackAct = kind === "def" ? "fold" : col.action;
    const tcol = nd.cols.find((c) => c.action === trackAct) || col;
    const tcell = row ? (row.cells[trackAct] || {}) : tcol;
    const letter = tcol.letter.split("-").pop();
    let dir = (opts && opts.dir) || suggestDir(kind, hd, od, ds) || 1;
    const ref = tcell.g ? tcell.g.pct : (tcell.a ? tcell.a.pct : null);
    const tgt0 = opts && opts.target !== null && opts.target !== undefined ? opts.target : (ref === null || ref === undefined ? null : Math.max(0, Math.min(1, ref + dir * 0.05)));
    const wrap = el("div", { class: "add-ex" });
    const open = el("button", { class: "btn primary" }, LL("+ Ajouter à mes exploits", "+ Add to my exploits"));
    const dirSel = el("select", { class: "input", style: "width:auto" }, el("option", { value: "1" }, LL("plus de ", "more ") + letter), el("option", { value: "-1" }, LL("moins de ", "less ") + letter));
    dirSel.value = String(dir);
    const tgt = el("input", { type: "number", min: "0", max: "100", step: "1", value: tgt0 === null ? "" : String(Math.round(100 * tgt0)), style: "width:70px" });
    const note = el("input", { type: "text", placeholder: LL("note (facultatif)", "note (optional)"), style: "flex:1;min-width:160px;width:auto" });
    const save = el("button", { class: "btn primary" }, LL("Enregistrer", "Save"));
    const form = el("div", { class: "row hidden", style: "gap:8px;flex-wrap:wrap;align-items:center" },
      el("span", { class: "small" }, LL("Objectif : ", "Goal: ")), dirSel, el("span", { class: "small" }, LL("cible", "target")), tgt, el("span", { class: "small" }, "%"), note, save);
    open.onclick = () => { form.classList.remove("hidden"); open.classList.add("hidden"); };
    save.onclick = async () => {
      save.disabled = true;
      const label = mh.label.split(" · ")[0] + " · " + mh.label.split(" · ")[1] + " · " + street + " · " + name + " · " + letter + (row ? " · " + row.label : "");
      const res = await api("/api/myexploits/add", null, {
        mid: mh.id, node: keyOf(nd), action: trackAct, bucket: row ? row.bucket : null, letter,
        direction: Number(dirSel.value), target: tgt.value === "" ? null : Number(tgt.value) / 100, label, note: note.value || "",
        plan: opts && opts.plan ? opts.plan : null, why: opts && opts.why ? opts.why : null, spot: opts && opts.spot ? opts.spot : null,
        gto: tcell.g ? tcell.g.pct : null, baseline: tcell.a ? { pct: tcell.a.pct, n: tcell.a.n } : null, reason,
      });
      if (res && res.id) { wrap.innerHTML = ""; wrap.append(el("p", { class: "small" }, "✓ " + LL("Ajouté à Mes exploits. Le débrief se fait à chaque import de mains.", "Added to My exploits."), " ", el("a", { href: "#exploits", onclick: () => $("#modal").classList.add("hidden") }, LL("Voir →", "See →")))); }
      else { save.disabled = false; toast((res && res.error) || "Erreur"); }
    };
    wrap.append(open, form);
    return wrap;
  }

  // ---------------------------------------------------------------- Onglet Mes exploits : plan de session et débrief
  // Un post-it par exploit actif : le spot, l'action en gros, la cible, et où tu en es. Se relit en 10 secondes.
  // le texte d'un exploit enregistré : le spot, le chemin, l'action en gros, le comment (aussi pour les exploits
  // enregistrés avant la v0.4.14, qui n'avaient que « Plus de B »)
  function exploitText(x) {
    const nd = nodeOf(x.node);
    const has = x.role === "pfr" || x.role === "pfc";
    const info = Object.assign({}, nd, { action: x.action, bucket: x.bucket || null, role: x.role, ip: !!x.ip, direction: x.direction });
    const saved = (x.plan || "").trim().replace(/\.$/, "");
    let big = "", how = "";
    if (saved && !/^Rien à changer/i.test(saved)) {
      const k = saved.indexOf(" : ");
      big = k > 0 ? saved.slice(0, k) : saved; how = k > 0 ? saved.slice(k + 3) : "";
    } else if (has) big = planText(info);
    else big = (x.direction > 0 ? LL("Plus de ", "More ") : LL("Moins de ", "Less ")) + (x.letter || x.action);
    const mlabel = x.mlabel || (x.label || "").split(" · ").slice(0, 2).join(" · ");
    const spot = spotTitle(mlabel) + " · " + STREET_CAP[nd.street];
    const path = has && (nd.street > 1 || nd.facing !== "none") ? cap(storyShort(nd, x.role, !!x.ip, LL("tu", "you"), LL("il", "he"))) : "";
    return { big: cap(big), how, spot, path };
  }
  // Un post-it : le spot, l'action en gros, ta fréquence face à la cible (barre), où tu en es. Se relit en 10 secondes.
  function postIt(x) {
    const v = x.verdict || {};
    const T = exploitText(x);
    const st = v.state === "ok" ? "ok" : v.state === "progress" ? "progress" : v.state === "bad" ? "bad" : v.state === "early" ? "early" : "none";
    const after = x.after && x.after.n ? x.after : null;
    const now = after || x.baseline || null;
    const has = (y) => y !== null && y !== undefined;
    const tgt = has(x.target) ? x.target : null;
    const day = (x.created_at || "").slice(0, 10).split("-").reverse().join("/");
    const stTxt = st === "ok" ? LL("✓ Appliqué", "✓ Applied") + " · " + fmtInt(after.n) + " spots"
      : st === "progress" ? LL("→ En progrès", "→ Improving") + " · " + fmtInt(after.n) + " spots"
      : st === "bad" ? LL("✗ Pas encore appliqué", "✗ Not applied yet") + " · " + fmtInt(after.n) + " spots"
      : st === "early" ? LL("… Trop tôt : ", "… Too early: ") + fmtInt(after ? after.n : 0) + LL(" spot(s) sur 15", " spot(s) of 15")
      : LL("Aucune main jouée depuis l'ajout", "No hand played since added") + (day ? " (" + day + ")" : "");
    // barre : ta fréquence (avant l'ajout tant qu'il n'y a pas de main depuis) et la cible
    let bar = null;
    if (now && has(now.pct) && tgt !== null) {
      const max = Math.min(1, Math.max(0.1, now.pct, tgt, x.gto || 0) * 1.35);
      const ok = x.direction > 0 ? now.pct >= tgt - 0.02 : now.pct <= tgt + 0.02;
      bar = el("div", { class: "pi-bar" },
        el("div", { class: "pi-track" }, el("div", { class: "pi-fill " + (ok ? "ok" : "bad"), style: "width:" + Math.min(100, 100 * now.pct / max) + "%" }),
          el("div", { class: "pi-tgt", style: "left:" + Math.min(100, 100 * tgt / max) + "%", title: LL("cible", "target") })),
        el("div", { class: "pi-nums" }, el("span", null, (after ? LL("toi ", "you ") : LL("toi avant ", "you before ")) + pct(now.pct)),
          el("span", null, LL("cible ", "target ") + (x.direction > 0 ? "≥ " : "≤ ") + Math.round(100 * tgt) + " %")));
    }
    return el("div", { class: "postit " + st },
      el("div", { class: "pi-spot" }, T.spot),
      T.path ? el("div", { class: "pi-path" }, T.path) : null,
      el("div", { class: "pi-act" }, T.big),
      T.how ? el("div", { class: "pi-how" }, cap(T.how)) : null,
      bar,
      x.note ? el("div", { class: "pi-note" }, x.note) : null,
      el("div", { class: "pi-state " + st }, stTxt));
  }

  async function exploitsScreen(seq) {
    setTitle(LL("Mes exploits", "My exploits"), LL("Ton plan de session : à relire avant de jouer, en 10 secondes", "Your session plan: read it before playing"));
    const d = await api("/api/myexploits", { site: state.site, variant: state.variant, pop: "reg" });
    if (!alive(seq)) return;
    const items = d.items || [];
    if (!items.length) {
      // pas encore d'exploit : les plus gros leaks en suggestion, à ouvrir pour les ajouter
      const box = el("div", { class: "card stack" }, el("h2", null, LL("Plan de session", "Session plan")),
        el("p", { class: "muted" }, LL("Pas encore de post-it. Ouvre une stat (une case de la colonne TOI dans un onglet de spot), lis le verdict, puis « + Ajouter à mes exploits ».", "No post-it yet. Open a stat, read the verdict, then « + Add to my exploits ».")));
      content(box);
      const g = await getGaps();
      if (!alive(seq) || !g || !g.leaks || !g.leaks.length) return;
      box.append(el("h3", { class: "sub-title", style: "margin:6px 0 0" }, LL("Par où commencer : tes 3 plus gros leaks", "Where to start: your 3 biggest leaks")),
        el("div", { class: "postits" }, g.leaks.slice(0, 3).map((x) => { const T = gapPlan(x); return el("button", { class: "postit suggest", onclick: () => goToGap(x) },
          el("div", { class: "pi-spot" }, T.spot),
          T.path ? el("div", { class: "pi-path" }, T.path) : null,
          el("div", { class: "pi-act" }, T.big),
          el("div", { class: "pi-how" }, LL("toi ", "you ") + pct(x.pct) + " · GTO " + pct(x.gto)),
          el("div", { class: "pi-state none" }, LL("Ouvrir la stat et l'ajouter →", "Open the stat and add it →"))); })));
      return;
    }
    const active = items.filter((x) => x.status === "actif");
    const goal = (x) => (x.direction > 0 ? LL("plus de ", "more ") : LL("moins de ", "less ")) + (x.letter || x.action) + (x.target !== null && x.target !== undefined ? " (" + LL("cible ", "target ") + (x.direction > 0 ? "≥ " : "≤ ") + Math.round(100 * x.target) + " %)" : "");
    const why = (x) => x.reason && x.reason.regs !== null && x.reason.regs !== undefined ? LL("regs ", "regs ") + (x.reason.letter || x.reason.action) + " " + pct(x.reason.regs) + (x.reason.gto !== null && x.reason.gto !== undefined ? " vs GTO " + pct(x.reason.gto) : "") : "";
    const stIco = { ok: "✓", progress: "→", bad: "✗", early: "…", none: "·", info: "·" };
    const stCls = { ok: "v-ok", progress: "v-trend", bad: "v-net" };
    // résultat depuis le nœud (bb par spot) : lu seulement sur l'ensemble depuis l'ajout, jamais jour par jour
    const bbs = (v) => (v === null || v === undefined) ? "—" : (v > 0 ? "+" : "") + Number(v).toFixed(2).replace(".", en() ? "." : ",");
    const gainCell = (x) => {
      const a = x.gain_after || {}, b = x.gain_before || {}, vg = x.verdict_gain || {};
      if (!a.n) return el("span", { class: "dim" }, "—");
      if (a.n < 50) return el("span", { class: "dim", title: vg.text || "" }, fmtInt(a.n) + " / 50 spots");
      return el("div", { title: vg.text || "" }, el("span", { class: stCls[vg.state] || "" }, bbs(a.mean)), el("sub", null, " " + fmtInt(a.n)),
        b.n ? el("div", { class: "small dim" }, LL("avant ", "before ") + bbs(b.mean)) : null);
    };
    // plan de session : les post-its des exploits actifs
    const plan = el("div", { class: "card stack" }, el("h2", null, LL("Plan de session", "Session plan"), el("span", { class: "sub" }, LL("à relire avant de jouer, pas pendant (les rooms interdisent les aides en jeu)", "read before playing, not during"))),
      active.length ? el("div", { class: "postits" }, active.map(postIt)) : el("p", { class: "muted" }, LL("Aucun exploit actif.", "No active exploit.")));
    // débrief
    const dayLbl = d.last_day ? d.last_day.split("-").reverse().join("/") : "—";
    const rows = items.map((x) => el("tr", { class: x.status !== "actif" ? "dim" : "" },
      el("td", null, el("div", null, starPos(x.label)), el("div", { class: "small dim" }, goal(x))),
      el("td", { class: "num nowrap" }, x.last_day ? el("span", { class: stCls[x.verdict_day.state] || "" }, x.verdict_day.text) : el("span", { class: "dim" }, "—")),
      el("td", { class: "num nowrap" }, x.after ? fmtInt(x.after.n) + " · " + pct(x.after.pct) : "—"),
      el("td", { class: "num nowrap dim" }, x.before ? fmtInt(x.before.n) + " · " + pct(x.before.pct) : "—"),
      el("td", { class: "small" }, x.verdict ? el("span", { class: stCls[x.verdict.state] || "" }, (stIco[x.verdict.state] || "") + " " + x.verdict.text) : (x.error || "")),
      el("td", { class: "small" }, x.regs_after ? el("span", { class: stCls[x.regs_after.state] || "dim" }, x.regs_after.text) : el("span", { class: "dim" }, "—")),
      el("td", { class: "num nowrap" }, gainCell(x))));
    const debrief = el("div", { class: "card stack" }, el("h2", null, LL("Débrief", "Debrief"), el("span", { class: "sub" }, LL("dernier jour importé : ", "last imported day: ") + dayLbl)),
      el("div", { class: "tscroll" }, el("table", { class: "t devt" }, el("thead", null, el("tr", null, ["Exploit", { l: LL("Dernier jour", "Last day"), c: "num" }, { l: LL("Depuis l'ajout (n · %)", "Since added (n · %)"), c: "num" }, { l: LL("Avant (n · %)", "Before (n · %)"), c: "num" }, LL("Ajusté ?", "Adjusted?"), LL("Sa déviation tient ?", "Does his deviation hold?"), { l: LL("Résultat depuis le nœud (bb/spot)", "Result from the node (bb/spot)"), c: "num" }].map((h) => el("th", { class: typeof h === "object" ? h.c : "" }, typeof h === "object" ? h.l : h)))), el("tbody", null, rows))),
      el("p", { class: "dim small", style: "margin:0" }, LL("Depuis l'ajout = les mains jouées après la dernière main présente au moment où tu as enregistré l'exploit. Verdict à partir de 15 occasions ; la déviation des regs se vérifie sur 50 cas. Résultat depuis le nœud = ce que tu gagnes ou perds à partir de cette décision (ce qui était déjà au pot avant n'est pas compté), all-in ajustés à l'équité quand les deux mains sont connues ; lu sur au moins 50 spots, jamais sur une session.", "Since added = hands played after the last hand present when you saved the exploit. Result from the node = what you win or lose from that decision on, all-in adjusted; read on 50+ spots, never on one session.")));
    // détail par exploit : 7 derniers jours, statut, note
    const detail = el("div", { class: "card stack" }, el("h2", null, LL("Détail et réglages", "Details and settings")));
    items.forEach((x) => {
      const st = el("select", { class: "input", style: "width:auto" }, ["actif", "validé", "abandonné"].map((v) => el("option", { value: v }, v)));
      st.value = x.status || "actif";
      st.onchange = async () => { await api("/api/myexploits/update", null, { id: x.id, status: st.value }); route(); };
      const del = el("button", { class: "btn ghost" }, LL("Supprimer", "Delete"));
      del.onclick = async () => { if (del.dataset.c) { await api("/api/myexploits/delete", null, { id: x.id }); route(); } else { del.dataset.c = "1"; del.textContent = LL("Confirmer la suppression", "Confirm delete"); } };
      const days = (x.days || []).slice().reverse();
      detail.append(el("div", { class: "nd" }, el("div", { class: "nd-head" }, el("strong", null, starPos(x.label)), el("span", { class: "muted small" }, LL("ajouté le ", "added ") + (x.created_at || "") + " · " + goal(x) + (x.note ? " · " + x.note : ""))),
        days.length ? el("div", { class: "tscroll" }, el("table", { class: "t" }, el("thead", null, el("tr", null, el("th", null, LL("Jour", "Day")), days.map((dd) => el("th", { class: "num" }, dd.day.slice(5).split("-").reverse().join("/"))))),
          el("tbody", null, el("tr", null, el("td", null, x.letter || x.action), days.map((dd) => el("td", { class: "num" }, el("span", null, pct(dd.pct)), el("sub", null, " " + fmtInt(dd.n)))))))) : el("p", { class: "dim small" }, LL("Pas encore de spot.", "No spot yet.")),
        x.verdict_gain && x.verdict_gain.state !== "none" ? el("p", { class: "small", style: "margin:0" }, el("span", { class: stCls[x.verdict_gain.state] || "" }, x.verdict_gain.text),
          (x.gain_after && x.gain_after.allin_adjusted) || (x.gain_before && x.gain_before.allin_adjusted) ? el("span", { class: "dim" }, LL(" · all-in ajustés : ", " · all-in adjusted: ") + fmtInt((x.gain_after || {}).allin_adjusted || 0) + LL(" depuis, ", " since, ") + fmtInt((x.gain_before || {}).allin_adjusted || 0) + LL(" avant", " before")) : null) : null,
        el("div", { class: "row", style: "gap:8px" }, el("span", { class: "small" }, LL("Statut", "Status")), st, del)));
    });
    // le suivi chiffré reste disponible, replié sous les post-its
    content(plan, el("details", { class: "card more-follow" }, el("summary", null, LL("Suivi détaillé : débrief, 7 derniers jours, réglages", "Detailed follow-up")), el("div", { class: "stack", style: "margin-top:12px" }, debrief, detail)));
  }

  // ---------------------------------------------------------------- Préflop (matrices validées : open, défense, openeur vs 3-bet, vs limp, vs 4-bet)
  async function preflopScreen(seq) {
    const ov = state.overview || await refreshOverview();
    // le joueur lu dans la colonne : toi, le joueur analysé à ta place, ou l'adversaire que tu exploites (son préflop)
    const pk = isMe() ? state.me : isOpp() ? oppWho(state.opp) : "hero";
    const pName = isMe() ? meShort() : isOpp() ? oppShort() : "";
    const pColL = isMe() ? meCol() : isOpp() ? oppCol() : LL("TOI", "YOU");
    setTitle("Préflop", pk !== "hero" ? LL("Les fréquences préflop " + (isMe() ? deMe() : pDe(state.opp, state.oppLabel)) + " face aux autres regs, position par position · tables HU exclues", pName + "'s preflop frequencies vs the other regs")
      : LL("Tes fréquences préflop face aux regs, position par position · tables HU exclues", "Your preflop frequencies vs regs, by position · HU tables excluded"), subjectPicker("preflop"));
    if (!ov.total_hands) return content(el("div", { class: "card muted" }, t("home.empty")));
    const m = await api("/api/preflop_matrix", { site: state.site, variant: state.variant, pop: "reg", a: pk });
    if (!alive(seq)) return;
    const LET = { raise: "R", call: "C", fold: "F", check: "X" };
    const G = (m.gto && m.gto.available && m.gto) || null;
    // un tableau : par action, TOI | REGS, et la GTO du bot (≈) là où il joue la ligne ; un clic sur une ligne ouvre les ranges
    const mt = (kind, title, subtitle, rows, callLetter) => {
      if (!rows || !rows.length) return null;
      const first = rows.find((r) => r.cells);
      if (!first) return null;
      const acts = first.cells.map((c) => c.action);
      const gk = (G && G[kind]) || {};
      const gOf = (r, a) => (gk[r.key] || {})[a] || null;
      const hasG = {};
      acts.forEach((a) => { hasG[a] = rows.some((r) => r.cells && gOf(r, a)); });
      const nCols = acts.reduce((n, a) => n + 2 + (hasG[a] ? 1 : 0), 0);
      const th = el("tr", null, el("th", null, "")), th2 = el("tr", null, el("th", null, ""));
      acts.forEach((a) => { th.append(el("th", { colspan: 2 + (hasG[a] ? 1 : 0), class: "nd-act" }, a === "call" && callLetter ? callLetter : LET[a])); th2.append(el("th", { class: "num dim", title: pName || null }, pColL), el("th", { class: "num dim" }, "REGS"));
        if (hasG[a]) th2.append(el("th", { class: "num dim gto-h", title: G.src === "gtow" ? LL("GTO Wizard : " + G.source, "GTO Wizard: " + G.source) : LL("La fréquence du bot dans cette ligne, lue dans ses fichiers de mains : une estimation (≈)", "The bot's frequency in this line: an estimate (≈)") }, "GTO")); });
      const ct = (cell, cls) => el("td", { class: "num " + (cls || "") }, cell && cell.pct != null && cell.n ? [el("span", null, cell.pct * 100 >= 9.5 || cell.pct === 0 ? Math.round(cell.pct * 100) : (cell.pct * 100).toFixed(1)), el("sub", null, " " + fmtInt(cell.n))] : el("span", { class: "dim" }, "—"));
      const gNum = (x) => (x * 100 >= 9.5 ? Math.round(x * 100) : (x * 100).toFixed(1).replace(".", en() ? "." : ","));
      const gt = (g) => el("td", { class: "num pf-gto", title: !g ? null : g.src === "gtow" ? LL("GTO Wizard : " + g.file + (g.note ? " (" + g.note + ")" : ""), "GTO Wizard: " + g.file) : LL("Lu dans " + g.file.replace(/\.txt$/, "") + " (" + fmtInt(g.n) + " mains du bot) : estimation", "Read from " + g.file + ": estimate") },
        g ? (g.src === "gtow" && !g.avg ? "" : "≈ ") + gNum(g.pct) : el("span", { class: "dim" }, "—"));
      const tb = el("tbody");
      rows.forEach((r) => {
        if (r.header) { tb.append(el("tr", { class: "grp" }, el("td", { colspan: 1 + nCols }, PLBL(r.header)))); return; }
        const full = (kind === "defense" ? r.key.replace(" vs ", " vs open ") : r.key).replace(/\bUTG\b/g, "LJ");
        const tr = el("tr", { class: "clickable", title: LL("Voir les ranges : les mains jouées dans ce spot", "See the ranges played in this spot"), onclick: () => openPfRange(kind, r.key, title + " · " + (kind === "defense" ? PLBL(r.key.split(" vs ")[0]) + " vs " + PLBL(r.key.split(" vs ")[1]) : r.label.replace(/\bUTG\b/g, "LJ")), pk, pColL, full) },
          el("td", null, r.label.replace(/\bUTG\b/g, "LJ"), el("span", { class: "pf-go" }, "▦")));
        r.cells.forEach((c) => { tr.append(ct(c.hero, c.verdict === "net" ? "v-net" : c.verdict === "tendance" ? "v-trend" : (c.hero.n >= 30 ? "v-ok" : "")), ct(c.pop, "")); if (hasG[c.action]) tr.append(gt(gOf(r, c.action))); });
        tb.append(tr);
      });
      return el("div", { class: "nd" }, el("div", { class: "nd-head" }, el("strong", null, title), el("span", { class: "muted small" }, subtitle)), el("div", { class: "tscroll" }, el("table", { class: "t nd-t pf-t" }, el("thead", null, th, th2), tb)));
    };
    const box = el("div", { class: "nodes wide" });
    [mt("open", "Open", LL("premier à parler, personne n'est entré · % d'open (RFI)", "first to act, nobody entered · open %"), m.open),
     mt("defense", LL("Défense face à un open", "Defense vs open"), LL("ta position, puis celle de l'openeur · pot non limpé, sans caller devant", "your position, then the opener's"),
       ["BB", "SB", "BTN", "CO", "HJ"].flatMap((pos) => { const rs = (m.defense || []).filter((r) => r.key.split(" vs ")[0] === pos); return rs.length ? [{ header: pos }, ...rs.map((r) => Object.assign({}, r, { label: "vs " + PLBL(r.key.split(" vs ")[1]) }))] : []; })),
     mt("vs3bet", LL("Openeur vs 3-bet", "Opener vs 3-bet"), LL("tu as open et on te 3-bet · IP = le 3-bettor a la position sur toi, OOP = 3-bet des blindes", "you opened and got 3-bet"), m.vs3bet),
     mt("vs_limp", LL("Face à un limp", "Vs limp"), LL("un ou plusieurs limpers devant toi", "one or more limpers before you"), m.vs_limp),
     mt("vs4bet", LL("Face au 4-bet", "Vs 4-bet"), LL("tu as 3-bet, l'openeur 4-bet", "you 3-bet, the opener 4-bet"), m.vs4bet)].forEach((x) => x && box.append(x));
    const oppPf = isOpp() ? el("div", { class: "mode-strip opp" }, el("span", null, el("strong", null, "◎ " + LL("Préflop " + pDe(state.opp, state.oppLabel), oppShort() + "'s preflop")),
      LL(" · colonne " + oppCol() + " = " + (oppPlural() ? "leurs" : "ses") + " fréquences · là où " + (oppPlural() ? "ils dévient" : "il dévie") + ", adapte ton open, ton 3-bet et ta défense", " · his frequencies vs the other regs")),
      el("button", { class: "ms-link", onclick: clearPlayer }, LL("Revenir à toi", "Back to you"))) : null;
    content(subjectBanner(), oppPf, el("div", { class: "card stack" }, el("p", { class: "dim small", style: "margin:0" },
      LL("R = raise, C = call, X = check, F = fold · % avec les occasions en indice · regs = 1 000 mains ou plus" + (pName ? ", sans " + pName : "") + ". ", "R = raise, C = call, X = check, F = fold. Regs = 1,000+ hands. "),
      el("strong", { style: "color:var(--text2)" }, LL("Clique une ligne ▦ pour voir les ranges.", "Click a row ▦ to see the ranges.")),
      G && G.src === "gtow" ? LL(" GTO : tes ranges GTO Wizard (NL500, 100 bb). « ≈ » = moyenne de plusieurs spots (openeur vs 3-bet IP / OOP, 3-betteur vs 4-bet) ou BB vs limp (GTO Wizard : limp de la SB seul).", " GTO: your GTO Wizard ranges (NL500, 100 bb). ≈ = average of several spots.")
      : G ? LL(" GTO ≈ : la fréquence du bot, lue dans ses mains, là où il joue la ligne (open, call de BB, 3-bet) : une estimation.", " GTO ≈: the bot's frequency read from its hands (open, BB call, 3-bet): an estimate.")
        : LL(" GTO : importe la base du bot (Importer des mains → Base GTO) pour l'afficher.", " GTO: import the bot base to show it.")), box.children.length ? box : el("p", { class: "muted" }, "—")));
  }

  // ---------------------------------------------------------------- Préflop : les ranges derrière une ligne
  // Trois grilles 13 × 13 côte à côte : le joueur (toi : toutes tes mains ; un autre joueur : ses mains montrées), la GTO
  // du bot (≈) quand il joue la ligne, les regs (mains montrées). Dessous, les mains où tu t'écartes le plus de la GTO.
  // v0.4.38 : les couleurs de GTO Wizard (raise rouge, call et check verts, fold bleu)
  const PF_COL = themed({ raise: ["--pf-raise", "#CC4434"], call: ["--pf-call", "#5DCCA3"], check: ["--pf-check", "#5DCCA3"], fold: ["--pf-fold", "#5597E9"] });
  const PF_NAME = () => ({ raise: "Raise", call: "Call", check: "Check", fold: "Fold" });
  const pfCombos = (hc) => (hc.length === 2 ? 6 : hc.endsWith("s") ? 4 : 12);
  async function openPfRange(kind, key, title, who, whoCol, full) {
    const box = el("div", { class: "stack" }, el("h2", { style: "margin:0" }, title), el("p", { class: "muted small" }, LL("Chargement des ranges…", "Loading ranges…")));
    openModal(box);
    $("#modal .modal-box").classList.add("wide");
    const d = await api("/api/preflop_range", { site: state.site, variant: state.variant, pop: "reg", a: who, kind, key }).catch(() => null);
    box.lastChild.remove();
    if (!d || d.error) { box.append(el("p", { class: "bad" }, (d && d.error) || "—")); return; }
    const acts = d.actions, NM = PF_NAME();
    // grille de fréquences : toutes les mains du joueur sont connues (toi)
    const freqGrid = (cells) => handGrid(d.grid, (hc) => { const c = cells[hc]; if (!c || !c.n) return null; const n = c.n;
      return { parts: ["raise", "call", "check", "fold"].map((a) => [a, (c[a] || 0) / n, PF_COL[a]]), n, title: hc + " · " + n + " occ. · " + acts.map((a) => NM[a] + " " + pct((c[a] || 0) / n)).join(" · ") }; });
    // grille des mains montrées : seules les mains vues au showdown sont connues (jamais un fold) ; la teinte dit combien de fois
    const seenGrid = (cells) => { const mx = Math.max(1, ...Object.keys(cells).map((hc) => ((cells[hc].raise || 0) + (cells[hc].call || 0) + (cells[hc].check || 0)) / pfCombos(hc)));
      return handGrid(d.grid, (hc) => { const c = cells[hc]; if (!c) return null; const k = (c.raise || 0) + (c.call || 0) + (c.check || 0); if (!k) return null; const dn = k / pfCombos(hc) / mx;
        return { parts: ["raise", "call", "check"].map((a) => [a, dn * (c[a] || 0) / k, PF_COL[a]]), n: 5, title: hc + LL(" · montrée ", " · shown ") + k + LL(" fois · ", " times · ") + ["raise", "call", "check"].filter((a) => c[a]).map((a) => NM[a] + " " + c[a]).join(" · ") }; }); };
    const gtoGrid = (g) => handGrid(d.grid, (hc) => { const w = g.w[hc]; if (!w) return null;
      if (g.src !== "gtow") return { parts: ["raise", "call"].map((a) => [a, w[a] || 0, PF_COL[a]]), n: 5, title: hc + " · GTO ≈ " + ["raise", "call"].filter((a) => w[a]).map((a) => NM[a] + " " + pct(w[a])).join(" · ") };
      // GTO Wizard : la barre a la hauteur de la part de la main dans la range (comme dans GTO Wizard)
      const rw = w._w === undefined ? 1 : w._w;
      return { parts: ["raise", "call", "check", "fold"].map((a) => [a, rw * (w[a] || 0), PF_COL[a]]), n: 5,
        title: hc + (rw < 0.995 ? LL(" · " + Math.round(100 * rw) + " % de la main dans la range", " · " + Math.round(100 * rw) + " % in range") : "") + " · " + ["raise", "call", "check", "fold"].filter((a) => w[a]).map((a) => NM[a] + " " + pct(w[a])).join(" · ") + (w.allin ? LL(" (dont all-in ", " (all-in ") + pct(w.allin) + ")" : "") }; });
    const share = (cells, a) => { let k = 0, n = 0; Object.keys(cells).forEach((hc) => { k += cells[hc][a] || 0; n += cells[hc].n; }); return n ? k / n : null; };
    const p1 = (x) => (x === null || x === undefined ? "—" : (100 * x).toFixed(1).replace(".", en() ? "." : ",") + " %");
    const head = (ttl, sub) => el("div", { class: "pfr-h" }, el("strong", null, ttl), el("span", { class: "muted small" }, sub));
    const cols = el("div", { class: "pfr-cols" });
    const aSeen = Object.keys(d.a).reduce((n, hc) => n + (d.a[hc].raise || 0) + (d.a[hc].call || 0) + (d.a[hc].check || 0), 0);
    cols.append(el("div", { class: "pfr-col" }, head(whoCol, d.a_full ? acts.filter((a) => a !== "fold" && share(d.a, a) >= 0.0005).map((a) => NM[a] + " " + p1(share(d.a, a))).join(" · ") + " · " + fmtInt(d.a_n) + " occ." : fmtInt(aSeen) + LL(" mains montrées", " shown hands")),
      d.a_n ? (d.a_full ? freqGrid(d.a) : seenGrid(d.a)) : el("p", { class: "muted small" }, LL("Aucune main ici.", "No hand here."))));
    if (d.gto) cols.append(el("div", { class: "pfr-col" }, head(d.gto.src === "gtow" ? "GTO Wizard" + (d.gto.avg ? " ≈" : "") : "GTO ≈", d.gto_shape ? LL("la forme de sa range de call (pas de fréquence)", "shape of its calling range")
      : Object.keys(d.gto.pct).filter((a) => a !== "fold" && d.gto.pct[a] > 0).map((a) => NM[a] + (d.gto.src === "gtow" && !d.gto.avg ? " " : " ≈ ") + p1(d.gto.pct[a])).join(" · ")), gtoGrid(d.gto)));
    const pSeen = Object.keys(d.pop).reduce((n, hc) => n + (d.pop[hc].raise || 0) + (d.pop[hc].call || 0) + (d.pop[hc].check || 0), 0);
    cols.append(el("div", { class: "pfr-col" }, head("REGS", fmtInt(pSeen) + LL(" mains montrées", " shown hands")), pSeen ? seenGrid(d.pop) : el("p", { class: "muted small" }, LL("Aucune main montrée.", "No shown hand."))));
    box.append(el("div", { class: "legend" }, ["raise", "call", "check", "fold"].filter((a) => acts.indexOf(a) >= 0).map((a) => el("span", null, el("i", { style: "background:" + PF_COL[a] }), NM[a])),
      el("span", { class: "dim" }, LL("survole une main pour le détail", "hover a hand for details"))), cols);
    // les plus gros écarts vs GTO, par action connue du bot : pondérés par le nombre de combos, 8 occasions au moins
    if (d.gto && d.a_full && !d.gto_shape) {
      d.gto.known.forEach((a) => {
        const xs = [];
        d.grid.flat().forEach((hc) => { const c = d.a[hc]; if (!c || c.n < 8) return; const h = (c[a] || 0) / c.n, g = (d.gto.w[hc] || {})[a] || 0; if (Math.abs(h - g) >= 0.2) xs.push({ hc, h, g, n: c.n, w: (h - g) * pfCombos(hc) }); });
        const more = xs.filter((x) => x.w > 0).sort((x, y) => y.w - x.w).slice(0, 10), less = xs.filter((x) => x.w < 0).sort((x, y) => x.w - y.w).slice(0, 10);
        const chipOf = (x) => el("span", { class: "pfr-chip", title: fmtInt(x.n) + " occ." }, el("strong", null, x.hc), " " + pct(x.h) + " ", el("span", { class: "sc-g" }, "◆ " + pct(x.g)));
        if (!more.length && !less.length) { box.append(el("p", { class: "small v-ok", style: "margin:0" }, "✓ " + NM[a] + LL(" : aucune main à plus de 20 pts de la GTO (8 occasions au moins).", ": no hand more than 20 pts from GTO."))); return; }
        box.append(el("div", { class: "pfr-diff" }, el("div", { class: "pfr-diff-h" }, NM[a] + LL(" : tes plus gros écarts vs GTO", ": your biggest gaps vs GTO")),
          more.length ? el("div", { class: "pfr-diff-r" }, el("span", { class: "dchip up" }, LL("▲ plus que la GTO", "▲ more than GTO")), more.map(chipOf)) : null,
          less.length ? el("div", { class: "pfr-diff-r" }, el("span", { class: "dchip down" }, LL("▼ moins que la GTO", "▼ less than GTO")), less.map(chipOf)) : null));
      });
    }
    box.append(el("p", { class: "dim small", style: "margin:0" }, LL("Spot : " + full + " · tables HU exclues. ", "Spot: " + full + ". ") +
      (d.a_full ? LL("Tes mains sont toutes connues : chaque case montre ta fréquence réelle. ", "All your hands are known: each cell is your real frequency. ") : LL("Ses mains ne sont connues qu'au showdown : la grille montre les mains vues (jamais un fold), plus foncé = vue plus souvent. ", "His hands are only known at showdown. ")) +
      LL("Regs : mains montrées au showdown, un échantillon de leur range et pas la range entière. ", "Regs: shown hands only. ") +
      (d.gto && d.gto.src === "gtow" ? LL("GTO Wizard (" + d.gto.files.join(" + ") + (d.gto.note ? ", " + d.gto.note : "") + ") : fréquences exactes ; main par main, lues sur tes captures (± 1 à 3 pts). La hauteur de la barre = la part de la main dans la range à ce moment. Raise = relance ou all-in.", "GTO Wizard: exact frequencies; hand by hand read from your screenshots.")
        : d.gto ? LL("GTO ≈ : la range du bot dans cette ligne (" + d.gto.files.map((f) => f.replace(/\.txt$/, "")).join(", ") + "), lue dans ses mains : une estimation, bruitée sur les mains rares" + (d.gto.known.length > 1 ? " ; le call et le 3-bet viennent de deux sims séparées, ils ne s'additionnent pas main par main." : "."), "GTO ≈: the bot's range in this line, an estimate.")
        : LL("Pas de GTO ici : le bot ne joue pas cette ligne.", "No GTO here: the bot does not play this line."))));
  }







  // ---------------------------------------------------------------- Replayer : la main rejouée comme en jeu
  // Sièges autour de la table (toi en bas), stacks et mises en bb, pot, board, cartes connues ; pas à pas, lecture
  // auto, saut par street, journal des actions ; ta décision à revoir marquée ⚑ ; le texte brut reste dispo, replié.
  const RP_STREET = { preflop: 0, flop: 1, turn: 2, river: 3 };
  const RP_BOARD = [0, 3, 4, 5];
  const SUIT_SYM = { s: "♠", h: "♥", d: "♦", c: "♣" };
  const rpBoardTxt = (h, k) => (h.board || []).slice(k === 1 ? 0 : RP_BOARD[k] - 1, RP_BOARD[k]).map((c) => (c[0] === "T" ? "10" : c[0]) + (SUIT_SYM[c[1]] || c[1])).join(" ");
  function rpBuild(h) {
    const bb = h.bb || 1, B = (v) => (v || 0) / bb;
    const ps = h.players.filter((p) => p.dealt !== false);
    const S = {};
    ps.forEach((p) => { S[p.name] = { stack: B(p.stack), bet: 0, folded: false, allin: false, act: null, won: 0 }; });
    let pot = 0, st = 0, boardN = 0;
    const steps = [];
    const potNow = () => pot + Object.values(S).reduce((a, s) => a + s.bet, 0);
    const snap = (o) => steps.push(Object.assign({ st, boardN, pot, total: potNow(), seats: JSON.parse(JSON.stringify(S)), show: false }, o));
    h.actions.filter((a) => /^post/.test(a.kind)).forEach((a) => {
      const s = S[a.player]; if (!s) return;
      const v = B(a.amount);
      s.stack -= v;
      if (a.kind === "post_ante") pot += v; else s.bet += v;
      s.act = { k: "post", txt: a.kind === "post_sb" ? "SB" : a.kind === "post_bb" ? "BB" : a.kind === "post_ante" ? "ante" : "post" };
    });
    snap({ kind: "start", desc: LL("Les blinds sont posées", "Blinds posted") });
    let seq = 0;
    h.actions.filter((a) => !/^post/.test(a.kind)).forEach((a) => {
      const ns = RP_STREET[a.street] || 0;
      if (ns !== st) {
        pot = potNow(); Object.values(S).forEach((s) => { s.bet = 0; s.act = null; });
        st = ns; boardN = RP_BOARD[st];
        snap({ kind: "street", desc: STREET_CAP[st] + " : " + rpBoardTxt(h, st) });
      }
      const s = S[a.player];
      if (!s) { seq++; return; }
      const before = potNow(), v = B(a.amount);
      let txt = a.kind;
      if (a.kind === "fold") s.folded = true;
      else if (a.kind !== "check") { s.stack -= v; s.bet += v; }
      if (a.kind === "call") txt = "call " + n1(v);
      if (a.kind === "bet") txt = "bet " + n1(v) + " (" + Math.round(100 * v / Math.max(0.01, before)) + " %)";
      if (a.kind === "raise") txt = "raise " + LL("à ", "to ") + n1(B(a.to_amount) || s.bet);
      if ((a.allin || s.stack <= 0.004) && a.kind !== "fold" && a.kind !== "check") { s.allin = true; txt += " · all-in"; }
      s.act = { k: a.kind, txt };
      snap({ kind: "act", actor: a.player, seq, desc: txt });
      seq++;
    });
    // fin : la mise non payée revient, le pot est ramassé, le board se déroule (all-in), showdown, gains
    const bets = Object.entries(S).map(([nm, s]) => [nm, s.bet]).sort((x, y) => y[1] - x[1]);
    if (bets.length > 1 && bets[0][1] > bets[1][1] + 1e-9) { const back = bets[0][1] - bets[1][1]; S[bets[0][0]].bet -= back; S[bets[0][0]].stack += back; }
    pot = potNow(); Object.values(S).forEach((s) => { s.bet = 0; s.act = null; });
    const alive = ps.filter((p) => !S[p.name].folded);
    const full = (h.board || []).length;
    if (alive.length > 1) {
      for (let k = st + 1; k <= 3 && RP_BOARD[k] <= full; k++) { st = k; boardN = RP_BOARD[k]; snap({ kind: "street", desc: STREET_CAP[k] + " : " + rpBoardTxt(h, k) + " (all-in)" }); }
      snap({ kind: "showdown", show: true, desc: "Showdown" });
    }
    ps.forEach((p) => { const s = S[p.name]; s.won = B(p.collected); s.stack = B((p.stack || 0) + (p.net || 0)); s.act = null; });
    const wins = ps.filter((p) => (p.collected || 0) > 0);
    pot = 0;
    snap({ kind: "end", show: alive.length > 1, desc: wins.map((p) => rpName(p) + LL(" gagne ", " wins ") + n1(B(p.collected)) + " bb").join(" · ") || LL("Fin de la main", "End of hand") });
    return steps;
  }
  const rpName = (p) => (p.is_hero ? LL("Toi", "You") : (p.name.length > 14 ? p.name.slice(0, 13) + "…" : p.name));
  function rpCard(c, show) {
    if (!show || !c) return el("span", { class: "pc sm back" }, "");
    return card(c);
  }
  async function openReplayer(id, opts) {
    opts = opts || {};
    const d = await api("/api/hand_replay", { id });
    if (d.error) return toast(d.error);
    const h = d.hand, bb = h.bb || 1;
    const steps = rpBuild(h);
    const ps = h.players.filter((p) => p.dealt !== false).sort((a, b) => a.seat - b.seat);
    const hi = Math.max(0, ps.findIndex((p) => p.is_hero));
    const order = ps.slice(hi).concat(ps.slice(0, hi));            // toi en bas, puis dans le sens des sièges
    const n = order.length, P = {};
    order.forEach((p, k) => { const a = Math.PI / 2 + k * 2 * Math.PI / n; P[p.name] = { x: 50 + 42 * Math.cos(a), y: 50 + 37 * Math.sin(a), bx: 50 + 26 * Math.cos(a), by: 50 + 21 * Math.sin(a), dx: 50 + 33 * Math.cos(a + 0.28), dy: 50 + 29 * Math.sin(a + 0.28) }; });
    const hero = ps.find((p) => p.is_hero);
    const focus = opts.seq !== undefined && opts.seq !== null ? steps.findIndex((s) => s.kind === "act" && s.seq === opts.seq) : -1;
    let i = 0, timer = null, showAll = false;
    const table = el("div", { class: "rp-table" });
    const log = el("div", { class: "rp-log" });
    const stInfo = el("div", { class: "rp-step" });
    const playBtn = el("button", { class: "btn rp-b", title: LL("lecture auto (espace)", "auto play (space)") }, "▶ " + LL("Lecture", "Play"));
    const go = (k) => { i = Math.max(0, Math.min(steps.length - 1, k)); draw(); };
    const stop = () => { if (timer) { clearInterval(timer); timer = null; playBtn.textContent = "▶ " + LL("Lecture", "Play"); } };
    playBtn.onclick = () => { if (timer) return stop(); if (i >= steps.length - 1) i = 0; playBtn.textContent = "❚❚ Pause"; timer = setInterval(() => { if (i >= steps.length - 1) return stop(); go(i + 1); }, 1000); };
    const firstOf = (st) => { const k = steps.findIndex((s) => s.st === st); return k < 0 ? steps.length - 1 : k; };
    const chips = el("div", { class: "rp-chips" }, [0, 1, 2, 3].map((st) => { const b = el("button", { class: "pill sm" }, ["Préflop", "Flop", "Turn", "River"][st]); b.dataset.st = st; b.disabled = !steps.some((s) => s.st === st); b.onclick = () => { stop(); go(firstOf(st)); }; return b; }),
      focus >= 0 ? el("button", { class: "pill sm rp-focus", title: LL("juste avant ta décision", "just before your decision"), onclick: () => { stop(); go(focus - 1); } }, "⚑ " + LL("Ta décision", "Your decision")) : null);
    const showBox = el("label", { class: "small row", style: "gap:6px;align-items:center" }, el("input", { type: "checkbox", onchange: (e) => { showAll = e.target.checked; draw(); } }), LL("cartes connues visibles", "show known cards"));
    function draw() {
      const s = steps[i];
      table.innerHTML = "";
      table.append(el("div", { class: "rp-felt" }));
      // board et pot
      const bd = (h.board || []).slice(0, s.boardN);
      table.append(el("div", { class: "rp-center" }, el("div", { class: "rp-pot" }, s.pot > 0.001 ? LL("Pot ", "Pot ") + n1(s.pot) + " bb" : (s.kind === "end" ? "" : "")),
        el("div", { class: "rp-board" }, [0, 1, 2, 3, 4].map((k) => (bd[k] ? card(bd[k]) : el("span", { class: "pc slot" }, ""))))));
      order.forEach((p) => {
        const z = s.seats[p.name] || {}, q = P[p.name];
        const showC = p.is_hero || ((s.show || showAll) && p.hole_cards && p.hole_cards.length);
        const cards = z.folded && !p.is_hero ? [] : (p.hole_cards && showC ? p.hole_cards.map((c) => rpCard(c, true)) : [rpCard(null, false), rpCard(null, false)]);
        const actCls = z.act ? (z.act.k === "fold" ? "fold" : z.act.k === "check" || z.act.k === "call" ? "pass" : z.act.k === "post" ? "post" : "aggr") : "";
        table.append(el("div", { class: "rp-seat" + (p.is_hero ? " hero" : "") + (z.folded ? " folded" : "") + (s.actor === p.name ? " actor" : "") + (s.kind === "end" && z.won > 0 ? " win" : ""), style: "left:" + q.x + "%;top:" + q.y + "%" },
          el("div", { class: "rp-cards" }, cards),
          el("div", { class: "rp-plate" }, el("div", { class: "rp-name" }, el("span", { class: "rp-pos" }, PLBL(p.position || "")), " ", rpName(p)),
            el("div", { class: "rp-stack" }, (z.allin && z.stack <= 0.004 ? "all-in" : n1(Math.max(0, z.stack || 0)) + " bb"))),
          s.kind === "end" && z.won > 0 ? el("div", { class: "rp-act win" }, "+" + n1(z.won) + " bb") : z.act ? el("div", { class: "rp-act " + actCls }, z.act.txt) : null));
        if (z.bet > 0.001) table.append(el("div", { class: "rp-bet", style: "left:" + q.bx + "%;top:" + q.by + "%" }, n1(z.bet)));
        if (p.position === "BTN") table.append(el("div", { class: "rp-dealer", style: "left:" + q.dx + "%;top:" + q.dy + "%" }, "D"));
      });
      stInfo.textContent = (i + 1) + " / " + steps.length + " · " + (s.kind === "act" ? (rpName(ps.find((p) => p.name === s.actor) || {}) + " : " + s.desc) : s.desc);
      log.querySelectorAll(".rp-li").forEach((li) => li.classList.toggle("on", Number(li.dataset.i) === i));
      const on = log.querySelector(".rp-li.on"); if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
      chips.querySelectorAll("button[data-st]").forEach((b) => b.classList.toggle("on", Number(b.dataset.st) === s.st && s.kind !== "end" && s.kind !== "showdown"));
    }
    // journal : une ligne par action, un titre par street ; clic = aller à cette étape
    steps.forEach((s, k) => {
      if (s.kind === "street" || s.kind === "start") log.append(el("div", { class: "rp-lh" }, s.kind === "start" ? "Préflop" : s.desc));
      if (s.kind === "act") { const p = ps.find((x) => x.name === s.actor) || {}; log.append(el("button", { class: "rp-li" + (p.is_hero ? " hero" : "") + (k === focus ? " focus" : ""), onclick: () => { stop(); go(k); } }, (k === focus ? "⚑ " : "") + PLBL(p.position || "") + " · " + rpName(p) + " : " + s.desc)); }
      if (s.kind === "showdown" || s.kind === "end") log.append(el("button", { class: "rp-li end", onclick: () => { stop(); go(k); } }, s.desc));
      const last = log.lastChild; if (last && last.classList.contains("rp-li")) last.dataset.i = k;
    });
    const net = hero ? (hero.net || 0) / bb : null;
    const spot = d.spot && d.spot.pot_type ? (d.spot.pot_type === "3BP" ? "P3B" : d.spot.pot_type) + " · " + PLBL(d.spot.position) + " vs " + PLBL(d.spot.opp_pos) + " · " : "";
    const head = el("div", { class: "rp-head" },
      el("div", null, el("h2", { style: "margin:0" }, spot ? spot.replace(/ · $/, "") : LL("Main préflop", "Preflop hand") + (hero ? " · " + PLBL(hero.position) : "")),
        el("div", { class: "muted small" }, siteName(h.site) + " · " + localDT(h.ts) + (/EUR|USD|GBP|CAD/.test(h.currency || "") ? " · NL" + Math.round(100 * bb) : "") + (h.table ? " · " + h.table : ""))),
      el("div", { class: "row", style: "gap:14px;align-items:center" }, hero && hero.hole_cards ? cardsRow(hero.hole_cards) : null,
        net !== null ? el("div", { class: "rp-res " + (net > 0 ? "good" : net < 0 ? "bad" : "") }, fbb(net) + " bb") : null));
    const ctrl = el("div", { class: "rp-ctrl" },
      el("div", { class: "row", style: "gap:6px;align-items:center" },
        el("button", { class: "btn rp-b", title: LL("début", "start"), onclick: () => { stop(); go(0); } }, "⏮"),
        el("button", { class: "btn rp-b", title: LL("action précédente (←)", "previous (←)"), onclick: () => { stop(); go(i - 1); } }, "◀"),
        playBtn,
        el("button", { class: "btn rp-b", title: LL("action suivante (→)", "next (→)"), onclick: () => { stop(); go(i + 1); } }, "▶"),
        el("button", { class: "btn rp-b", title: LL("fin", "end"), onclick: () => { stop(); go(steps.length - 1); } }, "⏭"), stInfo),
      el("div", { class: "row", style: "gap:10px;align-items:center;flex-wrap:wrap" }, chips, showBox));
    const box = el("div", { class: "rp" }, head,
      opts.tags && opts.tags.length ? el("div", { class: "row", style: "gap:6px;flex-wrap:wrap" }, opts.tags) : null,
      el("div", { class: "rp-main" }, el("div", { class: "rp-table-wrap" }, table), log), ctrl,
      el("details", { class: "lines-more" }, el("summary", null, LL("Texte de la main", "Hand history text")), el("pre", { class: "raw" }, d.raw || "")));
    // couche à part, au-dessus du pop-up éventuel : on revient au pop-up en fermant
    let ov = document.getElementById("rp-overlay");
    if (ov) ov.remove();
    ov = el("div", { id: "rp-overlay" }, el("div", { class: "rp-box" }, el("button", { class: "modal-close", "aria-label": LL("Fermer", "Close"), onclick: () => close() }, "✕"), box));
    const key = (e) => { if (e.key === "ArrowRight") { stop(); go(i + 1); e.preventDefault(); } else if (e.key === "ArrowLeft") { stop(); go(i - 1); e.preventDefault(); } else if (e.key === " ") { playBtn.click(); e.preventDefault(); } else if (e.key === "Escape") close(); };
    const close = () => { stop(); document.removeEventListener("keydown", key, true); ov.remove(); };
    ov.addEventListener("click", (e) => { if (e.target === ov) close(); });
    document.addEventListener("keydown", key, true);
    document.body.append(ov);
    draw();
  }


  // ---------------------------------------------------------------- Aliases
  // Tes joueurs, rangés par toi (demande de noah, 20/11) : regrouper les pseudos d'une même personne (toutes rooms),
  // classer un joueur toi-même (reg, fish, autre, exclu : ça change le pool des regs partout dans l'app), le sauvegarder (★)
  // avec une note, faire tes groupes (regs Betclic, fish du soir…) qu'on retrouve dans le menu « Adversaire » de chaque spot.
  const aliasF = { view: "players", q: "", site: "all", cat: "all", min: 50, order: "hands", sel: {}, shown: 200, vpip: "", pfr: "", threebet: "" };
  const CAT_CHOICES = () => [["", "Auto"], ["reg", "Reg"], ["fish", "Fish"], ["other", LL("Autre", "Other")], ["excluded", LL("Exclu", "Excluded")]];
  const catChip = (c, manual) => el("span", { class: "chip-cat " + (c || "unknown"), title: manual ? LL("classé par toi", "set by you") : LL("classement automatique (≥ 1 000 mains = reg, VPIP ≥ 40 % et écart VPIP-PFR ≥ 15 pts = fish)", "automatic") }, popName(c || "unknown") + (manual ? " ✎" : ""));
  const pkey = (r) => r.site + "\u0001" + r.player;
  const dayTxt = (ts) => (ts ? localDT(ts).slice(0, 10) : "—");
  async function aliasAct(body, msg) {
    const r = await api("/api/aliases/act", null, body);
    if (!r || !r.ok) { toast((r && r.error) || LL("Action refusée", "Action refused")); return null; }
    if (r.recat) { gapsCache = {}; state.overview = null; setTimeout(() => refreshOverview().catch(() => null), 0); }
    subjCache = null; oppGapsCache = {};        // groupes, ★ et alias du menu « Joueur », leurs leaks
    if (msg) toast(msg);
    return r;
  }
  // l'analyser à ta place : le préflop et les onglets de spots lisent ses mains (colonne LUI / EUX), ses leaks, ses adversaires.
  // On ouvre l'onglet de spots où il a le plus de mains.
  async function analyzeSubject(key, label) {
    const sum = await api("/api/spots", { site: state.site, variant: state.variant, pop: "reg", me: key }).catch(() => null);
    let best = "preflop", bestN = 0;
    ((sum && sum.tabs) || []).forEach((tb) => {
      const n = tb.groups.reduce((a, g) => a + g.matchups.filter((m) => !m.group).reduce((b, m) => b + (m.hero || 0), 0), 0);
      if (n > bestN) { bestN = n; best = tb.id; }
    });
    $("#modal").classList.add("hidden");
    toast(LL("HERO = " + pShort(key, label) + " : l'accueil, le préflop et les onglets de spots lisent " + (/^(group:|saved$|fish$)/.test(key) ? "leurs" : "ses") + " mains. Menu « Joueur » en haut pour revenir à toi.", "HERO = " + label + "."), 5000);
    setSubject(key, label, "home");
  }
  const analyzeBtn = (key, label, plural, primary) => el("button", { class: "btn " + (primary ? "primary" : "ghost") + " sm", title: LL("Ses stats dans ta colonne : le préflop et les onglets de spots lisent " + (plural ? "leurs" : "ses") + " mains à la place des tiennes (" + (plural ? "leurs" : "ses") + " stats, " + (plural ? "leurs" : "ses") + " leaks vs GTO, les regs qui " + (plural ? "leur" : "lui") + " font face)", "His stats in your column"),
    onclick: () => analyzeSubject(key, label) }, "HERO →");
  // l'exploiter : tu restes toi, il devient ton adversaire partout ; on ouvre son leak finding (tous ses spots)
  const exploitBtn = (key, label, plural) => el("button", { class: "btn primary sm", title: LL("Ses leaks dans tous les spots et comment l'exploiter ; dans les onglets, " + (plural ? "ils deviennent" : "il devient") + " ton adversaire (tu restes toi)", "His leaks and how to exploit them"),
    onclick: () => { $("#modal").classList.add("hidden"); setOpp(key, label, "home"); } }, LL("Exploiter hero →", "Exploit hero →"));
  function catSelect(cur, autoCat, onPick) {
    const s = el("select", { class: "mini", title: LL("Classe-le toi-même : ça change le pool des regs partout dans l'app", "Classify him yourself") },
      CAT_CHOICES().map(([v, l]) => el("option", { value: v, selected: (cur || "") === v ? true : null }, v ? l : "Auto" + (autoCat ? " (" + popName(autoCat) + ")" : ""))));
    s.onchange = () => onPick(s.value || null);
    return s;
  }
  // où le retrouver : les matchups où il est assis en face de toi ; un clic ouvre le spot, Adversaire = lui
  async function openPlayerSpots(who, key, label) {
    const box = el("div", { class: "stack" }, el("h2", { style: "margin:0" }, label), el("p", { class: "muted small" }, LL("Chargement…", "Loading…")));
    openModal(box);
    const d = await api("/api/aliases/spots", { site: state.site, variant: state.variant, who });
    box.lastChild.remove();
    const plw = /^group:/.test(who);
    box.append(el("div", { class: "row between al-analyze", style: "gap:10px;flex-wrap:wrap;align-items:center" },
      el("span", { class: "small" }, LL(plw ? "Leurs leaks dans tous les spots et comment les exploiter, ou leurs stats à ta place :" : "Ses leaks dans tous les spots et comment l'exploiter, ou ses stats à ta place :", "His leaks, or his stats in your seat:")),
      el("span", { class: "row", style: "gap:6px" }, exploitBtn(key, label, plw), analyzeBtn(who, label, plw, false))));
    const xs = (d && d.spots) || [];
    if (!xs.length) { box.append(el("p", { class: "muted" }, LL("Aucune main de lui en face de toi dans les spots de l'app (pot à deux au flop).", "No hands of him opposite you in the app's spots."))); return; }
    box.append(el("p", { class: "small dim" }, LL("Ses spots en face de toi, du plus fourni au moins fourni. « Ouvrir » ouvre le spot avec lui comme adversaire : sa vue, tes verdicts, les lines et ses mains lus contre lui.", "His spots opposite you.")));
    box.append(el("table", { class: "t" }, el("thead", null, el("tr", null, el("th", null, "Spot"), el("th", null, LL("Lui en", "Him in")), el("th", { class: "num" }, LL("Ses mains ici", "His hands here")), el("th", { class: "num" }, LL("Contre toi", "Vs you")), el("th", null, ""))),
      el("tbody", null, xs.map((x) => el("tr", null, el("td", null, el("strong", null, x.tab_label), " · " + spotTitle(x.label)), el("td", null, PLBL(x.opp)), el("td", { class: "num" }, fmtInt(x.hands)), el("td", { class: "num" }, fmtInt(x.vs_hero)),
        el("td", null, el("button", { class: "btn ghost sm", onclick: () => {
          // ses spots en face de toi : tu restes toi, il devient ton adversaire (dans tous les onglets)
          $("#modal").classList.add("hidden");
          state.opp = key; state.oppLabel = label; state.me = "hero"; state.meLabel = ""; state.pickMode = "exploit";
          paintSubjects(); paintGapBadges();
          goOppTab(x.tab, x.mid);
        } }, LL("Ouvrir →", "Open →"))))))));
  }
  function personCard(p, ov, reload) {
    const star = el("button", { class: "al-star" + (p.saved ? " on" : ""), title: p.saved ? LL("Retirer de tes joueurs sauvegardés", "Unsave") : LL("Sauvegarder ce joueur", "Save this player"),
      onclick: async () => { if (await aliasAct({ op: "person_update", id: p.id, saved: !p.saved })) reload(); } }, p.saved ? "★" : "☆");
    const nameIn = el("input", { type: "text", class: "input al-pname", value: p.name, title: LL("Nom de la personne (modifiable)", "Name") });
    nameIn.onchange = async () => { if (await aliasAct({ op: "person_update", id: p.id, name: nameIn.value }, LL("Nom gardé", "Saved"))) reload(); };
    const cs = catSelect(p.manual, null, async (v) => { if (await aliasAct({ op: "person_update", id: p.id, cat: v }, LL("Classé : le pool des regs est mis à jour.", "Saved."))) reload(); });
    const note = el("textarea", { class: "input al-note", rows: 2, placeholder: LL("Note : ses tendances, ses horaires, ce qui marche contre lui…", "Note") });
    note.value = p.note || "";
    note.onchange = async () => { await aliasAct({ op: "person_update", id: p.id, note: note.value }, LL("Note gardée", "Note saved")); };
    const chips = p.pseudos.map((x) => el("span", { class: "pchip" }, el("span", { class: "dim" }, siteName(x.site) + " · "), el("strong", null, x.player), el("span", { class: "dim" }, " · " + fmtInt(x.hands)),
      p.pseudos.length > 1 ? el("button", { class: "x", title: LL("Ce pseudo n'est pas cette personne : le détacher", "Detach this screen name"),
        onclick: async () => { if (await aliasAct({ op: "person_remove", pseudo: [x.site, x.player] }, LL("Pseudo détaché", "Detached"))) reload(); } }, "×") : null));
    const grp = (p.groups || []).map((gid) => (ov.groups || []).find((g) => g.id === gid)).filter(Boolean);
    return el("div", { class: "al-card" },
      el("div", { class: "row between", style: "gap:8px;flex-wrap:wrap" },
        el("div", { class: "row", style: "gap:8px;align-items:center" }, star, nameIn, catChip(p.cat, !!p.manual)),
        el("div", { class: "row", style: "gap:6px;align-items:center" }, cs,
          el("button", { class: "btn ghost sm", onclick: () => openPlayerSpots("person:" + p.id, "person:" + p.id, p.name) }, LL("Ses spots →", "His spots →")),
          exploitBtn("person:" + p.id, p.name + (p.pseudos.length > 1 ? " (" + p.pseudos.length + " pseudos)" : ""), false),
          analyzeBtn("person:" + p.id, p.name + (p.pseudos.length > 1 ? " (" + p.pseudos.length + " pseudos)" : ""), false),
          p.pseudos.length > 1 ? el("button", { class: "btn ghost sm", title: LL("Chaque pseudo redevient un joueur à part", "Each screen name becomes a separate player again"),
            onclick: async () => { if (await aliasAct({ op: "person_delete", id: p.id }, LL("Alias défait", "Alias removed"))) reload(); } }, LL("Défaire", "Undo")) : null)),
      el("div", { class: "pchips" }, chips),
      el("div", { class: "small dim" }, fmtInt(p.hands) + LL(" mains · VPIP ", " hands · VPIP ") + pct(p.vpip) + " · PFR " + pct(p.pfr) + (p.last ? LL(" · dernière main le ", " · last hand ") + dayTxt(p.last) : "")),
      grp.length ? el("div", { class: "small" }, LL("Groupes : ", "Groups: "), grp.map((g) => el("span", { class: "gchip" }, g.name))) : null,
      note);
  }

  async function aliasesScreen(seq) {
    setTitle("Aliases", LL("Tes joueurs, rangés par toi : regroupe les pseudos d'une même personne, classe-les toi-même, sauvegarde-les, fais tes groupes.", "Your players, organized by you: merge screen names, classify, save, group."));
    const ov = await api("/api/aliases");
    if (!alive(seq)) return;
    if (!ov || ov.error) return content(el("div", { class: "card bad" }, (ov && ov.error) || "Erreur"));
    const bc = ov.by_cat || {};
    const nAlias = ov.persons.filter((p) => p.pseudos.length >= 2).length, nSaved = ov.persons.filter((p) => p.saved).length;
    const go = (view, cat) => { aliasF.view = view; if (cat !== undefined) { aliasF.cat = cat; aliasF.shown = 200; } route(); };
    const T = (lbl, n, sub, view, cat, cls) => { const x = tile(lbl, fmtInt(n), sub, { cls }); x.classList.add("click"); x.onclick = () => go(view, cat); return x; };
    const tiles = el("div", { class: "tiles" },
      T("Regs", (bc.reg || {}).players || 0, fmtInt((bc.reg || {}).hands || 0) + LL(" mains", " hands"), "players", "reg", "accent"),
      T("Fish", (bc.fish || {}).players || 0, fmtInt((bc.fish || {}).hands || 0) + LL(" mains", " hands"), "players", "fish", "warn"),
      T(LL("Exclus", "Excluded"), (bc.excluded || {}).players || 0, LL("ni regs ni fish", "neither regs nor fish"), "players", "excluded"),
      T(LL("Alias", "Aliases"), nAlias, LL("personnes à plusieurs pseudos", "people with several names"), "alias"),
      T(LL("★ Sauvegardés", "★ Saved"), nSaved, LL("avec leurs notes", "with notes"), "saved"),
      T(LL("Groupes", "Groups"), (ov.groups || []).length, LL("dans le menu Adversaire", "in the Opponent menu"), "groups"));
    // sièges anonymes : un nom pour plusieurs joueurs (Incognito de Winamax) ; ta méthode les sort du pool des regs
    const an = ov.anon || {};
    let anonBox = null;
    if (an.n) {
      const share = an.regs_hands ? an.reg_hands / an.regs_hands : 0;     // leur part des mains des regs, s'ils y étaient
      anonBox = el("div", { class: "card flat " + (an.excluded ? "" : "warn-box") + " row between", style: "gap:12px;flex-wrap:wrap;align-items:center" },
        el("div", { class: "small", style: "flex:1;min-width:280px" }, el("strong", null, LL("Sièges anonymes ", "Anonymous seats ") + "(Incognito Winamax…) : "),
          fmtInt(an.n) + LL(" pseudos, ", " names, ") + fmtInt(an.hands) + LL(" mains", " hands") + (an.reg_hands ? LL(", soit " + pct(share) + " des mains des regs s'ils y sont comptés", ", " + pct(share) + " of the regs' hands if counted") : "") + ". " +
          LL("Un même nom y regroupe plusieurs joueurs : ta méthode les sort du pool des regs. ", "One name covers several players. ") +
          (an.excluded ? LL("Ils sont exclus.", "They are excluded.") : LL("Ils sont encore comptés dans les regs.", "They still count as regs."))),
        el("button", { class: "btn " + (an.excluded ? "ghost" : "primary"), onclick: async () => { if (await aliasAct({ op: "anon", exclude: !an.excluded }, an.excluded ? LL("Sièges anonymes remis dans les regs", "Back in regs") : LL("Sièges anonymes sortis des regs", "Excluded from regs"))) route(); } },
          an.excluded ? LL("Les remettre dans les regs", "Put them back in regs") : LL("Les sortir des regs", "Exclude them from regs")));
    }
    const views = [{ value: "players", label: LL("Joueurs", "Players") }, { value: "alias", label: LL("Alias", "Aliases") + " (" + nAlias + ")" + (ov.suggestions && ov.suggestions.length ? " · " + ov.suggestions.length + LL(" suggestions", " suggestions") : "") },
      { value: "saved", label: "★ " + LL("Sauvegardés", "Saved") + " (" + nSaved + ")" }, { value: "groups", label: LL("Groupes", "Groups") + " (" + (ov.groups || []).length + ")" }, { value: "accounts", label: LL("Tes comptes", "Your accounts") + " (" + (ov.hero || []).length + ")" }];
    const body = el("div", { class: "stack" });
    content(tiles, anonBox, el("div", { class: "card stack" }, segmented(views, aliasF.view, (v) => { aliasF.view = v; route(); }), body));
    const reload = () => route();
    if (aliasF.view === "alias") {
      const sg = ov.suggestions || [];
      if (sg.length) body.append(el("div", { class: "al-sugg" }, el("strong", { class: "small" }, LL("Même pseudo sur plusieurs rooms : sans doute la même personne", "Same name on several rooms")),
        sg.map((x) => el("div", { class: "row between al-srow" }, el("span", { class: "small" }, el("strong", null, x.name), " · " + x.pseudos.map((y) => siteName(y.site) + " " + fmtInt(y.hands)).join(" · ") + LL(" mains", " hands")),
          el("button", { class: "btn ghost sm", onclick: async () => { if (await aliasAct({ op: "person_create", name: x.name, pseudos: x.pseudos.map((y) => [y.site, y.player]) }, LL("Regroupés : " + x.name, "Merged"))) reload(); } }, LL("Regrouper", "Merge"))))));
      body.append(el("p", { class: "small dim" }, LL("Pour regrouper d'autres pseudos : coche-les dans « Joueurs », puis « Même personne ». Une personne compte toutes ses mains (≥ 1 000 au total → reg) et s'ouvre en une fois dans chaque spot (menu « Adversaire »).", "To merge other names: tick them in Players, then « Same person ».")));
      const ps = ov.persons.filter((p) => p.pseudos.length >= 2).sort((a, b) => b.hands - a.hands);
      if (!ps.length) body.append(el("p", { class: "muted" }, LL("Aucun alias pour l'instant.", "No alias yet.")));
      ps.forEach((p) => body.append(personCard(p, ov, reload)));
      return;
    }
    if (aliasF.view === "saved") {
      const ps = ov.persons.filter((p) => p.saved).sort((a, b) => (b.last || "").localeCompare(a.last || ""));
      body.append(el("div", { class: "row between", style: "gap:10px;flex-wrap:wrap;align-items:center" }, el("p", { class: "small dim", style: "margin:0" }, LL("Tes joueurs suivis, avec ta note. ☆ dans « Joueurs » pour en ajouter ; ils sont en tête du menu « Adversaire » de chaque spot.", "Your saved players. ☆ in Players to add.")),
        ps.length > 1 ? exploitBtn("saved", LL("tes ★", "your ★"), true) : null, ps.length > 1 ? analyzeBtn("saved", LL("tes ★", "your ★"), true) : null));
      if (!ps.length) body.append(el("p", { class: "muted" }, LL("Aucun joueur sauvegardé : clique ☆ devant un pseudo dans « Joueurs ».", "No saved player yet.")));
      ps.forEach((p) => body.append(personCard(p, ov, reload)));
      return;
    }
    if (aliasF.view === "groups") {
      const nm = el("input", { type: "text", class: "input", placeholder: LL("Nom du groupe (ex. Regs Betclic, Fish du soir)", "Group name"), style: "max-width:380px" });
      body.append(el("div", { class: "row", style: "gap:8px" }, nm, el("button", { class: "btn primary", onclick: async () => { if (!nm.value.trim()) return; if (await aliasAct({ op: "group_create", name: nm.value }, LL("Groupe créé : ajoute des joueurs depuis « Joueurs »", "Group created"))) reload(); } }, LL("Créer le groupe", "Create group"))),
        el("p", { class: "small dim" }, LL("Ajoute des joueurs depuis « Joueurs » (coche → « Ajouter au groupe »). Dans chaque spot, le menu « Adversaire » propose tes groupes : tableaux, verdicts, lines et mains lus contre eux.", "Add players from Players. Groups show in each spot's Opponent menu.")));
      (ov.groups || []).forEach((g) => {
        const gname = el("input", { type: "text", class: "input al-pname", value: g.name });
        gname.onchange = async () => { if (await aliasAct({ op: "group_update", id: g.id, name: gname.value }, LL("Nom gardé", "Saved"))) reload(); };
        const gnote = el("textarea", { class: "input al-note", rows: 1, placeholder: LL("Note du groupe", "Group note") });
        gnote.value = g.note || "";
        gnote.onchange = async () => { await aliasAct({ op: "group_update", id: g.id, note: gnote.value }, LL("Note gardée", "Saved")); };
        body.append(el("div", { class: "al-card" },
          el("div", { class: "row between", style: "gap:8px;flex-wrap:wrap" }, el("div", { class: "row", style: "gap:8px;align-items:center" }, gname, el("span", { class: "small dim" }, fmtInt(g.members.length) + LL(" joueurs · ", " players · ") + fmtInt(g.hands) + LL(" mains", " hands"))),
            el("div", { class: "row", style: "gap:6px" }, g.members.length ? el("button", { class: "btn ghost sm", onclick: () => openPlayerSpots("group:" + g.id, "group:" + g.id, g.name) }, LL("Ses spots →", "Its spots →")) : null,
              g.members.length ? exploitBtn("group:" + g.id, g.name, true) : null,
              g.members.length ? analyzeBtn("group:" + g.id, g.name, true) : null,
              el("button", { class: "btn ghost sm", onclick: async () => { if (await aliasAct({ op: "group_delete", id: g.id }, LL("Groupe supprimé", "Deleted"))) reload(); } }, LL("Supprimer", "Delete")))),
          el("div", { class: "pchips" }, g.members.length ? g.members.map((m) => el("span", { class: "pchip" }, catChip(m.cat), " ", el("strong", null, m.name), el("span", { class: "dim" }, " · " + fmtInt(m.hands)),
            el("button", { class: "x", title: LL("Retirer du groupe", "Remove"), onclick: async () => { if (await aliasAct({ op: "group_remove", id: g.id, person: m.id })) reload(); } }, "×"))) : el("span", { class: "muted small" }, LL("Vide : ajoute des joueurs depuis « Joueurs ».", "Empty."))),
          gnote));
      });
      return;
    }
    if (aliasF.view === "accounts") {
      body.append(el("p", { class: "small dim" }, LL("Tes comptes, reconnus automatiquement (ce sont ceux dont tu vois les cartes) : toutes tes stats les regroupent sous « toi ». S'il en manque un, ajoute son pseudo dans Réglages → Pseudos.", "Your accounts, detected automatically.")),
        el("table", { class: "t" }, el("thead", null, el("tr", null, el("th", null, "Room"), el("th", null, LL("Pseudo", "Name")), el("th", { class: "num" }, LL("Mains", "Hands")))),
          el("tbody", null, (ov.hero || []).map((x) => el("tr", null, el("td", null, siteName(x.site)), el("td", null, el("strong", null, x.player)), el("td", { class: "num" }, fmtInt(x.hands)))))));
      return;
    }
    aliasPlayers(body, ov, seq);
  }

  function aliasPlayers(body, ov, seq) {
    const sites = (state.overview && state.overview.sites) || [];
    const q = el("input", { type: "text", class: "input", placeholder: LL("Chercher un pseudo…", "Search a name…"), style: "max-width:260px" });
    q.value = aliasF.q;
    let tmr = null;
    q.oninput = () => { clearTimeout(tmr); tmr = setTimeout(() => { aliasF.q = q.value; aliasF.shown = 200; load(); }, 250); };
    const siteSel = el("select", { class: "input", style: "width:auto" }, el("option", { value: "all" }, LL("Toutes les rooms", "All rooms")), ...sites.map((x) => el("option", { value: x, selected: x === aliasF.site ? true : null }, siteName(x))));
    siteSel.onchange = () => { aliasF.site = siteSel.value; aliasF.shown = 200; load(); };
    const ORDS = [["hands", LL("Plus de mains", "Most hands")], ["vs_hero", LL("Plus de mains contre toi", "Most hands vs you")], ["last", LL("Vus récemment", "Recently seen")],
      ["vpip", LL("VPIP : du plus haut au plus bas", "VPIP high to low")], ["vpip_asc", LL("VPIP : du plus bas au plus haut", "VPIP low to high")],
      ["pfr", LL("PFR : du plus haut au plus bas", "PFR high to low")], ["pfr_asc", LL("PFR : du plus bas au plus haut", "PFR low to high")],
      ["threebet", LL("3-bet : du plus haut au plus bas", "3-bet high to low")], ["threebet_asc", LL("3-bet : du plus bas au plus haut", "3-bet low to high")],
      ["name", LL("Nom", "Name")]];
    const ordSel = el("select", { class: "input", style: "width:auto", title: LL("Trier la liste", "Sort the list") }, ORDS.map(([v, l]) => el("option", { value: v, selected: v === aliasF.order ? true : null }, l)));
    ordSel.onchange = () => { aliasF.order = ordSel.value; redraw(); };
    // plages de stats : « 40-70 », « 40- » (au moins 40 %), « -15 » (au plus 15 %)
    const rngIn = (k, lab) => {
      const i = el("input", { type: "text", class: "input al-rng", placeholder: "ex. 40-70", value: aliasF[k] || "", title: LL(lab + " en % : « 40-70 », « 40- » (au moins 40), « -15 » (au plus 15)", lab + " range in %") });
      let t2 = null;
      i.oninput = () => { clearTimeout(t2); t2 = setTimeout(() => { aliasF[k] = i.value.trim(); aliasF.shown = 200; load(); }, 350); };
      return el("label", { class: "al-rng-l small" }, el("span", { class: "dim" }, lab), i);
    };
    const rngBar = el("div", { class: "row", style: "gap:12px;flex-wrap:wrap;align-items:center" }, el("span", { class: "small dim" }, LL("Filtrer par stats", "Filter by stats")), rngIn("vpip", "VPIP"), rngIn("pfr", "PFR"), rngIn("threebet", "3-bet"),
      el("button", { class: "btn ghost sm", title: LL("VPIP ≥ 40 %, tri par mains contre toi", "VPIP ≥ 40%"), onclick: () => { Object.assign(aliasF, { vpip: "40-", pfr: "", threebet: "", cat: "all", order: "vs_hero", shown: 200 }); redraw(); } }, LL("Profil fish (VPIP ≥ 40)", "Fish profile")),
      (aliasF.vpip || aliasF.pfr || aliasF.threebet) ? el("button", { class: "btn ghost sm", onclick: () => { Object.assign(aliasF, { vpip: "", pfr: "", threebet: "", shown: 200 }); redraw(); } }, LL("Effacer les plages", "Clear ranges")) : null);
    // en-têtes triables : un clic = du plus haut au plus bas, un second = l'inverse
    const sortTh = (k, lab) => {
      const on = aliasF.order === k ? " ▼" : aliasF.order === k + "_asc" ? " ▲" : "";
      return el("th", { class: "num" }, el("button", { class: "al-sort" + (on ? " on" : ""), title: LL("Trier par " + lab, "Sort by " + lab), onclick: () => { aliasF.order = aliasF.order === k ? k + "_asc" : k; redraw(); } }, lab + on));
    };
    const redraw = () => aliasPlayers(body, ov, seq);
    const catP = pills([{ value: "all", label: LL("Tous", "All") }, { value: "reg", label: "Regs" }, { value: "fish", label: "Fish" }, { value: "other", label: LL("Autres", "Others") }, { value: "unknown", label: LL("Peu vus", "Rarely seen") },
      { value: "excluded", label: LL("Exclus", "Excluded") }, { value: "anon", label: LL("Anonymes", "Anonymous") }, { value: "alias", label: "Alias" }, { value: "saved", label: "★" }], aliasF.cat, (v) => { aliasF.cat = v; aliasF.shown = 200; redraw(); }, true);
    const minP = pills([{ value: 1, label: LL("Toutes", "Any") }, { value: 50, label: "≥ 50" }, { value: 500, label: "≥ 500" }, { value: 1000, label: "≥ 1 000" }], aliasF.min, (v) => { aliasF.min = v; aliasF.shown = 200; redraw(); }, true);
    const selBar = el("div", { class: "al-selbar" });
    const tbody = el("tbody");
    const foot = el("div", { class: "row", style: "gap:8px;align-items:center" });
    const thead = el("thead", null, el("tr", null, el("th", null, ""), el("th", null, "★"), el("th", null, LL("Joueur", "Player")), el("th", null, "Room"), el("th", { class: "num" }, LL("Mains", "Hands")),
      sortTh("vpip", "VPIP"), sortTh("pfr", "PFR"), sortTh("threebet", "3-bet"), sortTh("wtsd", "WTSD"),
      el("th", null, LL("Dernière main", "Last hand")), el("th", null, LL("Catégorie", "Category")), el("th", null, LL("Classer", "Classify"))));
    body.innerHTML = "";
    body.append(el("div", { class: "row", style: "gap:8px;flex-wrap:wrap;align-items:center" }, q, siteSel, ordSel), el("div", { class: "row", style: "gap:14px;flex-wrap:wrap;align-items:center" }, el("span", { class: "small dim" }, LL("Catégorie", "Category")), catP, el("span", { class: "small dim" }, LL("Mains", "Hands")), minP),
      rngBar, selBar, el("div", { class: "tscroll" }, el("table", { class: "t al-t" }, thead, tbody)), foot,
      el("p", { class: "small dim" }, LL("Coche des pseudos pour les regrouper (même personne), les classer, les sauvegarder ou les mettre dans un groupe. Le classement automatique : reg = 1 000 mains ou plus dans ta base (pseudos d'une même personne additionnés), fish = VPIP ≥ 40 % et VPIP − PFR ≥ 15 pts. Ton classement passe avant.", "Tick names to merge, classify, save or group them.")));
    const selected = () => Object.values(aliasF.sel);
    function drawSel() {
      selBar.innerHTML = "";
      const xs = selected();
      if (!xs.length) { selBar.classList.remove("on"); return; }
      selBar.classList.add("on");
      const pairs = xs.map((x) => [x.site, x.player]);
      const best = xs.slice().sort((a, b) => b.hands - a.hands)[0];
      const nameIn = el("input", { type: "text", class: "input", style: "width:170px", value: best.player, title: LL("Nom de la personne", "Person name") });
      const catS = el("select", { class: "mini" }, el("option", { value: "-" }, LL("Classer…", "Classify…")), CAT_CHOICES().map(([v, l]) => el("option", { value: v || "auto" }, v ? l : LL("Auto (règle)", "Auto"))));
      catS.onchange = async () => { if (catS.value === "-") return; if (await aliasAct({ op: "pseudos_set", pseudos: pairs, cat: catS.value === "auto" ? null : catS.value }, LL("Classés : le pool des regs est mis à jour.", "Saved."))) { aliasF.sel = {}; reloadAll(); } };
      const grpS = el("select", { class: "mini" }, el("option", { value: "-" }, LL("Ajouter au groupe…", "Add to group…")), ...(ov.groups || []).map((g) => el("option", { value: String(g.id) }, g.name)), el("option", { value: "new" }, LL("+ Nouveau groupe…", "+ New group…")));
      const newG = el("input", { type: "text", class: "input", style: "width:170px;display:none", placeholder: LL("Nom du nouveau groupe", "New group name") });
      const newGo = el("button", { class: "btn ghost sm", style: "display:none", onclick: async () => { if (!newG.value.trim()) return; if (await aliasAct({ op: "group_create", name: newG.value, pseudos: pairs }, LL("Groupe créé", "Group created"))) { aliasF.sel = {}; reloadAll(); } } }, LL("Créer", "Create"));
      grpS.onchange = async () => {
        if (grpS.value === "new") { newG.style.display = ""; newGo.style.display = ""; newG.focus(); return; }
        if (grpS.value === "-") return;
        if (await aliasAct({ op: "pseudos_set", pseudos: pairs, group: Number(grpS.value) }, LL("Ajoutés au groupe", "Added"))) { aliasF.sel = {}; reloadAll(); }
      };
      const oneG = el("input", { type: "text", class: "input", style: "width:190px", placeholder: LL("Nom du groupe (ex. Fish passifs)", "Group name") });
      const oneGo = el("button", { class: "btn primary sm", title: LL("Un seul groupe avec tous ces joueurs : leurs stats ensemble, à analyser et à exploiter comme un seul joueur", "One group with all these players"),
        onclick: async () => {
          const nm = oneG.value.trim();
          if (!nm) { oneG.focus(); return; }
          const r = await api("/api/aliases/act", null, { op: "group_create", name: nm, pseudos: pairs });
          if (!r || !r.ok) { toast((r && r.error) || "Erreur"); return; }
          aliasF.sel = {}; aliasF.view = "groups"; toast(LL("Groupe créé : " + nm + " (" + xs.length + " joueurs). Ouvre-le pour l'analyser ou l'exploiter.", "Group created"));
          route();
        } }, LL("En faire un seul groupe", "Make one group"));
      selBar.append(el("strong", { class: "small" }, xs.length + LL(" sélectionné(s)", " selected")),
        xs.length >= 2 ? el("span", { class: "row", style: "gap:6px;align-items:center" }, oneG, oneGo) : null,
        xs.length >= 2 ? el("span", { class: "row", style: "gap:6px;align-items:center" }, nameIn, el("button", { class: "btn primary sm", title: LL("Ces pseudos sont la même personne", "These names are the same person"),
          onclick: async () => { if (await aliasAct({ op: "person_create", name: nameIn.value, pseudos: pairs }, LL("Regroupés : ", "Merged: ") + nameIn.value)) { aliasF.sel = {}; reloadAll(); } } }, LL("Même personne", "Same person"))) : null,
        catS, grpS, newG, newGo,
        el("button", { class: "btn ghost sm", onclick: async () => { if (await aliasAct({ op: "pseudos_set", pseudos: pairs, saved: true }, LL("Sauvegardés ★", "Saved ★"))) { aliasF.sel = {}; reloadAll(); } } }, "★ " + LL("Sauvegarder", "Save")),
        el("button", { class: "btn ghost sm", onclick: () => { aliasF.sel = {}; tbody.querySelectorAll("input.check").forEach((c) => { c.checked = false; }); drawSel(); } }, LL("Tout désélectionner", "Clear")));
    }
    // une action qui change les catégories ou les personnes : on relit tout l'onglet (compteurs compris)
    const reloadAll = () => route();
    async function load() {
      const qs = { q: aliasF.q, site: aliasF.site, cat: aliasF.cat, min_hands: aliasF.min, order: aliasF.order, vpip: aliasF.vpip || "", pfr: aliasF.pfr || "", threebet: aliasF.threebet || "" };
      const d = await api("/api/aliases/players", Object.assign({ limit: aliasF.shown }, qs));
      if (seq !== undefined && !alive(seq)) return;
      tbody.innerHTML = "";
      (d.rows || []).forEach((r) => {
        const k = pkey(r);
        const cb = el("input", { type: "checkbox", class: "check", checked: aliasF.sel[k] ? true : null });
        cb.onchange = () => { if (cb.checked) aliasF.sel[k] = { site: r.site, player: r.player, hands: r.hands }; else delete aliasF.sel[k]; drawSel(); };
        const star = el("button", { class: "al-star" + (r.saved ? " on" : ""), title: r.saved ? LL("Retirer de tes joueurs sauvegardés", "Unsave") : LL("Sauvegarder ce joueur", "Save"),
          onclick: async () => { if (await aliasAct({ op: "pseudos_set", pseudos: [[r.site, r.player]], saved: !r.saved }, r.saved ? null : LL("Sauvegardé ★", "Saved ★"))) load(); } }, r.saved ? "★" : "☆");
        const who = r.person_id ? "person:" + r.person_id : "players:" + r.player;
        const key = r.person_id ? "person:" + r.person_id : r.player;
        const nm = el("button", { class: "linkbtn", title: LL("Ses spots en face de toi, ou l'analyser à ta place", "His spots, or analyse him"), onclick: () => openPlayerSpots(who, key, r.person && r.n_pseudos >= 2 ? r.person + " (" + r.n_pseudos + " pseudos)" : r.player) }, r.player);
        const cs = catSelect(r.manual, r.auto_cat, async (v) => { if (await aliasAct({ op: "pseudos_set", pseudos: [[r.site, r.player]], cat: v }, LL("Classé : le pool des regs est mis à jour.", "Saved."))) load(); });
        tbody.append(el("tr", { class: aliasF.sel[k] ? "sel" : "" },
          el("td", null, cb), el("td", null, star),
          el("td", null, nm, r.person && r.n_pseudos >= 2 ? el("span", { class: "al-person", title: LL("Même personne que ses autres pseudos (Alias)", "Same person (alias)") }, " = " + r.person + " (" + r.n_pseudos + ")") : null, r.anon ? el("span", { class: "xp-tag warn" }, LL("anonyme", "anonymous")) : null),
          el("td", null, siteName(r.site)), el("td", { class: "num" }, fmtInt(r.hands)),
          el("td", { class: "num" }, pct(r.vpip)), el("td", { class: "num" }, pct(r.pfr)), el("td", { class: "num" }, pct(r.threebet)), el("td", { class: "num" }, pct(r.wtsd)),
          el("td", null, dayTxt(r.last)), el("td", null, catChip(r.cat, !!r.manual)), el("td", null, cs)));
      });
      if (!(d.rows || []).length) tbody.append(el("tr", null, el("td", { colspan: 12, class: "muted" }, LL("Aucun joueur avec ces filtres.", "No player with these filters."))));
      foot.innerHTML = "";
      foot.append(el("span", { class: "small dim" }, fmtInt(Math.min(d.total || 0, aliasF.shown)) + " / " + fmtInt(d.total || 0) + LL(" joueurs", " players")),
        (d.total || 0) > aliasF.shown ? el("button", { class: "btn ghost sm", onclick: () => { aliasF.shown += 200; load(); } }, LL("200 de plus", "200 more")) : null,
        (d.total || 0) > 0 ? el("button", { class: "btn ghost sm", title: LL("Coche tous les joueurs de la liste filtrée (2 000 au plus), pour les classer ou en faire un seul groupe", "Tick every player of the filtered list"),
          onclick: async () => {
            const all = await api("/api/aliases/players", Object.assign({ limit: 2000 }, qs));
            (all.rows || []).forEach((r) => { aliasF.sel[pkey(r)] = { site: r.site, player: r.player, hands: r.hands }; });
            load();
          } }, LL("Tout sélectionner (" + fmtInt(Math.min(d.total, 2000)) + ")", "Select all (" + fmtInt(Math.min(d.total, 2000)) + ")")) : null);
      drawSel();
    }
    load();
  }




  // ---------------------------------------------------------------- Fish : qui ils sont, où ils perdent, comment les exploiter
  // L'onglet te met en « Exploiter hero » contre les fish : tu restes toi, ils sont en face dans tous les spots. Fish = la
  // catégorie de l'onglet Aliases (règle VPIP / écart VPIP − PFR, ou ton classement). Rien n'est propre à une base.
  const fishF = { sort: "vs_hero", dir: -1, type: "all", shown: 15 };
  const FISH_TYPE_LBL = () => ({ whale: "Whale", agro: LL("Fish agressif", "Aggro fish"), passif: LL("Fish passif", "Passive fish"), std: "Fish" });
  async function fishScreen(seq) {
    if (state.opp !== "fish" || isMe()) {
      state.opp = "fish"; state.oppLabel = LL("les fish", "the fish"); state.me = "hero"; state.meLabel = ""; state.pickMode = "exploit";
      paintSubjects(); paintGapBadges();
    }
    setTitle("Fish", LL("Qui ils sont, où ils perdent face à la GTO, et comment les exploiter", "Who they are, where they lose, how to exploit them"));
    const ov = await refreshOverview();
    if (!alive(seq)) return;
    if (!ov.total_hands) return content(el("div", { class: "card" }, el("p", { class: "muted", style: "margin:0" }, LL("Importe des mains pour voir tes fish.", "Import hands first."))));
    const d = await api("/api/aliases/fish", {});
    if (!alive(seq)) return;
    const F = d.fish || {}, R = d.regs || {};
    if (!F.players) {
      return content(el("div", { class: "card stack" }, el("p", { style: "margin:0" }, LL("Aucun fish dans ta base pour l'instant. La règle : 50 mains ou plus, VPIP ≥ 40 % et VPIP − PFR ≥ 15 pts. Tu peux aussi classer un joueur « fish » toi-même dans Aliases.", "No fish yet.")),
        el("div", null, el("a", { class: "btn primary", href: "#aliases" }, LL("Ouvrir Aliases", "Open Aliases")))));
    }
    const vs = d.vs || {};
    const perPot = vs.pots ? vs.net / vs.pots : null;
    const tiles = el("div", { class: "tiles" },
      tile("Fish", fmtInt(F.players), fmtInt(F.hands) + LL(" mains dans ta base", " hands in your base")),
      tile(LL("Mains contre toi", "Hands vs you"), fmtInt(F.vs_hero), LL("à ta table", "at your table")),
      tile(LL("Ton résultat contre eux", "Your result vs them"), vs.pots ? (vs.net >= 0 ? "+" : "") + fmtInt(Math.round(vs.net)) + " bb" : "—",
        vs.pots ? fmtInt(vs.pots) + LL(" pots où vous avez tous les deux mis de l'argent · ", " pots · ") + (perPot >= 0 ? "+" : "") + perPot.toFixed(2).replace(".", en() ? "." : ",") + LL(" bb par pot", " bb per pot") : LL("pas encore de pot contre eux", "no pot yet")));
    // leurs stats face aux regs : la différence qui s'exploite
    const cmpRow = (lab, k, hint) => {
      const a = F[k], b = R[k];
      const dlt = (a === null || a === undefined || b === null || b === undefined) ? null : a - b;
      return el("tr", null, el("td", null, el("strong", null, lab), hint ? el("div", { class: "small dim" }, hint) : null), el("td", { class: "num" }, pct(a)), el("td", { class: "num dim" }, pct(b)),
        el("td", { class: "num" }, dlt === null ? "—" : el("span", { class: Math.abs(dlt) >= 0.03 ? "fish-d" : "dim" }, (dlt >= 0 ? "+" : "−") + Math.abs(100 * dlt).toFixed(0) + " pts")));
    };
    const cmp = el("div", { class: "card stack" }, el("h3", { style: "margin:0" }, LL("Leur préflop face aux regs", "Their preflop vs the regs")),
      el("div", { class: "tscroll" }, el("table", { class: "t" }, el("thead", null, el("tr", null, el("th", null, ""), el("th", { class: "num" }, "Fish"), el("th", { class: "num" }, "Regs"), el("th", { class: "num" }, LL("Écart", "Gap")))),
        el("tbody", null, cmpRow("VPIP", "vpip", LL("ils jouent trop de mains", "they play too many hands")), cmpRow("PFR", "pfr", LL("ils callent plus qu'ils ne relancent", "they call more than they raise")),
          cmpRow("3-bet", "threebet", null), cmpRow("WTSD", "wtsd", LL("ils vont plus souvent au showdown", "they go to showdown more"))))),
      el("div", { class: "row", style: "gap:8px;flex-wrap:wrap" }, el("a", { class: "btn ghost sm", href: "#preflop" }, LL("Leur préflop en détail →", "Their preflop in detail →"))));
    // leurs types
    const TL = FISH_TYPE_LBL();
    const typeP = pills([{ value: "all", label: LL("Tous", "All") + " (" + fmtInt(d.total) + ")" }].concat((d.types || []).filter((t) => t.players).map((t) => ({ value: t.key, label: TL[t.key] + " (" + fmtInt(t.players) + ")", title: t.rule }))),
      fishF.type, (v) => { fishF.type = v; fishF.shown = 15; route(); }, true);
    const tWrap = el("div", { class: "tscroll" });
    const tFoot = el("div", { class: "row", style: "gap:8px;align-items:center;flex-wrap:wrap" });
    const COLS = [["vs_hero", LL("Contre toi", "Vs you")], ["hands", LL("Mains", "Hands")], ["vpip", "VPIP"], ["pfr", "PFR"], ["threebet", "3-bet"], ["wtsd", "WTSD"], ["pot_net", LL("Ton gain (bb)", "Your gain (bb)")]];
    function drawTable() {
      let xs = (d.rows || []).filter((r) => fishF.type === "all" || r.type === fishF.type);
      const k = fishF.sort, sg = fishF.dir;
      xs = xs.slice().sort((a, b) => { const va = a[k], vb = b[k]; if (va === null || va === undefined) return 1; if (vb === null || vb === undefined) return -1; return sg * (va - vb); });
      const th = (key, lab) => el("th", { class: "num" }, el("button", { class: "al-sort" + (fishF.sort === key ? " on" : ""), onclick: () => { if (fishF.sort === key) fishF.dir = -fishF.dir; else { fishF.sort = key; fishF.dir = -1; } drawTable(); } },
        lab + (fishF.sort === key ? (fishF.dir < 0 ? " ▼" : " ▲") : "")));
      const body = xs.slice(0, fishF.shown).map((r) => el("tr", null,
        el("td", null, el("strong", null, r.player), r.person && r.person !== r.player ? el("span", { class: "al-person" }, " = " + r.person) : null, r.manual ? el("span", { class: "xp-tag", title: LL("Classé fish par toi dans Aliases", "Classified by you") }, LL("classé par toi", "by you")) : null),
        el("td", null, el("span", { class: "fish-type t-" + r.type }, TL[r.type])), el("td", null, siteName(r.site)),
        el("td", { class: "num" }, fmtInt(r.vs_hero)), el("td", { class: "num" }, fmtInt(r.hands)), el("td", { class: "num" }, pct(r.vpip)), el("td", { class: "num" }, pct(r.pfr)), el("td", { class: "num" }, pct(r.threebet)), el("td", { class: "num" }, pct(r.wtsd)),
        el("td", { class: "num", title: r.pots ? fmtInt(r.pots) + LL(" pots contre lui ; marge due à la chance ± ", " pots; luck margin ± ") + fmtInt(Math.round(r.pot_ci || 0)) + " bb" : "" },
          r.pot_net === null || r.pot_net === undefined ? el("span", { class: "dim" }, "—") : el("span", { class: Math.abs(r.pot_net) > (r.pot_ci || 0) ? (r.pot_net > 0 ? "fish-pos" : "fish-neg") : "dim" }, (r.pot_net >= 0 ? "+" : "") + fmtInt(Math.round(r.pot_net)))),
        el("td", null, el("button", { class: "btn ghost sm", title: LL("Ses leaks et tes exploits contre lui seul", "His leaks, your exploits vs him alone"), onclick: () => setOpp(r.key, r.person || r.player, "home") }, LL("L'exploiter →", "Exploit →")))));
      tWrap.innerHTML = "";
      tWrap.append(el("table", { class: "t al-t" }, el("thead", null, el("tr", null, el("th", null, LL("Joueur", "Player")), el("th", null, "Type"), el("th", null, "Room"), COLS.map(([key, lab]) => th(key, lab)), el("th", null, ""))), el("tbody", null, body)));
      tFoot.innerHTML = "";
      tFoot.append(el("span", { class: "small dim" }, fmtInt(Math.min(xs.length, fishF.shown)) + " / " + fmtInt(xs.length) + LL(" fish (les " + fmtInt((d.rows || []).length) + " les plus joués contre toi)", " fish")),
        xs.length > fishF.shown ? el("button", { class: "btn ghost sm", onclick: () => { fishF.shown += 40; drawTable(); } }, LL("40 de plus", "40 more")) : null,
        el("a", { class: "btn ghost sm", href: "#aliases", onclick: () => { Object.assign(aliasF, { view: "players", cat: "fish", order: "vs_hero", shown: 200 }); } }, LL("Les trier, les regrouper : Aliases →", "Sort and group: Aliases →")));
    }
    const list = el("div", { class: "card stack" }, el("div", { class: "row between", style: "gap:10px;flex-wrap:wrap;align-items:center" }, el("h3", { style: "margin:0" }, LL("Tes fish", "Your fish")), typeP), tWrap, tFoot,
      el("p", { class: "small dim", style: "margin:0" }, LL("Whale = VPIP ≥ 60 % ; agressif = PFR ≥ 25 % ; passif = PFR sous 30 % de son VPIP. « Ton gain » = ton résultat dans les pots où vous avez tous les deux mis de l'argent ; en couleur seulement s'il sort de la marge due à la chance.", "Whale = VPIP ≥ 60%; aggro = PFR ≥ 25%; passive = PFR under 30% of VPIP.")));
    // leurs leaks postflop → tes exploits (le leak finding, contre les fish)
    const leaks = el("div", { class: "stack home" }, el("div", { class: "card muted small" }, LL("Calcul des leaks des fish dans tous les spots…", "Computing the fish leaks…")));
    const leakHead = el("div", { class: "row between", style: "gap:10px;flex-wrap:wrap;align-items:center" }, el("h3", { style: "margin:0" }, LL("Leurs leaks postflop → tes exploits", "Their postflop leaks → your exploits")),
      el("span", { class: "small dim" }, LL("Tu es en mode « Exploiter les fish » : les onglets SRP et P3B les montrent en face de toi. ✕ en haut pour revenir à toi.", "You are exploiting the fish; ✕ to go back.")));
    content(tiles, cmp, el("div", { class: "stack" }, leakHead, leaks), list);
    drawTable();
    const g = await getOppGaps("fish");
    if (!alive(seq)) return;
    if (!g || !g.available) { leaks.innerHTML = ""; leaks.append(el("div", { class: "card flat warn-box" }, LL("Leurs leaks se lisent face à la GTO du bot : importe sa base (Importer des mains → Base GTO) et garde le filtre Variante sur NLHE.", "Import the bot GTO base (NLHE) to see their leaks."))); return; }
    homeExploit(leaks, g);
  }

  // ---------------------------------------------------------------- Sessions
  // ---------------------------------------------------------------- Sessions : le suivi de ton travail sur tes leaks
  // Pas de résultat en bb ici (le tracker le fait, et une session ne dit rien de ton niveau). On suit ce que tu
  // travailles : tes post-its et tes plus gros leaks période par période, puis chaque session (toutes rooms
  // confondues) avec ses spots de leaks et ses mains à revoir dans le replayer.
  const workState = { period: "month", shown: 30 };
  const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
  const periodLbl = (p, kind) => kind === "month" ? (en() ? p : MONTHS[Number(p.slice(5, 7)) - 1] + " " + p.slice(2, 4)) : p.slice(8, 10) + "/" + p.slice(5, 7);
  const durTxt = (m) => (m === null || m === undefined) ? "—" : (m >= 60 ? Math.floor(m / 60) + " h " + String(m % 60).padStart(2, "0") : m + " min");
  // ce que dit une fréquence par rapport au travail : ok (cible atteinte), en progrès, encore dans le leak, trop peu de spots
  function workCls(row, c, minN) {
    if (!c || !c.n || c.pct === null || c.pct === undefined) return "w-na";
    if (c.n < minN) return "w-few";
    const d = row.direction || 0, tgt = row.target !== null && row.target !== undefined ? row.target : row.gto;
    if (!d || tgt === null || tgt === undefined) return "w-na";
    if (d > 0 ? c.pct >= tgt - 0.02 : c.pct <= tgt + 0.02) return "w-ok";
    const base = row.pct;
    if (base !== null && base !== undefined && Math.abs(base - tgt) > 0.01 && (c.pct - base) * d >= 0.5 * Math.abs(base - tgt)) return "w-prog";
    return "w-bad";
  }
  function workRowText(row) {
    const x = { street: row.street, line: row.line, facing: row.facing, action: row.action, bucket: row.bucket || null, role: row.role, ip: !!row.ip, direction: row.direction };
    const saved = (row.plan || "").replace(/\.$/, "");
    const big = saved && !/^Rien à changer/i.test(saved) ? saved.split(" : ")[0] : planText(x);
    return { spot: (row.pot_type === "3BP" ? "P3B" : "SRP") + " : " + vsLabel(row.label) + " · " + STREET_CAP[row.street], big: cap(big) };
  }
  function workTable(rows, periods, kind, minN) {
    if (!rows.length) return null;
    const head = el("tr", null, el("th", null, kind === "exploit" ? LL("Post-it", "Post-it") : "Leak"), periods.map((p) => el("th", { class: "num" }, periodLbl(p, workState.period))),
      el("th", { class: "num" }, kind === "exploit" ? LL("Avant", "Before") : LL("Global", "Overall")), el("th", { class: "num" }, kind === "exploit" ? LL("Cible", "Target") : "GTO"));
    const body = rows.map((row) => {
      const T = workRowText(row);
      const tgt = row.target !== null && row.target !== undefined ? (row.direction > 0 ? "≥ " : "≤ ") + Math.round(100 * row.target) + " %" : "—";
      return el("tr", null, el("td", { class: "wk-lbl" }, el("div", { class: "wk-spot" }, T.spot), el("div", { class: "wk-big" }, T.big)),
        row.cells.map((c) => { const k = workCls(row, c, minN); return el("td", { class: "num wk-c " + k, title: c.n ? fmtInt(c.n) + LL(" spots", " spots") + (c.n < minN ? LL(" : trop peu pour juger", ": too few to judge") : "") : LL("aucun spot", "no spot") },
          c.n ? [el("span", null, pct(c.pct)), el("sub", null, " " + fmtInt(c.n))] : el("span", { class: "dim" }, "—")); }),
        el("td", { class: "num dim" }, pct(row.pct)), el("td", { class: "num" }, kind === "exploit" ? tgt : pct(row.gto)));
    });
    return el("div", { class: "tscroll" }, el("table", { class: "t wk-t" }, el("thead", null, head), el("tbody", null, body)));
  }
  async function sessions(seq) {
    const ov = state.overview || await refreshOverview();
    setTitle(LL("Sessions", "Sessions"), LL("Ton travail sur tes leaks, session après session · les résultats sont dans « Résultats »", "Your work on your leaks, session by session"));
    if (!ov.total_hands) return content(el("div", { class: "card muted" }, t("home.empty")));
    const d = await api("/api/work", { site: state.site, variant: state.variant, pop: "reg", period: workState.period });
    if (!alive(seq)) return;
    if (!d.available) return content(el("div", { class: "card muted" }, LL("Le suivi a besoin de la base GTO du bot (Importer des mains → Base GTO) et du filtre Variante = NLHE.", "Needs the bot GTO base.")));
    const minN = d.min_n || 15;
    const exRows = d.rows.filter((r) => r.kind === "exploit"), lkRows = d.rows.filter((r) => r.kind === "leak");
    const per = segmented([{ value: "month", label: LL("Mois", "Months") }, { value: "week", label: LL("Semaines", "Weeks") }], workState.period, (v) => { workState.period = v; route(); });
    const legend = el("div", { class: "wk-legend small" }, el("span", { class: "w-ok" }, "✓ " + LL("cible atteinte", "on target")), el("span", { class: "w-prog" }, "→ " + LL("en progrès", "improving")),
      el("span", { class: "w-bad" }, "✗ " + LL("encore dans le leak", "still leaking")), el("span", { class: "w-few" }, LL("gris : moins de ", "grey: fewer than ") + minN + " spots"));
    const trend = el("div", { class: "card stack" }, el("div", { class: "row between", style: "align-items:center;gap:12px;flex-wrap:wrap" },
      el("h2", { style: "margin:0" }, LL("Est-ce que ton travail paie ?", "Is your work paying off?"), el("span", { class: "sub" }, LL("ta fréquence dans chaque spot, ", "your frequency in each spot, ") + (workState.period === "month" ? LL("mois par mois", "month by month") : LL("semaine par semaine", "week by week")))), per),
      exRows.length ? el("h3", { class: "sub-title" }, LL("Tes post-its", "Your post-its")) : el("p", { class: "muted small", style: "margin:0" }, LL("Pas encore de post-it : ajoute un exploit depuis le verdict d'une stat, il sera suivi ici.", "No post-it yet.")),
      workTable(exRows, d.periods, "exploit", minN),
      lkRows.length ? el("h3", { class: "sub-title" }, LL("Tes plus gros leaks", "Your biggest leaks")) : null,
      workTable(lkRows, d.periods, "leak", minN), legend);
    // liste des sessions, la plus récente en haut
    const list = el("div", { class: "stack" });
    const drawList = () => {
      list.innerHTML = "";
      const rows = d.sessions.slice(0, workState.shown).map((s, k) => el("tr", { class: "clickable", onclick: () => openWorkSession(d.sessions, k) },
        el("td", null, fmtDate(s.start)), el("td", null, localTime(s.start) + " → " + localTime(s.end)), el("td", { class: "num" }, durTxt(s.minutes)),
        el("td", { class: "small" }, Object.entries(s.sites).sort((a, b) => b[1] - a[1]).map(([x]) => siteName(x)).join(" · ")),
        el("td", { class: "num" }, fmtInt(s.hands)), el("td", { class: "num" }, s.spots === null || s.spots === undefined ? "—" : fmtInt(s.spots)),
        el("td", { class: "num" }, s.review ? el("span", { class: "wk-rev" }, fmtInt(s.review)) : el("span", { class: "dim" }, "0")),
        el("td", { class: "num dim" }, (s.exploits || []).reduce((a, e) => a + e.n, 0) ? fmtInt((s.exploits || []).reduce((a, e) => a + e.n, 0)) : "—"),
        el("td", { class: "num" }, el("span", { class: "linkbtn" }, LL("Revoir →", "Review →")))));
      list.append(el("div", { class: "tscroll" }, el("table", { class: "t wk-s" }, el("thead", null, el("tr", null, el("th", null, "Date"), el("th", null, LL("Heure", "Time")), el("th", { class: "num" }, LL("Durée", "Length")), el("th", null, "Rooms"),
        el("th", { class: "num" }, LL("Mains", "Hands")), el("th", { class: "num", title: LL("tes décisions dans un spot où tu as un leak", "decisions in a leak spot") }, LL("Spots de leaks", "Leak spots")),
        el("th", { class: "num", title: LL("mains où ta décision va dans le sens du leak", "hands where you went the leak's way") }, LL("Mains à revoir", "Hands to review")), el("th", { class: "num" }, LL("Spots post-its", "Post-it spots")), el("th", null, ""))),
        el("tbody", null, rows))));
      if (d.sessions.length > workState.shown) list.append(el("button", { class: "btn ghost", onclick: () => { workState.shown += 30; drawList(); } }, LL("30 sessions de plus", "30 more sessions") + " (" + fmtInt(d.sessions.length - workState.shown) + LL(" restantes)", " left)")));
    };
    drawList();
    const sessCard = el("div", { class: "card stack" }, el("h2", null, LL("Tes sessions", "Your sessions"), el("span", { class: "sub" }, fmtInt(d.sessions.length) + LL(" sessions · toutes rooms confondues · clique pour revoir ses mains", " sessions · all rooms · click to review"))), list);
    content(trend, sessCard);
  }
  // une session : tes post-its et tes leaks pendant la session, puis les mains à revoir (replayer)
  async function openWorkSession(all, k) {
    const s = all[k];
    const box = el("div", { class: "stack" });
    const nav = el("div", { class: "row", style: "gap:8px" },
      el("button", { class: "btn ghost small", disabled: k >= all.length - 1 ? true : null, onclick: () => openWorkSession(all, k + 1) }, "◀ " + LL("Session précédente", "Previous session")),
      el("button", { class: "btn ghost small", disabled: k <= 0 ? true : null, onclick: () => openWorkSession(all, k - 1) }, LL("Session suivante", "Next session") + " ▶"));
    box.append(el("div", { class: "row between", style: "align-items:flex-start;gap:12px;flex-wrap:wrap" },
      el("div", null, el("h2", { style: "margin:0" }, LL("Session du ", "Session of ") + fmtDate(s.start) + " · " + localTime(s.start) + " → " + localTime(s.end)),
        el("div", { class: "muted small" }, durTxt(s.minutes) + " · " + fmtInt(s.hands) + LL(" mains · ", " hands · ") + Object.entries(s.sites).sort((a, b) => b[1] - a[1]).map(([x, n]) => siteName(x) + " " + fmtInt(n)).join(" · "))), nav));
    const body = el("div", { class: "stack" }, el("p", { class: "muted small" }, LL("Chargement…", "Loading…")));
    box.append(body);
    openModal(box);
    const d = await api("/api/work/session", { site: state.site, variant: state.variant, pop: "reg", start: s.start, end: s.end });
    body.innerHTML = "";
    if (!d.available) { body.append(el("p", { class: "muted" }, "—")); return; }
    const minN = d.min_n || 15;
    const line = (row) => {
      const T = workRowText(row);
      const c = { n: row.n, pct: row.now };
      const k2 = workCls(row, c, minN);
      const tgt = row.kind === "exploit" && row.target !== null && row.target !== undefined ? LL("cible ", "target ") + (row.direction > 0 ? "≥ " : "≤ ") + Math.round(100 * row.target) + " %" : "GTO " + pct(row.gto);
      const st = k2 === "w-ok" ? "✓" : k2 === "w-prog" ? "→" : k2 === "w-bad" ? "✗" : "…";
      return el("div", { class: "wk-line " + k2 }, el("span", { class: "wk-st" }, st),
        el("div", { class: "wk-txt" }, el("div", { class: "wk-spot" }, T.spot), el("div", { class: "wk-big" }, T.big)),
        el("div", { class: "wk-num" }, el("strong", null, LL("toi ", "you ") + pct(row.now)), el("span", { class: "dim" }, " · " + tgt), el("div", { class: "dim small" }, fmtInt(row.n) + " spot(s)" + (row.n < minN ? LL(" · trop peu pour juger", " · too few to judge") : ""))));
    };
    const ex = d.rows.filter((r) => r.kind === "exploit"), lk = d.rows.filter((r) => r.kind === "leak");
    if (ex.length) body.append(el("h3", { class: "sub-title" }, LL("Tes post-its dans cette session", "Your post-its in this session")), el("div", { class: "stack", style: "gap:6px" }, ex.map(line)));
    if (lk.length) {
      const enough = lk.filter((r) => r.n >= minN).sort((a, b) => b.n - a.n), few = lk.filter((r) => r.n < minN).sort((a, b) => b.n - a.n);
      body.append(el("h3", { class: "sub-title" }, LL("Tes leaks dans cette session", "Your leaks in this session")));
      if (enough.length) body.append(el("div", { class: "stack", style: "gap:6px" }, enough.map(line)));
      else body.append(el("p", { class: "dim small", style: "margin:0" }, LL("Aucun de tes gros leaks n'a eu " + minN + " spots dans cette session : la fréquence d'une session ne se lit pas en dessous.", "Too few spots per leak in this session.")));
      if (few.length) body.append(el("details", { class: "lines-more" }, el("summary", null, LL("Leaks avec moins de ", "Leaks with fewer than ") + minN + LL(" spots", " spots") + " (" + few.length + ")"), el("div", { class: "stack", style: "gap:6px;margin-top:6px" }, few.map(line))));
    }
    const rv = d.review || { hands: [], total: 0 };
    body.append(el("h3", { class: "sub-title" }, LL("Mains à revoir", "Hands to review") + " (" + fmtInt(rv.total) + ")"),
      el("p", { class: "dim small", style: "margin:0" }, LL("Les mains où ta décision va dans le sens d'un de tes leaks, plus gros pots d'abord. ▶ Rejouer ouvre la main sur ta décision (⚑).", "Hands where your decision went the leak's way.")));
    if (!rv.hands.length) body.append(el("p", { class: "v-ok" }, "✓ " + LL("Aucune main dans le sens d'un leak pendant cette session.", "No hand the leak's way in this session.")));
    rv.hands.forEach((h) => body.append(dailyItem(h)));
    if (rv.total > rv.hands.length) body.append(el("p", { class: "dim small" }, LL("Les ", "The ") + rv.hands.length + LL(" plus gros pots sur ", " biggest pots of ") + fmtInt(rv.total) + "."));
  }

  // ---------------------------------------------------------------- Résultats
  // Tes gains, et tout ce que les historiques permettent de leur faire dire : la courbe, les limites et les sites (avec
  // tes stats de jeu, pour voir où ton jeu change), le moment de la session, le nombre de tables, l'heure et le jour,
  // les joueurs. Une seule ligne de filtres en haut (site, limites) pilote tout l'écran. Les mêmes règles partout :
  // le vert et le rouge ne s'allument que hors de la marge due à la chance (IC 95 %), sinon la barre reste grise ;
  // le signe et le sens de la barre disent déjà gain ou perte, la couleur ne porte rien toute seule.
  const resState = { stakes: [], view: "curve", sort: "pots", cat: "all", sig: "" };
  try { const rv = localStorage.getItem("resView"); if (rv) resState.view = rv === "cond" ? "hours" : rv === "stakes" ? "curve" : rv; } catch (e) { /* stockage indisponible */ }
  const LIMIT = (bb) => "NL" + Math.round(100 * bb);
  const frac = (x) => (x && x[1] ? x[0] / x[1] : null);
  const MIN_READ = 1000;     // en dessous, une ligne est trop courte pour être lue
  // nombres à la française (virgule, vrai signe moins, milliers séparés)
  const dec = (x) => (en() ? String(x) : String(x).replace(".", ","));
  const sg = (x, d) => dec(sgn(x, d)).replace("-", "−");
  const nm = (x, d) => dec(num(x, d));
  const sInt = (v) => (v === null || v === undefined ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "") + fmtInt(Math.abs(Math.round(v))));
  // une ligne « dans la variance » ? (son bb/100 ne sort pas de sa marge)
  const inNoise = (r) => r.n < MIN_READ || Math.abs(r.ev_bb100) <= r.ci;
  // barre qui part du zéro au milieu : à droite un gain, à gauche une perte ; grise tant que la marge couvre l'écart
  function divBar(r, max) {
    if (!r.n) return el("div", { class: "dvb" });
    const w = Math.min(50, 50 * Math.abs(r.ev_bb100) / max);
    const tone = inNoise(r) ? "noise" : r.ev_bb100 > 0 ? "pos" : "neg";
    return el("div", { class: "dvb", title: sg(r.ev_bb100, 1) + " bb/100 (all-in EV) · ± " + nm(r.ci, 1) + (r.n < MIN_READ ? LL(" · trop peu de mains", " · too few hands") : inNoise(r) ? LL(" · dans la variance", " · within variance") : "") },
      el("i", { class: tone + (r.ev_bb100 < 0 ? " l" : " r"), style: "width:" + w.toFixed(1) + "%" }));
  }
  // Un découpage (moment de la session, tables, jours…) : une ligne par tranche. Le bb/100 en all-in EV avec sa marge ;
  // la colonne « Ton jeu » ne montre que les stats qui s'écartent nettement du reste de tes mains. La conclusion est
  // écrite une seule fois, en tête de la vue (resOut).
  const JEU_N = { vpip: "VPIP", pfr: "PFR", wtsd: "WTSD", wsd: "W$SD" };
  const jeuChips = (r) => (r.jeu ? Object.keys(r.jeu).map((c) => { const g = r.jeu[c].gap; return el("span", { class: "jeu-c", title: JEU_N[c] + " " + pc1(r.jeu[c].pct) + LL(", écart net face au reste de tes mains", ", clear gap vs the rest of your hands") }, JEU_N[c] + " " + (g > 0 ? "+" : "−") + dec((100 * Math.abs(g)).toFixed(1)) + " pts"); }) : null);
  function breakTable(rows, firstCol) {
    const max = Math.max(1, ...rows.filter((r) => r.n >= MIN_READ).map((r) => Math.abs(r.ev_bb100)));
    const cls = (r, v) => (inNoise(r) ? "" : v > 0 ? "good" : v < 0 ? "bad" : "");
    const anyJeu = rows.some((r) => r.jeu);
    return el("div", { class: "tscroll" }, el("table", { class: "t brk" },
      el("thead", null, el("tr", null, el("th", null, firstCol), el("th", { class: "num" }, LL("Mains", "Hands")), el("th", { class: "brk-bar" }, LL("bb/100 (all-in EV)", "bb/100 (all-in EV)")),
        el("th", { class: "num" }, "bb/100"), el("th", { class: "num", title: LL("Marge due à la chance : intervalle de confiance à 95 %", "95 % confidence interval") }, "± IC 95 %"),
        anyJeu ? el("th", null, LL("Ton jeu", "Your play")) : null)),
      el("tbody", null, rows.map((r) => el("tr", { class: r.n && r.n < MIN_READ ? "few" : "", title: !r.n ? null : (r.n < MIN_READ ? LL("Moins de 1 000 mains : trop peu pour être lu · ", "Under 1,000 hands · ") : "") + LL("réel ", "actual ") + sg(r.bb100, 1) + " bb/100" + (r.vpip ? " · VPIP " + pc1(frac(r.vpip)) + " · PFR " + pc1(frac(r.pfr)) : "") },
        el("td", null, r.label), el("td", { class: "num" }, fmtInt(r.n)), el("td", { class: "brk-bar" }, divBar(r, max)),
        el("td", { class: "num hi " + (r.n ? cls(r, r.ev_bb100) : "") }, r.n ? sg(r.ev_bb100, 1) : "—"), el("td", { class: "num dim" }, r.n ? "± " + nm(r.ci, 1) : "—"),
        anyJeu ? el("td", { class: "jeu-td" }, jeuChips(r)) : null)))));
  }
  const pc1 = (x) => (x === null || x === undefined ? "—" : dec((100 * x).toFixed(1)) + " %");
  // l'heure de la journée : 24 colonnes autour du zéro, et le volume dessous (deux petits graphs, un seul axe chacun)
  function hourChart(rows) {
    const ok = rows.filter((r) => r.n >= MIN_READ);
    const max = Math.max(1, ...ok.map((r) => Math.abs(r.ev_bb100)));
    const maxN = Math.max(1, ...rows.map((r) => r.n));
    const col = (r) => {
      const few = r.n < MIN_READ, h = !r.n ? 0 : Math.min(100, 100 * Math.abs(r.ev_bb100) / max);
      const tone = few || inNoise(r) ? "noise" : r.ev_bb100 > 0 ? "pos" : "neg";
      const tip = r.label + " · " + fmtInt(r.n) + LL(" mains", " hands") + (r.n ? " · " + sg(r.ev_bb100, 1) + " bb/100 (EV) · ± " + nm(r.ci, 1) + (few ? LL(" · trop peu de mains", " · too few hands") : inNoise(r) ? LL(" · dans la variance", " · within variance") : "") : "");
      return el("div", { class: "hc-col" + (few ? " few" : ""), title: tip },
        el("div", { class: "hc-up" }, !few && r.ev_bb100 > 0 ? el("i", { class: tone, style: "height:" + h.toFixed(1) + "%" }) : null),
        el("div", { class: "hc-down" }, !few && r.ev_bb100 < 0 ? el("i", { class: tone, style: "height:" + h.toFixed(1) + "%" }) : null),
        el("div", { class: "hc-lbl" }, String(r.hour)),
        el("div", { class: "hc-vol" }, el("i", { style: "height:" + (100 * r.n / maxN).toFixed(1) + "%" })));
    };
    return el("div", { class: "hc" },
      el("div", { class: "hc-axis" }, el("span", null, "+" + nm(max, 0)), el("span", null, "0"), el("span", null, "−" + nm(max, 0)), el("span", { class: "hc-axis-l" }, LL("heure", "hour")), el("span", { class: "hc-axis-v" }, LL("mains", "hands"))),
      el("div", { class: "hc-plot" }, rows.map(col)));
  }
  async function graph(seq) {
    const ov = state.overview || await refreshOverview();
    setTitle(LL("Résultats", "Results"), LL("Tes gains, et ce qui les fait bouger : limites, sites, moment de la session, tables, horaires, joueurs", "Your winnings and what moves them"));
    if (!ov.total_hands) return content(el("div", { class: "card muted" }, t("home.empty")));
    if (resState.sig !== state.site + "|" + state.variant) { resState.sig = state.site + "|" + state.variant; resState.stakes = []; }
    const filters = el("div", { class: "res-filters" }), kpi = el("div", { class: "card res-kpi" }), views = el("div", { class: "res-views" }), body = el("div", { class: "stack res-body" });
    content(filters, kpi, views, body);
    const tz = { tz_std: -new Date(2026, 0, 15).getTimezoneOffset(), tz_dst: -new Date(2026, 6, 15).getTimezoneOffset() };
    const params = () => Object.assign({ site: state.site, variant: state.variant, stakes: resState.stakes.join(","), points: 3000 }, tz);
    let d = null, players = null, playersKey = "";
    const chip = (label, on, onclick, sub, title) => el("button", { class: "fchip" + (on ? " on" : ""), onclick, title: title || null }, el("span", null, label), sub ? el("span", { class: "fchip-n" }, sub) : null);
    const cls = (v) => (v > 0 ? "good" : v < 0 ? "bad" : "");
    const pc = (x) => (x === null || x === undefined ? "—" : (100 * x).toFixed(1).replace(".", en() ? "." : ",") + " %");
    function drawFilters() {
      filters.innerHTML = "";
      const f = d.filters || { sites: [], stakes: [] };
      const allN = f.sites.reduce((a, x) => a + x.n, 0);
      const setSite = (s) => { state.site = s; const fs = $("#f-site"); if ([...fs.options].some((o) => o.value === s)) fs.value = s; resState.stakes = []; resState.sig = state.site + "|" + state.variant; load(); };
      filters.append(el("div", { class: "fgroup" }, el("span", { class: "fgroup-l" }, "Site"),
        chip(LL("Tous", "All"), state.site === "all", () => setSite("all"), fmtInt(allN)), f.sites.map((x) => chip(siteName(x.site), state.site === x.site, () => setSite(x.site), fmtInt(x.n)))));
      const tog = (bb) => { const i = resState.stakes.indexOf(bb); if (i >= 0) resState.stakes.splice(i, 1); else resState.stakes.push(bb); load(); };
      filters.append(el("div", { class: "fgroup" }, el("span", { class: "fgroup-l" }, LL("Limites", "Stakes")),
        chip(LL("Toutes", "All"), !resState.stakes.length, () => { resState.stakes = []; load(); }), f.stakes.map((x) => chip(LIMIT(x.bb), resState.stakes.indexOf(x.bb) >= 0, () => tog(x.bb), fmtInt(x.n), LL("Clique plusieurs limites pour les additionner", "Click several stakes to add them up"))),
        f.stakes_small ? el("span", { class: "dim small", title: LL("Limites de moins de 50 mains (niveaux de blindes d'un tournoi…) : comptées dans « Toutes », pas proposées une à une.", "Stakes under 50 hands") }, "+ " + fmtInt(f.stakes_small) + LL(" mains ailleurs", " hands elsewhere")) : null));
    }
    function drawKpi() {
      kpi.innerHTML = "";
      if (!d.n) { kpi.append(el("p", { class: "muted", style: "margin:0" }, LL("Aucune main avec ce filtre.", "No hands with this filter."))); return; }
      const s = d.summary, f = d.curve.final, n = d.n, es = d.ev_state || {};
      const b100 = (v) => sg(100 * v / n, 2);
      const vd = { "gagnant": ["ok", LL("gagnant, hors de la marge", "winning, outside the margin")], "perdant": ["bad", LL("perdant, hors de la marge", "losing, outside the margin")], "dans la variance": ["", LL("dans la variance", "within variance")], "trop peu de mains": ["", LL("trop peu de mains", "too few hands")] }[s.verdict] || ["", s.verdict];
      const stat = (label, value, sub, c) => el("div", { class: "rk" }, el("div", { class: "rk-l" }, label), el("div", { class: "rk-v " + (c || "") }, value), sub ? el("div", { class: "rk-s" }, sub) : null);
      kpi.append(el("div", { class: "rk-main" }, el("div", { class: "rk-l" }, LL("Ton bb/100 (all-in EV)", "Your bb/100 (all-in EV)")),
        el("div", { class: "rk-big " + (vd[0] === "ok" ? "good" : vd[0] === "bad" ? "bad" : "") }, sg(s.ev_bb100, 2), el("span", { class: "rk-u" }, "bb/100"), el("span", { class: "rk-ci", title: LL("Marge due à la chance : intervalle de confiance à 95 %", "95 % confidence interval") }, "± " + nm(s.ci, 1))),
        el("div", { class: "rk-s" }, el("span", { class: "vchip " + vd[0] }, vd[1]), " " + LL("réel ", "actual ") + sg(s.bb100, 2) + " bb/100")),
        stat(LL("Mains", "Hands"), fmtInt(n), fmtDate(s.first_ts) + " → " + fmtDate(s.last_ts) + (d.tournament && d.tournament.hands ? LL(" · cash seulement", " · cash only") : "")),
        stat(LL("Gains", "Winnings"), sInt(f.total) + " bb", LL("réel, ", "actual, ") + b100(f.total) + " bb/100", cls(f.total)),
        stat(LL("Chance all-in", "All-in luck"), sInt(f.total - f.ev) + " bb", es.running ? LL("calcul en cours : ", "computing: ") + fmtInt(es.done || 0) + " / " + fmtInt(es.total || 0) : LL("gains − all-in EV", "winnings − all-in EV"), cls(f.total - f.ev)),
        d.rake ? stat(LL("Rake payé", "Rake paid"), nm(d.rake.bb100, 2) + " bb/100", LL("avant rake : ", "before rake: ") + sg(d.rake.pre_bb100, 2) + " bb/100") : null,
        stat("Sessions", fmtInt(d.sessions.n), durTxt(d.sessions.avg_min) + LL(" en moyenne · ", " on average · ") + fmtInt(d.sessions.hands) + LL(" mains", " hands")));
    }
    function drawViews() {
      views.innerHTML = "";
      views.append(segmented([{ value: "curve", label: LL("Courbe", "Graph") },
        { value: "hours", label: LL("Horaires", "Hours") }, { value: "sess", label: "Sessions" }, { value: "tables", label: "Tables" },
        { value: "players", label: LL("Joueurs", "Players") }], resState.view, (v) => { resState.view = v; try { localStorage.setItem("resView", v); } catch (e) { /* stockage indisponible */ } drawViews(); drawBody(); }));
    }
    function statTable(rows, first) {
      const cols = d.play_cols || [], L = d.play_labels || {};
      const cell = (r, c) => {
        const x = r.stats[c], f = r.n >= MIN_READ ? r.flags[c] : null, p = frac(x);
        const gp = f ? Math.round(1000 * f.gap) / 10 : 0;
        return el("td", { class: "num st-c" + (f ? " " + f.v : ""), title: (L[c] || c) + " : " + fmtInt(x[0]) + " / " + fmtInt(x[1]) + (f ? " · " + (gp > 0 ? "+" : "") + String(gp).replace(".", ",") + LL(" pts vs le reste de tes mains (" + (f.v === "net" ? "écart net" : "tendance") + ")", " pts vs the rest of your hands") : "") },
          f ? el("span", { class: "st-arrow" }, f.gap > 0 ? "▲" : "▼") : null, p === null ? "—" : (100 * p).toFixed(c === "wsd" || c === "wtsd" || x[1] < 2000 ? 0 : 1).replace(".", en() ? "." : ","));
      };
      return el("div", { class: "tscroll" }, el("table", { class: "t stt" },
        el("thead", null, el("tr", null, first.map((h) => el("th", null, h)), el("th", { class: "num" }, LL("Mains", "Hands")), el("th", { class: "num" }, "EV bb/100"), el("th", { class: "num" }, "± IC"), cols.map((c) => el("th", { class: "num" }, L[c] || c)))),
        el("tbody", null, rows.map((r) => el("tr", { class: r.n < MIN_READ ? "few" : "" }, first.length > 1 ? el("td", null, siteName(r.site)) : null, el("td", { class: "hi" }, first.length > 1 ? LIMIT(r.bb) : siteName(r.site)), el("td", { class: "num" }, fmtInt(r.n)),
          el("td", { class: "num hi " + (inNoise(r) ? "" : cls(r.ev_bb100)) }, sg(r.ev_bb100, 1)), el("td", { class: "num dim" }, "± " + nm(r.ci, 1)), cols.map((c) => cell(r, c)))))));
    }
    // ce qui change d'une limite ou d'un site à l'autre, en clair : les écarts nets, les plus gros d'abord
    function nuances() {
      const L = d.play_labels || {};
      const items = [];
      const push = (r, name) => Object.keys(r.flags).forEach((c) => { const f = r.flags[c]; if (f.v === "net" && r.n >= MIN_READ) items.push({ name, c, gap: f.gap, p: frac(r.stats[c]) }); });
      (d.by_stakes || []).forEach((r) => push(r, siteName(r.site) + " " + LIMIT(r.bb)));
      if ((d.by_site || []).length > 1) (d.by_site || []).forEach((r) => push(r, siteName(r.site)));
      items.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
      if (!items.length) return el("p", { class: "muted small", style: "margin:0" }, LL("Aucun écart net : ton jeu est le même d'une limite et d'un site à l'autre (à l'échelle de ces stats).", "No clear difference across stakes and sites."));
      return el("div", { class: "nu-list" }, items.slice(0, 12).map((x) => el("div", { class: "nu" }, el("span", { class: "nu-w" }, x.name), el("span", { class: "nu-s" }, (L[x.c] || x.c) + " " + pc(x.p)),
        el("span", { class: "nu-g" }, (x.gap > 0 ? "▲ +" : "▼ −") + (Math.abs(100 * x.gap)).toFixed(1).replace(".", en() ? "." : ",") + " pts"))));
    }
    async function drawPlayers(box) {
      const key = JSON.stringify(params());
      if (!players || playersKey !== key) {
        box.append(el("p", { class: "muted small" }, LL("Calcul de tes résultats face à chaque joueur…", "Computing…")));
        const r = await api("/api/results/players", params()).catch(() => null);
        if (!alive(seq) || key !== JSON.stringify(params())) return;
        players = r; playersKey = key;
        box.innerHTML = "";
      }
      if (!players || !players.players) { box.append(el("p", { class: "bad" }, "—")); return; }
      const cats = [{ value: "all", label: LL("Tous", "All") }, { value: "reg", label: "Regs" }, { value: "fish", label: "Fish" }];
      const sorts = [{ value: "pots", label: LL("Les plus joués", "Most played") }, { value: "win", label: LL("Tu gagnes le plus", "You win most") }, { value: "lose", label: LL("Tu perds le plus", "You lose most") }];
      const list = el("div");
      const draw = () => {
        let xs = players.players.filter((x) => resState.cat === "all" || x.cat === resState.cat);
        xs = xs.slice().sort((a, b) => (resState.sort === "pots" ? b.pots - a.pots : resState.sort === "win" ? b.pot_net - a.pot_net : a.pot_net - b.pot_net));
        list.innerHTML = "";
        if (!xs.length) { list.append(el("p", { class: "muted small" }, LL("Aucun joueur avec ce filtre.", "No player with this filter."))); return; }
        const max = Math.max(1, ...xs.slice(0, 60).map((x) => Math.abs(x.pot_net)));
        list.append(el("div", { class: "tscroll" }, el("table", { class: "t brk" },
          el("thead", null, el("tr", null, el("th", null, LL("Joueur", "Player")), el("th", null, "Room"), el("th", { class: "num", title: LL("Pots où vous avez tous les deux mis de l'argent volontairement (VPIP)", "Pots you both entered") }, LL("Pots contre lui", "Pots vs him")),
            el("th", { class: "brk-bar" }, LL("Ton gain dans ces pots (bb)", "Your result in these pots (bb)")), el("th", { class: "num" }, LL("Gain (bb)", "Net (bb)")), el("th", { class: "num", title: LL("Marge due à la chance sur ce gain (IC 95 %)", "95 % CI on this result") }, "± IC 95 %"), el("th", { class: "num" }, LL("bb / pot", "bb / pot")),
            el("th", { class: "num", title: LL("Mains où il est assis à ta table", "Hands dealt at the same table") }, LL("Mains à sa table", "Hands together")), el("th", { class: "num", title: LL("Ton bb/100 sur toutes les mains où il est à ta table", "Your bb/100 when he sits at your table") }, LL("Ton bb/100 à sa table", "Your bb/100 there")), el("th", null, ""))),
          el("tbody", null, xs.slice(0, 60).map((x) => {
            const w = Math.min(50, 50 * Math.abs(x.pot_net) / max), noise = x.pots < 30 || Math.abs(x.pot_net) <= x.pot_ci;
            return el("tr", null, el("td", null, x.saved ? "★ " : "", el("strong", null, x.label), x.pseudos > 1 ? el("span", { class: "dim small" }, " · " + x.pseudos + " pseudos") : null, " ", x.cat ? catChip(x.cat) : null),
              el("td", { class: "small muted" }, x.sites.map(siteName).join(", ")), el("td", { class: "num" }, fmtInt(x.pots)),
              el("td", { class: "brk-bar" }, el("div", { class: "dvb", title: sInt(x.pot_net) + " bb · ± " + fmtInt(Math.round(x.pot_ci)) + (noise ? LL(" · dans la variance", " · within variance") : "") }, el("i", { class: (noise ? "noise" : x.pot_net > 0 ? "pos" : "neg") + (x.pot_net < 0 ? " l" : " r"), style: "width:" + w.toFixed(1) + "%" }))),
              el("td", { class: "num hi " + (noise ? "" : cls(x.pot_net)) }, sInt(x.pot_net)), el("td", { class: "num dim" }, "± " + fmtInt(Math.round(x.pot_ci))), el("td", { class: "num" }, x.pots ? sg(x.pot_net / x.pots, 2) : "—"),
              el("td", { class: "num" }, fmtInt(x.n)), el("td", { class: "num" }, sg(x.bb100, 1)),
              el("td", null, el("button", { class: "btn ghost sm", title: LL("Ses leaks vs GTO dans tous les spots, et comment les exploiter", "His leaks vs GTO and how to exploit them"), onclick: () => setOpp(x.key, x.label, "home") }, LL("Exploiter →", "Exploit →"))));
          })))));
        if (xs.length > 60) list.append(el("p", { class: "dim small" }, "+ " + (xs.length - 60) + LL(" autres joueurs moins joués", " more")));
      };
      box.append(el("div", { class: "row between", style: "gap:10px" }, segmented(sorts, resState.sort, (v) => { resState.sort = v; box.innerHTML = ""; drawPlayers(box); }), segmented(cats, resState.cat, (v) => { resState.cat = v; box.innerHTML = ""; drawPlayers(box); })),
        list, el("p", { class: "dim small", style: "margin:0" }, LL("Pots contre lui = mains où vous avez tous les deux mis de l'argent volontairement. Sur quelques centaines de pots, le gain face à un joueur est surtout de la chance : la barre reste grise tant qu'il ne sort pas de sa marge (IC 95 %). Sers-t'en pour choisir qui étudier, puis lis ses leaks avec « Exploiter ». ", "Pots vs him = hands you both entered voluntarily. ") +
          (players.anonymous_hands ? LL("Les sièges anonymes (tables Incognito…) ne sont pas attribuables à un joueur : " + fmtInt(players.anonymous_hands) + " mains laissées de côté.", "Anonymous seats are left out.") : "")));
      draw();
    }
    function drawBody() {
      body.innerHTML = "";
      if (!d.n) return;
      const v = resState.view;
      if (v === "curve") {
        const es = d.ev_state || {};
        const pts = d.curve.points.map((p) => ({ x: p.i, total: p.total, ev: p.ev, sd: p.sd, nsd: p.nsd, ts: p.ts }));
        const chart = CH.lineChart(pts, [{ key: "total", label: LL("Gains", "Winnings"), color: CH.colors.hero, width: 2.2, fill: true }, { key: "ev", label: "All-in EV", color: CH.colors.ev, width: 1.8, dash: "6 4" },
          { key: "sd", label: "Showdown", color: CH.colors.good }, { key: "nsd", label: LL("Hors showdown", "Non-showdown"), color: CH.colors.bad }],
          { height: 400, tipTitle: (p) => "#" + fmtInt(p.x) + " · " + localDT(p.ts), xLabel: (p) => fmtInt(p.x), onClick: null });
        const posRows = (d.by_position || []).filter((x) => x.n >= 50).map((x) => Object.assign({}, x, { label: x.position === "UTG" ? "LJ" : x.position === "autre" ? LL("Autre (HU, tables à 7-9)", "Other (HU, 7-9 handed)") : x.position }));
        const va = d.variance || {}, f = d.curve.final;
        const tile = (label, value, sub, c, tip) => el("div", { class: "vt", title: tip || null }, el("div", { class: "rk-l" }, label), el("div", { class: "vt-v " + (c || "") }, value), sub ? el("div", { class: "rk-s" }, sub) : null);
        const months = (d.months || []).filter((r) => r.n >= 200), monthsOut = (d.months || []).filter((r) => r.n < 200).reduce((n, r) => n + r.n, 0);
        body.append(el("div", { class: "card stack" }, chart, el("p", { class: "dim small", style: "margin:0" }, (es.running ? LL("All-in EV en cours de calcul (" + fmtInt(es.done || 0) + " / " + fmtInt(es.total || 0) + " mains). ", "All-in EV computing. ") : LL("All-in EV : les mains all-in avant la river comptent pour leur équité. ", "All-in EV: all-in hands count at equity. ")) +
          LL("Showdown " + sInt(f.sd) + " bb, hors showdown " + sInt(f.nsd) + " bb. Clique une série dans la légende pour la cacher ; glisse pour zoomer.", "Click a legend item to hide it; drag to zoom."))),
          el("div", { class: "card stack" }, el("h2", { style: "margin:0" }, LL("Variance et sessions", "Variance and sessions")),
            el("div", { class: "vtiles" },
              tile(LL("Plus gros downswing", "Biggest downswing"), sInt(-va.downswing) + " bb", LL("sur " + fmtInt(va.downswing_hands) + " mains · en EV " + sInt(-va.downswing_ev) + " bb", "over " + fmtInt(va.downswing_hands) + " hands"), "bad", LL("Du record d'avant au point le plus bas de ta courbe réelle", "From the previous high to the lowest point")),
              tile(LL("Plus long sans nouveau record", "Longest without a new high"), fmtInt(va.no_record_hands) + LL(" mains", " hands"), LL("courbe réelle", "actual curve")),
              tile(LL("Écart-type", "Standard deviation"), nm(va.std100, 0) + " bb/100", LL("il faut ≈ " + fmtInt(Math.round(Math.pow(1.96 * va.std100 / Math.max(0.5, Math.abs(d.summary.ev_bb100)), 2) * 100)) + " mains pour que ton bb/100 sorte de sa marge", "hands needed for your bb/100 to leave its margin"), null, LL("À ce bb/100 et cet écart-type, nombre de mains pour que l'IC 95 % ne touche plus zéro", "Hands needed for the 95 % CI to exclude zero")),
              tile(LL("Sessions gagnantes", "Winning sessions"), pc1(va.sessions_won), LL("médiane " + sg(va.session_med, 0) + " bb · moyenne " + sg(va.session_avg, 0) + " bb", "median · mean")),
              tile(LL("Meilleure / pire session", "Best / worst session"), sInt(va.session_best) + " / " + sInt(va.session_worst), "bb"))),
          months.length ? el("div", { class: "card stack" }, el("h2", { style: "margin:0" }, LL("Mois par mois", "Month by month"), monthsOut ? el("span", { class: "sub" }, fmtInt(monthsOut) + LL(" mains sur des mois à moins de 200 mains non affichées", " hands in small months not shown")) : null), breakTable(months, LL("Mois", "Month"))) : null,
          el("div", { class: "card stack" }, el("h2", { style: "margin:0" }, LL("Par position", "By position")), breakTable(posRows, "Position")),
          d.tournament && d.tournament.hands ? el("p", { class: "dim small", style: "margin:0" }, LL("Cash seulement : " + fmtInt(d.tournament.hands) + " mains de tournoi écartées (" + sInt(d.tournament.net_bb) + " bb de jetons, qui ne se comparent pas à des bb de cash). Rake payé : ta part du rake de chaque pot où tu as mis de l'argent, au prorata de ta mise.", "Cash only: tournament hands left out.")) : null);
      } else if (v === "hours" || v === "sess" || v === "tables" || v === "cond") {
        // une carte par découpage ; en tête, une seule conclusion pour toute la vue
        const card = (title, sub, rows, first, extra) => ({ title, rows, node: el("div", { class: "card stack" }, el("h2", { style: "margin:0" }, title, sub ? el("span", { class: "sub" }, sub) : null), extra || null, rows ? breakTable(rows, first) : null) });
        const slotStrip = () => el("div", { class: "slot-strip" }, (d.slots || []).map((r) => el("div", { class: "slot " + (!r.n ? "" : inNoise(r) ? "" : r.ev_bb100 > 0 ? "pos" : "neg"), title: r.n ? "± " + nm(r.ci, 1) + LL(" · réel ", " · actual ") + sg(r.bb100, 1) + " bb/100" : null },
          el("div", { class: "rk-l" }, r.label), el("div", { class: "slot-v" }, r.n ? sg(r.ev_bb100, 1) : "—", el("span", { class: "rk-u" }, " bb/100")), el("div", { class: "rk-s" }, fmtInt(r.n) + LL(" mains", " hands") + (r.n ? " · ± " + nm(r.ci, 1) : "")))));
        const cards = v === "hours" ? [
          Object.assign(card(LL("Heure de la journée", "Hour of the day"), LL("heure locale · bb/100 (all-in EV) en haut, volume de mains en bas", "local time · bb/100 on top, volume below"), null, null, el("div", { class: "stack", style: "gap:14px" }, slotStrip(), hourChart(d.hours),
            el("details", { class: "lines-more" }, el("summary", null, LL("Voir le tableau heure par heure", "Hour-by-hour table")), breakTable(d.hours.filter((r) => r.n), LL("Heure", "Hour"))))), { rows: (d.slots || []).concat(d.hours.filter((r) => r.n).map((r) => Object.assign({}, r, { hourRow: true }))) }),
          card(LL("Jour de la semaine", "Day of the week"), null, d.days, LL("Jour", "Day"))]
          : v === "sess" ? [
          card(LL("Ton résultat dans la session jusqu'ici", "Your session result so far"), LL("tes gains réels depuis le début de la session, avant chaque main", "your actual result since the session started, before each hand"), d.sstate || [], LL("Avant la main", "Before the hand")),
          card(LL("Après un bad beat ou un gros pot", "After a bad beat or a big pot"), LL("les 30 minutes qui suivent : bad beat = all-in perdu avec ≥ 50 bb d'équité · gros pot = 100 bb ou plus", "the next 30 minutes"), d.tilt || [], LL("Moment", "Moment")),
          card(LL("Depuis combien de temps tu joues", "Time since you sat down"), null, d.phase, LL("Temps de jeu", "Time played")),
          card(LL("Heure de début de la session", "Session start time"), LL("toutes les mains d'une session comptent dans le créneau où tu l'as commencée", "every hand counts in its start slot"), d.sess_start || [], LL("Tu commences", "You start"))]
          : [
          card(LL("Tables ouvertes en même temps", "Tables open at once"), LL("toutes rooms confondues", "all rooms"), d.tables, "Tables"),
          card(LL("Joueurs à la table", "Players at the table"), LL("joueurs servis dans la main, toi compris", "players dealt in, you included"), d.players || [], LL("Table", "Table")),
          card(LL("Fish à la table", "Fish at the table"), LL("joueurs classés fish (règle de l'app ou ton classement dans Aliases)", "players classed as fish"), (d.fish || []).filter((r) => r.n), "Fish"),
          card(LL("Ton tapis en début de main", "Your stack at the start of the hand"), null, (d.stack || []).filter((r) => r.n), LL("Tapis", "Stack"))];
        const out = [];
        let tested = 0;
        const jeuOut = [];
        cards.forEach((c) => (c.rows || []).forEach((r) => { if (r.n >= MIN_READ) tested++; if (r.n && !inNoise(r)) out.push({ c: c.title, r }); if (r.jeu && r.n >= MIN_READ && !r.hourRow) jeuOut.push({ c: c.title, r }); }));
        out.sort((x, y) => Math.abs(y.r.ev_bb100) - Math.abs(x.r.ev_bb100));
        body.append(el("div", { class: "card res-out " + (out.length ? "on" : "") }, el("strong", null, out.length ? LL("Ce qui sort de la marge due à la chance", "What leaves the luck margin") : LL("Rien ne sort encore de la marge due à la chance", "Nothing leaves the luck margin yet")),
          out.length ? el("div", { class: "res-out-l" }, out.map((x) => el("span", { class: "res-out-i" }, el("span", { class: "dim" }, x.c + " · "), el("strong", null, x.r.label), " ",
            el("span", { class: x.r.ev_bb100 > 0 ? "good" : "bad" }, sg(x.r.ev_bb100, 1) + " bb/100"), el("span", { class: "dim" }, " ± " + nm(x.r.ci, 1))))) :
            el("p", { class: "muted small", style: "margin:0" }, LL("Aucune ligne de cette vue n'a à la fois 1 000 mains et un bb/100 hors de son IC 95 % : pas de conclusion à tirer, joue comme tu le sens.", "No row has both 1,000 hands and a bb/100 outside its 95 % CI.")),
          jeuOut.length ? el("div", { class: "res-out-l" }, el("span", { class: "dim small", style: "align-self:center" }, LL("Ton jeu change nettement :", "Your play clearly changes:")), jeuOut.map((x) => el("span", { class: "res-out-i" }, el("span", { class: "dim" }, x.c + " · "), el("strong", null, x.r.label), " ", jeuChips(x.r)))) : null,
          out.length ? el("p", { class: "dim small", style: "margin:0" }, LL("Sur " + tested + " lignes lues dans cette vue, environ " + Math.max(1, Math.round(tested / 20)) + (Math.round(tested / 20) > 1 ? " sortent" : " sort") + " de sa marge par pur hasard (IC 95 %) : ne retiens que ce qui revient sur plusieurs mois ou plusieurs rooms. Et hors de la marge ne veut pas dire « la cause » : un créneau ou une table peut cacher autre chose (limite, room, adversaires). Croise avec les filtres site et limites avant de changer tes habitudes.", "About 1 row in 20 leaves its margin by chance.")) : null),
          ...cards.map((c) => c.node),
          el("p", { class: "dim small", style: "margin:0" }, LL("Cash seulement. Session = mains sans trou de plus de 30 min, tous sites confondus. Barre grise = dans la marge due à la chance (IC 95 %) ou moins de 1 000 mains. Au survol d'une ligne : le bb/100 réel, le VPIP et le PFR.", "Cash only. Grey bar = within the luck margin or under 1,000 hands.")));
      } else drawPlayers(body);
    }
    async function load() {
      body.classList.add("loading"); kpi.classList.add("loading");
      const key = JSON.stringify(params());
      const r = await api("/api/results/full", params());
      if (!alive(seq) || key !== JSON.stringify(params())) return;
      d = r;
      body.classList.remove("loading"); kpi.classList.remove("loading");
      drawFilters(); drawKpi(); drawViews(); drawBody();
    }
    kpi.append(el("p", { class: "muted small", style: "margin:0" }, LL("Lecture de toutes tes mains…", "Reading all your hands…")));
    await load();
  }

  // ---------------------------------------------------------------- Grille 13 × 13 (ranges du Préflop, GTO)
  function handGrid(grid, cellFn) {
    const g = el("div", { class: "hgrid" });
    for (const row of grid) for (const hc of row) {
      const info = cellFn(hc);
      // l'encre du nom de la main suit la couleur qui occupe le plus la case (si la case est surtout vide : l'encre du fond)
      let ink = "";
      if (info) { const ps = info.parts.filter((p) => p[1] > 0); const tot = ps.reduce((s, p) => s + p[1], 0); const dom = ps.sort((a, b) => b[1] - a[1])[0]; if (dom && tot >= 0.5) ink = inkOn(dom[2]); }
      const cell = el("div", { class: "hcell" + (info ? (info.n < 5 ? " empty" : "") : " empty") + (ink ? " " + ink : ""), title: info ? info.title : hc });
      if (info) cell.append(el("div", { class: "mix" }, info.parts.filter((p) => p[1] > 0).map((p) => el("i", { style: "width:" + (100 * p[1]) + "%;background:" + p[2] }))));
      cell.append(el("span", null, hc));
      g.append(cell);
    }
    return g;
  }




  // ---------------------------------------------------------------- Coach : la bulle
  // Le coach vit dans une bulle en bas à droite, hors de l'écran affiché : elle reste ouverte quand on change d'onglet
  // (demande de noah, 20/11), et chaque question part avec l'écran où tu es. La conversation est gardée par le serveur.
  const coach = { open: null, dock: null, log: [], busy: false, unread: 0, built: false };
  try { const v = localStorage.getItem("coachOpen"); coach.open = v === null ? null : v === "1"; const d = localStorage.getItem("coachDock"); coach.dock = d === null ? null : d === "1"; } catch (e) { /* stockage indisponible */ }
  // ancré à droite, le coach ne cache rien : le contenu se décale. Par défaut sur un écran large ; sinon bulle flottante.
  if (coach.dock === null) coach.dock = window.innerWidth >= 1700;
  const coachOnline = () => !!(state.overview && state.overview.chat && state.overview.chat.online);
  // où tu es dans l'app, en une ligne : « Défense BB · SRP : BB vs BTN* · HERO = Dczecj »
  function coachCtx() {
    const names = Object.assign({ home: LL("Accueil", "Home"), preflop: "Préflop", exploits: LL("Mes exploits", "My exploits"), sessions: "Sessions", graph: LL("Résultats", "Results"), aliases: "Aliases", import: LL("Importer des mains", "Import"), settings: LL("Réglages", "Settings"), jeu: LL("Mon jeu", "My game"), joueurs: LL("Adversaires", "Opponents"), fish: "Fish" }, SPOT_TABS);
    const parts = [names[state.screen] || state.screen];
    const h = document.querySelector("#content .spot-h");
    if (h && TAB_ORDER.indexOf(state.screen) >= 0) parts.push([...h.children].map((x) => x.textContent.trim()).join(" : "));
    const sp = document.querySelector("#content .s-pillbtn.on");                    // v0.6 : page simple d'un spot, le matchup choisi
    if (!h && sp && TAB_ORDER.indexOf(state.screen) >= 0) parts.push(tabPot(state.screen) + " : " + sp.textContent.trim());
    if (isMe()) parts.push("HERO = " + meShort()); else if (isOpp()) parts.push(LL("tu exploites ", "exploiting ") + oppShort());
    return parts.join(" · ");
  }
  function coachToggle(open) {
    coach.open = open === undefined ? !coach.open : !!open;
    if (coach.open) coach.unread = 0;
    try { localStorage.setItem("coachOpen", coach.open ? "1" : "0"); } catch (e) { /* stockage indisponible */ }
    paintCoach();
    if (coach.open) { const i = $("#coach .coach-in"); if (i && !i.disabled) i.focus(); }
  }
  // le coach écrit en markdown léger : gras, `code`, listes à puces ou numérotées, paragraphes. Rendu en éléments DOM
  // (jamais en HTML brut) pour qu'un pseudo ou une note ne puisse rien injecter dans la page.
  function mdInline(t) {
    const out = [];
    String(t).split(/(\*\*[^*]+\*\*|`[^`]+`)/).forEach((p) => {
      if (!p) return;
      if (/^\*\*[^*]+\*\*$/.test(p)) out.push(el("strong", null, p.slice(2, -2)));
      else if (/^`[^`]+`$/.test(p)) out.push(el("code", null, p.slice(1, -1)));
      else out.push(document.createTextNode(p));
    });
    return out;
  }
  function mdLite(text) {
    const box = el("div", { class: "md" });
    let list = null, para = [];
    const flush = () => { if (para.length) { box.append(el("p", null, mdInline(para.join(" ")))); para = []; } };
    String(text || "").split("\n").forEach((raw) => {
      const ln = raw.trim();
      const ul = /^[-*•]\s+(.*)$/.exec(ln), ol = /^\d+[.)]\s+(.*)$/.exec(ln), h = /^#{1,4}\s+(.*)$/.exec(ln);
      if (ul || ol) {
        flush();
        const tag = ul ? "ul" : "ol";
        if (!list || list.tagName.toLowerCase() !== tag) { list = el(tag, null); box.append(list); }
        list.append(el("li", null, mdInline((ul || ol)[1])));
        return;
      }
      list = null;
      if (!ln) { flush(); return; }
      if (h) { flush(); box.append(el("p", null, el("strong", null, mdInline(h[1])))); return; }
      para.push(ln);
    });
    flush();
    return box;
  }
  // ce que le coach a lu, en mots de l'app (pas les noms internes des outils)
  const COACH_TOOL = { mes_leaks: "Tes leaks", matchup: "Le spot", exploits: "Leaks des regs", preflop: "Préflop", results: "Résultats",
    stats: "Stats", compare: "Comparaison", stat_detail: "Détail d'une stat", players: "Joueurs", opponents: "Adversaires", hands: "Mains", hand: "Une main", ranges: "Ranges" };
  function coachRenderLog() {
    const log = $("#coach .coach-log");
    if (!log) return;
    log.innerHTML = "";
    if (!coach.log.length) coach.log.push({ role: "assistant", text: coachOnline()
      ? LL("Je suis là, quel que soit l'onglet. Pose ta question sur le spot que tu regardes : « Pourquoi je perds en P3B BTN vs CO ? », « Mon fold vs c-bet est-il un leak face aux regs ? »", "I'm here on every tab. Ask about the spot you are looking at.")
      : t("chat.offline") + ((state.overview && state.overview.chat && state.overview.chat.relay)
        ? LL(" Pour l'activer : Réglages → Coach → colle ton code d'accès.", " To turn it on: Settings → Coach → paste your access code.")
        : LL(" Pour l'activer : page d'administration (adresse #admin) → clé API Claude.", " To enable it: admin page (#admin) → Claude API key.")) });
    coach.log.forEach((m) => {
      if (m.tools && m.tools.length) log.append(el("div", { class: "toolchips" }, [...new Set(m.tools.map((x) => COACH_TOOL[x.name] || LL("Ta base", "Your data")))].map((x) => el("span", { class: "tool" }, x))));
      log.append(el("div", { class: "msg " + m.role }, m.role === "assistant" ? mdLite(m.text) : m.text));
    });
    if (coach.busy) log.append(el("div", { class: "msg assistant muted" }, el("span", { class: "spinner" }), " …"));
    const qz = coach.quota || (state.overview && state.overview.chat && state.overview.chat.quota);   // v0.5.2 : questions restantes aujourd'hui (si un quota est réglé)
    if (qz && qz.limit) log.append(el("div", { class: "dim tiny", style: "text-align:center;margin-top:4px" }, qz.left > 0 ? LL("Questions restantes aujourd'hui : ", "Questions left today: ") + qz.left + " / " + qz.limit : LL("Plus de questions aujourd'hui : le compteur repart demain.", "No questions left today: the counter resets tomorrow.")));
    log.scrollTop = log.scrollHeight;
  }
  async function coachSend() {
    const input = $("#coach .coach-in");
    const q = (input.value || "").trim();
    if (!q || coach.busy) return;
    coach.log.push({ role: "user", text: q }); input.value = ""; coach.busy = true; coachRenderLog();
    let r = null;
    try { r = await api("/api/chat", null, { conv_id: "default", message: q, context: coachCtx() }); } catch (e) { r = { error: LL("Le coach ne répond pas : ", "The coach does not answer: ") + e.message }; }
    coach.busy = false;
    coach.log.push({ role: "assistant", text: (r && (r.reply || r.error)) || "—", tools: r && r.tools_used });
    if (r && r.quota) coach.quota = r.quota;
    if (!coach.open) coach.unread++;
    coachRenderLog(); paintCoach();
  }
  function paintCoach() {
    const root = $("#coach");
    if (!root) return;
    if (!coach.built) {
      coach.built = true;
      const input = el("textarea", { class: "coach-in", rows: "1", placeholder: t("chat.placeholder") });
      input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); coachSend(); } });
      input.addEventListener("focus", () => { $("#coach .coach-ctx").textContent = coachCtx(); });   // le matchup affiché a pu changer depuis l'ouverture
      root.append(
        el("button", { class: "coach-fab", title: LL("Ouvrir le coach", "Open the coach"), onclick: () => coachToggle(true) },
          el("span", { class: "coach-fab-ico", html: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7.2L8 21v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg>' }),
          el("span", { class: "coach-fab-lbl" }, "Coach"), el("span", { class: "coach-unread hidden" })),
        el("div", { class: "coach-panel" },
          el("div", { class: "coach-head" }, el("span", { class: "coach-dot" }), el("strong", null, "Coach"), el("span", { class: "coach-ctx" }),
            el("button", { class: "coach-btn", title: LL("Nouvelle conversation", "New conversation"), onclick: async () => { await api("/api/chat/reset", null, { conv_id: "default" }).catch(() => null); coach.log = []; coachRenderLog(); } }, "↺"),
            el("button", { class: "coach-btn coach-dockbtn", onclick: () => { coach.dock = !coach.dock; try { localStorage.setItem("coachDock", coach.dock ? "1" : "0"); } catch (e) { /* stockage indisponible */ } paintCoach(); } }, "◨"),
            el("button", { class: "coach-btn", title: LL("Réduire (la conversation est gardée)", "Minimise"), onclick: () => coachToggle(false) }, "—")),
          el("div", { class: "coach-log chat-log" }),
          el("div", { class: "coach-foot" }, input, el("button", { class: "btn primary coach-send", onclick: coachSend }, t("chat.send")))));
    }
    if (coach.open === null && state.overview) coach.open = coachOnline();       // au premier lancement : ouvert si le coach est actif
    const on = coachOnline();
    root.classList.toggle("open", !!coach.open);
    root.classList.toggle("offline", !on);
    document.body.classList.toggle("coach-dock", !!coach.open && !!coach.dock);
    const db = $("#coach .coach-dockbtn");
    db.title = coach.dock ? LL("Détacher : bulle flottante par-dessus la page", "Undock: floating bubble") : LL("Ancrer à droite : la page se décale, rien n'est caché", "Dock right: the page shifts, nothing is hidden");
    db.classList.toggle("on", !!coach.dock);
    $("#coach .coach-ctx").textContent = coachCtx();
    const inp = $("#coach .coach-in"), snd = $("#coach .coach-send");
    inp.disabled = !on; snd.disabled = !on;
    inp.placeholder = on ? t("chat.placeholder") : LL("Coach indisponible (clé API à renseigner sur la page #admin)", "Coach unavailable (API key on the #admin page)");
    const un = $("#coach .coach-unread");
    un.textContent = coach.unread ? String(coach.unread) : ""; un.classList.toggle("hidden", !coach.unread);
    if (coach.open && !$("#coach .coach-log").childNodes.length) coachRenderLog();
  }

  // ---------------------------------------------------------------- Import
  async function importScreen(seq) {
    const ov = state.overview || await refreshOverview();
    setTitle(t("import.title"), t("import.sub"));
    const path = el("input", { type: "text", placeholder: "C:\\Users\\<toi>\\Documents\\Winamax Poker\\handhistory  ·  C:\\Users\\<toi>\\AppData\\Local\\PokerStars\\HandHistory\\<pseudo>" });
    const status = el("div", { class: "muted small" });
    const report = el("div", { class: "stack" });
    const renderReport = (r) => {
      report.innerHTML = "";
      if (!r) return;
      if (r.error) { report.append(el("p", { class: "bad" }, r.error)); return; }
      report.append(el("div", { class: "tiles" }, tile(en() ? "Files read" : "Fichiers lus", fmtInt(r.files), r.files_skipped ? fmtInt(r.files_skipped) + (en() ? " unchanged skipped" : " inchangés ignorés") : ""), tile(en() ? "Hands added" : "Mains ajoutées", fmtInt(r.hands_added), Object.entries(r.formats || {}).map(([k, v]) => siteName(k) + " " + fmtInt(v)).join(" · "), { cls: "good" }), tile(en() ? "Already present" : "Déjà présentes", fmtInt(r.hands_skipped), "")));
      if (r.unsupported && r.unsupported.length) report.append(el("div", { class: "card flat" }, el("h3", { class: "warn" }, en() ? "Unsupported files" : "Fichiers non pris en charge"), el("ul", { class: "small", style: "margin:0;padding-left:18px" }, r.unsupported.slice(0, 20).map((u) => el("li", null, u.file + " · " + u.format)))));
      if (r.warnings && r.warnings.length) report.append(el("details", { class: "more" }, el("summary", null, r.warnings.length + (en() ? " parsing warning(s)" : " avertissement(s) de parsing")), el("ul", { class: "small muted", style: "padding-left:18px" }, r.warnings.map((w) => el("li", null, w)))));
    };
    const poll = async () => { const s = await api("/api/import/status"); if (s.running) { status.innerHTML = ""; status.append(el("span", { class: "spinner" }), " " + (en() ? "Importing… " : "Import en cours… ") + (s.report ? fmtInt(s.report.hands_added) + " " + t("hands") : "")); setTimeout(poll, 800); } else { status.textContent = s.report ? (en() ? "Import done." : "Import terminé.") : ""; renderReport(s.report); refreshOverview(); } };
    const btn = el("button", { class: "btn primary", onclick: async () => { const r = await api("/api/import", null, { path: path.value.trim() }); if (r.error) return toast(r.error); poll(); } }, en() ? "Import folder" : "Importer le dossier");
    const drop = el("div", { class: "dropzone" }, en() ? "Drop hand-history files here (or click to choose)" : "Glisse des fichiers d'historique ici (ou clique pour choisir)");
    const fileInput = el("input", { type: "file", multiple: true, class: "hidden" });
    const upload = async (files) => { const fd = new FormData(); for (const f of files) fd.append("files", f, f.name); status.innerHTML = ""; status.append(el("span", { class: "spinner" }), " " + files.length + " …"); const r = await (await fetch("/api/upload", { method: "POST", body: fd })).json(); status.textContent = en() ? "Import done." : "Import terminé."; renderReport(r); refreshOverview(); };
    drop.onclick = () => fileInput.click(); fileInput.onchange = () => upload([...fileInput.files]);
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); }; drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); upload([...e.dataTransfer.files]); };
    if (ov.import && ov.import.running) poll(); else if (ov.import && ov.import.report) renderReport(ov.import.report);
    // --- import automatique : dossiers surveillés
    const watchBox = el("div", { class: "stack" });
    const renderWatch = async () => {
      const w = await api("/api/import/watch");
      if (!alive(seq)) return;
      watchBox.innerHTML = "";
      const list = el("div", { class: "stack", style: "gap:6px" });
      (w.dirs || []).forEach((d) => list.append(el("div", { class: "row", style: "justify-content:space-between" }, el("code", { class: "small" }, d), el("button", { class: "btn small", onclick: async () => { await api("/api/settings", null, { watch_dirs: w.dirs.filter((x) => x !== d) }); renderWatch(); } }, en() ? "Remove" : "Retirer"))));
      if (!(w.dirs || []).length) list.append(el("p", { class: "muted small" }, en() ? "No folder watched yet." : "Aucun dossier surveillé pour l'instant."));
      const inp = el("input", { type: "text", placeholder: en() ? "Folder to watch" : "Dossier à surveiller (ex. C:\\Users\\<toi>\\Documents\\Winamax Poker\\handhistory)" });
      const addDir = async (v) => { if (!v) return; await api("/api/settings", null, { watch_dirs: [...(w.dirs || []), v] }); await api("/api/import/watch", null, { now: true }); renderWatch(); refreshOverview(); };
      const browse = el("button", { class: "btn", onclick: async () => { browse.disabled = true; const r = await api("/api/pick_folder", null, { title: en() ? "Choose the hand history folder" : "Choisis le dossier d'historiques de mains" }); browse.disabled = false; if (r && r.path) { inp.value = r.path; addDir(r.path); } } }, en() ? "Browse…" : "Parcourir…");
      const add = el("button", { class: "btn primary", onclick: () => addDir(inp.value.trim()) }, en() ? "Add" : "Ajouter");
      const last = w.last_run ? new Date(w.last_run * 1000).toLocaleTimeString() : "—";
      const st = el("p", { class: "muted small" }, (en() ? "Checked every " : "Vérification toutes les ") + w.interval + " s · " + (en() ? "last check " : "dernière vérification ") + last + " · " + (en() ? "hands added in total: " : "mains ajoutées au total : ") + fmtInt(w.total_added || 0));
      if (w.running) { st.prepend(el("span", { class: "spinner" }), " "); st.append(" · " + (en() ? "import running: " : "import en cours : ") + fmtInt(w.progress || 0) + " " + (en() ? "new hands" : "nouvelles mains")); setTimeout(() => { if (alive(seq)) renderWatch(); }, 1500); }
      else if (w.last_added) refreshOverview();
      const now = el("button", { class: "btn small", onclick: async () => { await api("/api/import/watch", null, { now: true }); renderWatch(); refreshOverview(); } }, en() ? "Check now" : "Vérifier maintenant");
      watchBox.append(list, el("div", { class: "row" }, browse, inp, add), el("div", { class: "row" }, st, now));
      if (w.errors && w.errors.length) watchBox.append(el("ul", { class: "small warn", style: "margin:0;padding-left:18px" }, w.errors.map((e) => el("li", null, e))));
    };
    renderWatch();
    // --- base GTO : HH jouées par le bot (PioSOLVER), base séparée
    const gtoBox = el("div", { class: "stack" });
    const renderGto = async () => {
      const g = await api("/api/gtohh/status");
      if (!alive(seq)) return;
      gtoBox.innerHTML = "";
      const r = g.report || {};
      if (g.running) {
        gtoBox.append(el("p", { class: "muted small" }, el("span", { class: "spinner" }), " " + (en() ? "Importing the bot hands… " : "Import des mains du bot… ") + fmtInt(r.hands_added || 0) + (en() ? " hands kept" : " mains gardées") + (r.current ? " · " + r.current : "")));
        setTimeout(() => { if (alive(seq)) renderGto(); }, 1500);
        return;
      }
      if (r.error) gtoBox.append(el("p", { class: "bad small" }, r.error));
      const b = g.base || {};
      if (b.loaded) {
        const lines = (b.lines || []).filter((x) => x.n >= 100).map((x) => (x.pot_type === "3BP" ? "P3B " : "SRP ") + PLBL(x.position) + " vs " + PLBL(x.opp_pos) + " " + fmtInt(x.n));
        gtoBox.append(el("p", { class: "small" }, el("strong", null, fmtInt(b.hands)), en() ? " bot hands in the GTO base" : " mains du bot dans la base GTO"), lines.length ? el("p", { class: "dim small", style: "margin:0" }, lines.join(" · ")) : null);
      } else gtoBox.append(el("p", { class: "muted small" }, en() ? "No GTO base yet: the GTO column of the spot tabs stays empty." : "Pas encore de base GTO : la colonne GTO des onglets par spot reste vide."));
      const pick = el("button", { class: "btn primary", onclick: async () => {
        pick.disabled = true;
        const p = await api("/api/pick_files", null, { title: en() ? "Bot hand-history archives (SRP_hh, 3B_hh…)" : "Archives des HH du bot (SRP_hh, 3B_hh…)" });
        pick.disabled = false;
        if (!p.paths || !p.paths.length) return;
        const res = await api("/api/gtohh/import", null, { paths: p.paths });
        if (res.error) return toast(res.error);
        renderGto();
      } }, en() ? "Choose the archives…" : "Choisir les archives…");
      gtoBox.append(el("div", { class: "row" }, pick, el("span", { class: "dim small" }, en() ? "zip or txt, several at once · 50,000 hands kept per preflop line (each flop keeps its weight)" : "zip ou txt, plusieurs à la fois · 50 000 mains gardées par ligne préflop (chaque flop garde son poids)")));
    };
    renderGto();
    // --- v0.5 : simulateur d'exploits (mains du bot complètes, repondérées par les écarts de tes regs)
    const simBox = el("div", { class: "stack" });
    const renderSim = async () => {
      const st = await api("/api/simul/status");
      if (!alive(seq)) return;
      simBox.innerHTML = "";
      if (st.running) {
        simBox.append(el("p", { class: "muted small" }, el("span", { class: "spinner" }), " " + (st.step === "matchups" ? LL("Calcul des exploits : matchup " + (st.done + 1) + " sur " + st.total + " (" + (st.current || "") + ")", "Computing: " + (st.done + 1) + " / " + st.total)
          : LL("Mains du bot : ", "Bot hands: ") + (st.current || st.step || ""))));
        setTimeout(() => { if (alive(seq)) renderSim(); }, 2000);
        return;
      }
      if (st.error) simBox.append(el("p", { class: "bad small" }, st.error));
      const r = st.resultats;
      simBox.append(el("p", { class: "small" }, (st.lignes || []).length ? LL("Mains du bot prêtes : " + st.lignes.length + " lignes.", "Bot hands ready: " + st.lignes.length + " lines.") : LL("Mains du bot pas encore construites.", "Bot hands not built yet."),
        r ? LL(" Exploits calculés le " + r.date + " sur " + fmtInt(r.mains) + " mains : " + r.regles + " règle(s) chiffrée(s), " + r.river + " règle(s) river mesurée(s).", " Computed " + r.date + ".") : ""));
      const build = el("button", { class: "btn primary", onclick: async () => {
        build.disabled = true;
        let paths = st.archives || [];
        if (!paths.length) { const p = await api("/api/pick_files", null, { title: LL("Archives des HH du bot (SRP hh.zip, 3B hh.zip)", "Bot archives") }); paths = (p && p.paths) || []; }
        const res = await api("/api/simul/build", null, { paths });
        build.disabled = false;
        if (res.error) return toast(res.error);
        renderSim();
      } }, (st.lignes || []).length ? LL("Reconstruire les mains du bot", "Rebuild the bot hands") : LL("Construire les mains du bot", "Build the bot hands"));
      const comp = el("button", { class: "btn", disabled: (st.lignes || []).length ? null : true, onclick: async () => { const res = await api("/api/simul/compute", null, {}); if (res.error) return toast(res.error); renderSim(); } },
        LL("Recalculer les exploits", "Recompute the exploits"));
      simBox.append(el("div", { class: "row" }, build, comp, el("span", { class: "dim small" }, LL("une fois (≈ 1 h pour les mains, ≈ 1 h pour les exploits), en fond ; à refaire après un gros import", "once, in the background"))));
    };
    renderSim();
    const simCard = el("div", { class: "card stack" }, el("h2", null, LL("Simulateur d'exploits", "Exploit simulator"), el("span", { class: "sub" }, LL("toutes les mains du bot, repondérées pour jouer comme tes regs : ce que vaut chaque action contre eux, sans calcul chez toi", "all bot hands, reweighted to play like your regs"))), simBox);
    const gtoCard = el("div", { class: "card stack" }, el("h2", null, en() ? "GTO base · bot hands" : "Base GTO · HH du bot", el("span", { class: "sub" }, en() ? "hands played by PioSOLVER (PokerStars format), kept in a separate base, never mixed with yours" : "mains jouées par PioSOLVER (format PokerStars), dans une base à part, jamais mélangée avec tes mains")), gtoBox);
    content(el("div", { class: "card stack" }, el("h2", null, en() ? "Automatic import" : "Import automatique", el("span", { class: "sub" }, en() ? "the app watches these folders while it runs and imports new hands by itself, like a tracker" : "l'app surveille ces dossiers tant qu'elle tourne et importe les nouvelles mains toute seule, comme un tracker")), watchBox),
      el("div", { class: "card stack" }, el("h2", null, en() ? "From a folder on this PC (once)" : "Depuis un dossier du PC (une fois)"), el("div", { class: "row" }, el("button", { class: "btn", onclick: async (e) => { e.target.disabled = true; const r = await api("/api/pick_folder", null, { title: en() ? "Choose the folder to import" : "Choisis le dossier à importer" }); e.target.disabled = false; if (r && r.path) path.value = r.path; } }, en() ? "Browse…" : "Parcourir…"), path, btn), status), el("div", { class: "card stack" }, el("h2", null, en() ? "From files" : "Depuis des fichiers"), drop, fileInput), report,
      el("div", { class: "card flat" }, el("h3", null, en() ? "Formats read" : "Formats lus"), el("p", { class: "small muted" }, "Winamax, PokerStars, GGPoker / Natural8" + (en() ? " and any room exporting PokerStars-style. Each imported hand is checked (winnings + rake = 0)." : " et toute room exportant « à la PokerStars ». Chaque main importée est vérifiée (gains + rake = 0)."))), gtoCard, simCard);
  }

  // ---------------------------------------------------------------- Réglages (client) et administration (cachée)
  async function settings(seq) {
    const s = await api("/api/settings");
    setTitle(t("settings.title"), t("settings.sub"));
    const lang = el("select", { class: "input" }, el("option", { value: "fr", selected: s.lang === "fr" ? true : null }, "Français"), el("option", { value: "en", selected: s.lang === "en" ? true : null }, "English"));
    const curFond = fondOf(s.theme);
    const theme = el("select", { class: "input" }, Object.keys(FONDS).map((k) => el("option", { value: k, selected: k === curFond ? true : null }, FONDS[k][en() ? 1 : 0])));
    theme.addEventListener("change", () => setFond(theme.value, false));   // aperçu immédiat, enregistré par « Enregistrer »
    const names = el("input", { type: "text", value: s.hero_names || "", placeholder: "winamax:Pseudo, ggpoker:Pseudo" });
    const save = async () => { await api("/api/settings", null, { lang: lang.value, theme: theme.value, hero_names: names.value.trim() }); toast("OK"); await refreshOverview(); route(); };
    const field = (label, input, help) => el("div", { class: "stack", style: "gap:4px" }, el("label", { class: "small muted" }, label), input, help ? el("div", { class: "dim tiny" }, help) : null);
    const updBox = el("div", { class: "stack", style: "gap:10px" }, el("div", { class: "dim small" }, "…"));
    const coachBox = el("div", { class: "stack", style: "gap:10px" }, el("div", { class: "dim small" }, "…"));
    // v0.6 : l'affichage (le même choix qu'au pied du menu)
    const modeCard = el("div", { class: "card stack", style: "max-width:560px" }, el("h2", null, LL("Affichage", "Display")),
      segmented([{ value: "simple", label: LL("Simple", "Simple") }, { value: "expert", label: LL("Expert", "Expert") }], state.mode, (v) => setMode(v)),
      el("p", { class: "dim small", style: "margin:0" }, state.mode === "expert" ? LL("Expert : tous les tableaux, par sizing, avec les regs, les exploits chiffrés et les calculs.", "Expert: every table, by sizing, with regs, quantified exploits and computations.")
        : LL("Simple : toi face à la GTO, une jauge par stat. Le détail reste à un clic (bouton « Vue expert » de chaque page).", "Simple: you against GTO, one gauge per stat. Details stay one click away.")));
    content(modeCard, el("div", { class: "card stack", style: "max-width:560px" }, field(t("settings.lang"), lang), field(t("settings.theme"), theme), field(t("settings.hero"), names), el("div", { class: "row" }, el("button", { class: "btn primary", onclick: save }, t("settings.save")))),
      el("div", { class: "card stack", style: "max-width:560px" }, el("h2", null, "Coach", el("span", { class: "sub" }, LL("ton code d'accès au coach IA", "your AI coach access code"))), coachBox),
      el("div", { class: "card stack", style: "max-width:560px" }, el("h2", null, LL("Mises à jour", "Updates"), el("span", { class: "sub" }, LL("tes mains, tes réglages et la base du bot ne sont jamais touchés", "your hands, settings and bot base are never touched"))), updBox),
      quitCard());
    coachCard(coachBox, seq);
    updateCard(updBox, seq);
  }

  // ---- v0.5.4 : code d'accès au coach (version publique : le coach passe par le relais de l'équipe)
  async function coachCard(box, seq) {
    const c = await api("/api/coach");
    if (!alive(seq)) return;
    box.innerHTML = "";
    const msg = el("div", { class: "small" });
    const say = (txt, bad) => { msg.className = "small" + (bad ? " warn-box" : ""); msg.style.padding = bad ? "8px 12px" : ""; msg.style.borderRadius = bad ? "10px" : ""; msg.textContent = txt; };
    if (c.mode === "cle") { box.append(el("div", { class: "small" }, LL("Le coach utilise la clé API enregistrée sur ce PC (page #admin).", "The coach uses the API key saved on this computer (#admin page)."))); return; }
    if (!c.relay) { box.append(el("div", { class: "small muted" }, LL("Coach non configuré sur cette installation.", "Coach not set up on this install."))); return; }
    const code = el("input", { type: "text", class: "input", autocomplete: "off", spellcheck: "false", placeholder: c.has_code ? LL("code enregistré (", "code saved (") + c.code + ")" : "BGTO-XXXX-XXXX-XXXX" });
    const ok = el("button", { class: "btn primary" }, c.has_code ? LL("Changer de code", "Change code") : LL("Activer le coach", "Turn on the coach"));
    ok.onclick = async () => {
      const v = code.value.trim();
      if (!v) { say(LL("Colle le code reçu avec ton abonnement.", "Paste the code you received with your subscription."), true); return; }
      ok.disabled = true; say(LL("Vérification du code…", "Checking the code…"));
      const r = await api("/api/coach", null, { code: v });
      ok.disabled = false;
      if (!r.ok) { say(r.erreur || LL("Code refusé.", "Code refused."), true); return; }
      code.value = ""; toast(LL("Coach activé", "Coach on")); await refreshOverview(); coachCard(box, seq);
    };
    const state0 = c.has_code
      ? el("div", { class: "row", style: "gap:10px;align-items:center;flex-wrap:wrap" }, el("span", { class: "badge net" }, LL("activé", "on")), el("span", { class: "small muted" }, LL("code ", "code ") + c.code))
      : el("div", { class: "small muted" }, LL("Le code d'accès t'est envoyé avec ton abonnement. Colle-le ici une fois : il reste sur cet ordinateur.", "Your access code comes with your subscription. Paste it here once: it stays on this computer."));
    const off = c.has_code ? el("button", { class: "btn" }, LL("Retirer le code", "Remove code")) : null;
    if (off) off.onclick = async () => { await api("/api/coach", null, { code: "" }); await refreshOverview(); coachCard(box, seq); };
    box.append(state0, el("div", { class: "row", style: "gap:8px;flex-wrap:wrap" }, el("div", { style: "flex:1;min-width:200px" }, code), ok, off), msg);
  }

  // ---- v0.5.4 : quitter l'app (sur Mac, elle tourne sans fenêtre noire)
  function quitCard() {
    const b = el("button", { class: "btn" }, LL("Quitter Beyond GTO", "Quit Beyond GTO"));
    const note = el("div", { class: "dim tiny" }, LL("Arrête l'app sur cet ordinateur. Pour la rouvrir : son icône.", "Stops the app on this computer. To open it again: its icon."));
    let armed = false;
    b.onclick = async () => {
      if (!armed) {
        const busy = (await api("/api/update").catch(() => ({}))).occupe;
        armed = true; b.textContent = LL("Confirmer : quitter", "Confirm: quit");
        if (busy) note.textContent = LL("En ce moment : ", "Right now: ") + busy + LL(". Quitter l'arrête ; il reprendra au prochain lancement.", ". Quitting stops it; it resumes next time.");
        return;
      }
      b.disabled = true;
      await api("/api/quit", null, {}).catch(() => null);
      document.body.innerHTML = "";
      document.body.append(el("div", { style: "max-width:520px;margin:80px auto;padding:0 16px;text-align:center" }, el("h2", null, LL("Beyond GTO est fermé", "Beyond GTO is closed")), el("p", { class: "muted" }, LL("Tu peux fermer cet onglet. Pour revenir : l'icône Beyond GTO.", "You can close this tab. To come back: the Beyond GTO icon."))));
    };
    return el("div", { class: "card stack", style: "max-width:560px" }, el("h2", null, "Application"), el("div", { class: "row" }, b), note);
  }

  // ---- v0.5.1 : bouton « Mettre à jour » (dépôt GitHub privé, data/ jamais touché, sauvegarde et retour arrière)
  async function updateCard(box, seq) {
    const u = await api("/api/update");
    if (!alive(seq)) return;
    box.innerHTML = "";
    const msg = el("div", { class: "small" });
    const say = (txt, bad) => { msg.className = "small" + (bad ? " warn-box" : ""); msg.style.padding = bad ? "8px 12px" : ""; msg.style.borderRadius = bad ? "10px" : ""; msg.textContent = txt; };
    const head = el("div", { class: "row", style: "gap:10px;align-items:center;flex-wrap:wrap" }, el("span", null, LL("Version installée : ", "Installed version: "), el("strong", null, "v" + (u.local || "?"))));
    const result = el("div", { class: "stack", style: "gap:8px" });
    const checkBtn = el("button", { class: "btn" }, LL("Vérifier les mises à jour", "Check for updates"));
    head.append(checkBtn);
    // source : jeton GitHub en lecture seule, gardé sur ce PC (data/update.json)
    const tok = el("input", { type: "password", class: "input", autocomplete: "off", placeholder: u.config.token ? LL("jeton enregistré (", "token saved (") + u.config.token + LL(") : laisser vide pour le garder", "): leave empty to keep it") : "github_pat_…" });
    const repo = el("input", { type: "text", class: "input", value: u.config.repo || "" });
    const branch = el("input", { type: "text", class: "input", value: u.config.branch || "main" });
    const saveSrc = el("button", { class: "btn" }, LL("Enregistrer la source", "Save source"));
    saveSrc.onclick = async () => {
      const body = { repo: repo.value.trim(), branch: branch.value.trim() };
      if (tok.value.trim()) body.token = tok.value.trim();
      const r = await api("/api/update/config", null, body);
      if (r.ok) { tok.value = ""; toast(LL("Source enregistrée", "Source saved")); updateCard(box, seq); } else say(r.erreur || r.error, true);
    };
    const fld = (label, input, help) => el("div", { class: "stack", style: "gap:4px" }, el("label", { class: "small muted" }, label), input, help ? el("div", { class: "dim tiny" }, help) : null);
    const src = el("details", { class: "more" }, el("summary", null, LL("Source des mises à jour", "Update source")),
      el("div", { class: "stack", style: "gap:8px;margin-top:8px" },
        fld(LL("Jeton GitHub (dépôt privé seulement)", "GitHub token (private repository only)"), tok, LL("Inutile pour la version publique. Pour un dépôt privé : GitHub → Settings → Developer settings → Fine-grained tokens, Contents en Read-only. Gardé sur ce PC, jamais affiché en entier.", "Not needed for the public version. For a private repository: GitHub → Settings → Developer settings → Fine-grained tokens, Contents read-only. Kept on this computer, never shown in full.")),
        el("div", { class: "row", style: "gap:8px;flex-wrap:wrap" }, el("div", { style: "flex:2;min-width:180px" }, fld(LL("Dépôt", "Repository"), repo)), el("div", { style: "flex:1;min-width:100px" }, fld(LL("Branche", "Branch"), branch))),
        el("div", { class: "row" }, saveSrc)));
    // retour arrière : la sauvegarde faite avant chaque mise à jour
    const back = el("div", { class: "stack", style: "gap:6px" });
    if ((u.sauvegardes || []).length) {
      const b0 = u.sauvegardes[0].fichier;
      const ver = (b0.match(/^code-(.+)-\d{8}-\d{6}\.zip$/) || [])[1] || "?";
      const rb = el("button", { class: "btn" }, LL("Revenir à la v", "Go back to v") + ver);
      let armed = false;
      rb.onclick = async () => {
        if (!armed) { armed = true; rb.textContent = LL("Confirmer : revenir à la v", "Confirm: go back to v") + ver; return; }
        rb.disabled = true; say(LL("Retour à la v", "Going back to v") + ver + "…");
        const r = await api("/api/update/rollback", null, { fichier: b0 });
        done(r, ver);
      };
      back.append(el("div", { class: "dim tiny" }, LL("Sauvegarde du code avant la dernière mise à jour : ", "Code backup made before the last update: ") + b0), el("div", { class: "row" }, rb));
    }
    const done = (r, ver) => {
      if (!r.ok) { say(r.erreur || r.error || LL("Échec.", "Failed."), true); checkBtn.disabled = false; return; }
      if (r.deja) { say(LL("Tu es déjà à jour.", "You are already up to date.")); return; }
      if (!r.redemarrage) { say(LL("Installé (v", "Installed (v") + r.version + LL(") : quitte l'app, relance-la, puis Ctrl+F5.", "): quit the app, open it again, then Ctrl+F5.")); return; }
      say(LL("Installé (v", "Installed (v") + r.version + LL("). Redémarrage de l'app…", "). Restarting the app…"));
      const t0 = Date.now();
      const poll = async () => {
        try { const ov = await (await fetch("/api/overview", { cache: "no-store" })).json(); if (ov.app_version === r.version) { location.reload(); return; } } catch (e) { /* le serveur redémarre */ }
        if (Date.now() - t0 > 90000) { say(LL("L'app ne répond pas encore : quitte-la et relance-la.", "The app is not answering yet: quit it and open it again."), true); return; }
        setTimeout(poll, 1500);
      };
      setTimeout(poll, 2500);
    };
    checkBtn.onclick = async () => {
      checkBtn.disabled = true; result.innerHTML = ""; say(LL("Vérification…", "Checking…"));
      const c = await api("/api/update/check", null, {});
      checkBtn.disabled = false;
      if (!c.ok) { say(c.erreur || c.error, true); return; }
      if (!c.nouvelle) { say(LL("Tu es à jour : v", "Up to date: v") + c.local + LL(" (dépôt : v", " (repository: v") + c.remote + ")."); return; }
      say("");
      const go = el("button", { class: "btn primary" }, LL("Mettre à jour vers la v", "Update to v") + c.remote);
      go.onclick = async () => {
        const busy = (await api("/api/update")).occupe;
        if (busy) { say(LL("Pas maintenant : ", "Not now: ") + busy + LL(". Réessaie quand c'est fini.", ". Try again when it is done."), true); return; }
        go.disabled = true; checkBtn.disabled = true; say(LL("Téléchargement et installation…", "Downloading and installing…"));
        done(await api("/api/update/apply", null, {}), c.remote);
      };
      const date = c.date ? new Date(c.date).toLocaleString(en() ? "en-GB" : "fr-FR", { dateStyle: "medium", timeStyle: "short" }) : "";
      result.append(el("div", null, el("strong", null, "v" + c.remote), LL(" disponible", " available") + (date ? " · " + date : "")),
        c.notes ? el("div", { class: "small muted", style: "white-space:pre-wrap;max-height:220px;overflow:auto;border-left:3px solid var(--line);padding-left:10px" }, c.notes) : null,
        el("div", { class: "row" }, go));
    };
    if (!u.redemarrage_auto) back.append(el("div", { class: "dim tiny" }, LL("Lancée sans son lanceur : après une mise à jour, relance l'app à la main.", "Started without its launcher: after an update, restart the app by hand.")));
    if (u.occupe) say(LL("En ce moment : ", "Right now: ") + u.occupe + LL(" (la mise à jour attendra la fin).", " (the update will wait until it is done)."));
    box.append(head, msg, result, back, src);
  }
  async function admin(seq) {
    const s = await api("/api/admin/settings");
    setTitle("Administration", "Réservé à l'équipe : clé API du coach, Pio, bibliothèque GTO, règles de classement.");
    if (!alive(seq)) return;
    const key = el("input", { type: "password", placeholder: s.anthropic_api_key ? "clé enregistrée (laisser vide pour conserver)" : "sk-ant-…" });
    const model = el("input", { type: "text", value: s.chat_model });
    const qlimit = el("input", { type: "text", value: s.coach_daily_limit || 0 });
    const pio = el("input", { type: "text", value: s.pio_exe, placeholder: "C:\\PioSOLVER\\PioSOLVER2-pro.exe" });
    const store = el("input", { type: "text", value: s.gto_store });
    const simsDir = el("input", { type: "text", value: s.sims_dir, placeholder: "C:\\sims" });
    const r = s.player_rules;
    const rules = { min_hands: el("input", { type: "text", value: r.min_hands }), fish_vpip: el("input", { type: "text", value: r.fish_vpip }), fish_gap: el("input", { type: "text", value: r.fish_gap }), reg_vpip: el("input", { type: "text", value: r.reg_vpip }), reg_gap: el("input", { type: "text", value: r.reg_gap }), reg_pfr: el("input", { type: "text", value: r.reg_pfr }) };
    const save = async () => {
      const body = { chat_model: model.value.trim(), pio_exe: pio.value.trim(), gto_store: store.value.trim(), sims_dir: simsDir.value.trim(), coach_daily_limit: Math.max(0, parseInt(qlimit.value, 10) || 0) };
      if (key.value.trim()) body.anthropic_api_key = key.value.trim();
      await api("/api/admin/settings", null, body);
      const rr = {}; for (const [k, inp] of Object.entries(rules)) rr[k] = parseFloat(inp.value);
      const res = await api("/api/players/refresh", null, { rules: rr });
      toast("Enregistré · joueurs reclassés : " + JSON.stringify(res.by_cat)); refreshOverview();
    };
    const field = (label, input, help) => el("div", { class: "stack", style: "gap:4px" }, el("label", { class: "small muted" }, label), input, help ? el("div", { class: "dim tiny" }, help) : null);
    const steps = (s.chat && s.chat.steps) || [];
    content(el("div", { class: "grid2" },
      el("div", { class: "card stack" }, el("h2", null, "Coach (API Claude)"), el("div", { class: "row" }, el("span", { class: "badge " + (s.chat.online ? "net" : "tendance") }, s.chat.online ? "en ligne" : "hors ligne"), el("span", { class: "muted small" }, "SDK " + (s.chat.sdk_installed ? "installé" : "absent (pip install anthropic)"))),
        field("Clé API", key, "Créée sur platform.claude.com → Settings → API keys. Stockée localement."), field("Modèle", model, "claude-sonnet-5-5 par défaut ; claude-opus-5-5 pour les analyses longues."), field("Questions par jour", qlimit, "0 = illimité. Limite le coût de l'API sur ce PC ; le plafond du workspace dans la Console reste la vraie limite."),
        el("details", { class: "more" }, el("summary", null, "Étapes d'activation"), el("ol", { class: "small", style: "padding-left:18px" }, steps.map((x) => el("li", null, x))))),
      el("div", { class: "card stack" }, el("h2", null, "GTO"), field("Exécutable PioSOLVER", pio, "Lecture des nœuds river à la demande (cache ensuite)."), field("Entrepôt GTO (gto.sqlite)", store, "Produit par tools/pio_extract.py."), field("Dossier des sims (.cfr)", simsDir, ""),
        el("p", { class: "muted small" }, "Sims : " + s.gto.sims + " · références : " + Object.keys((s.gto.refs || {}).refs || {}).length))),
      el("div", { class: "card stack" }, el("h2", null, "Règle de classement des joueurs"), el("div", { class: "tiles" }, field("Mains minimum", rules.min_hands), field("Fish : VPIP ≥", rules.fish_vpip), field("Fish : VPIP − PFR ≥", rules.fish_gap), field("Reg : VPIP ≤", rules.reg_vpip), field("Reg : VPIP − PFR ≤", rules.reg_gap), field("Reg : PFR ≥", rules.reg_pfr)), el("p", { class: "dim tiny" }, "Fractions (0.40 = 40 %). Les reclassements manuels sont conservés.")),
      el("div", { class: "row" }, el("button", { class: "btn primary", onclick: save }, "Enregistrer")), el("p", { class: "dim small" }, "Dossier de données : " + s.data_dir + " · cette page n'est pas dans le menu (adresse #admin)."));
  }

  // ---------------------------------------------------------------- démarrage
  window.__app = { openReplayer };      // accès de test (console) : __app.openReplayer("id de main")
  // v0.6 : la passerelle vers simple.js (les pages de l'affichage simple). Elles lisent les mêmes routes et réutilisent
  // les mêmes jugements (niveaux de preuve, verdicts) que les pages expert : un seul calcul, deux présentations.
  window.BG = { state, api, el, $, pct, num, sgn, fmtInt, fmtDate, localTime, localDT, siteName, t, LL, en, toast, setTitle, content, skeleton, openModal, segmented, pills,
    alive, route, refreshOverview, setMode, setDetail, CH, TAB_ORDER, SPOT_TABS, SPOT_SUB, STREET_CAP, BLBL, potChip, tabPot, vsLabel, PLBL, spotTitle, statTitle, nodeName,
    layoutTitle, spotLayout, heroBetName, keyOf, cap, capF, getGaps, getOppGaps, toneOf, gapPlan, gapText, goToGap, matchupGaps, collectDev, openResponse, pioOn, spotF, spotMemKey,
    isMe, isOpp, setOpp, setSubject, clearPlayer, openPfRange, openWorkSession, durTxt, workState, workRowText, workCls, planText, oppDev, lfDev, readText, goOppCell,
    openReplayer, dailyItem, exploitText, postIt, mSeat, matchupTree, sInt, starPos, STAR_NOTE, coachToggle, analyzeSubject, storyShort, genericNodeTitle, sg, nm,
    screens: SCREENS, APP_VERSION };
  if (window.BGS) window.BGS.init(window.BG);
  refreshOverview().then(route).then(() => {
    // v0.6 : une seule fois, dire où est passé le détail (les habitués de la v0.5 arrivent sur l'affichage simple)
    try { if (!localStorage.getItem("vu06")) { localStorage.setItem("vu06", "1"); if (state.mode !== "expert") toast(LL("Nouvel affichage simple. Tout le détail : « Expert », en bas du menu.", "New simple display. Every detail: “Expert”, at the bottom of the menu."), 7000); } } catch (e) { /* stockage indisponible */ }
  });
})();
