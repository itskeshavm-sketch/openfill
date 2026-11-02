/* OpenFill — floating panel UI (top frame only). Original design, minimal footprint. */
(function () {
  "use strict";
  if (window.__OF && window.__OF.panel) return;
  const u = window.__OF.util;
  const le = u.le;

  const panel = { mount, showFillStart, showFillReport, notifyTracked, setStatus };
  let root = null;
  let collapsed = true;

  function mount(fields, provider) {
    if (root) return updateCounts(fields, provider);
    root = le("div");
    root.id = "openfill-panel-root";
    root.style.cssText = `position:fixed;z-index:2147483546;bottom:18px;right:18px;width:330px;
      background:#0f172a;color:#e2e8f0;border:1px solid #1e293b;border-radius:14px;
      font:13px/1.45 -apple-system,'Segoe UI',Roboto,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.35);
      opacity:.95;transition:opacity .15s;border-radius:16px;overflow:hidden`;
    root.innerHTML = innerHTML();
    document.documentElement.appendChild(root);
    wire(fields, provider);
    if (collapsed) collapse();
    styleHover(root);
  }

  function innerHTML() {
    return `
      <div class="of-head" style="display:flex;align-items:center;gap:8px;padding:10px 12px;cursor:pointer;background:#111a33">
        <span style="width:10px;height:10px;border-radius:50%;background:#10b981;display:inline-block"></span>
        <b style="flex:1;font-size:13px">OpenFill</b>
        <span class="of-count" style="color:#94a3b8;font-size:11px"></span>
        <button class="of-tog" style="all:unset;cursor:pointer;color:#64748b;font-size:15px;line-height:1">•••</button>
      </div>
      <div class="of-body" style="padding:12px;display:flex;flex-direction:column;gap:8px">
        <div class="of-status" style="color:#94a3b8;font-size:12px">Scanning form…</div>
        <button class="of-fill" style="${btnStyle}">⚡ Fill fields</button>
        <button class="of-fillai" style="${btnStyle}">✨ Fill with AI answers</button>
        <div class="of-report" style="max-height:220px;overflow:auto;display:flex;flex-direction:column;gap:3px;font-size:11.5px"></div>
        <div class="of-foot" style="display:flex;gap:10px;margin-top:4px">
          <a class="of-profile-link" style="${linkStyle}" href="#">Settings</a>
          <a class="of-dash" style="${linkStyle}" href="#">Applications</a>
        </div>
      </div>`;
  }

  const btnStyle = `background:#2563eb;color:#fff;border:0;border-radius:8px;padding:8px 10px;
      cursor:pointer;font-size:12.5px;font-weight:600;text-align:left`;
  const linkStyle = `color:#60a5fa;font-size:11.5px;text-decoration:none;cursor:pointer`;

  function styleHover(root) {
    root.addEventListener("mouseenter", () => (root.style.opacity = "1"));
    root.addEventListener("mouseleave", () => (root.style.opacity = ".93"));
  }

  function wire(fields, provider) {
    const pl = root.querySelector(".of-profile-link");
    const dash = root.querySelector(".of-dash");
    pl.href = chrome.runtime.getURL("options.html");
    dash.href = chrome.runtime.getURL("dashboard.html");
    pl.target = dash.target = "_blank";

    root.querySelector(".of-tog").onclick = (e) => {
      e.stopPropagation();
      collapsed = !collapsed;
      collapsed ? collapse() : expand();
    };
    root.querySelector(".of-head").onclick = () => {
      collapsed = !collapsed;
      collapsed ? collapse() : expand();
    };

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
      spinnerHTML() +
      " <b>Processing…</b> " + (fields && fields.length ? "filling " + fields.length + " fields" : "filling fields") +
      " — AI answers may take up to a minute.";
    collapsed = false;
    expand();
  }

  // spin the buttons into a "working" state so it's obvious something happens;
  // showFillReport/setStatus re-enable them when the run completes.
  function setBusy(busy) {
    if (!root) return;
    for (const b of root.querySelectorAll(".of-fill,.of-fillai")) {
      if (busy) {
        if (!b.dataset.txt) b.dataset.txt = b.textContent;
        b.textContent = "⏳ Processing…";
        b.style.opacity = "0.55";
        b.style.pointerEvents = "none";
        b.style.cursor = "wait";
      } else if (b.dataset.txt) {
        b.textContent = b.dataset.txt;
        b.style.opacity = "";
        b.style.pointerEvents = "";
        b.style.cursor = "";
      }
    }
  }

  function spinnerHTML() {
    if (!document.getElementById("of-spin-css")) {
      const s = document.createElement("style");
      s.id = "of-spin-css";
      s.textContent = "@keyframes of-spin{to{transform:rotate(360deg)}}";
      document.documentElement.appendChild(s);
    }
    return '<span style="display:inline-block;width:11px;height:11px;border:2px solid #38bdf8;border-top-color:transparent;border-radius:50%;animation:of-spin .7s linear infinite;vertical-align:-2px;margin-right:5px"></span>';
  }

  function setStatus(html) {
    if (!root) return;
    const st = root.querySelector(".of-status");
    if (st) st.innerHTML = html;
  }

  function showFillReport(report) {
    if (!root) return;
    setBusy(false);
    const rep = root.querySelector(".of-report");
    rep.innerHTML = "";
    let filled = 0;
    for (const r of report.slice(0, 40)) {
      const row = le("div", "", "");
      row.style.cssText = "display:flex;justify-content:space-between;gap:6px;color:#cbd5e1";
      const left = le("span", "", (r.label || "(unlabeled)").slice(0, 40));
      left.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
      const right = le("span", "", mark(r.status));
      right.style.color = r.status === "filled" ? "#10b981" : r.status === "manual" ? "#f59e0b" : "#64748b";
      row.append(left, right);
      rep.appendChild(row);
      if (r.status === "filled") filled++;
    }
    const st = root.querySelector(".of-status");
    st.innerHTML = "Filled <b style='color:#10b981'>" + filled + "</b> / " + report.length + " fields. Review before submitting.";
  }

  function mark(status) {
    return status === "filled" ? "✓" : status === "manual" ? "?" : status === "skipped-category" ? "—" : "·";
  }

  function notifyTracked(record) {
    if (!root) return;
    const st = root.querySelector(".of-status");
    st.innerHTML = "📌 Tracked: <b>" + u.esc((record.company || "") + " — " + (record.title || "").slice(0, 40)) + "</b>";
  }

  function collapse() {
    root.querySelector(".of-body").style.display = collapsed ? "none" : "flex";
  }
  function expand() {
    root.querySelector(".of-body").style.display = collapsed ? "none" : "flex";
  }

  const w = window.__OF || (window.__OF = {});
  w.panel = panel;
})();
