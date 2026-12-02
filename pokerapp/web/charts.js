/* Graphiques interactifs en SVG, sans dépendance : courbe (curseur, infobulle, zoom), écarts (lollipop),
   barres groupées, radar, heatmap. Toutes les fonctions renvoient un élément DOM. */
(function () {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const cssv = (name, dflt) => { try { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || dflt; } catch (e) { return dflt; } };
  // v0.4.37 : couleurs lues dans le thème au moment du dessin (fond clair ou sombre) ; valeurs claires en repli
  const C0 = {
    text: ["--ch-text", "#0E1430"], muted: ["--ch-muted", "#4E587A"], dim: ["--ch-dim", "#5E6888"], grid: ["--ch-grid", "#E3E8F3"], axis: ["--ch-axis", "#9AA4BE"],
    panel: ["--panel2", "#F6F8FC"], hero: ["--ch-hero", "#2F55D4"], pop: ["--ch-pop", "#7C86A2"], fish: ["--ch-fish", "#D99100"], gto: ["--ch-gto", "#8E4EC6"],
    good: ["--ch-good", "#1F9D5C"], warn: ["--ch-warn", "#D99100"], bad: ["--ch-bad", "#D13438"], info: ["--ch-info", "#1C9DBF"], ev: ["--ch-ev", "#E8790F"],
  };
  const C = new Proxy(C0, { get: (t, k) => (typeof k === "string" && t[k] ? cssv(t[k][0], t[k][1]) : undefined) });
  const ns = (tag, attrs, text) => {
    const n = document.createElementNS(NS, tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, v);
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const fmt = (x, d) => (x === null || x === undefined || isNaN(x)) ? "—" : Number(x).toLocaleString("fr-FR", { maximumFractionDigits: d === undefined ? 1 : d, minimumFractionDigits: 0 });
  const pct = (x, d) => (x === null || x === undefined || isNaN(x)) ? "—" : (100 * x).toFixed(d || 0) + " %";
  const niceTicks = (lo, hi, n) => {
    const span = hi - lo || 1; const raw = span / (n || 5);
    const mag = Math.pow(10, Math.floor(Math.log10(raw))); const norm = raw / mag;
    const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
    return out;
  };

  // --- infobulle partagée ----------------------------------------------------------
  let tip = null;
  function tooltip() {
    if (!tip) { tip = el("div", "ch-tip"); tip.style.display = "none"; document.body.append(tip); }
    return tip;
  }
  function showTip(x, y, html) {
    const t = tooltip(); t.innerHTML = html; t.style.display = "block";
    const w = t.offsetWidth, h = t.offsetHeight;
    let left = x + 14, top = y + 14;
    if (left + w > window.innerWidth - 8) left = x - w - 14;
    if (top + h > window.innerHeight - 8) top = y - h - 14;
    t.style.left = left + "px"; t.style.top = top + "px";
  }
  function hideTip() { if (tip) tip.style.display = "none"; }

  // --- courbe interactive ------------------------------------------------------------
  // series : [{key, label, color, width}] ; points : [{x (index ou nombre), ...valeurs par key, meta}]
  function lineChart(points, series, opts) {
    opts = opts || {};
    let W = 1000;
    const H = opts.height || 380, pad = { l: 64, r: 20, t: 18, b: 34 };
    const wrap = el("div", "ch-wrap");
    const svg = ns("svg", { viewBox: "0 0 " + W + " " + H, class: "ch-svg", style: "height:" + H + "px" });
    wrap.append(svg);
    if (!points.length) { svg.append(ns("text", { x: W / 2, y: H / 2, fill: C.muted, "text-anchor": "middle", "font-size": 14 }, opts.empty || "Aucune donnée")); return wrap; }
    let range = [0, points.length - 1];
    const legend = el("div", "ch-legend");
    const enabled = {}; series.forEach((s) => (enabled[s.key] = true));
    const render = () => {
      svg.innerHTML = "";
      const real = svg.getBoundingClientRect().width;
      if (real > 50) W = Math.round(real);
      svg.setAttribute("viewBox", "0 0 " + W + " " + H);
      const [i0, i1] = range;
      const pts = points.slice(i0, i1 + 1);
      const active = series.filter((s) => enabled[s.key]);
      let vals = [0];
      active.forEach((s) => pts.forEach((p) => { if (p[s.key] !== null && p[s.key] !== undefined) vals.push(p[s.key]); }));
      let ymin = Math.min(...vals), ymax = Math.max(...vals);
      if (ymin === ymax) { ymin -= 1; ymax += 1; }
      const padY = (ymax - ymin) * 0.06; ymin -= padY; ymax += padY;
      const X = (i) => pad.l + (i - i0) / Math.max(1, i1 - i0) * (W - pad.l - pad.r);
      const Y = (v) => pad.t + (ymax - v) / (ymax - ymin) * (H - pad.t - pad.b);
      const g = ns("g");
      for (const v of niceTicks(ymin, ymax, 6)) {
        g.append(ns("line", { x1: pad.l, x2: W - pad.r, y1: Y(v), y2: Y(v), stroke: C.grid }));
        g.append(ns("text", { x: pad.l - 10, y: Y(v) + 4, "text-anchor": "end", fill: C.muted, "font-size": 12 }, fmt(v, 0)));
      }
      if (ymin < 0 && ymax > 0) g.append(ns("line", { x1: pad.l, x2: W - pad.r, y1: Y(0), y2: Y(0), stroke: C.axis, "stroke-width": 1.5 }));
      const xt = niceTicks(i0, i1, 6).filter((i) => i >= i0 && i <= i1);
      for (const i of xt) {
        const p = points[Math.round(i)]; if (!p) continue;
        g.append(ns("text", { x: X(i), y: H - 10, "text-anchor": "middle", fill: C.muted, "font-size": 12 }, opts.xLabel ? opts.xLabel(p, Math.round(i)) : fmt(p.x !== undefined ? p.x : i, 0)));
      }
      svg.append(g);
      for (const s of active) {
        let d = "";
        pts.forEach((p, j) => { const v = p[s.key]; if (v === null || v === undefined) return; d += (d ? "L" : "M") + X(i0 + j).toFixed(1) + " " + Y(v).toFixed(1); });
        if (s.fill) {
          const area = d + "L" + X(i1).toFixed(1) + " " + Y(Math.max(ymin, 0)).toFixed(1) + "L" + X(i0).toFixed(1) + " " + Y(Math.max(ymin, 0)).toFixed(1) + "Z";
          svg.append(ns("path", { d: area, fill: s.color, "fill-opacity": 0.08 }));
        }
        svg.append(ns("path", { d, fill: "none", stroke: s.color, "stroke-width": s.width || 1.6, "stroke-dasharray": s.dash || null, "vector-effect": "non-scaling-stroke", "stroke-linejoin": "round" }));
      }
      // curseur
      const cursor = ns("g", { style: "display:none" });
      const vline = ns("line", { y1: pad.t, y2: H - pad.b, stroke: C.axis, "stroke-dasharray": "4 4", "vector-effect": "non-scaling-stroke" });
      cursor.append(vline);
      const dots = active.map((s) => { const c = ns("circle", { r: 4.5, fill: s.color, stroke: cssv("--panel", "#FFFFFF"), "stroke-width": 1.5 }); cursor.append(c); return c; });
      svg.append(cursor);
      const sel = ns("rect", { y: pad.t, height: H - pad.t - pad.b, fill: C.hero, "fill-opacity": 0.12, style: "display:none" });
      svg.append(sel);
      const hit = ns("rect", { x: pad.l, y: pad.t, width: W - pad.l - pad.r, height: H - pad.t - pad.b, fill: "transparent", style: "cursor:crosshair" });
      svg.append(hit);
      const toIdx = (evt) => {
        const r = svg.getBoundingClientRect();
        const fx = (evt.clientX - r.left) / r.width * W;
        return Math.max(i0, Math.min(i1, Math.round(i0 + (fx - pad.l) / (W - pad.l - pad.r) * (i1 - i0))));
      };
      let dragStart = null;
      hit.addEventListener("mousemove", (evt) => {
        const i = toIdx(evt); const p = points[i];
        cursor.style.display = "";
        vline.setAttribute("x1", X(i)); vline.setAttribute("x2", X(i));
        active.forEach((s, k) => { const v = p[s.key]; dots[k].setAttribute("cx", X(i)); dots[k].setAttribute("cy", v === null || v === undefined ? -99 : Y(v)); });
        const rows = active.map((s) => "<div><i style='background:" + s.color + "'></i>" + s.label + " <b>" + (s.format ? s.format(p[s.key]) : fmt(p[s.key])) + "</b></div>").join("");
        showTip(evt.clientX, evt.clientY, "<div class='ch-tip-h'>" + (opts.tipTitle ? opts.tipTitle(p, i) : "#" + i) + "</div>" + rows);
        if (dragStart !== null) { const a = Math.min(dragStart, i), b = Math.max(dragStart, i); sel.style.display = ""; sel.setAttribute("x", X(a)); sel.setAttribute("width", Math.max(1, X(b) - X(a))); }
      });
      hit.addEventListener("mouseleave", () => { cursor.style.display = "none"; hideTip(); });
      hit.addEventListener("mousedown", (evt) => { dragStart = toIdx(evt); });
      hit.addEventListener("mouseup", (evt) => {
        if (dragStart === null) return;
        const i = toIdx(evt); const a = Math.min(dragStart, i), b = Math.max(dragStart, i);
        dragStart = null; sel.style.display = "none";
        if (b - a >= 3) { range = [a, b]; render(); }
      });
      hit.addEventListener("dblclick", () => { range = [0, points.length - 1]; render(); });
      hit.addEventListener("click", (evt) => { if (opts.onClick) opts.onClick(points[toIdx(evt)], toIdx(evt)); });
    };
    series.forEach((s) => {
      const b = el("button", "ch-leg on"); b.innerHTML = "<i style='background:" + s.color + "'></i>" + s.label;
      b.onclick = () => { enabled[s.key] = !enabled[s.key]; b.classList.toggle("on", enabled[s.key]); render(); };
      legend.append(b);
    });
    legend.append(el("span", "ch-hint", "Glisser pour zoomer · double-clic pour revenir"));
    wrap.prepend(legend);
    render();
    // redessine à la vraie largeur une fois affiché, puis à chaque changement de taille de la fenêtre
    if (window.ResizeObserver) { let lastW = 0; new ResizeObserver(() => { const w = Math.round(svg.getBoundingClientRect().width); if (w > 50 && w !== lastW) { lastW = w; render(); } }).observe(svg); }
    return wrap;
  }

  // --- graphique d'écarts (lollipop, en HTML pour rester net à toute largeur) -------------------
  // rows : [{label, hero:{pct,n}, pop:{pct,n,lo,hi}, gto:{pct,n_sims}, ref, verdict, verdictLabel, popLabel}]
  function deviationChart(rows, opts) {
    opts = opts || {};
    const wrap = el("div", "ch-wrap");
    if (!rows.length) { wrap.append(el("div", "ch-empty", opts.empty || "Rien à afficher")); return wrap; }
    const vcolor = (v) => v === "net" ? C.bad : (v === "tendance" ? C.warn : (v === "insuffisant" ? C.dim : C.good));
    const X = (p) => (100 * Math.max(0, Math.min(1, p))) + "%";
    const axis = el("div", "dev-axis");
    [0, 0.25, 0.5, 0.75, 1].forEach((v) => { const tick = el("span", null, (100 * v) + " %"); tick.style.left = X(v); axis.append(tick); });
    const head = el("div", "dev-row dev-head"); head.append(el("span"), axis, el("span"));
    wrap.append(head);
    rows.forEach((r) => {
      const row = el("div", "dev-row");
      row.append(el("span", "dev-label", r.label));
      const track = el("div", "dev-track");
      if (r.pop && r.pop.pct !== null && r.pop.pct !== undefined) {
        if (r.pop.lo !== undefined) { const band = el("i", "dev-band"); band.style.left = X(r.pop.lo); band.style.width = (100 * Math.max(0.004, Math.min(1, r.pop.hi) - Math.max(0, r.pop.lo))) + "%"; track.append(band); }
        const d = el("i", "dev-pop"); d.style.left = X(r.pop.pct); track.append(d);
      }
      if (r.gto && r.gto.pct !== null && r.gto.pct !== undefined) { const g = el("i", "dev-gto"); g.style.left = X(r.gto.pct); track.append(g); }
      if (r.hero && r.hero.pct !== null && r.hero.pct !== undefined) {
        const ref = (r.ref !== null && r.ref !== undefined) ? r.ref : ((r.pop && r.pop.pct !== null && r.pop.pct !== undefined) ? r.pop.pct : (r.gto ? r.gto.pct : null));
        if (ref !== null && ref !== undefined) { const ln = el("i", "dev-link"); const a = Math.min(ref, r.hero.pct), b = Math.max(ref, r.hero.pct); ln.style.left = X(a); ln.style.width = (100 * (b - a)) + "%"; ln.style.background = vcolor(r.verdict); track.append(ln); }
        const h = el("i", "dev-hero"); h.style.left = X(r.hero.pct); h.style.background = vcolor(r.verdict); track.append(h);
      }
      row.append(track);
      const val = el("span", "dev-val", r.hero ? pct(r.hero.pct) : "—"); val.style.color = vcolor(r.verdict);
      row.append(val);
      row.addEventListener("mousemove", (evt) => showTip(evt.clientX, evt.clientY, "<div class='ch-tip-h'>" + r.label + "</div>" +
        (r.hero ? "<div><i style='background:" + vcolor(r.verdict) + "'></i>Toi <b>" + pct(r.hero.pct) + "</b> · " + fmt(r.hero.n, 0) + " occ.</div>" : "") +
        (r.pop && r.pop.pct !== null && r.pop.pct !== undefined ? "<div><i style='background:" + C.pop + "'></i>" + (r.popLabel || "Regs") + " <b>" + pct(r.pop.pct) + "</b> · " + fmt(r.pop.n, 0) + " occ.</div>" : "") +
        (r.gto && r.gto.pct !== null && r.gto.pct !== undefined ? "<div><i style='background:" + C.gto + "'></i>GTO <b>" + pct(r.gto.pct) + "</b>" + (r.gto.n_sims ? " · " + r.gto.n_sims + " flops" : "") + "</div>" : "") +
        (r.verdictLabel ? "<div class='ch-tip-v'>" + r.verdictLabel + "</div>" : "")));
      row.addEventListener("mouseleave", hideTip);
      if (opts.onClick) { row.classList.add("clickable"); row.addEventListener("click", () => opts.onClick(r)); }
      wrap.append(row);
    });
    const legend = el("div", "ch-legend");
    legend.innerHTML = "<span><i style='background:" + C.hero + ";border-radius:50%'></i>Toi (couleur = verdict)</span><span><i style='background:" + C.pop + ";border-radius:50%'></i>" + (opts.popLabel || "Regs") + " et son IC 95 %</span>" + (opts.hasGto ? "<span><i style='background:" + C.gto + ";transform:rotate(45deg)'></i>GTO</span>" : "") + "<span><i style='background:" + C.bad + "'></i>leak net</span><span><i style='background:" + C.warn + "'></i>tendance</span><span><i style='background:" + C.good + "'></i>pas de leak</span>";
    wrap.append(legend);
    return wrap;
  }

  // --- barres groupées ----------------------------------------------------------------------
  // cats : ["S","M",...] labels ; series : [{label, color, values:[{pct,n}]}]
  function barChart(cats, series, opts) {
    opts = opts || {};
    const W = 1000, H = opts.height || 260, pad = { l: 50, r: 16, t: 20, b: 40 };
    const wrap = el("div", "ch-wrap");
    const svg = ns("svg", { viewBox: "0 0 " + W + " " + H, class: "ch-svg", style: "height:" + (opts.cssHeight || 240) + "px" });
    wrap.append(svg);
    const vmax = opts.max || Math.max(0.05, ...series.flatMap((s) => s.values.map((v) => v && v.pct !== null && v.pct !== undefined ? v.pct : 0))) * 1.12;
    const gw = (W - pad.l - pad.r) / cats.length, bw = Math.min(42, (gw * 0.7) / series.length);
    const Y = (v) => pad.t + (1 - v / vmax) * (H - pad.t - pad.b);
    for (const v of niceTicks(0, vmax, 4)) {
      svg.append(ns("line", { x1: pad.l, x2: W - pad.r, y1: Y(v), y2: Y(v), stroke: C.grid }));
      svg.append(ns("text", { x: pad.l - 8, y: Y(v) + 4, "text-anchor": "end", fill: C.muted, "font-size": 12 }, pct(v)));
    }
    cats.forEach((c, i) => {
      const x0 = pad.l + i * gw + (gw - bw * series.length) / 2;
      svg.append(ns("text", { x: pad.l + i * gw + gw / 2, y: H - 12, "text-anchor": "middle", fill: C.muted, "font-size": 12 }, c));
      series.forEach((s, k) => {
        const v = s.values[i];
        if (!v || v.pct === null || v.pct === undefined) return;
        const r = ns("rect", { x: x0 + k * bw, y: Y(v.pct), width: bw - 3, height: Math.max(1, Y(0) - Y(v.pct)), rx: 3, fill: s.color, "fill-opacity": v.n !== undefined && v.n < 15 ? 0.35 : 1 });
        r.addEventListener("mousemove", (evt) => showTip(evt.clientX, evt.clientY, "<div class='ch-tip-h'>" + c + "</div><div><i style='background:" + s.color + "'></i>" + s.label + " <b>" + pct(v.pct) + "</b>" + (v.n !== undefined ? " · " + fmt(v.n, 0) + " occ." : "") + (v.extra ? "<div>" + v.extra + "</div>" : "") + "</div>"));
        r.addEventListener("mouseleave", hideTip);
        svg.append(r);
        if (opts.labels !== false) svg.append(ns("text", { x: x0 + k * bw + (bw - 3) / 2, y: Y(v.pct) - 5, "text-anchor": "middle", fill: C.text, "font-size": 11 }, pct(v.pct)));
      });
      if (opts.markers && opts.markers[i] !== undefined && opts.markers[i] !== null) {
        const y = Y(opts.markers[i]);
        svg.append(ns("line", { x1: pad.l + i * gw + 6, x2: pad.l + (i + 1) * gw - 6, y1: y, y2: y, stroke: C.warn, "stroke-dasharray": "5 4", "stroke-width": 2 }));
      }
    });
    const legend = el("div", "ch-legend");
    legend.innerHTML = series.map((s) => "<span><i style='background:" + s.color + "'></i>" + s.label + "</span>").join("") + (opts.markerLabel ? "<span><i style='background:" + C.warn + ";height:2px'></i>" + opts.markerLabel + "</span>" : "");
    wrap.append(legend);
    return wrap;
  }

  // --- radar ------------------------------------------------------------------------------------
  // axes : [{label, max}] ; series : [{label, color, values:[0..1]}]
  function radarChart(axes, series, opts) {
    opts = opts || {};
    const S = 420, cx = S / 2, cy = S / 2 + 6, R = 140;
    const wrap = el("div", "ch-wrap ch-radar");
    const svg = ns("svg", { viewBox: "0 0 " + S + " " + S, class: "ch-svg", style: "height:" + (opts.cssHeight || 340) + "px;max-width:420px;margin:0 auto" });
    wrap.append(svg);
    const n = axes.length;
    const ang = (i) => -Math.PI / 2 + i * 2 * Math.PI / n;
    const P = (i, r) => [cx + Math.cos(ang(i)) * r, cy + Math.sin(ang(i)) * r];
    for (const f of [0.25, 0.5, 0.75, 1]) {
      const d = axes.map((_, i) => P(i, R * f)).map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ") + "Z";
      svg.append(ns("path", { d, fill: "none", stroke: C.grid }));
    }
    axes.forEach((a, i) => {
      const [x, y] = P(i, R);
      svg.append(ns("line", { x1: cx, y1: cy, x2: x, y2: y, stroke: C.grid }));
      const [lx, ly] = P(i, R + 26);
      const t = ns("text", { x: lx, y: ly + 4, "text-anchor": Math.abs(lx - cx) < 10 ? "middle" : (lx > cx ? "start" : "end"), fill: C.muted, "font-size": 14 }, a.label);
      svg.append(t);
    });
    series.forEach((s) => {
      const d = s.values.map((v, i) => P(i, R * Math.max(0, Math.min(1, v === null || v === undefined ? 0 : v / (axes[i].max || 1))))).map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ") + "Z";
      svg.append(ns("path", { d, fill: s.color, "fill-opacity": s.fill === undefined ? 0.14 : s.fill, stroke: s.color, "stroke-width": 2 }));
      s.values.forEach((v, i) => {
        if (v === null || v === undefined) return;
        const [x, y] = P(i, R * Math.max(0, Math.min(1, v / (axes[i].max || 1))));
        const c = ns("circle", { cx: x, cy: y, r: 4, fill: s.color });
        c.addEventListener("mousemove", (evt) => showTip(evt.clientX, evt.clientY, "<div class='ch-tip-h'>" + axes[i].label + "</div><div><i style='background:" + s.color + "'></i>" + s.label + " <b>" + pct(v) + "</b></div>"));
        c.addEventListener("mouseleave", hideTip);
        svg.append(c);
      });
    });
    const legend = el("div", "ch-legend");
    legend.innerHTML = series.map((s) => "<span><i style='background:" + s.color + "'></i>" + s.label + "</span>").join("");
    wrap.append(legend);
    return wrap;
  }

  // --- heatmap ------------------------------------------------------------------------------------
  // grid : rows × cols de {n, bb100, net_bb} ; rowLabels, colLabels
  function heatmap(grid, rowLabels, colLabels, opts) {
    opts = opts || {};
    const wrap = el("div", "ch-heat");
    const vals = grid.flat().filter((c) => c && c.n >= (opts.minN || 20)).map((c) => c.bb100);
    const amax = Math.max(50, ...vals.map((v) => Math.abs(v)));
    const color = (c) => {
      if (!c || c.n < (opts.minN || 20)) return cssv("--track", "#E3E8F3");
      const x = Math.max(-1, Math.min(1, c.bb100 / amax));
      return x >= 0 ? "rgba(48,164,108," + (0.15 + 0.75 * x) + ")" : "rgba(209,52,56," + (0.12 + 0.7 * -x) + ")";
    };
    const table = el("table", "heat");
    const head = el("tr"); head.append(el("th"));
    colLabels.forEach((c) => head.append(el("th", null, c)));
    table.append(head);
    grid.forEach((row, i) => {
      const tr = el("tr"); tr.append(el("th", null, rowLabels[i]));
      row.forEach((c, j) => {
        const td = el("td"); td.style.background = color(c);
        if (c && c.n && c.n < (opts.minN || 20)) td.classList.add("few");
        td.addEventListener("mousemove", (evt) => showTip(evt.clientX, evt.clientY, "<div class='ch-tip-h'>" + rowLabels[i] + " · " + colLabels[j] + "</div>" + (c && c.n ? "<div>" + fmt(c.n, 0) + " mains · <b>" + (c.bb100 > 0 ? "+" : "") + fmt(c.bb100) + " bb/100</b> · net " + fmt(c.net_bb) + " bb</div>" + (c.n < (opts.minN || 20) ? "<div class='ch-tip-v'>trop peu de mains</div>" : "") : "<div>aucune main</div>")));
        td.addEventListener("mouseleave", hideTip);
        tr.append(td);
      });
      table.append(tr);
    });
    wrap.append(table);
    return wrap;
  }

  // --- barres horizontales simples (sessions, positions) ---------------------------------------------
  function hbars(items, opts) {
    opts = opts || {};
    const wrap = el("div", "ch-hbars");
    const amax = Math.max(1e-9, ...items.map((it) => Math.abs(it.value)));
    items.forEach((it) => {
      const row = el("div", "ch-hbar");
      row.append(el("span", "ch-hbar-l", it.label));
      const track = el("div", "ch-hbar-t");
      const bar = el("i");
      const w = Math.abs(it.value) / amax * 50;
      bar.style.width = w + "%"; bar.style.left = it.value >= 0 ? "50%" : (50 - w) + "%";
      bar.style.background = it.color || (it.value >= 0 ? C.good : C.bad);
      track.append(bar);
      const zero = el("b"); track.append(zero);
      row.append(track);
      row.append(el("span", "ch-hbar-v " + (it.value >= 0 ? "good" : "bad"), (it.value > 0 ? "+" : "") + fmt(it.value) + (opts.unit ? " " + opts.unit : "") + (it.sub ? " · " + it.sub : "")));
      if (it.tip) { row.addEventListener("mousemove", (evt) => showTip(evt.clientX, evt.clientY, it.tip)); row.addEventListener("mouseleave", hideTip); }
      if (it.onClick) { row.style.cursor = "pointer"; row.addEventListener("click", it.onClick); }
      wrap.append(row);
    });
    return wrap;
  }

  window.Charts = { lineChart, deviationChart, barChart, radarChart, heatmap, hbars, colors: C, hideTip };
})();
