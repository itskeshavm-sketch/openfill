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

console.log("\n" + (fails ? fails + " FAILED of " + checks : "ALL SITE-MEMORY CHECKS PASSED (" + checks + ")"));
process.exit(fails ? 1 : 0);
