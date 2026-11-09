/* OpenFill — floating panel UI (top frame only). Original design, minimal footprint. */
(function () {
  "use strict";
  if (window.__OF && window.__OF.panel) return;
  const u = window.__OF.util;
  const le = u.le;

  // This local build opts out of the OS reduced-motion preference so the
  // launcher/panel morph stays visible on machines with animation effects off.
  // Flip to false to honor the system preference again.
  const FORCE_FULL_MOTION = true;

  const panel = {
    mount,
    showFillStart,
    showFillReport,
    notifyTracked,
    setStatus,
    wireSiteMemory,
    setSiteMemory,
    showMemoryPrompt,
    hideMemoryPrompt,
    showMemoryNotice,
  };
  let root = null;
  let launcher = null;
  let collapsed = true;
  let closed = false;
  let closeTimer = null;
  let staggerTimer = null;
  let launcherTimer = null;
  let bodyAnim = null;
  let launcherDrag = null;
  let suppressLauncherClickUntil = 0;
  let panelMoved = false;
  let launcherManual = false;
  let suppressClickUntil = 0;
  let memoryCount = 0;
  let memoryPrompt = [];
  let memoryGapLabels = [];
  let memoryHandlers = {};
  let memoryNoticeTimer = null;
  let forgetArmed = false;
  let forgetTimer = null;
  let peekTimer = null;
  let reportFields = new Map();

  const CSS = `
    #openfill-panel-root {
      --of-bg: #0b1220;
      --of-surface: #111b2e;
      --of-surface-2: #162238;
      --of-border: rgba(148, 163, 184, .18);
      --of-text: #e8eefc;
      --of-muted: #8b9bb8;
      --of-accent: #6d8dff;
      --of-accent-2: #35d0ba;
      --of-ok: #34d399;
      --of-warn: #fbbf24;
      position: fixed;
      z-index: 2147483546;
      right: 18px;
      bottom: 18px;
      width: 344px;
      max-width: calc(100vw - 24px);
      color: var(--of-text);
      background:
        linear-gradient(160deg, rgba(255, 255, 255, .16), rgba(255, 255, 255, .03) 48%, rgba(255, 255, 255, .09)),
        radial-gradient(120% 180% at 8% 0%, rgba(109, 141, 255, .32), transparent 58%),
        radial-gradient(90% 140% at 100% 100%, rgba(53, 208, 186, .15), transparent 62%),
        linear-gradient(158deg, rgba(28, 42, 70, .58), rgba(9, 16, 30, .50) 58%, rgba(14, 26, 46, .60));
      border: 1px solid var(--of-border);
      border-radius: 18px;
      box-shadow: 0 22px 60px rgba(2, 6, 23, .55), 0 2px 0 rgba(255, 255, 255, .04) inset;
      font: 13px/1.45 ui-sans-serif, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      overflow: hidden;
      opacity: .97;
      --of-morph-w: 132px;
      --of-morph-h: 44px;
      --of-morph-r: 22px;
      /* The pill's footprint inside the panel. The defaults put it at the
         bottom-right; JS recomputes the four insets from the actual pill
         position so a dragged pill still unfolds/folds from where it sits. */
      --of-morph-top: calc(100% - var(--of-morph-h));
      --of-morph-right: 0px;
      --of-morph-bottom: 0px;
      --of-morph-left: calc(100% - var(--of-morph-w));
      /* The open state keeps a clip a little larger than the card so the
         drop shadow is not cut off. The closed state is the pill's exact
         footprint at this same corner. */
      clip-path: inset(-80px -80px -80px -80px round 0);
      transform-origin: 100% 100%;
      transition:
        opacity .24s cubic-bezier(.2, .8, .2, 1),
        clip-path .34s cubic-bezier(.42, 0, .16, 1);
    }
    /* The dark card lives on its own layer so the morph can start as the
       pill's smoked glass and settle into the panel's solid surface. */
    #openfill-panel-root::before {
      content: "";
      position: absolute;
      inset: 0;
      z-index: -1;
      border-radius: inherit;
      background:
        radial-gradient(420px 220px at 100% 0%, rgba(109, 141, 255, .16), transparent 65%),
        linear-gradient(180deg, #111b2e, #0b1220);
      opacity: 1;
      transition: opacity .22s cubic-bezier(.2, .8, .2, 1);
    }
    #openfill-panel-root.of-entering::before {
      opacity: 0;
    }
    /* The morph deliberately avoids backdrop-filter: blurring a large card
       during a clip-path animation is a common source of jank. */
    #openfill-panel-root:hover { opacity: 1; }
    #openfill-panel-root.of-dragging { opacity: 1; }
    #openfill-panel-root.of-entering {
      opacity: .97;
      pointer-events: none;
    }
    #openfill-panel-root.of-closing {
      opacity: .97;
      clip-path: inset(
        var(--of-morph-top)
        var(--of-morph-right)
        var(--of-morph-bottom)
        var(--of-morph-left)
        round var(--of-morph-r)
      );
      pointer-events: none;
      transition:
        opacity .12s cubic-bezier(.4, 0, 1, 1),
        clip-path .26s cubic-bezier(.32, .72, .3, 1);
    }
    /* Unfold from the pill's exact footprint, hold a rounded card while the
       content arrives, then let the shadow bloom into the final card. */
    #openfill-panel-root.of-opening {
      animation: of-unfold .34s both;
    }
    @keyframes of-unfold {
      0% {
        clip-path: inset(
          var(--of-morph-top)
          var(--of-morph-right)
          var(--of-morph-bottom)
          var(--of-morph-left)
          round var(--of-morph-r)
        );
        animation-timing-function: cubic-bezier(.42, 0, .16, 1);
      }
      62% {
        clip-path: inset(0 0 0 0 round 18px);
        animation-timing-function: cubic-bezier(.4, 0, .2, 1);
      }
      100% {
        clip-path: inset(-80px -80px -80px -80px round 0);
      }
    }
    /* Content rides inside the unfolding surface instead of appearing as a
       fully-formed card that only zooms. The stagger runs bottom-up so it
       follows the clip edge as it sweeps toward the header. */
    #openfill-panel-root .of-head,
    #openfill-panel-root .of-body > * {
      transition:
        opacity .18s cubic-bezier(.2, .8, .2, 1),
        transform .26s cubic-bezier(.16, 1, .3, 1);
    }
    #openfill-panel-root.of-entering .of-head,
    #openfill-panel-root.of-entering .of-body > * {
      opacity: 0;
      transform: translateY(8px);
    }
    #openfill-panel-root.of-stagger .of-head { transition-delay: .09s; }
    #openfill-panel-root.of-stagger .of-body > *:nth-child(1) { transition-delay: .07s; }
    #openfill-panel-root.of-stagger .of-body > *:nth-child(2) { transition-delay: .06s; }
    #openfill-panel-root.of-stagger .of-body > *:nth-child(3) { transition-delay: .05s; }
    #openfill-panel-root.of-stagger .of-body > *:nth-child(4) { transition-delay: .04s; }
    #openfill-panel-root.of-stagger .of-body > *:nth-child(5) { transition-delay: .03s; }
    #openfill-panel-root.of-stagger .of-body > *:nth-child(6) { transition-delay: .02s; }
    #openfill-panel-root.of-stagger .of-body > *:nth-child(7) { transition-delay: .01s; }
    #openfill-panel-root.of-stagger .of-body > *:nth-child(8) { transition-delay: 0s; }
    #openfill-panel-root.of-closing .of-head,
    #openfill-panel-root.of-closing .of-body > * {
      opacity: 0;
      transform: translateY(4px);
      transition-duration: .12s;
      transition-delay: 0s;
    }
    #openfill-panel-root.of-closed { display: none; }
    #openfill-panel-root * { box-sizing: border-box; }
    #openfill-panel-root .of-head {
      display: flex; align-items: center; gap: 10px; padding: 11px 12px;
      cursor: grab; touch-action: none; user-select: none; border-bottom: 1px solid transparent;
      transition: border-bottom-color .26s cubic-bezier(.2, .8, .2, 1);
    }
    #openfill-panel-root.of-dragging .of-head { cursor: grabbing; }
    #openfill-panel-root.of-open .of-head { border-bottom-color: var(--of-border); }
    #openfill-panel-root .of-brand {
      width: 30px; height: 30px; display: grid; place-items: center; flex: none;
      filter: drop-shadow(0 6px 14px rgba(2, 6, 15, .45));
    }
    #openfill-panel-root .of-brand svg { width: 30px; height: 30px; display: block; }
    #openfill-panel-root .of-title { min-width: 0; flex: 1; }
    #openfill-panel-root .of-title b { display: block; font-size: 13px; letter-spacing: -.1px; }
    #openfill-panel-root .of-title span { display: block; font-size: 10.5px; color: var(--of-muted); margin-top: 1px; }
    #openfill-panel-root .of-count {
      color: var(--of-muted); font-size: 10.5px; padding: 3px 8px; border-radius: 999px;
      border: 1px solid var(--of-border); background: rgba(255, 255, 255, .03); white-space: nowrap;
    }
    #openfill-panel-root .of-tog, #openfill-panel-root .of-close {
      all: unset; cursor: pointer; width: 26px; height: 26px; border-radius: 8px;
      display: grid; place-items: center; color: var(--of-muted); font-size: 15px; line-height: 1;
      flex: none; transition: background .15s, color .15s, transform .12s;
    }
    #openfill-panel-root .of-tog:hover { background: rgba(255, 255, 255, .06); color: var(--of-text); }
    #openfill-panel-root .of-close { font-size: 0; }
    #openfill-panel-root .of-close svg {
      width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 1.8;
      stroke-linecap: round;
    }
    #openfill-panel-root .of-close:hover { background: rgba(248, 113, 113, .14); color: #fca5a5; }
    #openfill-panel-root .of-tog:active, #openfill-panel-root .of-close:active { transform: scale(.9); }
    #openfill-panel-root .of-tog:focus-visible,
    #openfill-panel-root .of-close:focus-visible,
    #openfill-panel-root .of-fill:focus-visible,
    #openfill-panel-root .of-fillai:focus-visible,
    #openfill-panel-root .of-remember:focus-visible {
      outline: 2px solid rgba(124, 168, 255, .72); outline-offset: 2px;
    }
    #openfill-panel-root .of-body { display: none; padding: 12px; flex-direction: column; gap: 10px; }
    #openfill-panel-root.of-open .of-body { display: flex; }
    /* Keep the body mounted while it animates shut, even after .of-open is
       removed, so the panel collapses instead of disappearing. */
    #openfill-panel-root.of-body-anim .of-body { display: flex; overflow: hidden; }
    #openfill-panel-root .of-status-row {
      display: flex; gap: 8px; align-items: flex-start; padding: 9px 10px;
      border: 1px solid var(--of-border); border-radius: 11px; background: rgba(7, 11, 20, .45);
    }
    #openfill-panel-root .of-live {
      width: 7px; height: 7px; border-radius: 50%; background: var(--of-ok); margin-top: 5px; flex: none;
      box-shadow: 0 0 0 4px rgba(52, 211, 153, .1);
    }
    #openfill-panel-root .of-busy .of-live {
      background: var(--of-warn); box-shadow: 0 0 0 4px rgba(251, 191, 36, .12);
      animation: of-pulse 1.1s ease-in-out infinite;
    }
    #openfill-panel-root .of-status { color: var(--of-muted); font-size: 11.5px; line-height: 1.45; min-width: 0; }
    #openfill-panel-root .of-status b { color: var(--of-text); }
    #openfill-panel-root .of-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
    #openfill-panel-root .of-fill, #openfill-panel-root .of-fillai {
      border: 1px solid transparent; border-radius: 10px; padding: 9px 10px; cursor: pointer;
      font: inherit; font-size: 11.5px; font-weight: 700; color: #fff; text-align: center;
      transition: transform .1s, filter .15s, opacity .15s;
    }
    #openfill-panel-root .of-fill {
      background: linear-gradient(135deg, #5878ff, #6d8dff);
      box-shadow: 0 8px 20px rgba(109, 141, 255, .24);
    }
    #openfill-panel-root .of-fill:hover { filter: brightness(1.08); }
    #openfill-panel-root .of-fillai {
      background: rgba(167, 139, 250, .12); border-color: rgba(167, 139, 250, .28); color: #ddd6fe;
    }
    #openfill-panel-root .of-fillai:hover { background: rgba(167, 139, 250, .2); }
    #openfill-panel-root .of-fill:active, #openfill-panel-root .of-fillai:active { transform: translateY(1px); }
    #openfill-panel-root .of-busy .of-fill, #openfill-panel-root .of-busy .of-fillai {
      opacity: .55; pointer-events: none; cursor: wait;
    }
    #openfill-panel-root .of-progress {
      height: 3px; border-radius: 999px; overflow: hidden; background: rgba(148, 163, 184, .14);
      display: none;
    }
    #openfill-panel-root.of-busy .of-progress { display: block; }
    #openfill-panel-root .of-progress span {
      display: block; width: 42%; height: 100%; border-radius: inherit;
      background: linear-gradient(90deg, transparent, var(--of-accent), var(--of-accent-2), transparent);
      animation: of-slide 1.15s ease-in-out infinite;
    }
    #openfill-panel-root .of-report {
      max-height: 210px; overflow: auto; display: flex; flex-direction: column; gap: 2px;
      font-size: 11px; padding-right: 2px;
      scrollbar-width: thin; scrollbar-color: rgba(148, 163, 184, .35) transparent;
    }
    #openfill-panel-root .of-report::-webkit-scrollbar { width: 8px; }
    #openfill-panel-root .of-report::-webkit-scrollbar-track { background: transparent; }
    #openfill-panel-root .of-report::-webkit-scrollbar-thumb {
      background: rgba(148, 163, 184, .32); border-radius: 99px;
      border: 2px solid transparent; background-clip: padding-box;
    }
    #openfill-panel-root .of-report::-webkit-scrollbar-thumb:hover { background: rgba(148, 163, 184, .5); background-clip: padding-box; }
    #openfill-panel-root .of-report:empty { display: none; }
    #openfill-panel-root .of-report > div {
      display: flex; justify-content: space-between; gap: 8px; padding: 4px 6px;
      border-radius: 6px; color: #cbd5e1;
    }
    #openfill-panel-root .of-report > div:nth-child(odd) { background: rgba(255, 255, 255, .025); }
    #openfill-panel-root .of-report > div.of-row { cursor: pointer; }
    #openfill-panel-root .of-report > div.of-row:hover {
      background: rgba(124, 168, 255, .16); color: #fff;
    }
    #openfill-panel-root .of-report > div.of-row:hover span:first-child { text-decoration: underline dotted; text-underline-offset: 2px; }
    #openfill-panel-root .of-report > div.of-row:focus-visible {
      outline: 2px solid rgba(124, 168, 255, .55); outline-offset: -2px;
    }
    #openfill-panel-root .of-report span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    #openfill-panel-root .of-memory {
      display: none; flex-direction: column; gap: 7px; padding: 9px 10px;
      border: 1px solid rgba(53, 208, 186, .32); border-radius: 11px;
      background: rgba(53, 208, 186, .07);
    }
    #openfill-panel-root .of-memory.show { display: flex; }
    #openfill-panel-root .of-memory-text { color: #c7f9f1; font-size: 11.5px; line-height: 1.4; }
    #openfill-panel-root .of-memory-text b { color: #fff; }
    #openfill-panel-root .of-memory-actions { display: flex; align-items: center; gap: 7px; }
    #openfill-panel-root .of-remember {
      all: unset; cursor: pointer; border-radius: 8px; padding: 7px 10px;
      font: inherit; font-size: 11px; font-weight: 800; color: #052a25;
      background: linear-gradient(135deg, #35d0ba, #7ce8d8);
      box-shadow: 0 6px 16px rgba(53, 208, 186, .18); text-align: center;
    }
    #openfill-panel-root .of-remember:hover { filter: brightness(1.06); }
    #openfill-panel-root .of-remember:disabled { opacity: .6; cursor: wait; }
    #openfill-panel-root .of-memory-dismiss {
      all: unset; cursor: pointer; width: 24px; height: 24px; border-radius: 7px;
      display: grid; place-items: center; color: var(--of-muted); font-size: 14px;
    }
    #openfill-panel-root .of-memory-dismiss:hover { background: rgba(255, 255, 255, .06); color: var(--of-text); }
    #openfill-panel-root .of-site {
      display: flex; align-items: center; gap: 8px; padding-top: 8px;
      border-top: 1px solid var(--of-border); font-size: 10.5px; color: var(--of-muted);
    }
    #openfill-panel-root .of-site-count {
      flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    #openfill-panel-root .of-forget {
      color: #9db4ff; text-decoration: none; cursor: pointer; white-space: nowrap;
    }
    #openfill-panel-root .of-forget:hover { text-decoration: underline; }
    #openfill-panel-root .of-forget.of-disabled { color: #64748b; pointer-events: none; }
    #openfill-panel-root .of-memory-note {
      display: none; font-size: 10.5px; color: var(--of-accent-2); line-height: 1.4;
    }
    #openfill-panel-root .of-memory-note.show { display: block; }
    #openfill-panel-root .of-foot {
      display: flex; align-items: center; gap: 12px; padding-top: 9px;
      border-top: 1px solid var(--of-border); margin-top: 1px;
    }
    #openfill-panel-root .of-foot a { color: #9db4ff; font-size: 11px; text-decoration: none; cursor: pointer; }
    #openfill-panel-root .of-foot a:hover { text-decoration: underline; }
    #openfill-panel-root .of-privacy { margin-left: auto; color: #64748b; font-size: 10px; }
    #openfill-panel-root .of-spin {
      display: inline-block; width: 11px; height: 11px; border: 2px solid #7c9aff;
      border-top-color: transparent; border-radius: 50%; animation: of-spin .7s linear infinite;
      vertical-align: -2px; margin-right: 5px;
    }
    @keyframes of-spin { to { transform: rotate(360deg); } }
    @keyframes of-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .45; } }
    @keyframes of-slide { 0% { transform: translateX(-110%); } 100% { transform: translateX(260%); } }

    /* Applied to the real page control when a report row is clicked. Kept
       unscoped on purpose so the highlight follows the element, not the panel. */
    .of-field-flash {
      outline: 3px solid #35d0ba !important;
      outline-offset: 2px !important;
      border-radius: 6px !important;
      box-shadow: 0 0 0 6px rgba(53, 208, 186, .16) !important;
      transition: outline-color .18s ease, box-shadow .18s ease;
    }
    /* Short windows: the panel can cover most of the viewport, so fade it for a
       moment while a jumped-to field is highlighted. */
    #openfill-panel-root.of-peek {
      opacity: .1 !important; pointer-events: none !important;
    }

    /* The launcher is the panel's resting state: it appears at the panel's
       bottom-right corner, then morphs back into the panel when clicked.
       The surface is a static, opaque glass-style gradient; the root only
       carries the compositor-friendly entrance/exit transform. Keeping the
       pill free of backdrop-filter and SVG displacement filters is deliberate:
       those effects repaint on every scroll frame on busy host pages. */
    #openfill-launcher-root {
      --of-muted: #c3d0e6;
      --of-accent: #6d8dff;
      --of-accent-2: #35d0ba;
      position: fixed;
      z-index: 2147483546;
      right: 18px;
      bottom: 18px;
      display: block;
      margin: 0;
      padding: 0;
      border: 0;
      background: none;
      -webkit-appearance: none;
      appearance: none;
      color: #e8eefc;
      font: 13px/1.2 ui-sans-serif, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      cursor: grab;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
      opacity: 0;
      visibility: hidden;
      transform: translate3d(0, 16px, 0) scale(.72);
      transform-origin: 100% 100%;
      pointer-events: none;
      will-change: transform, opacity;
      transition:
        opacity .2s cubic-bezier(.4, 0, 1, 1),
        transform .24s cubic-bezier(.5, 0, .75, 0),
        visibility 0s linear .24s;
    }
    #openfill-launcher-root.show {
      opacity: 1;
      visibility: visible;
      transform: translate3d(0, 0, 0) scale(1);
      pointer-events: auto;
      transition:
        opacity .16s cubic-bezier(.2, .8, .2, 1),
        transform .36s cubic-bezier(.34, 1.32, .45, 1),
        visibility 0s;
    }
    #openfill-launcher-root:focus-visible {
      outline: 2px solid rgba(124, 168, 255, .75); outline-offset: 3px;
    }
    /* The surface owns the hover lift and paint effects, leaving the root
       free to animate one compositor-only entrance transform. */
    #openfill-launcher-root .of-launcher-surface {
      position: relative;
      isolation: isolate;
      display: flex;
      align-items: center;
      gap: 9px;
      padding: 6px 14px 6px 6px;
      border: 1px solid rgba(255, 255, 255, .16);
      border-radius: 999px;
      background:
        linear-gradient(160deg, rgba(255, 255, 255, .16), rgba(255, 255, 255, .03) 48%, rgba(255, 255, 255, .09)),
        radial-gradient(120% 180% at 8% 0%, rgba(109, 141, 255, .32), transparent 58%),
        radial-gradient(90% 140% at 100% 100%, rgba(53, 208, 186, .15), transparent 62%),
        linear-gradient(158deg, #1b2944, #09101e 58%, #0e1a2e);
      box-shadow:
        inset 0 1px 0 rgba(255, 255, 255, .22),
        inset 0 -1px 0 rgba(255, 255, 255, .06),
        0 14px 34px rgba(2, 6, 23, .46),
        0 2px 8px rgba(2, 6, 23, .24);
      color: #eef4ff;
      cursor: inherit;
      transform: translate3d(0, 0, 0) scale(1);
      transform-origin: 100% 100%;
      transition: transform .34s cubic-bezier(.34, 1.32, .45, 1);
      will-change: transform;
      -webkit-tap-highlight-color: transparent;
    }
    /* Specular rim: a masked 1.2px gradient ring with a fixed highlight.
       Purely decorative, so it never eats clicks. */
    #openfill-launcher-root .of-launcher-surface::before {
      content: "";
      position: absolute;
      z-index: 2;
      inset: 0;
      border-radius: inherit;
      padding: 1.2px;
      background: linear-gradient(115deg,
        rgba(255, 255, 255, .92),
        rgba(255, 255, 255, .18) 26%,
        rgba(255, 255, 255, .03) 52%,
        rgba(255, 255, 255, .16) 76%,
        rgba(255, 255, 255, .7));
      -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
      -webkit-mask-composite: xor;
      mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
      mask-composite: exclude;
      opacity: .8;
      pointer-events: none;
      transition: opacity .28s cubic-bezier(.2, .8, .2, 1);
    }
    /* Static specular sheen. Hover only changes opacity, so the pill never
       repaints while the pointer moves across the page. */
    #openfill-launcher-root .of-launcher-surface::after {
      content: "";
      position: absolute;
      z-index: 0;
      inset: 0;
      border-radius: inherit;
      background: radial-gradient(110px circle at 50% 50%,
        rgba(255, 255, 255, .32), rgba(255, 255, 255, .07) 44%, transparent 72%);
      opacity: var(--of-sheen, 0);
      pointer-events: none;
      transition: opacity .22s cubic-bezier(.2, .8, .2, 1);
    }
    #openfill-launcher-root.show:hover .of-launcher-surface,
    #openfill-launcher-root.show:focus-visible .of-launcher-surface {
      --of-sheen: 1;
      transform: translate3d(0, -2px, 0) scale(1.012);
    }
    #openfill-launcher-root.show:hover .of-launcher-surface::before,
    #openfill-launcher-root.show:focus-visible .of-launcher-surface::before { opacity: 1; }
    #openfill-launcher-root.show:active .of-launcher-surface {
      transform: translate3d(0, 0, 0) scale(.955);
      transition: transform .12s cubic-bezier(.3, 0, .6, 1);
    }
    /* While the pill is being dragged it should track the pointer, not keep
       its hover lift. The root moves via left/top; the surface only settles
       by a hair so the pill still feels held. */
    #openfill-launcher-root.of-dragging,
    #openfill-launcher-root.of-dragging .of-launcher-surface { cursor: grabbing; }
    #openfill-launcher-root.of-dragging .of-launcher-surface,
    #openfill-launcher-root.of-dragging.show:hover .of-launcher-surface,
    #openfill-launcher-root.of-dragging.show:active .of-launcher-surface {
      --of-sheen: 1;
      transform: translate3d(0, 0, 0) scale(.98);
      transition: transform .18s cubic-bezier(.2, .8, .2, 1);
    }
    #openfill-launcher-root .of-launcher-brand {
      position: relative; z-index: 1;
      width: 32px; height: 32px; display: grid; place-items: center; flex: none;
      filter: drop-shadow(0 4px 10px rgba(2, 6, 15, .5));
    }
    #openfill-launcher-root .of-launcher-brand svg { width: 32px; height: 32px; display: block; }
    #openfill-launcher-root .of-launcher-copy {
      position: relative; z-index: 1;
      display: flex; flex-direction: column; align-items: flex-start; gap: 1px;
    }
    #openfill-launcher-root .of-launcher-copy b {
      font-size: 12.5px; letter-spacing: -.1px; line-height: 1.1;
      color: #f4f8ff; text-shadow: 0 1px 2px rgba(2, 6, 23, .45);
    }
    #openfill-launcher-root .of-launcher-copy span {
      font-size: 8.5px; font-weight: 700; letter-spacing: .9px; text-transform: uppercase;
      color: var(--of-muted); line-height: 1.1; text-shadow: 0 1px 2px rgba(2, 6, 23, .5);
    }
    #openfill-launcher-root .of-launcher-dot {
      position: absolute; z-index: 3; top: 5px; right: 6px; width: 8px; height: 8px; border-radius: 50%;
      background: var(--of-accent-2);
      box-shadow: 0 0 0 2px rgba(8, 15, 28, .78), 0 0 12px rgba(53, 208, 186, .62);
      opacity: 0; transform: scale(.3);
      pointer-events: none;
      will-change: transform, opacity;
      transition: opacity .18s cubic-bezier(.2, .8, .2, 1), transform .24s cubic-bezier(.22, 1, .36, 1);
    }
    /* The attention pulse uses transform/opacity only. Animating box-shadow
       here would repaint the pill on every frame. */
    #openfill-launcher-root .of-launcher-dot::after {
      content: "";
      position: absolute;
      inset: -2px;
      border: 1.5px solid rgba(53, 208, 186, .9);
      border-radius: 50%;
      opacity: 0;
      transform: scale(.6);
      pointer-events: none;
      will-change: transform, opacity;
    }
    #openfill-launcher-root.of-attention .of-launcher-dot {
      opacity: 1; transform: scale(1);
      animation: of-dot-core 1.8s cubic-bezier(.2, .7, .3, 1) infinite;
    }
    #openfill-launcher-root.of-attention .of-launcher-dot::after {
      animation: of-dot-ring 1.8s cubic-bezier(.2, .7, .3, 1) infinite;
    }
    @keyframes of-dot-core {
      0%, 100% { transform: scale(1); opacity: 1; }
      50% { transform: scale(.82); opacity: .82; }
    }
    @keyframes of-dot-ring {
      0% { transform: scale(.6); opacity: .85; }
      70%, 100% { transform: scale(2.4); opacity: 0; }
    }
    /* Gentle path for users who have not opted into full motion. Roots with
       .of-force-motion (the default in this local build) skip every rule. */
    @media (prefers-reduced-motion: reduce) {
      #openfill-panel-root:not(.of-force-motion) {
        clip-path: none;
        transition:
          opacity .2s cubic-bezier(.2, .8, .2, 1),
          transform .24s cubic-bezier(.2, .8, .2, 1);
      }
      #openfill-panel-root:not(.of-force-motion).of-opening {
        animation: none;
      }
      #openfill-panel-root:not(.of-force-motion).of-closing,
      #openfill-panel-root:not(.of-force-motion).of-entering {
        opacity: 0;
        clip-path: none;
        transform: translateY(0) scale(.97);
      }
      #openfill-panel-root:not(.of-force-motion).of-closing {
        transition:
          opacity .2s cubic-bezier(.2, .8, .2, 1),
          transform .24s cubic-bezier(.2, .8, .2, 1);
      }
      #openfill-panel-root:not(.of-force-motion) .of-head,
      #openfill-panel-root:not(.of-force-motion) .of-body > * {
        opacity: 1;
        transform: none;
        transition: none;
      }
      #openfill-launcher-root:not(.of-force-motion) {
        transform: translate3d(0, 6px, 0) scale(.94);
        transition:
          opacity .18s cubic-bezier(.2, .8, .2, 1),
          transform .24s cubic-bezier(.2, .8, .2, 1),
          visibility 0s linear .24s;
      }
      #openfill-launcher-root:not(.of-force-motion).show {
        transform: translate3d(0, 0, 0) scale(1);
        transition:
          opacity .18s cubic-bezier(.2, .8, .2, 1),
          transform .24s cubic-bezier(.2, .8, .2, 1),
          visibility 0s;
      }
      #openfill-launcher-root:not(.of-force-motion) .of-launcher-surface {
        transition: none;
      }
      #openfill-launcher-root:not(.of-force-motion).show:hover .of-launcher-surface,
      #openfill-launcher-root:not(.of-force-motion).show:focus-visible .of-launcher-surface {
        transform: translate3d(0, 0, 0) scale(1);
      }
      #openfill-launcher-root:not(.of-force-motion).show:active .of-launcher-surface {
        transform: translate3d(0, 0, 0) scale(.985);
      }
      #openfill-launcher-root:not(.of-force-motion).of-attention .of-launcher-dot {
        animation: none !important;
        opacity: 1 !important;
        transform: scale(1) !important;
      }
      #openfill-launcher-root:not(.of-force-motion).of-attention .of-launcher-dot::after {
        animation: none !important;
        opacity: 0 !important;
      }
    }
  `;

  function applyMotionPreference(el) {
    el.classList.toggle("of-force-motion", FORCE_FULL_MOTION);
  }

  function mount(fields, provider) {
    if (root) return updateCounts(fields, provider);
    injectCss();
    root = le("div");
    root.id = "openfill-panel-root";
    applyMotionPreference(root);
    root.innerHTML = innerHTML();
    document.documentElement.appendChild(root);
    createLauncher();
    wire(fields, provider);
    if (collapsed) collapse(false);
    else expand(false);
    restorePositions();
    window.addEventListener("resize", () => requestAnimationFrame(() => {
      clampPanel();
      if (closed) {
        clampLauncher();
      } else if (launcherManual) {
        clampLauncher(true);
      } else if (!panelMoved) {
        positionLauncher();
        saveLauncherPosition();
      }
    }));
  }

  function injectCss() {
    if (document.getElementById("openfill-panel-css")) return;
    const style = document.createElement("style");
    style.id = "openfill-panel-css";
    style.textContent = CSS;
    document.documentElement.appendChild(style);
  }

  // Inline Page Fold mark. Each instance gets its own gradient/filter ids so
  // the panel and launcher can coexist in the same host document.
  const BRAND_ID = "of" + Math.random().toString(36).slice(2, 8);
  function brandMark(prefix) {
    const p = prefix;
    return `<svg viewBox="0 0 128 128" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="${p}-tile" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#172a4c"/><stop offset=".55" stop-color="#0f1a30"/><stop offset="1" stop-color="#080e1b"/>
        </linearGradient>
        <radialGradient id="${p}-glow" cx=".28" cy=".12" r=".9">
          <stop offset="0" stop-color="#ffffff" stop-opacity=".2"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="${p}-paper" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#ffffff"/><stop offset=".58" stop-color="#eef3fb"/><stop offset="1" stop-color="#d9e3f4"/>
        </linearGradient>
        <linearGradient id="${p}-fold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#8ff0df"/><stop offset="1" stop-color="#35d0ba"/>
        </linearGradient>
        <linearGradient id="${p}-check" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#35d0ba"/><stop offset="1" stop-color="#3c74e8"/>
        </linearGradient>
        <filter id="${p}-shadow" x="-40%" y="-30%" width="180%" height="180%">
          <feDropShadow dx="0" dy="6" stdDeviation="6" flood-color="#02060f" flood-opacity=".5"/>
        </filter>
      </defs>
      <rect x="3" y="3" width="122" height="122" rx="30" fill="url(#${p}-tile)"/>
      <rect x="3" y="3" width="122" height="122" rx="30" fill="url(#${p}-glow)"/>
      <rect x="3" y="3" width="122" height="122" rx="30" fill="none" stroke="#ffffff" stroke-opacity=".18" stroke-width="2"/>
      <rect x="9" y="9" width="110" height="110" rx="24" fill="none" stroke="#ffffff" stroke-opacity=".055" stroke-width="1"/>
      <g filter="url(#${p}-shadow)">
        <path d="M44 22H76L94 40V98C94 102.4 90.4 106 86 106H44C39.6 106 36 102.4 36 98V30C36 25.6 39.6 22 44 22Z" fill="url(#${p}-paper)"/>
      </g>
      <path d="M76 22L94 40H82C78.7 40 76 37.3 76 34V22Z" fill="url(#${p}-fold)"/>
      <path d="M36 86H94V98C94 102.4 90.4 106 86 106H44C39.6 106 36 102.4 36 98V86Z" fill="#35d0ba" fill-opacity=".1"/>
      <rect x="48" y="50" width="32" height="5" rx="2.5" fill="#b7c6df"/>
      <rect x="48" y="62" width="24" height="5" rx="2.5" fill="#c8d4e7"/>
      <path d="M49 88L59 98L80 77" fill="none" stroke="url(#${p}-check)" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  function innerHTML() {
    return `
      <div class="of-head" title="Drag to move · click to expand">
        <span class="of-brand">${brandMark(BRAND_ID + "p")}</span>
        <div class="of-title"><b>OpenFill</b><span>Local-first autofill</span></div>
        <span class="of-count"></span>
        <button class="of-tog" type="button" title="Collapse">−</button>
        <button class="of-close" type="button" title="Close" aria-label="Close OpenFill panel">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>
        </button>
      </div>
      <div class="of-body">
        <div class="of-status-row"><span class="of-live"></span><div class="of-status">Scanning form…</div></div>
        <div class="of-actions">
          <button class="of-fill" type="button">⚡ Fill fields</button>
          <button class="of-fillai" type="button">✨ AI answers</button>
        </div>
        <div class="of-progress"><span></span></div>
        <div class="of-report"></div>
        <div class="of-memory" aria-live="polite">
          <div class="of-memory-text"></div>
          <div class="of-memory-actions">
            <button class="of-remember" type="button">Remember</button>
            <button class="of-memory-dismiss" type="button" title="Not now">×</button>
          </div>
        </div>
        <div class="of-site">
          <span class="of-site-count">No saved corrections for this site.</span>
          <a class="of-forget of-disabled" href="#" aria-disabled="true">Forget this site's mappings</a>
        </div>
        <div class="of-memory-note"></div>
        <div class="of-foot">
          <a class="of-profile-link" href="#">Settings</a>
          <a class="of-dash" href="#">Applications</a>
          <span class="of-privacy">Profile stays local</span>
        </div>
      </div>`;
  }

  function createLauncher() {
    if (launcher) return;
    launcher = document.createElement("button");
    launcher.id = "openfill-launcher-root";
    applyMotionPreference(launcher);
    launcher.type = "button";
    launcher.title = "Open OpenFill — drag to move";
    launcher.setAttribute("aria-label", "Open OpenFill panel — drag to move");
    launcher.setAttribute("aria-controls", "openfill-panel-root");
    launcher.setAttribute("aria-hidden", "true");
    launcher.innerHTML =
      '<span class="of-launcher-surface">' +
        '<span class="of-launcher-brand">' + brandMark(BRAND_ID + "l") + '</span>' +
        '<span class="of-launcher-copy"><b>OpenFill</b><span>Autofill</span></span>' +
        '<span class="of-launcher-dot" aria-hidden="true"></span>' +
      '</span>';
    launcher.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (performance.now() < suppressLauncherClickUntil) return;
      openPanel();
    });
    document.documentElement.appendChild(launcher);
    wireLauncherDrag();
    // The launcher surface is a static CSS gradient. No SVG displacement
    // filter or backdrop-filter is attached; both are expensive on busy pages.
  }

  function wire(fields, provider) {
    const pl = root.querySelector(".of-profile-link");
    const dash = root.querySelector(".of-dash");
    // The panel lives in a normal web page, and Chrome blocks top-level
    // navigation from a page to a chrome-extension:// URL
    // (ERR_BLOCKED_BY_CLIENT). Keep the href for the status-bar preview, but
    // open these through the worker's tabs API instead of the default action.
    pl.href = chrome.runtime.getURL("options.html");
    dash.href = chrome.runtime.getURL("dashboard.html");
    const openViaWorker = (page) => (e) => {
      e.preventDefault();
      try {
        chrome.runtime.sendMessage({ type: "openPage", page }, () => void chrome.runtime.lastError);
      } catch {}
    };
    const plOpen = openViaWorker("options.html");
    const dashOpen = openViaWorker("dashboard.html");
    pl.addEventListener("click", plOpen);
    dash.addEventListener("click", dashOpen);
    // Middle-click would otherwise navigate straight to the blocked URL.
    for (const [el, fn] of [[pl, plOpen], [dash, dashOpen]]) {
      el.addEventListener("auxclick", (e) => { if (e.button === 1) fn(e); });
    }

    root.querySelector(".of-tog").onclick = (e) => {
      e.stopPropagation();
      collapsed = !collapsed;
      collapsed ? collapse() : expand();
    };
    root.querySelector(".of-close").onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      closePanel();
    };
    root.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !closed) {
        e.stopPropagation();
        closePanel();
      }
    });
    // The class drives the clip animation; clear it when the animation ends so
    // a later open can replay from the same state and reduced-motion gating
    // never gets stuck on an old opening flag.
    root.addEventListener("animationend", (e) => {
      if (e.target === root && e.animationName === "of-unfold") {
        root.classList.remove("of-opening");
      }
    });
    wireDrag(root.querySelector(".of-head"));

    // Broadcasting goes through the background SW so every frame of the tab
    // (including this one) fills exactly once.
    root.querySelector(".of-fill").addEventListener("click", () => {
      try {
        chrome.runtime.sendMessage({ type: "broadcastFill" }, () => void chrome.runtime.lastError);
      } catch {}
    });
    root.querySelector(".of-fillai").addEventListener("click", () => {
      try {
        chrome.runtime.sendMessage({ type: "broadcastFillAI" }, () => void chrome.runtime.lastError);
      } catch {}
    });

    updateCounts(fields, provider);
    wireMemory();
  }

  /* ---- per-site correction memory --------------------------------------- */
  function wireSiteMemory(handlers) {
    memoryHandlers = Object.assign({}, memoryHandlers, handlers || {});
    wireMemory();
  }

  function wireMemory() {
    if (!root) return;
    const remember = root.querySelector(".of-remember");
    if (remember) remember.onclick = onRememberClick;
    const dismiss = root.querySelector(".of-memory-dismiss");
    if (dismiss) dismiss.onclick = onDismissClick;
    const forget = root.querySelector(".of-forget");
    if (forget) forget.onclick = onForgetClick;
    renderSiteMemory();
    renderMemoryPrompt();
  }

  async function onRememberClick() {
    if (!root || typeof memoryHandlers.onRemember !== "function") return;
    const btn = root.querySelector(".of-remember");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Saving…";
    }
    try {
      await memoryHandlers.onRemember();
    } catch {}
    if (btn) {
      btn.disabled = false;
      btn.textContent = memoryButtonLabel();
    }
  }

  // The button says what Remember will actually do: a profile gap changes the
  // action from a site-only mapping to a profile update as well.
  function memoryButtonLabel() {
    return memoryGapLabels.length ? "Remember & add to profile" : "Remember";
  }

  function onDismissClick() {
    hideMemoryPrompt();
    try {
      if (typeof memoryHandlers.onDismiss === "function") memoryHandlers.onDismiss();
    } catch {}
  }

  function resetForget() {
    forgetArmed = false;
    if (forgetTimer) clearTimeout(forgetTimer);
    forgetTimer = null;
    renderSiteMemory();
  }

  function onForgetClick(e) {
    if (e) e.preventDefault();
    if (!root || !memoryCount || typeof memoryHandlers.onForget !== "function") return;
    const link = root.querySelector(".of-forget");
    if (!forgetArmed) {
      forgetArmed = true;
      if (link) link.textContent = "Click again to forget " + memoryCount + " mapping" + (memoryCount === 1 ? "" : "s");
      if (forgetTimer) clearTimeout(forgetTimer);
      forgetTimer = setTimeout(resetForget, 4000);
      return;
    }
    resetForget();
    try {
      memoryHandlers.onForget();
    } catch {}
  }

  function setSiteMemory(count) {
    const n = Number(count);
    memoryCount = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    if (!forgetArmed) renderSiteMemory();
  }

  function renderSiteMemory() {
    if (!root) return;
    const count = root.querySelector(".of-site-count");
    const forget = root.querySelector(".of-forget");
    if (count) {
      count.textContent = memoryCount
        ? memoryCount + " saved correction" + (memoryCount === 1 ? "" : "s") + " for this site."
        : "No saved corrections for this site.";
    }
    if (forget) {
      forget.classList.toggle("of-disabled", !memoryCount);
      forget.setAttribute("aria-disabled", memoryCount ? "false" : "true");
      if (!forgetArmed) forget.textContent = "Forget this site's mappings";
    }
  }

  function showMemoryPrompt(corrections, gaps) {
    memoryPrompt = Array.isArray(corrections) ? corrections.filter(Boolean) : [];
    memoryGapLabels = (Array.isArray(gaps) ? gaps : [])
      .map((g) => (g && g.label) || "")
      .filter(Boolean);
    renderMemoryPrompt();
    if (memoryPrompt.length && root) {
      collapsed = false;
      expand();
      if (closed) setLauncherAttention(true, "correction ready");
    } else if (closed) {
      setLauncherAttention(false);
    }
  }

  function hideMemoryPrompt() {
    memoryPrompt = [];
    memoryGapLabels = [];
    renderMemoryPrompt();
    if (closed) setLauncherAttention(false);
  }

  function renderMemoryPrompt() {
    if (!root) return;
    const bar = root.querySelector(".of-memory");
    const text = root.querySelector(".of-memory-text");
    if (!bar || !text) return;
    if (!memoryPrompt.length) {
      bar.classList.remove("show");
      text.textContent = "";
      return;
    }
    bar.classList.add("show");
    const btn = root.querySelector(".of-remember");
    if (btn) btn.textContent = memoryButtonLabel();
    const addsToProfile = memoryGapLabels.length > 0;
    if (memoryPrompt.length === 1) {
      text.innerHTML =
        "Changed <b>" + u.esc(memoryPrompt[0].label || "this field") + "</b> — " +
        (addsToProfile ? "remember it and add it to your profile?" : "remember your correction?");
    } else {
      text.innerHTML =
        "Changed <b>" + memoryPrompt.length + " fields</b> — " +
        (addsToProfile
          ? "remember your corrections and add the missing details to your profile?"
          : "remember your corrections?");
    }
  }

  function showMemoryNotice(message) {
    if (!root) return;
    const note = root.querySelector(".of-memory-note");
    if (!note) return;
    note.textContent = message || "";
    note.classList.add("show");
    if (memoryNoticeTimer) clearTimeout(memoryNoticeTimer);
    memoryNoticeTimer = setTimeout(() => {
      note.classList.remove("show");
    }, 5000);
  }

  /* Drag the panel by its header. A short click still toggles the body; a
   * press-and-move positions the panel anywhere in the viewport. */
  function wireDrag(head) {
    if (!head) return;
    let drag = null;

    head.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest(".of-tog, .of-close")) return;
      const rect = root.getBoundingClientRect();
      drag = {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top,
        width: rect.width,
        height: rect.height,
        moved: false,
      };
      try { head.setPointerCapture(e.pointerId); } catch {}
    });

    head.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      drag.moved = true;
      panelMoved = true;
      root.classList.add("of-dragging");
      movePanel(e.clientX - drag.offsetX, e.clientY - drag.offsetY, drag.width, drag.height);
      e.preventDefault();
    });

    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const moved = drag.moved;
      drag = null;
      root.classList.remove("of-dragging");
      try { head.releasePointerCapture(e.pointerId); } catch {}
      if (moved) {
        suppressClickUntil = performance.now() + 500;
        savePanelPosition();
      }
    };
    head.addEventListener("pointerup", end);
    head.addEventListener("pointercancel", end);

    head.addEventListener("click", (e) => {
      if (performance.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      collapsed = !collapsed;
      collapsed ? collapse() : expand();
    });
  }

  /* The pill is the panel's resting form, so it uses the same click-vs-drag
     threshold as the header. Pointer capture keeps the drag alive when the
     cursor outruns the pill; a drag never counts as an open click. */
  function wireLauncherDrag() {
    if (!launcher) return;

    launcher.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !closed) return;
      const rect = launcher.getBoundingClientRect();
      launcherDrag = {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top,
        width: rect.width,
        height: rect.height,
        moved: false,
      };
      try { launcher.setPointerCapture(e.pointerId); } catch {}
    });

    launcher.addEventListener("pointermove", (e) => {
      if (!launcherDrag || e.pointerId !== launcherDrag.id) return;
      const dx = e.clientX - launcherDrag.startX;
      const dy = e.clientY - launcherDrag.startY;
      if (!launcherDrag.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      launcherDrag.moved = true;
      launcher.classList.add("of-dragging");
      moveLauncher(
        e.clientX - launcherDrag.offsetX,
        e.clientY - launcherDrag.offsetY,
        launcherDrag.width,
        launcherDrag.height
      );
      e.preventDefault();
    });

    const end = (e) => {
      if (!launcherDrag || e.pointerId !== launcherDrag.id) return;
      const moved = launcherDrag.moved;
      launcherDrag = null;
      launcher.classList.remove("of-dragging");
      try { launcher.releasePointerCapture(e.pointerId); } catch {}
      if (moved) {
        suppressLauncherClickUntil = performance.now() + 500;
        launcherManual = true;
        saveLauncherPosition();
      }
    };
    launcher.addEventListener("pointerup", end);
    launcher.addEventListener("pointercancel", end);
  }

  /* Closing hides the entire card without changing whether its body was
     collapsed. The launcher takes its place at the same corner, so reopening
     feels like the card folds into a bubble and unfolds again. */
  function closePanel() {
    if (!root || closed) return;
    closed = true;
    const focusWasInside = root.contains(document.activeElement);
    if (peekTimer) {
      clearTimeout(peekTimer);
      peekTimer = null;
    }
    root.classList.remove("of-peek");
    if (launcherTimer) {
      clearTimeout(launcherTimer);
      launcherTimer = null;
    }
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    if (staggerTimer) {
      clearTimeout(staggerTimer);
      staggerTimer = null;
    }
    // If close lands while the unfold is still running, freeze the clip at its
    // current shape first so the close transition shrinks from where the eye
    // is, instead of snapping to the fully open card.
    if (root.classList.contains("of-opening")) {
      const liveClip = getComputedStyle(root).clipPath;
      root.classList.remove("of-opening", "of-stagger");
      if (liveClip && liveClip !== "none") {
        root.style.clipPath = liveClip;
        void root.offsetWidth;
        root.style.clipPath = "";
      }
    } else {
      root.classList.remove("of-stagger");
    }
    if (panelMoved || !launcherManual) {
      positionLauncher();
      launcherManual = false;
    } else {
      ensureLauncherPosition();
    }
    saveLauncherPosition();
    setMorphSize();
    panelMoved = false;
    root.classList.remove("of-entering");
    root.classList.add("of-closing");
    closeTimer = setTimeout(() => {
      closeTimer = null;
      if (!closed || !root) return;
      root.classList.add("of-closed");
      root.classList.remove("of-closing");
      root.setAttribute("aria-hidden", "true");
    }, 270);
    launcherTimer = setTimeout(() => {
      launcherTimer = null;
      if (!closed || !launcher) return;
      launcher.classList.add("show");
      launcher.removeAttribute("aria-hidden");
      setLauncherAttention(memoryPrompt.length > 0, "correction ready");
      if (focusWasInside) {
        try { launcher.focus({ preventScroll: true }); } catch {}
      }
    }, 0);
  }

  function openPanel() {
    if (!root || !closed) return;
    closed = false;
    if (launcherTimer) {
      clearTimeout(launcherTimer);
      launcherTimer = null;
    }
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    if (staggerTimer) {
      clearTimeout(staggerTimer);
      staggerTimer = null;
    }
    if (launcher) {
      launcher.classList.remove("show");
      launcher.setAttribute("aria-hidden", "true");
      setLauncherAttention(false);
    }
    stopBodyAnim();
    root.classList.remove("of-closing", "of-stagger");
    root.classList.remove("of-closed");
    // Keep the first frame invisible while the panel is measured and anchored
    // to the pill, so reopening never flashes at the old card position.
    root.style.visibility = "hidden";
    anchorPanelToLauncher();
    setMorphSize();
    savePanelPosition();
    saveLauncherPosition();
    root.classList.add("of-opening", "of-stagger");
    root.classList.add("of-entering");
    root.removeAttribute("aria-hidden");
    root.style.visibility = "";
    panelMoved = false;
    // Paint the start state once so removing it animates instead of snapping.
    void root.offsetWidth;
    requestAnimationFrame(() => {
      if (!root || closed) return;
      root.classList.remove("of-entering");
      const btn = root.querySelector(".of-close");
      if (btn) {
        try { btn.focus({ preventScroll: true }); } catch {}
      }
    });
    staggerTimer = setTimeout(() => {
      staggerTimer = null;
      if (root) root.classList.remove("of-stagger");
    }, 520);
    requestAnimationFrame(clampPanel);
  }

  function launcherBox() {
    const rect = launcher.getBoundingClientRect();
    const left = parseFloat(launcher.style.left);
    const top = parseFloat(launcher.style.top);
    return {
      left: Number.isFinite(left) ? left : rect.left,
      top: Number.isFinite(top) ? top : rect.top,
      width: launcher.offsetWidth || rect.width || 132,
      height: launcher.offsetHeight || rect.height || 44,
    };
  }

  /* The morph starts and ends at the pill's actual footprint, not always at
     the panel's bottom-right. Four inset variables keep the clip-path and the
     keyframes in sync after the pill has been dragged or the panel clamped. */
  function setMorphSize() {
    if (!root || !launcher) return;
    const w = Math.round(launcher.offsetWidth || 132);
    const h = Math.round(launcher.offsetHeight || 44);
    root.style.setProperty("--of-morph-w", w + "px");
    root.style.setProperty("--of-morph-h", h + "px");
    root.style.setProperty("--of-morph-r", Math.min(h / 2, 22) + "px");

    const panelLeft = parseFloat(root.style.left);
    const panelTop = parseFloat(root.style.top);
    const panelRect = root.getBoundingClientRect();
    const px = Number.isFinite(panelLeft) ? panelLeft : panelRect.left;
    const py = Number.isFinite(panelTop) ? panelTop : panelRect.top;
    const pw = root.offsetWidth || 344;
    const ph = root.offsetHeight || 60;
    const box = launcherBox();
    const left = Math.max(0, Math.round(box.left - px));
    const top = Math.max(0, Math.round(box.top - py));
    const right = Math.max(0, Math.round(pw - (box.left - px) - w));
    const bottom = Math.max(0, Math.round(ph - (box.top - py) - h));
    root.style.setProperty("--of-morph-left", left + "px");
    root.style.setProperty("--of-morph-top", top + "px");
    root.style.setProperty("--of-morph-right", right + "px");
    root.style.setProperty("--of-morph-bottom", bottom + "px");
  }

  /* Open the card around the pill: its bottom-right corner lands on the
     pill's bottom-right, then the viewport clamp keeps the card on screen.
     When the pill came from the panel's own corner this is a no-op, so the
     stored panel position survives close/reopen. */
  function anchorPanelToLauncher() {
    if (!root || !launcher) return;
    const box = launcherBox();
    const w = root.offsetWidth || 344;
    const h = root.offsetHeight || 60;
    movePanel(box.left + box.width - w, box.top + box.height - h, w, h);
  }

  function positionLauncher() {
    if (!root || !launcher) return;
    const r = root.getBoundingClientRect();
    // getBoundingClientRect includes the close/open scale, so prefer the
    // untransformed layout box when the panel has an explicit position.
    const width = root.offsetWidth || r.width;
    const height = root.offsetHeight || r.height;
    const panelLeft = parseFloat(root.style.left);
    const panelTop = parseFloat(root.style.top);
    const right = Number.isFinite(panelLeft) ? panelLeft + width : r.right;
    const bottom = Number.isFinite(panelTop) ? panelTop + height : r.bottom;
    const lw = launcher.offsetWidth || 132;
    const lh = launcher.offsetHeight || 44;
    const margin = 8;
    const maxLeft = Math.max(margin, window.innerWidth - lw - margin);
    const maxTop = Math.max(margin, window.innerHeight - lh - margin);
    const left = Math.min(Math.max(right - lw, margin), maxLeft);
    const top = Math.min(Math.max(bottom - lh, margin), maxTop);
    launcher.style.left = Math.round(left) + "px";
    launcher.style.top = Math.round(top) + "px";
    launcher.style.right = "auto";
    launcher.style.bottom = "auto";
  }

  function ensureLauncherPosition() {
    if (!launcher) return;
    const left = parseFloat(launcher.style.left);
    const top = parseFloat(launcher.style.top);
    if (Number.isFinite(left) && Number.isFinite(top)) return;
    positionLauncher();
    launcherManual = false;
  }

  function moveLauncher(left, top, width, height) {
    if (!launcher) return;
    const margin = 8;
    const w = width || launcher.offsetWidth || 132;
    const h = height || launcher.offsetHeight || 44;
    const maxLeft = Math.max(margin, window.innerWidth - w - margin);
    const maxTop = Math.max(margin, window.innerHeight - h - margin);
    launcher.style.left = Math.round(Math.min(Math.max(left, margin), maxLeft)) + "px";
    launcher.style.top = Math.round(Math.min(Math.max(top, margin), maxTop)) + "px";
    launcher.style.right = "auto";
    launcher.style.bottom = "auto";
  }

  function clampLauncher(force) {
    if (!launcher || (!force && !launcher.classList.contains("show"))) return;
    const left = parseFloat(launcher.style.left);
    const top = parseFloat(launcher.style.top);
    if (!Number.isFinite(left) || !Number.isFinite(top)) return;
    const w = launcher.offsetWidth || 132;
    const h = launcher.offsetHeight || 44;
    const margin = 8;
    const maxLeft = Math.max(margin, window.innerWidth - w - margin);
    const maxTop = Math.max(margin, window.innerHeight - h - margin);
    const nextLeft = Math.round(Math.min(Math.max(left, margin), maxLeft));
    const nextTop = Math.round(Math.min(Math.max(top, margin), maxTop));
    if (nextLeft === Math.round(left) && nextTop === Math.round(top)) return;
    launcher.style.left = nextLeft + "px";
    launcher.style.top = nextTop + "px";
    launcher.style.right = "auto";
    launcher.style.bottom = "auto";
    saveLauncherPosition();
  }

  function saveLauncherPosition() {
    if (!launcher) return;
    const left = parseFloat(launcher.style.left);
    const top = parseFloat(launcher.style.top);
    if (!Number.isFinite(left) || !Number.isFinite(top)) return;
    u.set({
      launcherPosition: {
        left: Math.round(left),
        top: Math.round(top),
        manual: !!launcherManual,
      },
    }).catch(() => {});
  }

  function setLauncherAttention(on, reason) {
    if (!launcher) return;
    launcher.classList.toggle("of-attention", !!on);
    const suffix = on && reason ? " — " + reason : "";
    launcher.title = "Open OpenFill — drag to move" + suffix;
    launcher.setAttribute("aria-label", "Open OpenFill panel — drag to move" + suffix);
  }

  function movePanel(left, top, width, height) {
    if (!root) return;
    const margin = 8;
    const w = width || root.offsetWidth;
    const h = height || root.offsetHeight;
    const maxLeft = Math.max(margin, window.innerWidth - w - margin);
    const maxTop = Math.max(margin, window.innerHeight - h - margin);
    root.style.left = Math.round(Math.min(Math.max(left, margin), maxLeft)) + "px";
    root.style.top = Math.round(Math.min(Math.max(top, margin), maxTop)) + "px";
    root.style.right = "auto";
    root.style.bottom = "auto";
  }

  function clampPanel() {
    if (!root || closed || root.classList.contains("of-closed") || !root.style.left) return;
    const left = parseFloat(root.style.left);
    const top = parseFloat(root.style.top);
    if (!Number.isFinite(left) || !Number.isFinite(top)) return;
    // offsetWidth/Height ignore the open/close transform, so clamping during
    // the animation cannot bake a scaled position into the panel.
    movePanel(left, top, root.offsetWidth, root.offsetHeight);
  }

  function savePanelPosition() {
    if (!root) return;
    const left = parseFloat(root.style.left);
    const top = parseFloat(root.style.top);
    if (!Number.isFinite(left) || !Number.isFinite(top)) return;
    u.set({ panelPosition: { left: Math.round(left), top: Math.round(top) } }).catch(() => {});
  }

  function restorePositions() {
    Promise.all([u.get("panelPosition"), u.get("launcherPosition")]).then(([pv, lv]) => {
      if (!root || !launcher) return;
      const pos = pv && pv.panelPosition;
      if (pos) {
        const left = Number(pos.left);
        const top = Number(pos.top);
        if (Number.isFinite(left) && Number.isFinite(top)) {
          root.style.left = Math.round(left) + "px";
          root.style.top = Math.round(top) + "px";
          root.style.right = "auto";
          root.style.bottom = "auto";
          clampPanel();
        }
      }
      const lp = lv && lv.launcherPosition;
      const left = lp ? Number(lp.left) : NaN;
      const top = lp ? Number(lp.top) : NaN;
      if (Number.isFinite(left) && Number.isFinite(top)) {
        launcherManual = !!lp.manual;
        launcher.style.left = Math.round(left) + "px";
        launcher.style.top = Math.round(top) + "px";
        launcher.style.right = "auto";
        launcher.style.bottom = "auto";
        if (launcherManual) clampLauncher(true);
        else positionLauncher();
      } else {
        launcherManual = false;
        positionLauncher();
      }
      saveLauncherPosition();
    }).catch(() => {});
  }

  async function updateCounts(fields, provider) {
    if (!root) return;
    const el = root.querySelector(".of-count");
    el.textContent = (fields ? fields.length : 0) + (provider ? " · " + provider.label : "");
    const st = root.querySelector(".of-status");
    if (!fields || !fields.length) {
      st.textContent = "No fillable form detected on this page.";
    } else {
      const s = await u.get("settings");
      st.textContent = fields.length + " fields found." + (!s.settings || !s.settings.apiKey ? " Add your API key to enable AI fallback mapping." : "");
    }
  }

  function showFillStart(fields) {
    if (!root) return;
    setBusy(true);
    const st = root.querySelector(".of-status");
    st.innerHTML =
      '<span class="of-spin"></span>' +
      "<b>Processing…</b> " + (fields && fields.length ? "filling " + fields.length + " fields" : "filling fields") +
      " — AI answers may take up to a minute.";
    collapsed = false;
    expand();
  }

  // spin the buttons into a "working" state so it's obvious something happens;
  // showFillReport/setStatus re-enable them when the run completes.
  function setBusy(busy) {
    if (!root) return;
    root.classList.toggle("of-busy", !!busy);
    for (const b of root.querySelectorAll(".of-fill,.of-fillai")) {
      if (busy) {
        if (!b.dataset.txt) b.dataset.txt = b.textContent;
        b.textContent = "⏳ Processing…";
      } else if (b.dataset.txt) {
        b.textContent = b.dataset.txt;
      }
    }
  }

  function setStatus(html) {
    if (!root) return;
    const st = root.querySelector(".of-status");
    if (st) st.innerHTML = html;
  }

  function showFillReport(report, fields) {
    if (!root) return;
    setBusy(false);
    reportFields = new Map();
    for (const f of fields || []) {
      if (f && f.el) reportFields.set(f.index, f);
    }
    const rep = root.querySelector(".of-report");
    rep.innerHTML = "";
    let filled = 0;
    for (const r of report.slice(0, 40)) {
      const row = le("div", "", "");
      const left = le("span", "", (r.label || "(unlabeled)").slice(0, 40));
      const right = le("span", "", mark(r.status));
      right.style.color = r.status === "filled" ? "#34d399" : r.status === "manual" ? "#fbbf24" : "#64748b";
      row.append(left, right);
      const field = reportFields.get(r.index);
      if (field) {
        // Clicking a row scrolls the page to that control and highlights it, so
        // anything OpenFill skipped is easy to finish by hand.
        row.classList.add("of-row");
        row.title = "Go to this field";
        row.dataset.fieldId = field.el.id || field.el.getAttribute("name") || "";
        row.setAttribute("role", "button");
        row.tabIndex = 0;
        const jump = () => jumpToField(field);
        row.addEventListener("click", jump);
        row.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            jump();
          }
        });
      }
      rep.appendChild(row);
      if (r.status === "filled") filled++;
    }
    const st = root.querySelector(".of-status");
    st.innerHTML = "Filled <b style='color:#34d399'>" + filled + "</b> / " + report.length + " fields. Review, or click a row to jump to it.";
    collapsed = false;
    expand();
    if (closed) setLauncherAttention(true, "fill report ready");
  }

  // Scroll a page control into view, keeping it clear of the floating panel,
  // and flash it so the user sees exactly where to type.
  function jumpToField(field) {
    let el = field && field.el;
    if (!el) return;
    if (peekTimer) {
      clearTimeout(peekTimer);
      peekTimer = null;
    }
    if (root) root.classList.remove("of-peek");
    if (field.kind === "radio" && Array.isArray(field.radioOptions) && field.radioOptions[0]) {
      el = field.radioOptions[0].el || el;
    }
    try {
      el.scrollIntoView({ block: "center", inline: "nearest", behavior: "auto" });
    } catch {
      try { el.scrollIntoView(); } catch {}
    }
    const pr = root && root.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (pr && r.right > pr.left && r.left < pr.right && r.bottom > pr.top && r.top < pr.bottom) {
      const viewport = window.innerHeight || 800;
      const above = pr.top - r.height - 16;
      const below = pr.bottom + 16;
      if (above >= 8) window.scrollBy({ top: r.top - above, behavior: "auto" });
      else if (below + r.height <= viewport - 8) window.scrollBy({ top: r.top - below, behavior: "auto" });
      else peekPanel();
    }
    try {
      el.classList.remove("of-field-flash");
      void el.offsetWidth;
      el.classList.add("of-field-flash");
      setTimeout(() => el.classList.remove("of-field-flash"), 1800);
    } catch {}
    try {
      if (el.focus) el.focus({ preventScroll: true });
    } catch {}
  }

  function peekPanel() {
    if (!root) return;
    root.classList.add("of-peek");
    if (peekTimer) clearTimeout(peekTimer);
    peekTimer = setTimeout(() => {
      peekTimer = null;
      if (root) root.classList.remove("of-peek");
    }, 1600);
  }

  function mark(status) {
    return status === "filled" ? "✓" : status === "manual" ? "?" : status === "skipped-category" ? "—" : "·";
  }

  function notifyTracked(record) {
    if (!root) return;
    const st = root.querySelector(".of-status");
    st.innerHTML = "📌 Tracked: <b>" + u.esc((record.company || "") + " — " + (record.title || "").slice(0, 40)) + "</b>";
  }

  function setToggleState(open) {
    const tog = root.querySelector(".of-tog");
    const head = root.querySelector(".of-head");
    if (tog) {
      tog.textContent = open ? "−" : "+";
      tog.title = open ? "Collapse" : "Expand";
    }
    if (head) head.title = open ? "Drag to move · click to collapse" : "Drag to move · click to expand";
  }

  function stopBodyAnim() {
    if (bodyAnim) {
      bodyAnim.onfinish = null;
      bodyAnim.cancel();
      bodyAnim = null;
    }
    if (!root) return;
    const body = root.querySelector(".of-body");
    root.classList.remove("of-body-anim");
    if (body) {
      body.style.height = "";
      body.style.opacity = "";
      body.style.transform = "";
      body.style.paddingTop = "";
      body.style.paddingBottom = "";
    }
  }

  /* The collapsed bar and the expanded card are the same panel, so the body
     grows out of the header instead of switching display in one frame. */
  function collapse(animate = true) {
    if (!root) return;
    const body = root.querySelector(".of-body");
    const wasOpen = root.classList.contains("of-open");
    if (!body || !wasOpen) {
      root.classList.remove("of-open");
      setToggleState(false);
      stopBodyAnim();
      requestAnimationFrame(clampPanel);
      return;
    }
    const from = body.getBoundingClientRect().height;
    root.classList.add("of-body-anim");
    root.classList.remove("of-open");
    setToggleState(false);
    if (!animate || !FORCE_FULL_MOTION || from <= 0) {
      stopBodyAnim();
      requestAnimationFrame(clampPanel);
      return;
    }
    if (bodyAnim) {
      bodyAnim.onfinish = null;
      bodyAnim.cancel();
      bodyAnim = null;
    }
    const cs = getComputedStyle(body);
    bodyAnim = body.animate(
      [
        {
          height: from + "px",
          paddingTop: cs.paddingTop,
          paddingBottom: cs.paddingBottom,
          opacity: 1,
          transform: "translateY(0)",
        },
        {
          height: "0px",
          paddingTop: "0px",
          paddingBottom: "0px",
          opacity: 0,
          transform: "translateY(4px)",
        },
      ],
      { duration: 190, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "both" }
    );
    bodyAnim.onfinish = () => {
      const anim = bodyAnim;
      bodyAnim = null;
      if (anim) anim.cancel();
      root.classList.remove("of-body-anim");
      body.style.height = "";
      body.style.opacity = "";
      body.style.transform = "";
      body.style.paddingTop = "";
      body.style.paddingBottom = "";
      requestAnimationFrame(clampPanel);
    };
    requestAnimationFrame(clampPanel);
  }

  function expand(animate = true) {
    if (!root) return;
    const body = root.querySelector(".of-body");
    const wasOpen = root.classList.contains("of-open");
    root.classList.add("of-open");
    setToggleState(true);
    if (!body) return;
    if (!animate || !FORCE_FULL_MOTION || (wasOpen && !bodyAnim)) {
      stopBodyAnim();
      requestAnimationFrame(clampPanel);
      return;
    }
    root.classList.add("of-body-anim");
    const natural = body.scrollHeight;
    const from = bodyAnim ? body.getBoundingClientRect().height : 0;
    if (bodyAnim) {
      bodyAnim.onfinish = null;
      bodyAnim.cancel();
      bodyAnim = null;
    }
    const cs = getComputedStyle(body);
    bodyAnim = body.animate(
      [
        {
          height: from + "px",
          paddingTop: from > 0 ? cs.paddingTop : "0px",
          paddingBottom: from > 0 ? cs.paddingBottom : "0px",
          opacity: from > 0 ? 1 : 0,
          transform: "translateY(" + (from > 0 ? 0 : 6) + "px)",
        },
        {
          height: natural + "px",
          paddingTop: cs.paddingTop,
          paddingBottom: cs.paddingBottom,
          opacity: 1,
          transform: "translateY(0)",
        },
      ],
      { duration: 250, easing: "cubic-bezier(.22, 1, .36, 1)", fill: "both" }
    );
    bodyAnim.onfinish = () => {
      const anim = bodyAnim;
      bodyAnim = null;
      if (anim) anim.cancel();
      root.classList.remove("of-body-anim");
      body.style.height = "";
      body.style.opacity = "";
      body.style.transform = "";
      body.style.paddingTop = "";
      body.style.paddingBottom = "";
      requestAnimationFrame(clampPanel);
    };
    requestAnimationFrame(clampPanel);
  }

  const w = window.__OF || (window.__OF = {});
  w.panel = panel;
})();
