/* ==========================================================================
   OpenFill liquid glass — adapted from the local LiquidGlass kit.

   A namespaced, single-pane version of the engine. It creates one SVG
   displacement filter for the launcher surface and drives the specular rim
   and sheen from the pointer. No global auto-init: only the launcher opts in.

   The public surface is window.__OF.liquidGlass:
     attach(el)   attach one element
     detach(el)   remove it
     refresh()    rebuild all maps
     set(patch)   change refraction/band
     get()        read current settings
   ========================================================================== */
(function () {
  "use strict";
  if (window !== window.top) return;
  const NS = "http://www.w3.org/2000/svg";
  const XLINK = "http://www.w3.org/1999/xlink";
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  const state = {
    refraction: 18, // max edge displacement, px
    band: 30,       // refraction band width, % of min(w, h)
  };

  const els = new Map(); // element -> record
  let seq = 0;

  /* ---------- rounded-rect SDF (negative inside) ---------- */
  function rrSDF(px, py, hw, hh, r) {
    const qx = Math.abs(px) - (hw - r);
    const qy = Math.abs(py) - (hh - r);
    const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
    return {
      d: Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r,
      gx: Math.sign(px) * ox, // gradient points outward
      gy: Math.sign(py) * oy,
    };
  }

  /* ---------- displacement map ----------
     Covers the enlarged filter region; the element's border box sits at
     [margin .. margin+w] × [margin .. margin+h]. R = X, G = Y, 128 = neutral.
     Displacement points outward, peaking exactly at the rim. */
  function buildMap(w, h, radius, band, margin) {
    const regionW = w + margin * 2;
    const regionH = h + margin * 2;
    const cap = 320; // displacement vectors are bilinear-smoothed, low-res is invisible
    const s = Math.min(cap / regionW, cap / regionH);
    const mw = Math.max(4, Math.round(regionW * s));
    const mh = Math.max(4, Math.round(regionH * s));

    const c = document.createElement("canvas");
    c.width = mw; c.height = mh;
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(mw, mh);
    const data = img.data;

    for (let y = 0; y < mh; y++) {
      const ly = (y + 0.5) / s - margin - h / 2;
      for (let x = 0; x < mw; x++) {
        const lx = (x + 0.5) / s - margin - w / 2;
        let dx = 0, dy = 0;
        const { d, gx, gy } = rrSDF(lx, ly, w / 2, h / 2, radius);
        if (d < 0) {
          const e = clamp(-d / band, 0, 1);      // 1 at rim -> 0 at band depth
          const m = Math.pow(1 - e, 1.8);        // full-shouldered rim lens
          const len = Math.hypot(gx, gy) || 1;
          dx = (gx / len) * m;
          dy = (gy / len) * m;
        }
        const i = (y * mw + x) * 4;
        data[i]     = clamp(Math.round(128 + dx * 127), 0, 255);
        data[i + 1] = clamp(Math.round(128 + dy * 127), 0, 255);
        data[i + 2] = 255;
        data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL("image/png");
  }

  /* ---------- filter plumbing ---------- */
  let svg = null;
  function ensureSvg() {
    if (svg) return svg;
    svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "of-lg-defs");
    svg.setAttribute("aria-hidden", "true");
    (document.documentElement || document.body).appendChild(svg);
    return svg;
  }

  function radiusOf(el, w, h) {
    const br = getComputedStyle(el).borderRadius;
    const val = parseFloat(br);
    let r = br.includes("%") ? (val / 100) * Math.min(w, h) : val;
    return clamp(r || 26, 0, Math.min(w, h) / 2);
  }

  function rebuildMap(rec) {
    const el = rec.el;
    const w = el.offsetWidth, h = el.offsetHeight;
    if (w < 8 || h < 8) {
      rec.filter.setAttribute("data-idle", "1");
      return false;
    }
    rec.filter.removeAttribute("data-idle");

    const r = radiusOf(el, w, h);
    const band = (state.band / 100) * Math.min(w, h);
    const margin = Math.ceil(state.refraction * 1.4) + 4;

    rec.fe.setAttribute("x", -margin); rec.fe.setAttribute("y", -margin);
    rec.fe.setAttribute("width", w + margin * 2);
    rec.fe.setAttribute("height", h + margin * 2);
    rec.filter.setAttribute("x", -margin);
    rec.filter.setAttribute("y", -margin);
    rec.filter.setAttribute("width", w + margin * 2);
    rec.filter.setAttribute("height", h + margin * 2);
    rec.disp.setAttribute("scale", state.refraction * 2);
    rec.disp.setAttribute("xChannelSelector", "R");
    rec.disp.setAttribute("yChannelSelector", "G");

    const href = buildMap(w, h, r, band, margin);
    rec.fe.setAttribute("href", href);
    rec.fe.setAttributeNS(XLINK, "xlink:href", href);
    return true;
  }

  /* ---------- rebuild pipeline: chunked, rAF-independent ---------- */
  const dirty = new Set();
  let pumpTimer = null;
  function schedule(rec) {
    dirty.add(rec);
    if (!pumpTimer) pumpTimer = setTimeout(pump, 140);
  }
  function pump() {
    pumpTimer = null;
    if (!dirty.size) return;
    let n = 4; // at most 4 maps per tick
    for (const rec of dirty) {
      dirty.delete(rec);
      try { rebuildMap(rec); } catch {}
      if (--n <= 0) break;
    }
    if (dirty.size) pumpTimer = setTimeout(pump, 120);
  }

  /* ---------- attach / detach ---------- */
  function attach(el) {
    if (els.has(el)) return els.get(el);
    ensureSvg();
    const id = "of-lg-f" + (seq++);

    const filter = document.createElementNS(NS, "filter");
    filter.id = id;
    filter.setAttribute("filterUnits", "userSpaceOnUse");
    filter.setAttribute("color-interpolation-filters", "sRGB");

    const fe = document.createElementNS(NS, "feImage");
    fe.setAttribute("preserveAspectRatio", "none");
    fe.setAttribute("result", "map");

    const disp = document.createElementNS(NS, "feDisplacementMap");
    disp.setAttribute("in", "SourceGraphic");
    disp.setAttribute("in2", "map");

    filter.append(fe, disp);
    svg.appendChild(filter);

    const rec = { el, filter, fe, disp };
    els.set(el, rec);

    el.classList.add("of-lg-glass");

    // One small pane: build the map now so the glass is ready before the
    // entrance animation starts. ResizeObserver handles later size changes.
    let ready = false;
    try { ready = rebuildMap(rec); } catch {}
    if (ready) {
      el.style.setProperty("--of-lg-filter", `url(#${id})`);
      el.classList.add("of-lg-ready");
    }

    const ro = new ResizeObserver(() => schedule(rec));
    ro.observe(el);
    rec.ro = ro;
    schedule(rec);
    ensurePointerTracking();
    return rec;
  }

  function detach(el) {
    const rec = els.get(el);
    if (!rec) return;
    rec.ro.disconnect();
    rec.filter.remove();
    el.classList.remove("of-lg-glass", "of-lg-ready");
    el.style.removeProperty("--of-lg-filter");
    els.delete(el);
  }

  /* ---------- pointer-tracked rim light + sheen ----------
     Two-phase: all DOM reads first, all style writes second,
     with a movement threshold — avoids layout thrash per element. */
  let lastX = -99, lastY = -99, rafPending = false;
  let tracking = false;

  function onMove(e) {
    const x = e.clientX, y = e.clientY;
    if (Math.abs(x - lastX) < 4 && Math.abs(y - lastY) < 4) return;
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      lastX = x; lastY = y;
      // phase 1: reads — visible panes only.
      const hits = [];
      els.forEach((rec, el) => {
        if (el.checkVisibility && !el.checkVisibility({ checkVisibilityCSS: true })) return;
        const b = el.getBoundingClientRect();
        if (x > b.left - 100 && x < b.right + 100 &&
            y > b.top - 100 && y < b.bottom + 100) {
          hits.push([el, rec, b, x, y]);
        }
      });
      // phase 2: writes — only panes whose highlight actually moved
      for (const [el, rec, b, mx, my] of hits) {
        const ang = Math.atan2(my - (b.top + b.height / 2), mx - (b.left + b.width / 2)) * (180 / Math.PI) + 270;
        const px = clamp(mx - b.left, -20, b.width + 20);
        const py = clamp(my - b.top, -20, b.height + 20);
        if (Math.abs(ang - rec._a) < 2.5 &&
            Math.abs(px - rec._px) < 3 && Math.abs(py - rec._py) < 3) continue;
        rec._a = ang; rec._px = px; rec._py = py;
        el.style.setProperty("--of-shine-angle", `${ang}deg`);
        el.style.setProperty("--of-mx", `${px}px`);
        el.style.setProperty("--of-my", `${py}px`);
      }
    });
  }

  function ensurePointerTracking() {
    if (tracking) return;
    tracking = true;
    window.addEventListener("pointermove", onMove, { passive: true });
  }

  /* ---------- public API ---------- */
  let setT = 0;
  window.__OF = window.__OF || {};
  window.__OF.liquidGlass = {
    attach, detach,
    set(patch) {
      Object.assign(state, patch);
      clearTimeout(setT);
      if (!els.size) return;
      setT = setTimeout(() => els.forEach(schedule), 110);
    },
    refresh() { els.forEach(schedule); },
    get: () => ({ ...state }),
  };
})();
