/* v0.6 — affichage « Simple ». Les pages épurées de l'app : toi face à la GTO, une jauge par stat, très peu de texte.
   Elles lisent les mêmes routes et réutilisent les mêmes jugements que les pages expert (app.js) à travers window.BG :
   les niveaux de preuve (à corriger = établi, ça paie = établi, à tester = estimation, sinon simple écart) ne sont
   calculés qu'à un endroit. Le détail (regs, sizings, occurrences, verdict complet, calculs) reste à un clic :
   la fiche d'une stat → « Analyse complète », ou le bouton « Vue expert » de la page. */
(function () {
  "use strict";
  const S = window.BGS = { screens: {}, heroOnly: {}, both: { jeu: true, joueurs: true }, focus: null, init };

  function init(B) {
    const { state, api, el, $, pct, fmtInt, fmtDate, localTime, LL, t, setTitle, content, openModal, alive, refreshOverview, setDetail, CH,
      TAB_ORDER, SPOT_TABS, STREET_CAP, BLBL, potChip, tabPot, vsLabel, PLBL, statTitle, nodeName, spotLayout, keyOf, cap, getGaps, getOppGaps, toneOf,
      matchupGaps, openResponse, pioOn, spotF, spotMemKey, isMe, isOpp, setOpp, openPfRange, openWorkSession, durTxt, oppDev, lfDev, readText, matchupTree,
      sInt, STAR_NOTE, storyShort, sg, nm, planText, heroBetName, clearPlayer } = B;

    // ------------------------------------------------------------ briques
    const has = (v) => v !== null && v !== undefined;
    const p0 = (x) => (has(x) ? Math.round(100 * x) + " %" : "—");
    const cl = (x) => Math.max(0, Math.min(100, 100 * x)).toFixed(1);
    const page = (...nodes) => el("div", { class: "s-page" }, nodes.flat(3));
    const sec = (title, count, ...nodes) => el("section", { class: "s-sec" }, title ? el("h2", { class: "s-h" }, title, has(count) ? el("span", { class: "s-n" }, String(count)) : null) : null, nodes.flat(3));
    const expertBtn = () => el("button", { class: "btn sm expert", title: LL("Tout le détail de cette page : regs, sizings, occurrences, calculs", "Every detail of this page"), onclick: () => setDetail(true) }, LL("Vue expert", "Expert view"));
    const emptyHands = () => el("div", { class: "s-empty" }, el("strong", null, t("home.empty")), el("div", { style: "margin-top:12px" }, el("a", { class: "btn primary", href: "#import" }, t("home.import"))));
    const SUBS = () => ({ preflop: LL("Open, défense des blindes, face au 3-bet", "Opens, blind defence, facing 3-bets"), srp_ip: LL("Tu open, la BB call", "You open, the BB calls"),
      bb_def: LL("Tu call un open en BB", "You call an open in the BB"), srp_oop: LL("Tu open, un joueur call derrière toi", "You open, a player calls behind"),
      bvb: LL("SB contre BB", "SB against BB"), p3b_oop: LL("Pot 3-bet, tu n'as pas la position", "3-bet pot, out of position"), p3b_ip: LL("Pot 3-bet, tu as la position", "3-bet pot, in position") });

    // La jauge : rail 0–100 %, losange = la référence (GTO), point = toi, trait = l'écart ; un petit trait gris = les regs
    function gauge(you, ref, tone, o) {
      o = o || {};
      const tr = el("div", { class: "gz-track" });
      if (has(you) && has(ref)) { const a = Math.min(you, ref), b = Math.max(you, ref); tr.append(el("i", { class: "gz-seg", style: "left:" + cl(a) + "%;width:" + (cl(b) - cl(a)).toFixed(1) + "%" })); }
      if (has(o.regs)) tr.append(el("i", { class: "gz-regs", style: "left:" + cl(o.regs) + "%", title: "Regs " + p0(o.regs) }));
      if (has(ref)) tr.append(el("i", { class: o.refKind === "regs" ? "gz-regs" : "gz-ref", style: "left:" + cl(ref) + "%", title: (o.refName || "GTO") + " " + p0(ref) }));
      if (has(you)) tr.append(el("i", { class: "gz-you", style: "left:" + cl(you) + "%", title: (o.youName || LL("Toi", "You")) + " " + p0(you) }));
      const same = has(you) && has(ref) && Math.abs(you - ref) < 0.025;
      return el("div", { class: "gz " + (tone || "") + (o.big ? " big" : "") + (same ? " same" : "") }, tr);
    }
    // Le verdict en un mot. Rouge et vert = établis (un ordre) ; ambre = estimation à tester ; sinon l'écart en points.
    function chip(tone, dir, gap) {
      if (tone === "leak") return el("span", { class: "vc leak" }, dir > 0 ? LL("▲ plus", "▲ more") : LL("▼ moins", "▼ less"));
      if (tone === "ok") return el("span", { class: "vc ok" }, LL("✓ ça paie", "✓ it pays"));
      if (tone === "test") return el("span", { class: "vc test" }, LL("à tester", "to try") + (dir ? (dir > 0 ? " ▲" : " ▼") : ""));
      if (has(gap) && Math.abs(gap) >= 0.05) return el("span", { class: "vc none" }, (gap > 0 ? "+" : "−") + Math.abs(Math.round(100 * gap)) + " pts");
      return null;
    }
    const cols = (a, b, plain) => el("div", { class: "s-cols" + (plain ? " plain" : "") + (b === "Regs" ? " regs" : "") }, el("span", null, ""), el("span", null, a || LL("Toi", "You")), el("span", null, ""), el("span", null, b || "GTO"), el("span", null, ""));
    function row(o) {
      const attrs = { class: "sr" + (o.cls ? " " + o.cls : "") + (o.few ? " few" : "") };
      if (o.onclick) { attrs.onclick = o.onclick; attrs.type = "button"; }
      if (o.tip) attrs.title = o.tip;
      return el(o.onclick ? "button" : "div", attrs,
        el("div", { class: "sr-name" }, o.spot ? el("div", { class: "sr-spot" }, o.spot) : null, el("div", { class: "sr-title" }, o.title), o.sub ? el("div", { class: "sr-sub" }, o.sub) : null),
        el("div", { class: "sr-you" }, p0(o.you)), gauge(o.you, o.ref, o.tone, { regs: o.regs, refName: o.refName, youName: o.youName, refKind: o.refKind }),
        el("div", { class: "sr-ref" + (o.refKind === "regs" ? " regs" : "") }, p0(o.ref)), el("div", { class: "sr-end" }, o.chip || null));
    }
    // « Flop vs XR (ton bet 1/3 pot) : fold » → « Fold vs XR · ton bet 1/3 pot » ; « Flop c-bet 1/3 pot » → « C-bet 1/3 pot »
    function titleOf(nd, data, action, bucket, keepStreet) {
      let s = statTitle(nd, data, action, bucket);
      const st = STREET_CAP[nd.street];
      if (s.indexOf(st + " ") === 0) s = s.slice(st.length + 1);
      const m = /^(.*) : (fold|call|raise|bet|check)$/.exec(s);
      if (m) s = cap(m[2]) + " " + m[1];
      s = cap(s.replace(/ \((ton bet|your bet) ([^)]*)\)/, " · $1 $2"));
      return keepStreet ? st + " · " + s : s;
    }
    const toneOfX = (x) => { const tn = x ? toneOf(x) : ""; return tn === "watch" ? "" : tn; };
    const dirOf = (x) => (x.cls === "ok" ? 0 : (x.rec || (x.gap > 0 ? -1 : 1)));
    const wOf = (x) => (x.lvl === "cout" && x.cost ? x.cost.bb100 : x.bb100) || 0;
    const legend = () => el("div", { class: "s-legend" },
      el("span", { class: "lg you" }, el("i"), LL("toi", "you")), el("span", { class: "lg gto" }, el("i"), "GTO"),
      el("span", { class: "lg leak" }, el("i"), LL("à corriger", "to fix")), el("span", { class: "lg ok" }, el("i"), LL("ça paie", "it pays")),
      el("span", { class: "lg test" }, el("i"), LL("à tester", "to try")), el("span", { class: "lg" }, el("i"), LL("simple écart", "plain gap")));
    const dots = (b) => {
      if (!b) return [];
      const out = [b.leaks ? el("span", { class: "s-dot leak" }, b.leaks + LL(" à corriger", " to fix")) : null, b.good ? el("span", { class: "s-dot ok" }, b.good + LL(" qui paient", " paying")) : null,
        b.test ? el("span", { class: "s-dot test" }, b.test + LL(" à tester", " to try")) : null].filter(Boolean);
      return out.length ? out : [el("span", { class: "s-dot" }, LL("rien à signaler", "nothing to report"))];
    };
    const spotTile = (tb, b) => el("a", { class: "s-tile", href: "#" + tb }, el("div", { class: "s-tile-h" }, potChip(tabPot(tb)), SPOT_TABS[tb]), el("div", { class: "s-tile-sub" }, SUBS()[tb]), el("div", { class: "s-tile-f" }, dots(b)));
    const pfTile = () => el("a", { class: "s-tile", href: "#preflop" }, el("div", { class: "s-tile-h" }, LL("Préflop", "Preflop")), el("div", { class: "s-tile-sub" }, SUBS().preflop), el("div", { class: "s-tile-f" }));
    // un joueur choisi (à exploiter, ou analysé à ta place) : ses pages sont en vue expert ; ici, un rappel et le retour
    const whoStrip = () => (isOpp() || isMe() ? el("div", { class: "s-strip" }, el("span", null, isOpp() ? LL("Tu exploites ", "Exploiting ") : LL("Joueur analysé : ", "Analysed player: "), el("strong", null, (isOpp() ? state.oppLabel : state.meLabel) || "")),
      el("button", { class: "btn sm", type: "button", onclick: () => clearPlayer() }, LL("Revenir à mon jeu", "Back to my game"))) : null);
    const gtoWait = (ov) => el("div", { class: "s-empty" }, el("strong", null, LL("La base GTO n'est pas encore prête. ", "The GTO base is not ready yet. ")),
      ov && ov.gtohh && ov.gtohh.loaded ? LL("Garde le filtre Variante sur NLHE (en mode Expert, en bas du menu).", "Keep the Variant filter on NLHE.")
        : LL("Au premier lancement, elle se prépare toute seule en 20 à 30 minutes. Tes mains peuvent déjà être importées.", "On first launch it builds itself in 20 to 30 minutes."));

    // ------------------------------------------------------------ Accueil
    // Trois listes courtes : à corriger en premier (établi), ce qui paie (établi), à tester (estimation). Puis les spots.
    function gapRow(x, i) {
      const nd = { street: x.street, line: x.line, facing: x.facing, row_kind: x.row_kind }, tn = toneOfX(x);
      return row({ spot: [has(i) ? el("span", { class: "sr-rank" }, String(i + 1)) : null, potChip(x.pot_type), el("span", null, vsLabel(x.label) + " · " + STREET_CAP[x.street])],
        title: titleOf(nd, { role: x.role, ip: x.ip }, x.action, x.bucket || null), you: x.pct, ref: x.gto, tone: tn, chip: chip(tn, dirOf(x), x.gap), onclick: () => openGap(x) });
    }
    // de l'accueil vers le spot : le bon matchup, la bonne street, et la fiche de la stat ouverte
    function openGap(x) {
      S.focus = { mid: x.mid, node: x.node, action: x.action, bucket: x.bucket || null };
      const mem = spotF[spotMemKey(x.tab)] || (spotF[spotMemKey(x.tab)] = { view: "hero", street: 1 });
      mem.mid = x.mid;
      if (location.hash === "#" + x.tab) B.route(); else location.hash = "#" + x.tab;
    }
    S.screens.home = async function (seq) {
      const ov = await refreshOverview();
      if (!alive(seq)) return;
      setTitle(t("home.title"), "", expertBtn());
      if (!ov.total_hands) return content(page(emptyHands()));
      const body = page(el("div", { class: "s-load" }, LL("Lecture de ton jeu…", "Reading your game…")));
      content(body);
      const g = await getGaps("hero");
      if (!alive(seq)) return;
      body.innerHTML = "";
      if (!g || !g.available) { body.append(gtoWait(ov), sec(LL("Ton jeu, spot par spot", "Your game, spot by spot"), null, el("div", { class: "s-tiles" }, pfTile(), TAB_ORDER.map((tb) => spotTile(tb, null))))); return; }
      const uniq = (xs) => { const seen = {}; return xs.filter((x) => { const k = x.mid + "|" + x.node + "|" + x.action + "|" + (x.bucket || ""); if (seen[k]) return false; seen[k] = 1; return true; }); };
      const bt = g.by_tab || {};
      const fromTabs = (k) => TAB_ORDER.flatMap((tb) => (bt[tb] && bt[tb][k]) || []);
      const est = uniq((g.leaks || []).concat(g.good || [], g.cout || [], fromTabs("top_pio"), fromTabs("top_cout")));
      const leaks = est.filter((x) => toneOfX(x) === "leak").sort((a, b) => wOf(b) - wOf(a));
      const good = est.filter((x) => toneOfX(x) === "ok").sort((a, b) => wOf(b) - wOf(a));
      const test = uniq((g.test || []).concat(fromTabs("top_test"))).filter((x) => toneOfX(x) === "test").sort((a, b) => wOf(b) - wOf(a));
      const L = { leak: leaks, ok: good, test };
      const NOTE = { leak: LL("Établi : ces écarts te coûtent. Commence par le premier.", "Established: these gaps cost you. Start with the first."),
        ok: LL("Établi : tu t'écartes de la GTO et ça rapporte contre tes regs. Continue.", "Established: you deviate from GTO and it pays against your regs. Keep going."),
        test: LL("Des estimations, pas des ordres : essaie, puis garde ce qui tient ses chiffres.", "Estimates, not orders: try them and keep what holds up.") };
      const view = { k: ["leak", "ok", "test"].indexOf(S.homeTab) >= 0 && L[S.homeTab].length ? S.homeTab : leaks.length ? "leak" : test.length ? "test" : "ok", n: 5 };
      const counts = el("div", { class: "s-counts" }), listBox = el("div", { class: "s-sec" });
      const draw = () => {
        counts.innerHTML = "";
        [["leak", LL("à corriger", "to fix"), leaks.length], ["ok", LL("qui paient", "paying"), good.length], ["test", LL("à tester", "to try"), Math.max(g.n_test || 0, test.length)]].forEach(([k, lbl, n]) => {
          const b = el("button", { class: "s-count big " + k + (view.k === k ? " on" : ""), type: "button", onclick: () => { view.k = k; view.n = 5; S.homeTab = k; draw(); } }, el("b", null, String(n)), lbl);
          if (!L[k].length) b.disabled = true;
          counts.append(b);
        });
        listBox.innerHTML = "";
        const xs = L[view.k];
        if (!xs.length) { listBox.append(el("div", { class: "s-empty" }, el("strong", null, LL("Rien d'établi pour l'instant. ", "Nothing established yet. ")), LL("Joue et importe plus de mains.", "Play and import more hands."))); return; }
        listBox.append(el("p", { class: "s-note" }, NOTE[view.k]), el("div", { class: "s-list" }, cols(), xs.slice(0, view.n).map((x, i) => gapRow(x, view.k === "leak" ? i : null))));
        if (xs.length > view.n) listBox.append(el("button", { class: "s-more", type: "button", onclick: () => { view.n += 10; draw(); } }, LL("Voir plus", "Show more")));
      };
      draw();
      body.append(el("div", { class: "s-sec" }, el("div", { class: "s-hello" }, el("span", null, el("strong", null, fmtInt(ov.total_hands)), LL(" mains analysées face à la GTO", " hands analysed against GTO"))), counts), listBox,
        sec(LL("Ton jeu, spot par spot", "Your game, spot by spot"), null, el("div", { class: "s-tiles" }, pfTile(), TAB_ORDER.map((tb) => spotTile(tb, bt[tb] || { leaks: 0 })))), legend());
    };
    S.heroOnly.home = true;

    // ------------------------------------------------------------ Mon jeu : les spots, en cartes
    S.screens.jeu = async function (seq) {
      const ov = state.overview || await refreshOverview();
      setTitle(LL("Mon jeu", "My game"), "");
      if (!ov.total_hands) return content(page(emptyHands()));
      const grid = el("div", { class: "s-tiles" }, pfTile(), TAB_ORDER.map((tb) => spotTile(tb, null)));
      content(page(whoStrip(), sec(null, null, grid)));
      if (isOpp() || isMe()) return;
      const g = await getGaps("hero");
      if (!alive(seq) || !g || !g.available) return;
      grid.innerHTML = "";
      grid.append(pfTile(), ...TAB_ORDER.map((tb) => spotTile(tb, (g.by_tab || {})[tb] || { leaks: 0 })));
    };

    // ------------------------------------------------------------ Un spot (SRP IP, Défense BB, SRP OOP, BvB, P3B OOP, P3B IP)
    // En haut : le matchup (les plus joués en boutons). Puis trois compteurs qui filtrent, les streets, et un bloc par
    // décision : une ligne par action, toi face à la GTO. Les sizings ne s'affichent que s'ils portent un verdict.
    const actName = (a) => ({ bet: "Bet", check: "Check", fold: "Fold", call: "Call", raise: "Raise" }[a] || a);
    async function loadMatchup(mid) {
      const p = { site: state.site, variant: state.variant, pop: "reg", id: mid };
      const [mh, mo, pio, cost] = await Promise.all([api("/api/matchup", Object.assign({ side: "hero" }, p)), api("/api/matchup", Object.assign({ side: "opp", player: "" }, p)),
        api("/api/pio", p).catch(() => ({ available: false })), api("/api/costs", p).catch(() => ({ available: false }))]);
      if (cost && cost.available && mh && mh.nodes) mh.nodes.forEach((nd) => { const c = cost.nodes[keyOf(nd)]; if (c) nd.cost = c; });
      if (mh && !mh.error) { mh.player = null; mh.playerLabel = null; }
      if (mo && !mo.error) { mo.player = null; mo.playerLabel = null; }
      return { mh, mo, pio };
    }
    function fiche(ctx, nd, col, bucket, x) {
      const mh = ctx.mh;
      const cell = bucket ? ((nd.rows.find((r) => r.bucket === bucket) || { cells: {} }).cells[col.action] || {}) : col;
      const a = cell.a || {}, g = cell.g || {}, b = cell.b || {};
      const few = !a.n || (bucket ? (cell.n_a || a.n) : a.n) < 15;
      const tn = few ? "" : toneOfX(x);
      const gap = has(a.pct) && has(g.pct) ? a.pct - g.pct : null;
      const num = (cls, label, v, s) => el("div", { class: "sf-num " + cls }, el("span", { class: "l" }, el("i", { class: "sf-key " + cls }), label), el("span", { class: "v" }, p0(v)), s ? el("span", { class: "s" }, s) : null);
      const K = { leak: LL("À corriger", "To fix"), ok: LL("Ça paie", "It pays"), test: LL("À tester", "To try") };
      // le verdict en une ou deux phrases simples ; le raisonnement complet (calculs, regs, sizings) est dans « Analyse complète »
      let plan = "";
      if (x && tn) { try { plan = cap(planText({ street: nd.street, line: nd.line, facing: nd.facing, action: col.action, bucket: bucket || null, role: mh.role, ip: !!mh.ip, direction: x.cls === "ok" ? (x.gap > 0 ? 1 : -1) : dirOf(x) })); } catch (e) { plan = ""; } }
      const dot = (t0) => (t0 ? t0.replace(/\.$/, "") + ". " : "");
      const txt = few ? LL("Trop peu de mains pour conclure.", "Too few hands to conclude.")
        : tn === "leak" ? dot(plan) + (x.lvl === "cout" ? LL("Cet écart te coûte face à la GTO, et rien dans le jeu de tes regs ne le rembourse.", "This gap costs you against GTO, and nothing in your regs' play pays for it.")
          : LL("Le solveur, réglé sur les écarts de tes regs, joue à l'inverse de toi ici.", "The solver, tuned to your regs' gaps, plays the opposite of you here."))
          : tn === "ok" ? LL("Continue. Le solveur, réglé sur les écarts de tes regs, s'écarte de la GTO dans le même sens que toi.", "Keep going. The solver, tuned to your regs' gaps, moves away from GTO the same way you do.")
            : tn === "test" ? (x.cls === "ok" ? LL("Ton écart semble payer contre tes regs. C'est une estimation : à confirmer avec plus de mains.", "Your gap seems to pay against your regs. An estimate: confirm it with more hands.")
              : dot(plan) + LL("C'est une estimation de l'app, pas un ordre : essaie, puis regarde tes chiffres.", "An app estimate, not an order: try it, then check your numbers."))
              : !has(gap) ? LL("Pas de GTO pour cette ligne.", "No GTO for this line.")
                : Math.abs(gap) < 0.05 ? LL("Tu joues comme la GTO ici.", "You play like GTO here.")
                  : LL("Tu t'écartes de la GTO de " + Math.abs(Math.round(100 * gap)) + " points. Rien n'établit que ça te coûte : pas d'ordre.", "You are " + Math.abs(Math.round(100 * gap)) + " points away from GTO. Nothing shows it costs you: no order.");
      const path = nd.street > 1 || nd.facing !== "none" ? cap(storyShort(nd, mh.role, !!mh.ip, LL("tu", "you"), LL("il", "he"))) : "";
      const regsOk = has(b.pct) && b.n >= 30;
      openModal(el("div", { class: "sf" },
        el("div", null, el("div", { class: "sf-spot" }, potChip(mh.pot), el("span", null, vsLabel((mh.label || "").split(" · ").pop()) + " · " + STREET_CAP[nd.street])),
          el("h2", { class: "sf-title" }, titleOf(nd, mh, col.action, bucket)), path ? el("div", { class: "sf-path" }, path) : null),
        el("div", { class: "sf-nums" }, num("you", LL("Toi", "You"), a.pct, a.n ? fmtInt(a.n) + LL(" fois", " times") : null), num("gto", "GTO", g.pct), regsOk ? num("regs", LL("Les regs", "The regs"), b.pct) : null),
        gauge(a.pct, g.pct, tn, { big: true, regs: regsOk ? b.pct : null }),
        el("div", { class: "sf-verdict " + tn }, K[tn] ? el("span", { class: "k" }, K[tn]) : null, txt),
        el("div", { class: "sf-act" }, el("button", { class: "btn primary", type: "button", onclick: () => openResponse(ctx, nd, col, bucket) }, LL("Analyse complète →", "Full analysis →")))));
    }
    async function spot(seq, tabId) {
      const ov = state.overview || await refreshOverview();
      setTitle(SPOT_TABS[tabId], SUBS()[tabId], expertBtn());
      if (!ov.total_hands) return content(page(emptyHands()));
      const sum = await api("/api/spots", { site: state.site, variant: state.variant, pop: "reg" });
      if (!alive(seq)) return;
      const tab = (sum.tabs || []).find((x) => x.id === tabId);
      if (!tab) return content(page(el("div", { class: "s-empty" }, "—")));
      const memKey = spotMemKey(tabId);
      const mem = spotF[memKey] || (spotF[memKey] = { view: "hero", street: 1 });
      if (!mem.street) mem.street = 1;
      const all = tab.groups.flatMap((g) => g.matchups);
      // les matchups proposés : les regroupés (BTN* = BTN + CO…) et ceux qu'aucun groupe ne couvre
      const prim = [];
      tab.groups.forEach((g) => { const T = matchupTree(g); T.groups.forEach((G) => prim.push({ m: G.m, g: g.title })); T.solo.forEach((m) => prim.push({ m, g: g.title })); });
      const fo = S.focus && all.some((m) => m.id === S.focus.mid) ? S.focus : null;
      S.focus = null;
      if (fo) mem.mid = fo.mid;
      if (!mem.mid || !all.some((m) => m.id === mem.mid)) mem.mid = ((prim.slice().sort((a, b) => (b.m.hero || 0) - (a.m.hero || 0))[0] || {}).m || all[0] || {}).id;
      const shown = prim.filter((x) => (x.m.hero || 0) >= 150).slice(0, 6);
      const bar = el("div", { class: "s-pills" });
      const body = el("div", { class: "s-sec", style: "gap:18px" });
      const drawBar = () => {
        bar.innerHTML = "";
        let last = null;
        shown.forEach((x) => {
          if (tab.groups.length > 1 && x.g !== last) { bar.append(el("span", { class: "s-pills-l" }, x.g)); last = x.g; }
          bar.append(el("button", { class: "s-pillbtn" + (x.m.id === mem.mid ? " on" : ""), type: "button", title: fmtInt(x.m.hero) + LL(" mains", " hands") + (/\*/.test(vsLabel(x.m.label)) ? " · " + STAR_NOTE() : ""), onclick: () => { mem.mid = x.m.id; mem.street = 1; drawBar(); drawMatchup(); } }, vsLabel(x.m.label)));
        });
        const rest = all.filter((m) => !shown.some((x) => x.m.id === m.id) && (m.hero || 0) > 0);
        if (rest.length) {
          const sel = el("select", { class: "s-sel", "aria-label": LL("Autres matchups", "Other matchups") }, el("option", { value: "" }, LL("Autres…", "Others…")), rest.map((m) => el("option", { value: m.id }, vsLabel(m.label) + " · " + fmtInt(m.hero))));
          if (rest.some((m) => m.id === mem.mid)) sel.value = mem.mid;
          sel.onchange = () => { if (sel.value) { mem.mid = sel.value; mem.street = 1; drawBar(); drawMatchup(); } };
          bar.append(sel);
        }
      };
      drawBar();
      content(page(el("div", { class: "s-bar" }, bar), body));
      if (!mem.mid) { body.append(el("div", { class: "s-empty" }, LL("Pas encore de mains dans ce spot.", "No hands in this spot yet."))); return; }
      const view = { filter: null, sizes: {} };

      async function drawMatchup() {
        const mid = mem.mid;
        body.innerHTML = ""; body.append(el("div", { class: "s-load" }, LL("Chargement…", "Loading…")));
        const ctx = await loadMatchup(mid);
        if (!alive(seq) || mid !== mem.mid) return;
        const mh = ctx.mh;
        body.innerHTML = "";
        if (!mh || mh.error) { body.append(el("div", { class: "s-empty" }, (mh && mh.error) || "—")); return; }
        const gto = mh.gto && mh.gto.available;
        let gs = [];
        try { gs = gto ? matchupGaps(ctx) : []; } catch (e) { console.error(e); gs = []; }
        const gmap = {};
        gs.forEach((x) => { gmap[keyOf(x.nd) + "|" + x.act + "|" + (x.bucket || "")] = x; });
        const xOf = (nd, a, bk) => gmap[keyOf(nd) + "|" + a + "|" + (bk || "")] || null;
        const byTone = (tn) => gs.filter((x) => toneOfX(x) === tn).sort((a, b) => wOf(b) - wOf(a));
        const counts = el("div", { class: "s-counts" }), tabs = el("div", { class: "s-tabs" }), nodes = el("div", { class: "s-nodes" });
        view.filter = null; view.sizes = {};
        const find = (sp) => mh.nodes.find((n) => n.line === sp.line && n.facing === sp.facing && n.street === sp.line.split("-").length);
        const nodesOf = (st) => {
          const out = [];
          spotLayout(mh.role, mh.ip).forEach((grp) => (grp.subs ? grp.subs.flatMap((sg) => sg.nodes) : grp.nodes).forEach((sp) => { if (sp.line.split("-").length === st) { const nd = find(sp); if (nd) out.push({ sp, nd }); } }));
          if (st === 3) mh.nodes.filter((n) => n.street === 3 && (n.n_a || 0) >= 30).sort((a, b) => b.n_a - a.n_a).slice(0, 8).forEach((nd) => out.push({ sp: null, nd }));
          return out;
        };
        // une ligne de stat : l'Overall d'une action, ou un sizing
        const statRow = (nd, col, bucket) => {
          const cell = bucket ? ((nd.rows.find((r) => r.bucket === bucket) || { cells: {} }).cells[col.action]) : col;
          if (!cell || !cell.a || !has(cell.a.pct)) return null;
          const a = cell.a, g = cell.g || {};
          const few = (a.n || 0) < 15;
          const x = few ? null : xOf(nd, col.action, bucket), tn = toneOfX(x);
          const ownSize = nd.row_kind === "own";
          const title = bucket ? (nd.facing === "none" ? BLBL[bucket] : actName(col.action) + " · " + (ownSize ? LL("ton bet ", "your bet ") : LL("son bet ", "his bet ")) + BLBL[bucket])
            : (nd.facing === "none" ? LL("Bet (tous sizings)", "Bet (all sizes)") : actName(col.action));
          return row({ cls: bucket ? "sub" : "", few, title, you: a.pct, ref: g.pct, tone: tn, chip: few ? el("span", { class: "vc none" }, LL("trop peu", "too few")) : chip(tn, x ? dirOf(x) : 0, has(g.pct) ? a.pct - g.pct : null),
            onclick: () => fiche(ctx, nd, col, bucket, x) });
        };
        const nodeCard = ({ sp, nd }) => {
          const acts = nd.facing === "none" ? ["bet"] : ["fold", "call", "raise"];
          const cs = acts.map((a) => nd.cols.find((c) => c.action === a)).filter(Boolean);
          if (!cs.length) return null;
          const k = keyOf(nd), open = !!view.sizes[k];
          const title = sp ? cap(sp.title).replace(/^VS /, "Vs ") : nd.facing === "none" ? cap(heroBetName(nd.street, nd.line, mh.role, !!mh.ip)) : nd.facing === "raise" ? LL("Face à son raise", "Facing his raise") : LL("Face à son bet", "Facing his bet");
          const story = cap(storyShort(nd, mh.role, !!mh.ip, LL("tu", "you"), LL("il", "he")));
          const box = el("div", { class: "sn" }, el("div", { class: "sn-head" }, el("span", { class: "sn-title" }, title), story ? el("span", { class: "sn-sub" }, story) : null, el("span", { class: "sn-n" }, fmtInt(nd.n_a || 0) + LL(" fois", " times"))));
          const head = box.firstChild;
          let nSized = 0;
          cs.forEach((c) => {
            const r0 = statRow(nd, c, null);
            if (r0) box.append(r0);
            (nd.rows || []).forEach((r) => {
              const cc = r.cells[c.action];
              if (!cc || !cc.a || !has(cc.a.pct) || !(cc.a.n > 0)) return;
              if (nd.facing === "none" && !(cc.a.k > 0) && !(cc.g && cc.g.pct >= 0.02)) return;      // un sizing que ni toi ni la GTO ne jouez
              nSized++;
              const x = xOf(nd, c.action, r.bucket);
              if (open || toneOfX(x)) { const rr = statRow(nd, c, r.bucket); if (rr) box.append(rr); }
            });
          });
          if (nSized) head.append(el("button", { class: "sn-more" + (open ? " on" : ""), type: "button", "aria-expanded": open ? "true" : "false", onclick: () => { view.sizes[k] = !open; drawNodes(); } }, LL("Par sizing", "By sizing") + (open ? " ▴" : " ▾")));
          return box;
        };
        const drawNodes = () => {
          nodes.innerHTML = "";
          if (view.filter) {
            const xs = byTone(view.filter);
            nodes.append(el("div", { class: "s-list" }, cols(), xs.map((x) => { const tn = toneOfX(x); const col = x.nd.cols.find((c) => c.action === x.act);
              return row({ title: titleOf(x.nd, mh, x.act, x.bucket || null, true), you: x.pct, ref: x.ref, tone: tn, chip: chip(tn, dirOf(x), x.gap), onclick: () => fiche(ctx, x.nd, col, x.bucket || null, x) }); })));
            return;
          }
          const list = nodesOf(mem.street).map(nodeCard).filter(Boolean);
          if (!list.length) nodes.append(el("div", { class: "s-empty" }, LL("Pas encore de mains à cette street.", "No hands on this street yet.")));
          else { nodes.append(cols(null, null, true)); list.forEach((n) => nodes.append(n)); }
        };
        const drawTabs = () => {
          tabs.innerHTML = "";
          [1, 2, 3].forEach((st) => {
            const ds = ["leak", "ok", "test"].filter((tn) => gs.some((x) => x.nd.street === st && toneOfX(x) === tn));
            tabs.append(el("button", { class: "s-tab" + (!view.filter && st === mem.street ? " on" : ""), type: "button", onclick: () => { view.filter = null; mem.street = st; drawCounts(); drawTabs(); drawNodes(); } }, STREET_CAP[st],
              ds.length ? el("span", { class: "s-dots" }, ds.map((tn) => el("i", { class: tn }))) : null));
          });
        };
        const drawCounts = () => {
          counts.innerHTML = "";
          [["leak", LL("à corriger", "to fix")], ["ok", LL("qui paient", "paying")], ["test", LL("à tester", "to try")]].forEach(([tn, lbl]) => {
            const n = byTone(tn).length;
            const b = el("button", { class: "s-count " + tn + (view.filter === tn ? " on" : ""), type: "button", onclick: () => { view.filter = view.filter === tn ? null : tn; drawCounts(); drawTabs(); drawNodes(); } }, el("b", null, String(n)), lbl);
            if (!n) b.disabled = true;
            counts.append(b);
          });
        };
        if (!gto) body.append(el("div", { class: "s-empty" }, el("strong", null, LL("Pas de GTO pour ce matchup. ", "No GTO for this matchup. ")), LL("Tes fréquences s'affichent seules.", "Your frequencies are shown alone.")));
        else body.append(counts);
        body.append(tabs, nodes, legend());
        // arrivée depuis l'accueil : la street de la stat, et sa fiche ouverte
        if (fo && fo.mid === mid) {
          const nd = mh.nodes.find((n) => keyOf(n) === fo.node), col = nd && nd.cols.find((c) => c.action === fo.action);
          if (nd) mem.street = nd.street;
          drawCounts(); drawTabs(); drawNodes();
          if (nd && col) fiche(ctx, nd, col, fo.bucket || null, xOf(nd, fo.action, fo.bucket));
          fo.mid = null;
        } else { drawCounts(); drawTabs(); drawNodes(); }
      }
      drawMatchup();
    }
    TAB_ORDER.forEach((id) => { S.screens[id] = (seq) => spot(seq, id); S.heroOnly[id] = true; });

    // ------------------------------------------------------------ Préflop
    // Trois questions : combien tu open, comment tu défends face à un open, que fais-tu face au 3-bet. Une jauge par
    // position ; un clic ouvre les ranges. Pas de verdict ici : au préflop un écart se lit avec sa range.
    const pfView = { seat: "BB", defAct: "fold", tbAct: "fold" };
    S.screens.preflop = async function (seq) {
      const ov = state.overview || await refreshOverview();
      setTitle(LL("Préflop", "Preflop"), "", expertBtn());
      if (!ov.total_hands) return content(page(emptyHands()));
      const m = await api("/api/preflop_matrix", { site: state.site, variant: state.variant, pop: "reg", a: "hero" });
      if (!alive(seq)) return;
      const G = m.gto && m.gto.available ? m.gto : null;
      const gOf = (kind, key, a) => (G && G[kind] && G[kind][key] && G[kind][key][a] ? G[kind][key][a].pct : null);
      const lj = (s) => String(s || "").replace(/\bUTG\b/g, "LJ");
      const prow = (kind, r, a, title, secTitle) => {
        const c = (r.cells || []).find((x) => x.action === a);
        if (!c || !c.hero || !has(c.hero.pct)) return null;
        if ((c.hero.n || 0) < 50) return null;
        const ref = gOf(kind, r.key, a), few = false;
        const full = lj(kind === "defense" ? r.key.replace(" vs ", " vs open ") : r.key);
        return row({ title, few, you: c.hero.pct, ref, chip: few ? el("span", { class: "vc none" }, LL("trop peu", "too few")) : chip("", 0, has(ref) ? c.hero.pct - ref : null),
          tip: LL("Voir les ranges", "See the ranges"), onclick: () => openPfRange(kind, r.key, secTitle + " · " + title, "hero", LL("TOI", "YOU"), full) });
      };
      const acts = (cur, set, third) => B.segmented([{ value: "fold", label: "Fold" }, { value: "call", label: "Call" }, { value: "raise", label: third }], cur, set);
      const body = page();
      const draw = () => {
        body.innerHTML = "";
        if (!G) body.append(gtoWait(ov));
        const open = (m.open || []).map((r) => prow("open", r, "raise", lj(r.label), "Open")).filter(Boolean);
        if (open.length) body.append(sec("Open", null, el("div", { class: "s-list" }, cols(), open)));
        const seats = ["BB", "SB", "BTN", "CO", "HJ"].filter((p) => (m.defense || []).some((r) => r.key.split(" vs ")[0] === p));
        if (seats.length) {
          if (seats.indexOf(pfView.seat) < 0) pfView.seat = seats[0];
          const rows = (m.defense || []).filter((r) => r.key.split(" vs ")[0] === pfView.seat).map((r) => prow("defense", r, pfView.defAct, pfView.seat + " vs " + lj(PLBL(r.key.split(" vs ")[1])), LL("Défense face à un open", "Defence vs open"))).filter(Boolean);
          body.append(sec(LL("Face à un open", "Facing an open"), null,
            el("div", { class: "s-ctl" }, el("div", { class: "s-pills" }, seats.map((p) => el("button", { class: "s-pillbtn" + (p === pfView.seat ? " on" : ""), type: "button", onclick: () => { pfView.seat = p; draw(); } }, p))),
              acts(pfView.defAct, (v) => { pfView.defAct = v; draw(); }, "3-bet")),
            el("div", { class: "s-list" }, cols(), rows)));
        }
        const tb = (m.vs3bet || []).map((r) => prow("vs3bet", r, pfView.tbAct, lj(r.label), LL("Face au 3-bet", "Facing a 3-bet"))).filter(Boolean);
        if (tb.length) body.append(sec(LL("Face au 3-bet", "Facing a 3-bet"), null, el("div", { class: "s-ctl" }, acts(pfView.tbAct, (v) => { pfView.tbAct = v; draw(); }, "4-bet")), el("div", { class: "s-list" }, cols(), tb)));
        body.append(el("div", { class: "s-legend" }, el("span", { class: "lg you" }, el("i"), LL("toi", "you")), el("span", { class: "lg gto" }, el("i"), "GTO"), el("span", null, LL("Clique une ligne pour voir les ranges.", "Click a row to see the ranges."))));
      };
      draw();
      content(body);
    };
    S.heroOnly.preflop = true;

    // ------------------------------------------------------------ Adversaires : les fish, puis les regs
    const jView = { tab: "fish" };
    S.screens.joueurs = async function (seq) {
      const ov = state.overview || await refreshOverview();
      setTitle(LL("Adversaires", "Opponents"), "");
      if (!ov.total_hands) return content(page(emptyHands()));
      const body = el("div", { class: "s-sec", style: "gap:28px" });
      const tabs = el("div", { class: "s-tabs" });
      const drawTabs = () => { tabs.innerHTML = ""; [["fish", "Fish"], ["regs", "Regs"]].forEach(([k, l]) => tabs.append(el("button", { class: "s-tab" + (jView.tab === k ? " on" : ""), type: "button", onclick: () => { jView.tab = k; drawTabs(); draw(); } }, l))); };
      let TYPES = {};
      // les leaks nets d'un joueur (ou des fish) qui changent ta décision, un par spot, les plus lourds d'abord
      const leakRows = (og, who, minN, max) => {
        const seen = {};
        return ((og && og.available && og.items) || []).filter((x) => x.verdict === "net" && x.n >= minN && x.read && (x.read.t !== "def" || x.read.rec)).sort((a, b) => b.bb100 - a.bb100)
          .filter((x) => { const k = x.mid + "|" + x.node + "|" + x.action; if (seen[k]) return false; seen[k] = 1; return true; }).slice(0, max).map((x0) => {
            const x = lfDev(x0), data = { role: x.role, ip: !!x.ip };
            let T = null, R = null;
            try { T = oppDev(x, data); R = x0.read ? readText(x0.read, x, data.role, data.ip) : null; } catch (e) { console.error(e); }
            if (!T) return null;
            return row({ spot: [potChip(x.pot_type), el("span", null, vsLabel(x.label) + " · " + STREET_CAP[x.street])], title: cap(T.what), sub: el("span", { class: "s-todo" }, "→ " + ((R && R.todo) || T.todo)), you: x.pct, ref: x.ref, tone: "opp", youName: who });
          }).filter(Boolean);
      };
      function playerFiche(r) {
        const key = r.key || (r.person_id ? "person:" + r.person_id : r.player), label = r.player;
        const num = (l, v) => el("div", { class: "sf-num" }, el("span", { class: "l" }, l), el("span", { class: "v" }, p0(v)));
        const leaks = el("div", { class: "s-load" }, LL("Recherche de ses leaks…", "Looking for his leaks…"));
        openModal(el("div", { class: "sf" }, el("div", null, el("h2", { class: "sf-title" }, label), el("div", { class: "sf-path" }, fmtInt(r.hands) + LL(" mains · ", " hands · ") + fmtInt(r.vs_hero || 0) + LL(" contre toi", " against you") + (r.type && TYPES[r.type] && r.type !== "std" ? " · " + TYPES[r.type] : ""))),
          el("div", { class: "sf-nums" }, num("VPIP", r.vpip), num("PFR", r.pfr), num("3-bet", r.threebet)), leaks,
          el("div", { class: "sf-act" }, el("button", { class: "btn", type: "button", title: LL("Tous ses spots, ses leaks et tes exploits chiffrés contre lui", "All his spots, leaks and your exploits against him"), onclick: () => { $("#modal").classList.add("hidden"); setOpp(key, label, "home"); } }, LL("Tout voir en vue expert →", "See everything in expert view →")))));
        $("#modal .modal-box").classList.add("wide");
        getOppGaps(key).then((og) => {
          const rows = leakRows(og, label, 30, 5);
          leaks.replaceWith(rows.length ? el("div", { class: "s-sec" }, el("h3", { class: "s-h", style: "font-size:16px" }, LL("Comment l'exploiter", "How to exploit him")), el("div", { class: "s-list" }, cols(LL("Lui", "Him"), "GTO"), rows))
            : el("div", { class: "s-empty" }, LL("Pas assez de mains contre lui pour lire ses leaks.", "Too few hands against him to read his leaks.")));
        }).catch(() => leaks.replaceWith(el("div", { class: "s-empty" }, "—")));
      }
      const playerRow = (r) => el("button", { class: "s-row player", type: "button", title: LL("Ses leaks et comment l'exploiter", "His leaks and how to exploit them"), onclick: () => playerFiche(r) },
        el("span", { class: "t" }, r.player, r.type && TYPES[r.type] && r.type !== "std" ? el("span", { class: "s-type" }, TYPES[r.type]) : null), el("span", { class: "n" }, fmtInt(r.hands)), el("span", { class: "n" }, p0(r.vpip)), el("span", { class: "n" }, p0(r.pfr)), el("span", { class: "n" }, p0(r.threebet)), el("span", { class: "go" }, "→"));
      const playerHead = () => el("div", { class: "s-row player head" }, el("span", null, LL("Joueur", "Player")), el("span", { class: "n" }, LL("Mains", "Hands")), el("span", { class: "n" }, "VPIP"), el("span", { class: "n" }, "PFR"), el("span", { class: "n" }, "3-bet"), el("span", null, ""));
      let token = 0;
      async function draw() {
        const my = ++token;
        body.innerHTML = ""; body.append(el("div", { class: "s-load" }, LL("Chargement…", "Loading…")));
        if (jView.tab === "regs") {
          const d = await api("/api/aliases/players", { cat: "reg", order: "hands", min_hands: 1000, limit: 15 });
          if (!alive(seq) || my !== token) return;
          body.innerHTML = "";
          const rows = (d.rows || []);
          body.append(rows.length ? sec(LL("Les regs que tu croises le plus", "The regs you meet most"), d.total, el("div", { class: "s-rows" }, playerHead(), rows.map(playerRow)))
            : el("div", { class: "s-empty" }, LL("Pas encore de reg à 1 000 mains ou plus dans ta base.", "No reg with 1,000+ hands yet.")),
            el("div", { class: "s-foot" }, el("a", { class: "btn", href: "#aliases" }, LL("Tous les joueurs (Aliases) →", "All players (Aliases) →"))));
          return;
        }
        const d = await api("/api/aliases/fish", {});
        if (!alive(seq) || my !== token) return;
        body.innerHTML = "";
        const f = d.fish || {}, rg = d.regs || {};
        TYPES = {}; (d.types || []).forEach((x) => { TYPES[x.key] = String(x.label || "").replace(/^Fish /, ""); });
        if (!f.players) { body.append(el("div", { class: "s-empty" }, LL("Pas encore de fish repéré dans ta base.", "No fish spotted yet."))); return; }
        const net = d.vs ? d.vs.net : null;
        body.append(el("div", { class: "s-kpis" },
          el("div", { class: "s-kpi" }, el("span", { class: "l" }, "Fish"), el("span", { class: "v" }, fmtInt(f.players)), el("span", { class: "s" }, fmtInt(f.vs_hero) + LL(" mains contre toi", " hands vs you"))),
          has(net) ? el("div", { class: "s-kpi" }, el("span", { class: "l" }, LL("Ton résultat contre eux", "Your result against them")), el("span", { class: "v " + (net > 0 ? "good" : net < 0 ? "bad" : "") }, sInt(net), el("small", null, "bb"))) : null));
        const cmp = [["VPIP", f.vpip, rg.vpip], ["PFR", f.pfr, rg.pfr], ["3-bet", f.threebet, rg.threebet], ["WTSD", f.wtsd, rg.wtsd]].filter((x) => has(x[1]));
        body.append(sec(LL("Les fish face aux regs", "Fish compared with regs"), null, el("div", { class: "s-list" }, cols("Fish", "Regs", false),
          cmp.map(([n, a, b]) => row({ title: n, you: a, ref: b, tone: "opp", refName: "Regs", refKind: "regs", youName: "Fish", chip: chip("", 0, has(b) ? a - b : null) })))));
        const leakBox = el("div", { class: "s-load" }, LL("Recherche de leurs leaks…", "Looking for their leaks…"));
        const leakSec = sec(LL("Comment les exploiter", "How to exploit them"), null, leakBox);
        body.append(leakSec);
        const top = (d.rows || []).slice().sort((a, b) => b.hands - a.hands).slice(0, 8);
        body.append(sec(LL("Les fish que tu croises le plus", "The fish you meet most"), null, el("div", { class: "s-rows" }, playerHead(), top.map(playerRow))),
          el("div", { class: "s-foot" }, el("a", { class: "btn", href: "#fish" }, LL("Tous les fish, en détail →", "All fish, in detail →"))));
        getOppGaps("fish").then((og) => {
          if (!alive(seq) || my !== token) return;
          const rows = leakRows(og, "Fish", 100, 5);
          if (!rows.length) { leakSec.remove(); return; }
          leakBox.replaceWith(el("div", { class: "s-list" }, cols("Fish", "GTO"), rows));
        }).catch(() => leakSec.remove());
      }
      drawTabs();
      content(page(whoStrip(), tabs, body));
      draw();
    };

    // ------------------------------------------------------------ Sessions : la liste, et combien de mains à revoir
    const sView = { shown: 15 };
    S.screens.sessions = async function (seq) {
      const ov = state.overview || await refreshOverview();
      setTitle("Sessions", "", expertBtn());
      if (!ov.total_hands) return content(page(emptyHands()));
      const d = await api("/api/work", { site: state.site, variant: state.variant, pop: "reg", period: B.workState.period });
      if (!alive(seq)) return;
      const ss = (d && d.sessions) || [];
      if (!d || !d.available || !ss.length) return content(page(d && d.available ? el("div", { class: "s-empty" }, LL("Pas encore de session.", "No session yet.")) : gtoWait(ov)));
      const box = el("div", { class: "s-rows" }), more = el("button", { class: "s-more", type: "button" }, LL("Sessions plus anciennes", "Older sessions"));
      const draw = () => {
        box.innerHTML = "";
        box.append(el("div", { class: "s-row sess head" }, el("span", null, "Date"), el("span", null, ""), el("span", { class: "n" }, LL("Durée", "Length")), el("span", { class: "n" }, LL("Mains", "Hands")), el("span", { class: "n" }, LL("À revoir", "To review"))));
        ss.slice(0, sView.shown).forEach((s, k) => box.append(el("button", { class: "s-row sess", type: "button", onclick: () => openWorkSession(ss, k) },
          el("span", { class: "t" }, fmtDate(s.start)), el("span", { class: "m" }, localTime(s.start) + " → " + localTime(s.end)), el("span", { class: "n" }, durTxt(s.minutes)), el("span", { class: "n" }, fmtInt(s.hands)),
          s.review ? el("span", { class: "s-rev" }, fmtInt(s.review) + LL(" mains", " hands")) : el("span", { class: "s-rev none" }, "—"))));
        more.style.display = ss.length > sView.shown ? "" : "none";
      };
      more.onclick = () => { sView.shown += 30; draw(); };
      draw();
      content(page(sec(null, null, el("p", { class: "s-note" }, LL("« À revoir » : les mains où ta décision va dans le sens d'un de tes leaks. Clique une session pour les rejouer.", "“To review”: hands where your decision went the way of one of your leaks.")), box, more)));
    };

    // ------------------------------------------------------------ Importer : un dossier à choisir, et c'est tout
    S.screens.import = async function (seq) {
      await refreshOverview();
      if (!alive(seq)) return;
      setTitle(t("import.title"), "", expertBtn());
      const status = el("p", { class: "s-note" }), dirs = el("div", { class: "s-rows" });
      const paint = async () => {
        const w = await api("/api/import/watch");
        if (!alive(seq)) return;
        const ds = w.dirs || [];
        dirs.innerHTML = "";
        ds.forEach((d) => dirs.append(el("div", { class: "s-row", style: "grid-template-columns:1fr auto" }, el("span", { class: "m", style: "overflow-wrap:anywhere" }, d),
          el("button", { class: "btn sm", type: "button", onclick: async () => { await api("/api/settings", null, { watch_dirs: ds.filter((x) => x !== d) }); paint(); } }, LL("Retirer", "Remove")))));
        dirs.style.display = ds.length ? "" : "none";
        if (w.running) { status.textContent = LL("Import en cours : ", "Importing: ") + fmtInt(w.progress || 0) + LL(" nouvelles mains…", " new hands…"); setTimeout(() => { if (alive(seq)) paint(); }, 1500); return; }
        status.textContent = ds.length ? LL("Tant que l'app est ouverte, elle ajoute toute seule tes nouvelles mains.", "While the app is open, it adds your new hands by itself.") : LL("Aucun dossier choisi pour l'instant.", "No folder chosen yet.");
        if (w.last_added) refreshOverview();
      };
      const pick = el("button", { class: "btn primary", type: "button" }, LL("Choisir le dossier de ma room", "Choose my room's folder"));
      pick.onclick = async () => {
        pick.disabled = true;
        const r = await api("/api/pick_folder", null, { title: LL("Choisis le dossier d'historiques de mains", "Choose the hand history folder") }).catch(() => null);
        pick.disabled = false;
        if (!r || !r.path) { if (r && r.error) B.toast(r.error, 5000); return; }
        const w = await api("/api/import/watch");
        if ((w.dirs || []).indexOf(r.path) < 0) await api("/api/settings", null, { watch_dirs: (w.dirs || []).concat([r.path]) });
        await api("/api/import/watch", null, { now: true });
        paint(); refreshOverview();
      };
      const drop = el("div", { class: "dropzone" }, LL("Ou glisse des fichiers de mains ici", "Or drop hand-history files here"));
      const fileInput = el("input", { type: "file", multiple: true, class: "hidden" });
      const upload = async (files) => {
        if (!files.length) return;
        const fd = new FormData(); for (const f of files) fd.append("files", f, f.name);
        status.textContent = LL("Import de " + files.length + " fichier(s)…", "Importing " + files.length + " file(s)…");
        const r = await (await fetch("/api/upload", { method: "POST", body: fd })).json().catch(() => null);
        status.textContent = r && !r.error ? fmtInt(r.hands_added || 0) + LL(" mains ajoutées, ", " hands added, ") + fmtInt(r.hands_skipped || 0) + LL(" déjà présentes.", " already there.") : (r && r.error) || LL("Import impossible.", "Import failed.");
        refreshOverview();
      };
      drop.onclick = () => fileInput.click(); fileInput.onchange = () => upload([...fileInput.files]);
      drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); }; drop.ondragleave = () => drop.classList.remove("over");
      drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); upload([...e.dataTransfer.files]); };
      const ov = state.overview || {};
      content(page(sec(LL("Où sont tes mains ?", "Where are your hands?"), null,
        el("p", { class: "s-note" }, LL("Choisis le dossier où ta room enregistre ton historique de mains. Les mains déjà importées sont ignorées.", "Choose the folder where your poker room saves your hand history. Hands already imported are skipped.")),
        el("div", { class: "s-foot" }, pick), dirs, status, drop, fileInput),
        el("div", { class: "s-hello" }, el("span", null, el("strong", null, fmtInt(ov.total_hands || 0)), LL(" mains dans ta base", " hands in your base")),
          el("span", { class: "s-dot " + (ov.gtohh && ov.gtohh.loaded ? "ok" : "test") }, ov.gtohh && ov.gtohh.loaded ? LL("base GTO prête", "GTO base ready") : LL("base GTO en préparation", "GTO base being built")))));
      paint();
    };

    // ------------------------------------------------------------ Résultats : ton bb/100, tes gains, la courbe
    S.screens.graph = async function (seq) {
      const ov = state.overview || await refreshOverview();
      setTitle(LL("Résultats", "Results"), "", expertBtn());
      if (!ov.total_hands) return content(page(emptyHands()));
      const body = page(el("div", { class: "s-load" }, LL("Lecture de toutes tes mains…", "Reading all your hands…")));
      content(body);
      const d = await api("/api/results/full", { site: state.site, variant: state.variant, stakes: "", points: 1500, tz_std: -new Date(2026, 0, 15).getTimezoneOffset(), tz_dst: -new Date(2026, 6, 15).getTimezoneOffset() });
      if (!alive(seq)) return;
      body.innerHTML = "";
      if (!d || !d.n) { body.append(el("div", { class: "s-empty" }, LL("Aucune main de cash game.", "No cash-game hands."))); return; }
      const s = d.summary, f = d.curve.final;
      const V = { "gagnant": ["good", LL("Gagnant, au-delà de la chance", "Winning, beyond luck")], "perdant": ["bad", LL("Perdant, au-delà de la chance", "Losing, beyond luck")],
        "dans la variance": ["", LL("Trop tôt pour le dire : dans la variance", "Too early to tell: within variance")], "trop peu de mains": ["", LL("Trop peu de mains", "Too few hands")] }[s.verdict] || ["", s.verdict];
      body.append(el("div", { class: "s-kpis" },
        el("div", { class: "s-kpi" }, el("span", { class: "l" }, "bb/100"), el("span", { class: "v " + V[0] }, sg(s.ev_bb100, 1)), el("span", { class: "s" }, V[1])),
        el("div", { class: "s-kpi" }, el("span", { class: "l" }, LL("Gains", "Winnings")), el("span", { class: "v " + (f.total > 0 ? "good" : f.total < 0 ? "bad" : "") }, sInt(f.total), el("small", null, "bb"))),
        el("div", { class: "s-kpi" }, el("span", { class: "l" }, LL("Mains", "Hands")), el("span", { class: "v" }, fmtInt(d.n)), el("span", { class: "s" }, fmtDate(s.first_ts) + " → " + fmtDate(s.last_ts)))));
      const pts = d.curve.points.map((p) => ({ x: p.i, total: p.total, ev: p.ev, ts: p.ts }));
      body.append(el("div", { class: "s-chart" }, CH.lineChart(pts, [{ key: "total", label: LL("Gains", "Winnings"), color: CH.colors.hero, width: 2.2, fill: true }, { key: "ev", label: LL("Sans la chance des all-in", "Without all-in luck"), color: CH.colors.ev, width: 1.8, dash: "6 4" }],
        { height: 360, tipTitle: (p) => "#" + fmtInt(p.x) + " · " + B.localDT(p.ts), xLabel: (p) => fmtInt(p.x), onClick: null })));
      const months = (d.months || []).filter((r) => r.n >= 200).slice(-6);
      if (months.length > 1) {
        const mx = Math.max(1, ...months.map((r) => Math.abs(r.net_bb)));
        body.append(sec(LL("Tes derniers mois", "Your last months"), null, el("div", { class: "s-rows" }, months.reverse().map((r) => el("div", { class: "s-row", style: "grid-template-columns:110px 1fr 110px" },
          el("span", { class: "t" }, r.label), el("span", { style: "display:block;height:8px;border-radius:4px;background:var(--track);position:relative;overflow:hidden" },
            el("i", { style: "position:absolute;top:0;bottom:0;border-radius:4px;" + (r.net_bb >= 0 ? "left:50%;background:var(--good-solid);" : "right:50%;background:var(--bad-solid);") + "width:" + (50 * Math.abs(r.net_bb) / mx).toFixed(1) + "%" })),
          el("span", { class: "n" }, sInt(r.net_bb) + " bb"))))));
      }
    };
  }
})();
