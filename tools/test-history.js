/* Grounding tests for AI-extracted work/education history.
 * The AI may only fill values that literally appear in the resume; everything
 * else must be blanked or dropped. Run: node tools/test-history.js */
const H = require("../extension/src/history.js");

const master = [
  "SAMPLE TESTER",
  "Director, Supply Chain Management / CSCO | Dec 2025 - Present",
  "Own strategic sourcing across 400+ vendors, driving an 8% reduction in spend.",
  "McCain Foods",
  "Director, SCM Projects (APAC & South Africa) | Feb 2023 - Dec 2025",
  "Delivered India's first ASRS-automated warehouse.",
  "MS, Industrial Engineering / Operations - Sample Institute Mumbai, 2003",
  "B.E., Mechanical Engineering - Sample University",
].join("\n");

const ctx = H.contextFor(master);
const checks = [];
const check = (name, ok, got) => checks.push([name, ok, got]);

const goodWork = H.cleanWorkItem(ctx, {
  company: "McCain Foods",
  title: "Director, SCM Projects (APAC & South Africa)",
  start: "Feb 2023",
  end: "Dec 2025",
  summary: "Delivered India's first ASRS-automated warehouse.",
});
check("grounded role is kept", !!goodWork && goodWork.company === "McCain Foods" && goodWork.end === "Dec 2025", goodWork);
check("grounded summary is kept", !!goodWork && /ASRS/.test(goodWork.summary || ""), goodWork);

const invented = H.cleanWorkItem(ctx, { company: "Globex Corporation", title: "CEO", start: "1999", end: "2024" });
check("invented employer is dropped", invented === null, invented);

const badDate = H.cleanWorkItem(ctx, { company: "McCain Foods", title: "Director", start: "2001", end: "Present" });
check("ungrounded start date is blanked", !!badDate && badDate.start === "" && badDate.end === "Present", badDate);

const fakeSummary = H.cleanWorkItem(ctx, {
  company: "McCain Foods",
  title: "Director",
  summary: "Raised $500M from venture capitalists and opened offices in Tokyo and Berlin.",
});
check("fabricated summary is blanked", !!fakeSummary && fakeSummary.summary === "", fakeSummary);

const edu = H.cleanEduItem(ctx, {
  school: "Sample Institute Mumbai",
  degree: "MS",
  major: "Industrial Engineering / Operations",
  endYear: "2003",
  gpa: "9.1",
});
check("grounded degree kept (MS ~ M.S.)", !!edu && edu.degree === "MS" && edu.endYear === "2003", edu);
check("ungrounded GPA blanked", !!edu && edu.gpa === "", edu);

const badSchool = H.cleanEduItem(ctx, { school: "Stanford University", degree: "PhD", endYear: "2010" });
check("invented school is dropped", badSchool === null, badSchool);

const many = H.sanitize("work", ctx, new Array(20).fill({
  company: "McCain Foods", title: "Director", start: "", end: "", summary: "",
}), 10);
check("sanitize caps rows at 10", many.length === 10, many.length);

const keyA = H.historyKey("work", { company: "McCain Foods", title: "Director", start: "Feb 2023", end: "Dec 2025" });
const keyB = H.historyKey("work", { company: "McCain Foods", title: "Director", start: "Feb 2023", end: "Dec 2025" });
const keyC = H.historyKey("work", { company: "McCain Foods", title: "Director", start: "2020", end: "2021" });
check("history key matches identical rows", keyA === keyB, { keyA, keyB });
check("history key separates different dates", keyA !== keyC, { keyA, keyC });
check("loose key ignores dates", H.historyLooseKey("work", { company: "McCain", title: "Director", start: "2020" }) === H.historyLooseKey("work", { company: "McCain", title: "Director", start: "2023" }), null);

let fail = 0;
for (const [name, ok, got] of checks) {
  if (!ok) fail++;
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (ok ? "" : "  (got: " + JSON.stringify(got) + ")"));
}
console.log(fail ? "\n" + fail + " FAILED" : "\nALL HISTORY-GROUNDING CHECKS PASSED");
process.exit(fail ? 1 : 0);
