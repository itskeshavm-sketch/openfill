/* Unit checks for the assistant context/validation helpers.
 * Run: node tools/test-assistant.js
 */
const A = require("../extension/src/assistant.js");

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

eq("glued month-year", A.normalizeMonthYear("Dec2025"), "Dec 2025");
eq("ISO month-year", A.normalizeMonthYear("1817-05"), "May 1817");
eq("month then year", A.normalizeMonthYear("May 1817"), "May 1817");
eq("year then month", A.normalizeMonthYear("1817 May"), "May 1817");
eq("typo month", A.normalizeMonthYear("decmer 1819"), "Dec 1819");
eq("current role", A.normalizeMonthYear("Present"), "Present");
eq("numeric month-year", A.normalizeMonthYear("2021/12"), "Dec 2021");

eq("birthday day-month-year", A.normalizeBirthday("14 May 1817"), "05/14/1817");
eq("birthday month-day-year", A.normalizeBirthday("May 14, 1817"), "05/14/1817");
eq("birthday ISO", A.normalizeBirthday("1817-05-14"), "05/14/1817");
eq("birthday US", A.normalizeBirthday("05/14/1817"), "05/14/1817");

const parsed = A.parseAssistantPayload('```json\n{"reply":"Added it.","profile":{"dob":"14 May 1817","gender":"Male","phoneNumber":"5550212345"},"educationHistory":[{"university":"Example College","from":"1817","to":"decmer 1819"}],"answers":{"Why do you want to join Acme?":"Because supply chains matter."},"questions":["What was your major?"]}\n```');
eq("parsed reply", parsed.reply, "Added it.");
eq("profile alias -> birthday", parsed.profile.birthday, "05/14/1817");
eq("profile phone alias", parsed.profile.phone, "5550212345");
check("EEO never accepted from assistant", parsed.profile.gender === undefined, parsed.profile);
eq("education school alias", parsed.educationHistory[0].school, "Example College");
eq("education start year", parsed.educationHistory[0].startYear, "1817");
eq("education end month normalized to year", parsed.educationHistory[0].endYear, "1819");
eq("answer key normalized", Object.keys(parsed.answers)[0], "why do you want to join acme");
eq("follow-up question kept", parsed.questions[0], "What was your major?");

const customParsed = A.parseAssistantPayload('{"reply":"Noted.","customFields":[{"label":"Notice Period (not in profile)","value":"30 days"},{"label":"LinkedIn Headline","value":"Supply chain leader"},{"label":"Gender","value":"Male"},{"label":"I agree to the terms","value":"yes"}]}');
eq("custom field key derived from label", customParsed.customFields[0].key, "custom_notice_period");
eq("custom field label cleaned", customParsed.customFields[0].label, "Notice Period");
eq("custom field value kept", customParsed.customFields[0].value, "30 days");
check("custom field category", customParsed.customFields[0].cat === "custom", customParsed.customFields[0]);
check("custom fields reject EEO", !customParsed.customFields.some((f) => /gender/i.test(f.label)), customParsed.customFields);
check("custom fields reject consent", !customParsed.customFields.some((f) => /terms/i.test(f.label)), customParsed.customFields);
eq("custom field count", customParsed.customFields.length, 2);

const customExisting = A.parseAssistantPayload('{"customFields":[{"label":"Notice Period","value":"60 days"}]}', {
  profile: { customFields: [{ key: "custom_notice_period", label: "Notice Period", cat: "custom", type: "text" }] },
});
eq("existing custom key reused", customExisting.customFields[0].key, "custom_notice_period");
const customArbitrary = A.parseAssistantPayload('{"profile":{"custom_evil":"x","email":"a@b.c"}}');
check("custom profile keys are not accepted from assistant", customArbitrary.profile.custom_evil === undefined, customArbitrary.profile);
eq("built-in profile still accepted", customArbitrary.profile.email, "a@b.c");
const customBuiltin = A.parseAssistantPayload('{"customFields":[{"label":"Email","value":"a@b.c"}]}');
check("built-in labels are not duplicated as custom fields", customBuiltin.customFields.length === 0, customBuiltin.customFields);

const authInferred = A.parseAssistantPayload('{"profile":{"workCountries":"India, United States","sponsorship":"No"}}', { userText: "I live in India" });
check("work authorization is not inferred from location", Object.keys(authInferred.profile).length === 0, authInferred.profile);
const authStated = A.parseAssistantPayload('{"profile":{"workCountries":"India, United States","sponsorship":"No"}}', { userText: "I am authorized to work in India and the United States, and I do not need sponsorship" });
eq("work authorization accepted when stated", authStated.profile.workCountries, "India, United States");
eq("sponsorship accepted when stated", authStated.profile.sponsorship, "No");
check("work authorization phrase detector", A.workAuthStated("I have an H-1B visa") && !A.workAuthStated("I live in India"), null);

const plain = A.parseAssistantPayload("I saved that for you.");
eq("plain text fallback", plain.reply, "I saved that for you.");
check("plain text has no profile updates", Object.keys(plain.profile).length === 0, plain.profile);

const synthesized = A.parseAssistantPayload('{"profile":{"city":"Sample Nagar"}}');
check("missing reply is synthesized", /updated your profile/i.test(synthesized.reply), synthesized.reply);

const empty = A.missingProfileItems({});
check("empty profile asks for date of birth", empty.some((g) => g.key === "birthday"), empty.map((g) => g.key));
check("empty profile asks for phone", empty.some((g) => g.key === "phone"), empty.map((g) => g.key));
check("never asks for EEO", !empty.some((g) => ["gender", "ethnicity", "veteran", "disability"].includes(g.key)), empty.map((g) => g.key));
const filled = A.missingProfileItems({ birthday: "05/14/1817", phone: "1", email: "a@b.c", address1: "x", city: "y", country: "z", zip: "1", workCountries: "India", school: "S", degree: "M.S.", currentCompany: "C", currentTitle: "T", workHistory: [{}], educationHistory: [{}], skills: "x", linkedin: "u", yearsExperience: "1" });
check("complete profile has no gaps", filled.length === 0, filled.map((g) => g.key));
eq("gap limit", A.missingProfileItems({}, { limit: 3 }).length, 3);

const health = A.profileHealth({ firstName: "A", lastName: "B", email: "a@b.c" });
check("health percent computed", health.percent > 0 && health.percent < 100, health);
check("health lists gaps", health.gaps.length > 0, health.gaps.length);

const greet = A.greeting({ firstName: "A" });
check("greeting asks for date of birth", /date of birth/i.test(greet), greet);
check("greeting mentions resume context", /resume text/i.test(greet), greet);

const snapshot = A.contextSnapshot({
  profile: { firstName: "A", birthday: "05/14/1817", workHistory: [{ company: "Acme" }], customFields: [{ key: "custom_notice_period", label: "Notice Period" }], custom_notice_period: "30 days" },
  answers: { "over 18": "Yes" },
  resumeText: "RESUME-MARKER Example College 1817",
  resumeFiles: [{ name: "resume.pdf", type: "application/pdf" }],
});
check("context includes resume marker", /RESUME-MARKER/.test(snapshot), snapshot.slice(0, 200));
check("context includes uploaded file name", /resume\.pdf/.test(snapshot), snapshot.slice(0, 200));
check("context includes history", /Acme/.test(snapshot), snapshot.slice(0, 200));
check("context includes custom fields", /Notice Period/.test(snapshot) && /30 days/.test(snapshot), snapshot.slice(0, 400));
const longResume = "early line\n" + "filler\n".repeat(4000) + "LATE-RESUME-MARKER";
const longSnapshot = A.contextSnapshot({ resumeText: longResume });
check("context keeps the full resume text", /LATE-RESUME-MARKER/.test(longSnapshot) && longSnapshot.includes(longResume), longSnapshot.length);

const messages = A.buildMessages({
  profile: { firstName: "A" },
  resumeText: "RESUME-MARKER",
  chat: [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }],
  userText: "I started college in May 1817",
});
eq("message roles", messages.map((m) => m.role).join(","), "system,user,assistant,user");
check("system prompt carries resume", /RESUME-MARKER/.test(messages[0].content), messages[0].content.slice(0, 120));
check("system prompt forbids EEO", /Never set or infer EEO/i.test(messages[0].content), messages[0].content.slice(0, 200));
check("system prompt explains custom fields", /customFields/.test(messages[0].content) && /Notice Period/.test(messages[0].content), messages[0].content.slice(0, 400));

const summary = A.summarizePayload({ profile: { birthday: "x", phone: "y" }, customFields: [{ label: "Notice Period" }], educationHistory: [{}], answers: { a: "b" } });
check("summary names profile updates", summary.includes("Date of birth") && summary.includes("Phone number"), summary);
check("summary names history and answers", summary.includes("Education history") && summary.includes("Saved answer"), summary);
check("summary names custom fields", summary.includes("Notice Period"), summary);

console.log("\n" + (fails ? fails + " FAILED of " + checks : "ALL ASSISTANT CHECKS PASSED (" + checks + ")"));
process.exitCode = fails ? 1 : 0;
