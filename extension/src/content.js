/* OpenFill — content entry: detection, fill pipeline, AI answers, submission tracking. */
(function () {
  "use strict";
  if (window.__OF && window.__OF.content) return;
  const u = window.__OF.util;

  const content = {};
  let scanned = [];
  let provider = null;
  let busy = false;

  function cfgSet() {
    return u.get(["profile", "answers", "settings", "fillCategories"]).then((got) => ({
      profile: got.profile || {},
      answers: got.answers || {},
      settings: Object.assign({ aiAnswersEnabled: true }, got.settings || {}),
      fillCategories: got.fillCategories || null,
    }));
  }

  async function scan() {
    if (window !== window.top) {
      // frames parse their own forms but never show UI
      try {
        scanned = window.__OF.parser.parseForm(document);
      } catch {
        scanned = [];
      }
      if (scanned.length) u.set({});
      return scanned;
    }
    scanned = window.__OF.parser.parseForm(document);
    return scanned;
  }

  // ---------- fill pipeline ----------
  async function doFill({ withAI = false } = {}) {
    if (busy) return;
    busy = true;
    try {
      const { profile, answers, settings, fillCategories } = await cfgSet();
      provider = window.__OF.sites.detect();
      let fields = window.__OF.matcher.matchFields(scanned, profile);

      // deterministic-pass gaps -> optionally LLM mapping (text-like only).
      // Fields flagged manualHint (references, managers, previous employers)
      // are excluded too — the LLM must not re-introduce identity leaks the
      // guard removed.
      const gap = fields.filter((f) => !f.profileKey && !f.manualHint && ["text", "email", "tel", "url", "select"].includes(f.kind));
      try {
        const matched = window.__OF.matcher.llmMatchFields(gap, provider, profile);
        const llm = await matched; // await mapping result
        fields = fields.map((f) => (f.profileKey ? f : llm.find((l) => l.index === f.index) || f));
      } catch {}

      // Repeated "Previous Employer N" / "Education N" blocks: give each field
      // its own row from the structured history instead of leaving duplicates
      // to the one-value-per-page guard.
      try {
        window.__OF.historyFill.plan(fields, profile);
      } catch {}

      // Per-host corrections the user explicitly saved ("Remember this for
      // this site") win over profile/history values, but only on matching
      // fields. The filler still respects category switches.
      try {
        const memory = await window.__OF.siteMemory.load(location.hostname);
        window.__OF.siteMemory.applyEntries(fields, memory);
      } catch {}

      if (window === window.top) {
        window.__OF.panel.showFillStart(fields);
        try {
          window.__OF.siteMemory.resetTracking();
        } catch {}
      }

      // AI answers for long questions when asked — only when there is real
      // context to draw from, never invented whole-cloth.
      if (withAI && settings.aiAnswersEnabled !== false) {
        const haveContext =
          (profile.resumeText || "").trim() ||
          (profile.skills || "").trim() ||
          (profile.currentTitle || "").trim() ||
          (profile.currentCompany || "").trim() ||
          (Array.isArray(profile.workHistory) && profile.workHistory.length) ||
          (Array.isArray(profile.educationHistory) && profile.educationHistory.length) ||
          (Array.isArray(profile.customFields) && profile.customFields.some((f) => f && String(profile[f.key] || "").trim())) ||
          Object.keys(profile).some((k) => /^custom_/.test(k) && String(profile[k] || "").trim());
        if (!haveContext && window === window.top) {
          window.__OF.panel.setStatus(
            "⚠️ Nothing to base AI answers on yet — <b>add your resume text / role in Settings</b> first."
          );
        } else {
          if (window === window.top) {
            window.__OF.panel.setStatus("⏳ AI drafting answers from your resume… (this is the slow step, hang tight)");
          }
          await generateAnswers(fields, profile, provider);
        }
      }

      if (window === window.top) {
        window.__OF.panel.setStatus("⏳ Filling " + fields.length + " fields…");
      }
      const values = {};
      const profileFields = window.__OF.config.profileFieldsFor
        ? window.__OF.config.profileFieldsFor(profile)
        : window.__OF.config.PROFILE_FIELDS;
      for (const f of profileFields) if (profile[f.key] != null) values[f.key] = profile[f.key];
      // newest stored resume file → auto-attach to the form's upload input
      try {
        const pick = await new Promise((res) => chrome.runtime.sendMessage({ type: "pickResumeFile" }, (r) => res(r)));
        if (pick && pick.ok && pick.id) values.__resume = { id: pick.id, name: pick.name, type: pick.type };
      } catch {}
      const report = await window.__OF.filler.fillFields(fields, values, {
        humanType: true,
        categories: fillCategories || {},
        answers: normalizeAnswers(answers),
        profile,
      });

      // resume context note: file inputs are marked manual — panel shows hint
      try {
        chrome.runtime.sendMessage(
          { type: "reportFill", report, frame: window === window.top ? "top" : location.href, provider: provider ? provider.label : null },
          () => void chrome.runtime.lastError
        );
      } catch {}

      if (window === window.top) {
        try {
          window.__OF.siteMemory.trackReport(fields, report);
        } catch {}
        window.__OF.panel.showFillReport(report, fields);
      }
      return report;
    } finally {
      busy = false;
    }
  }

  function normalizeAnswers(obj) {
    const out = {};
    for (const [k, v] of Object.entries(obj || {})) out[u.norm(k)] = v;
    return out;
  }

  // ---------- AI answers ----------
  let aiQueue = Promise.resolve();
  // "What did you do at <company>" textareas can be answered verbatim from the
  // structured work history — no AI call needed, and nothing invented.
  const HISTORY_Q = /responsibilit|duties|role description|job description|describe your (?:role|experience|work)|achievements|contributions|what did you (?:do|achieve)|key accomplishments/i;
  async function fillFromHistory(fields, profile) {
    const hist = (Array.isArray(profile.workHistory) ? profile.workHistory : [])
      .filter((e) => e && (e.company || e.title) && String(e.summary || "").trim());
    if (!hist.length) return 0;
    let filled = 0;
    let genericUsed = false;
    for (const f of fields) {
      if (f.kind !== "textarea" || f.profileKey) continue;
      if (f.historyValue != null) continue; // section planner already owns it
      if (String((f.el && f.el.value) || "").trim()) continue;
      const q = [f.label, f.placeholder].filter(Boolean).join(" ");
      if (!HISTORY_Q.test(q)) continue;
      const nq = u.norm(q);
      const named = hist.find((e) => e.company && nq.includes(u.norm(e.company)));
      // A generic "what did you do?" belongs to the newest role; only fill one
      // such box so repeated sections are not all given the same answer.
      const entry = named || (genericUsed ? null : hist[0]);
      if (!entry) continue;
      if (!named) genericUsed = true;
      const head = [entry.title, entry.company].filter(Boolean).join(" at ");
      const text = (head ? head + ": " : "") + String(entry.summary).trim();
      const res = await window.__OF.filler.fillField(f, text, { humanType: false });
      if (res && res.status === "filled" && window === window.top) {
        try {
          window.__OF.siteMemory.trackField(f, "history");
        } catch {}
      }
      filled++;
    }
    return filled;
  }

  function generateAnswers(fields, profile, provider) {
    return fillFromHistory(fields, profile).then(() => {
      const questions = fields
        .filter((f) => (f.kind === "textarea" && !f.profileKey) || (f.profileKey === null && f.kind === "textarea"))
        .filter((f) => f.historyValue == null)
        .filter((f) => (f.el.value || "") === "")
        .slice(0, 6);
      if (!questions.length) return aiQueue;

      const profilePayload = JSON.stringify(
        Object.assign({}, profile, { resumeText: (profile.resumeText || "").slice(0, 6000) })
      );

      questions.forEach((q) => {
        aiQueue = aiQueue.then(async () => {
          const question = q.label || q.placeholder || "Please describe";
          const answer = await window.__OF.llm.chat(
            [
              {
                role: "system",
                content:
                  "You are helping a job candidate answer an application question. " +
                  "Use their profile and resume context. Write in the first person, plain text, " +
                  "no markdown, no bracketed placeholders, 3-6 sentences unless the question asks for more. " +
                  "If information is missing, write a reasonable and honest generic-response; never fabricate employers, schools, or certifications.",
              },
              {
                role: "user",
                content:
                  "Company: " +
                  (provider ? provider.label : "unknown") +
                  "\nJob posting URL: " +
                  location.href +
                  "\nProfile and resume context (JSON): " +
                  profilePayload +
                  "\n\nQuestion: " +
                  question,
              },
            ],
            { temperature: 0.7, maxTokens: 500 }
          );
          if (answer && q.el) {
            const res = await window.__OF.filler.fillField(q, answer.trim(), { humanType: false });
            if (res && res.status === "filled" && window === window.top) {
              try {
                window.__OF.siteMemory.trackField(q, "ai-answer");
              } catch {}
            }
          }
        });
      });
      return aiQueue;
    });
  }

  // ---------- submission tracking ----------
  function trackSubmission() {
    if (window !== window.top) return;
    const record = window.__OF.tracker.buildRecord();
    record.status = "applied";
    window.__OF.tracker
      .saveJob(record)
      .then(() => {
        window.__OF.panel.notifyTracked(record);
      })
      .catch(() => {});
  }

  // ---------- per-site correction memory ----------
  function initSiteMemory() {
    if (window !== window.top) return;
    try {
      window.__OF.siteMemory.init({
        host: location.hostname,
        onCorrection: (list) => {
          if (!list || !list.length) {
            window.__OF.panel.hideMemoryPrompt();
            return;
          }
          // Tell the panel when Remember will also fill a blank profile field
          // (the AI had nothing for it, so the user typed it by hand).
          window.__OF.siteMemory
            .profileGaps(list)
            .then((gaps) => window.__OF.panel.showMemoryPrompt(list, gaps))
            .catch(() => window.__OF.panel.showMemoryPrompt(list, []));
        },
      });
      window.__OF.panel.wireSiteMemory({
        onRemember: async () => {
          const res = await window.__OF.siteMemory.rememberPending();
          const n = (res && res.saved) || 0;
          const added = (res && res.profileAdded) || [];
          const count = await window.__OF.siteMemory.count();
          window.__OF.panel.setSiteMemory(count);
          let msg = n
            ? "Saved " + n + " correction" + (n === 1 ? "" : "s") + " for this site."
            : "No corrections to save.";
          if (added.length) {
            msg +=
              " Added " +
              added.map((g) => g.label).join(", ") +
              " to your profile.";
          }
          window.__OF.panel.showMemoryNotice(msg);
          return n;
        },
        onDismiss: () => {
          try {
            window.__OF.siteMemory.dismissPending();
          } catch {}
        },
        onForget: async () => {
          const n = await window.__OF.siteMemory.forgetHost();
          window.__OF.panel.setSiteMemory(0);
          window.__OF.panel.showMemoryNotice(
            n
              ? "Forgot " + n + " saved mapping" + (n === 1 ? "" : "s") + " for this site."
              : "No saved mappings for this site."
          );
          return n;
        },
      });
      window.__OF.siteMemory
        .count()
        .then((n) => window.__OF.panel.setSiteMemory(n))
        .catch(() => {});
    } catch {}
  }

  // ---------- wiring ----------
  async function init() {
    provider = window.__OF.sites.detect();
    if (window === window.top) initSiteMemory();
    await scan();
    if (window === window.top) {
      // Only surface the panel when it plausibly matters: a known ATS, or a
      // form that looks like an application (email control / apply-ish page).
      const looksLikeApp =
        scanned.length >= 2 &&
        (scanned.some((f) => f.kind === "email") ||
          /apply|application|job|resume|career/i.test(document.title || ""));
      if (provider || looksLikeApp) {
        window.__OF.panel.mount(scanned, provider);
      }
      // observe for success page appearing after submit
      const mo = new MutationObserver(
        u.debounce(() => {
          if (window.__OF.tracker.detectSubmission()) {
            trackSubmission();
          }
        }, 800)
      );
      mo.observe(document.body, { childList: true, subtree: true, characterData: true });

      chrome.runtime.onMessage.addListener((msg) => {
        if (msg && msg.type === "fill") doFill({ withAI: false });
        else if (msg && msg.type === "fillAI") doFill({ withAI: true });
        else if (msg && msg.type === "track") {
          const r = window.__OF.tracker.buildRecord();
          window.__OF.tracker.saveJob(r).then(() => window.__OF.panel.notifyTracked(r));
        }
      });

      // pages with no controls initially? SPA loads forms later
      const mo2 = new MutationObserver(
        u.debounce(async () => {
          if (!scanned.length) {
            await scan();
            if (scanned.length) window.__OF.panel.mount(scanned, provider);
          }
        }, 900)
      );
      mo2.observe(document.body, { childList: true, subtree: true });
    } else {
      chrome.runtime.onMessage.addListener((msg) => {
        if (msg && msg.type === "fill") doFill({ withAI: false });
        else if (msg && msg.type === "fillAI") doFill({ withAI: true });
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.__OF.content = content;
  window.__OF.doFill = doFill; // used by panel
})();
