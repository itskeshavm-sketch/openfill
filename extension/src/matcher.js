/* OpenFill — maps form descriptors to profile keys.
 * Deterministic first (aliases + attr patterns), optional LLM pass for the rest. */
(function () {
  "use strict";
  if (window.__OF && window.__OF.matcher) return;
  const u = window.__OF.util;
  const CFG = () => window.__OF.config;

  const matcher = { matchFields, llmMatchFields };

  // Labels that are safe only as exact matches. A bare "Name" is the
  // candidate's full name on most application forms, but substring matching it
  // would also hit "Username" and "Company Name". "Location" alone usually
  // means the candidate's current city, while "Work Location" does not.
  const EXACT_LABELS = { name: "fullName", location: "city" };

  // exact / containment matching against normalized label text. Learned
  // profile fields (profile.customFields) add their own label aliases, so a
  // value remembered on one site is reusable on another with the same label.
  function matchFields(descriptors, profile) {
    const cfg = CFG();
    const customAliases = cfg.customAliasesFor ? cfg.customAliasesFor(profile) : {};
    const aliases = Object.entries(Object.assign({}, cfg.LABEL_ALIASES, customAliases))
      .sort((a, b) => b[0].length - a[0].length);
    const results = [];
    // radio groups share label; track by name
    const seenRadios = new Set();
    for (const d of descriptors) {
      const label = u.norm(d.label);
      let key = null, conf = 0.0;

      // Fields about OTHER people (references, managers) or contextual data
      // (previous employers) must never be answered with the candidate's
      // own identity values. Skip before alias matching — the main pass's
      // generic aliases ("name", "company") would otherwise match.
      if (/reporting manager|manager name|supervisor|reference|\breferr(?:ed|al|als|ing)?\b|emergency contact|hiring manager|recruiter|previous employer|prior employer|employment history/.test(label)) {
        results.push({ ...d, profileKey: null, confidence: 0, manualHint: "person-specific" });
        continue;
      }

      // Profile *text* (headline, bio, about) is not a URL. Without this guard
      // "LinkedIn headline" matches the shorter `linkedin` alias and receives
      // the profile URL. These are free-text fields with no built-in field -
      // unless the user has already learned a custom field with this label.
      const customTextHit = Object.keys(customAliases).some(
        (a) => label === a || label.includes(a)
      );
      if (
        !customTextHit &&
        /\b(headline|bio|biography|about|summary|tagline|blurb|description|status|intro|introduction)\b/.test(label) &&
        /\b(linkedin|github|portfolio|website|social|profile|twitter)\b/.test(label)
      ) {
        results.push({ ...d, profileKey: null, confidence: 0, manualHint: "profile-text" });
        continue;
      }

      if (label) {
        // longest alias that matches exact or as substring with boundaries
        for (const [alias, k] of aliases) {
          if (label === alias) { key = k; conf = 1.0; break; }
        }
        if (!key && EXACT_LABELS[label]) { key = EXACT_LABELS[label]; conf = 1.0; }
        if (!key) {
          for (const [alias, k] of aliases) {
            if (label.includes(alias)) { key = k; conf = 0.8; break; } // aliases sorted by len desc
          }
        }
      }
      // attribute-based second chance
      if (!key) {
        const hay = u.norm([d.name, d.id, d.placeholder].join(" "));
        if (hay) {
          for (const [alias, k] of aliases) {
            if (hay.includes(alias.replace(/ /g, "_")) || hay.includes(alias.replace(/ /g, ""))) {
              key = k;
              conf = 0.6;
              break;
            }
          }
        }
      }
      // typed element hints
      if (!key) {
        if (d.kind === "email") { key = "email"; conf = 0.9; }
        else if (d.kind === "tel") { key = "phone"; conf = 0.9; }
        else if (d.kind === "url") { key = /linkedin/i.test(d.label) ? "linkedin" : "website"; conf = 0.5; }
        // NOTE: no generic "any date -> birthday" guess. Forms have plenty of
        // non-DOB dates (start date, availability, graduation). Those stay
        // unmatched (manual) instead of silently receiving the birth date.
      }
      // relevancy gates
      if (!key && !label) conf = 0;
      results.push({ ...d, profileKey: key, confidence: conf });
    }
    return results;
  }

  // Ask the LLM (via background → user's OpenAI-compatible endpoint) to map
  // only LOW-confidence/unmatched text-like fields.
  async function llmMatchFields(unmatched, provider, profile) {
    if (!unmatched.length) return [];
    const cfg = CFG();
    const fields = cfg.profileFieldsFor ? cfg.profileFieldsFor(profile) : cfg.PROFILE_FIELDS;
    const profileKeys = fields.filter((f) => !f.internal).map((f) => f.key);
    const payload = unmatched.map((d, i) => ({
      i,
      kind: d.kind,
      label: d.label,
      name: d.name,
      placeholder: d.placeholder,
      options: (d.options || []).slice(0, 12).map((o) => o.text || o.value),
    }));
    const sys = [
      "You map job-application form fields to a candidate profile schema.",
      "Return ONLY JSON: {\"mappings\":[{\"i\":<index>,\"key\":<one of the keys or null>}]}.",
      "Keys allowed: " + profileKeys.join(",") + ".",
      "Use null for unrelated fields (no description fields, no recaptcha, pagination, filters).",
      "Do not invent keys.",
    ].join(" ");
    const usr = [
      "Site provider: " + (provider ? provider.label : "unknown") + ".",
      "Fields: " + JSON.stringify(payload),
    ].join("\n");
    const content = await window.__OF.llm.chat([
      { role: "system", content: sys },
      { role: "user", content: usr },
    ], { temperature: 0.0, maxTokens: 700 });
    let mappings = [];
    try {
      const j = parseJsonLoose(content);
      mappings = (j && j.mappings) || [];
    } catch {
      mappings = [];
    }
    const layout = new Map();
    for (const m of mappings) {
      if (m && typeof m.i === "number" && m.key) layout.set(unmatched[m.i], m.key);
    }
    // merge into descriptors
    return unmatched.map((d) => ({
      ...d,
      profileKey: layout.get(d) || null,
      confidence: layout.get(d) ? 0.55 : 0,
      aiMapped: layout.get(d) ? true : false,
    }));
  }

  function parseJsonLoose(s) {
    if (!s) return null;
    try {
      return JSON.parse(s);
    } catch {}
    const m = s.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        return JSON.parse(m[0]);
      } catch {}
    }
    return null;
  }

  matcher.parseJsonLoose = parseJsonLoose;

  const w = window.__OF || (window.__OF = {});
  w.matcher = matcher;
})();
