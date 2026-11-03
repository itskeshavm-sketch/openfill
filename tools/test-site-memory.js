/* Unit checks for the per-site correction-memory helpers.
 * Run: node tools/test-site-memory.js
 */
const S = require("../extension/src/siteMemory.js");

let checks = 0;
let fails = 0;
function check(name, ok, extra) {
  checks++;
  if (!ok) fails++;
  console.log((ok ? "PASS  " : "FAIL  ") + name + (ok ? "" : "  " + JSON.stringify(extra == null ? "" : extra)));
}
function eq(name, got, want) {
  check(name, String(got) === String(want), { got, want });
}

function el(over) {
  return Object.assign({
    nodeType: 1,
    tagName: "INPUT",
    id: "",
    name: "",
    value: "",
    checked: false,
    options: [],
    selectedIndex: 0,
    parentElement: null,
    children: [],
    ariaLabel: "",
    getAttribute(n) {
      if (n === "id") return this.id || null;
      if (n === "name") return this.name || null;
      if (n === "aria-label") return this.ariaLabel || null;
      return null;
    },
    matches() {
      return false;
    },
    closest() {
      return null;
    },
  }, over || {});
}

/* ---------- host + field identity ---------- */
eq("hostname is lower-cased and www-stripped", S.hostKey("WWW.Example.COM"), "example.com");
eq("localhost hostname survives", S.hostKey("127.0.0.1"), "127.0.0.1");
eq("trailing dot removed", S.hostKey("example.com."), "example.com");

const first = {
  name: "first_name", id: "first_name", label: "First Name", placeholder: "",
  el: el({ id: "first_name", name: "first_name" }),
};
const k1 = S.keyInfo(first, 1);
eq("name is the primary key", k1.key, "name:first_name");
eq("label key is stored with occurrence", k1.labelKey, "label:first name#1");

const k2 = S.keyInfo({ id: "city_field", label: "City", el: el({ id: "city_field" }) }, 1);
eq("id is the fallback key", k2.key, "id:city_field");

const k3 = S.keyInfo({ label: "City", el: el() }, 2);
eq("label occurrence disambiguates repeated labels", k3.key, "label:city#2");

eq("id selector", S.selectorFor(el({ id: "first_name" })), "#first_name");
eq("name selector", S.selectorFor(el({ name: "first_name" })), 'input[name="first_name"]');

/* ---------- snapshots ---------- */
const textField = { kind: "text", el: el({ value: "Sample" }) };
eq("text snapshot", S.snapshotOf(textField).value, "Sample");
check("identical snapshots match", S.sameSnapshot({ value: "Sample", optionValue: "" }, { value: "Sample", optionValue: "" }));
check("case-only correction is detected", !S.sameSnapshot({ value: "Sample", optionValue: "" }, { value: "sample-tester", optionValue: "" }));
check("whitespace-only edit is ignored", S.sameSnapshot({ value: "Sample", optionValue: "" }, { value: " Sample ", optionValue: "" }));

const selectField = {
  kind: "select",
  el: el({
    options: [
      { value: "IN", textContent: "India" },
      { value: "SG", textContent: "Singapore" },
    ],
    selectedIndex: 1,
  }),
};
eq("select snapshot uses visible text", S.snapshotOf(selectField).value, "Singapore");
eq("select snapshot keeps the option value", S.snapshotOf(selectField).optionValue, "SG");
check(
  "same select text with a different option value is a correction",
  !S.sameSnapshot({ value: "Singapore", optionValue: "SG" }, { value: "Singapore", optionValue: "SG2" })
);

const checkField = { kind: "checkbox", el: el({ checked: true }) };
eq("checkbox snapshot", S.snapshotOf(checkField).value, "yes");
eq("checkbox option value", S.snapshotOf(checkField).optionValue, "1");

/* ---------- entries + application ---------- */
const entry = S.entryFor(first, { value: "Sample-Corrected", optionValue: "" }, 1, 123);
eq("entry key", entry.key, "name:first_name");
eq("entry value", entry.value, "Sample-Corrected");
eq("entry label", entry.label, "First Name");
eq("entry selector", entry.selector, "#first_name");
eq("entry timestamp", entry.updatedAt, 123);
check("entry stores a category slot", entry.cat === null, entry.cat);

const data = { host: "example.com", fields: { [entry.key]: entry } };
const blank = {
  index: 0, name: "first_name", label: "First Name", kind: "text",
  el: el({ id: "first_name", name: "first_name", value: "" }),
};
eq("blank field receives memory", S.applyEntries([blank], data), 1);
eq("memory value applied", blank.memoryValue, "Sample-Corrected");
eq("memory source applied", blank.memorySource, "site-memory");

const prefilled = {
  index: 0, name: "first_name", label: "First Name", kind: "text",
  el: el({ id: "first_name", name: "first_name", value: "User typed this" }),
};
eq("prefilled field is not overwritten", S.applyEntries([prefilled], data), 0);
check("prefilled field has no memory value", prefilled.memoryValue === undefined, prefilled.memoryValue);

const selectEntry = S.entryFor(
  { name: "country_field", label: "Country / Region", kind: "select", el: el({ id: "country_field", name: "country_field" }) },
  { value: "Singapore", optionValue: "SG" },
  1,
  456
);
const selectBlank = {
  index: 1, name: "country_field", label: "Country / Region", kind: "select",
  el: el({
    id: "country_field", name: "country_field",
    options: [
      { value: "", textContent: "Select…" },
      { value: "IN", textContent: "India" },
      { value: "SG", textContent: "Singapore" },
    ],
    selectedIndex: 0,
  }),
};
eq("select blank receives memory", S.applyEntries([selectBlank], { fields: { [selectEntry.key]: selectEntry } }), 1);
eq("select option value applied", selectBlank.memoryOptionValue, "SG");

const labelOnly = { name: "first_name_renamed", label: "First Name", kind: "text", el: el({ name: "first_name_renamed", value: "" }) };
check("renamed name still matches by label", S.findEntry(data, labelOnly, 1) === entry, S.findEntry(data, labelOnly, 1));

const selectorOnly = {
  name: "different", label: "Different label", kind: "text",
  el: el({ name: "different", value: "", matches: (sel) => sel === "#first_name" }),
};
const selectorEntry = Object.assign({}, entry, { key: "name:old_name", labelKey: null, selector: "#first_name" });
check(
  "renamed field still matches by selector",
  S.findEntry({ fields: { "name:old_name": selectorEntry } }, selectorOnly, 0) === selectorEntry,
  S.findEntry({ fields: { "name:old_name": selectorEntry } }, selectorOnly, 0)
);

/* ---------- storage merge / forget ---------- */
let store = S.normalizeStore(null);
eq("new store version", store.version, S.VERSION);
eq("new store is empty", Object.keys(store.hosts).length, 0);

store = S.upsertEntry(store, "www.Example.com", entry);
eq("entry saved under normalized host", S.countEntries(store, "example.com"), 1);

const updated = Object.assign({}, entry, { value: "Second value", updatedAt: 999 });
store = S.upsertEntry(store, "example.com", updated);
eq("same key updates instead of duplicating", S.countEntries(store, "example.com"), 1);
eq("updated value wins", store.hosts["example.com"].fields[entry.key].value, "Second value");

const other = S.entryFor(
  { name: "email", label: "Email", kind: "email", el: el({ id: "email", name: "email" }) },
  { value: "site@example.com", optionValue: "" },
  1,
  1000
);
store = S.upsertEntry(store, "other.com", other);
eq("hosts are isolated", S.countEntries(store, "example.com"), 1);
eq("second host has its own entry", S.countEntries(store, "other.com"), 1);

eq("forget removes only this host", S.forgetHostIn(store, "www.example.com"), 1);
eq("forgotten host is empty", S.countEntries(store, "example.com"), 0);
eq("other host survives forget", S.countEntries(store, "other.com"), 1);

/* ---------- pruning ---------- */
store = S.normalizeStore(null);
for (let i = 0; i < 300; i++) {
  store = S.upsertEntry(store, "many.example", {
    key: "name:f" + i,
    label: "Field " + i,
    selector: "#f" + i,
    value: "v" + i,
    updatedAt: i,
  });
}
eq("field cap enforced", S.countEntries(store, "many.example"), 250);

/* ---------- corrections that fill blank profile fields ---------- */
global.__OF = {
  config: {
    PROFILE_FIELDS: [
      { key: "firstName", label: "First Name", cat: "personal", type: "text" },
      { key: "zip", label: "Postal Code", cat: "location", type: "text" },
      { key: "gpa", label: "GPA", cat: "education", type: "text" },
      { key: "expectedCtc", label: "Expected CTC", cat: "experience", type: "text" },
      { key: "currentCtc", label: "Current CTC", cat: "experience", type: "text" },
      { key: "birthday", label: "Birthday", cat: "personal", type: "date" },
      { key: "gender", label: "Gender", cat: "eeo", type: "text" },
      { key: "workAuth", label: "Work Authorization", cat: "workauth", type: "bool" },
      { key: "resumeText", label: "Resume Text", cat: "experience", type: "textarea", internal: true },
    ],
  },
};

const gaps = S.planProfileUpdates({}, [
  { key: "name:pincode", label: "Postal Code", profileKey: "zip", value: "138382", cat: "location" },
  { key: "name:cgpa", label: "GPA", profileKey: "gpa", value: "6.7", cat: "education" },
]);
eq("blank profile gaps are added", gaps.length, 2);
eq("postal code gap value", gaps.find((g) => g.key === "zip").value, "138382");
eq("gap uses the profile label", gaps.find((g) => g.key === "zip").label, "Postal Code");

const ctc = S.planProfileUpdates({}, [
  { key: "name:target_comp", profileKey: "expectedCtc", value: "4949" },
  { key: "name:present_comp", profileKey: "currentCtc", value: "4100" },
]);
eq("expected CTC gap is added", ctc.find((g) => g.key === "expectedCtc").value, "4949");
eq("current CTC gap is added", ctc.find((g) => g.key === "currentCtc").value, "4100");

const kept = S.planProfileUpdates({ zip: "122002" }, [
  { key: "name:pincode", profileKey: "zip", value: "138382" },
]);
eq("existing profile value is never overwritten", kept.length, 0);

const selfId = S.planProfileUpdates({}, [
  { key: "name:gender", profileKey: "gender", value: "Female" },
  { key: "name:auth", profileKey: "workAuth", value: "Yes" },
]);
eq("EEO and work authorization stay site-only", selfId.length, 0);

const bday = S.planProfileUpdates({}, [{ key: "name:dob", profileKey: "birthday", value: "1980-06-15" }]);
eq("birthday gap is stored as MM/DD/YYYY", bday[0].value, "06/15/1980");

const conflict = S.planProfileUpdates({}, [
  { key: "a", profileKey: "gpa", value: "6.7" },
  { key: "b", profileKey: "gpa", value: "7.1" },
]);
eq("conflicting corrections do not touch the profile", conflict.length, 0);

const internal = S.planProfileUpdates({}, [{ key: "r", profileKey: "resumeText", value: "x" }]);
eq("internal profile fields are not written", internal.length, 0);

const unknown = S.planProfileUpdates({}, [{ key: "u", profileKey: "notAField", value: "x" }]);
eq("unknown profile keys are ignored", unknown.length, 0);

/* ---------- learned custom profile fields ---------- */
const novel = { kind: "text", label: "Notice Period (not in profile)", el: el({ id: "notice_period" }) };
check("novel text field is custom-eligible", S.customEligible(novel), novel);
check("custom label is cleaned", S.cleanCustomLabel(novel.label) === "Notice Period", S.cleanCustomLabel(novel.label));
check("custom key is namespaced", S.customKeyFor(novel.label, {}) === "custom_notice_period", S.customKeyFor(novel.label, {}));
check("EEO is not custom-eligible", !S.customEligible({ kind: "text", label: "Gender", el: el() }), null);
check("work authorization is not custom-eligible", !S.customEligible({ kind: "text", label: "Are you authorized to work in the US?", el: el() }), null);
check("consent is not custom-eligible", !S.customEligible({ kind: "text", label: "I agree to the terms", el: el() }), null);
check("person-specific fields are not custom-eligible", !S.customEligible({ kind: "text", label: "Reference name", manualHint: "person-specific", el: el() }), null);
check("checkboxes are not custom-eligible", !S.customEligible({ kind: "checkbox", label: "Newsletter", el: el() }), null);
check("file inputs are not custom-eligible", !S.customEligible({ kind: "file", label: "Resume upload", el: el() }), null);

const learned = S.planProfileUpdates({}, [
  { key: "name:notice", label: "Notice Period (not in profile)", value: "30 days", customEligible: true, kind: "select" },
  { key: "name:headline", label: "LinkedIn Headline", value: "Supply chain leader", customEligible: true, kind: "text" },
]);
eq("custom gap is created", learned.length, 2);
eq("custom gap key", learned[0].key, "custom_notice_period");
eq("custom gap label", learned[0].label, "Notice Period");
eq("custom gap value", learned[0].value, "30 days");
check("custom gap is marked custom", learned[0].custom === true && learned[0].cat === "custom", learned[0]);
eq("second custom gap key", learned[1].key, "custom_linkedin_headline");

const learnedExisting = S.planProfileUpdates(
  { customFields: [{ key: "custom_notice_period", label: "Notice Period", cat: "custom", type: "text" }] },
  [{ key: "name:notice", label: "Notice Period", value: "60 days", customEligible: true }]
);
eq("existing custom field key is reused", learnedExisting[0].key, "custom_notice_period");

const learnedFilled = S.planProfileUpdates(
  { customFields: [{ key: "custom_notice_period", label: "Notice Period" }], custom_notice_period: "Immediate" },
  [{ key: "name:notice", label: "Notice Period", value: "30 days", customEligible: true }]
);
eq("existing custom value is never overwritten", learnedFilled.length, 0);

const learnedBlocked = S.planProfileUpdates({}, [
  { key: "name:gender", label: "Gender", value: "Female", customEligible: true },
  { key: "name:terms", label: "I agree to the terms", value: "yes", customEligible: true },
  { key: "name:visa", label: "Do you need visa sponsorship?", value: "No", customEligible: true },
]);
eq("custom learning rejects EEO, consent and work authorization", learnedBlocked.length, 0);

console.log("\n" + (fails ? fails + " FAILED of " + checks : "ALL SITE-MEMORY CHECKS PASSED (" + checks + ")"));
process.exit(fails ? 1 : 0);
