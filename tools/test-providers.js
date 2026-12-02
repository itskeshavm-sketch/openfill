/* Provider registry tests: defaults, detection, model filtering and the hard
 * Cline↔Mercury boundary. Run: node tools/test-providers.js */
const providers = require("../extension/src/providers.js");

const checks = [];
const check = (name, ok, got) => checks.push([name, ok, got]);

check("default provider is Mercury", providers.DEFAULT_PROVIDER === "mercury", providers.DEFAULT_PROVIDER);

const mercury = providers.defaultConfig("mercury", {});
check("Mercury base URL", mercury.baseUrl === "https://api.inceptionlabs.ai/v1", mercury);
check("Mercury chat model", mercury.model === "mercury-3", mercury);

const cline = providers.defaultConfig("cline", {});
check("Cline base URL", cline.baseUrl === "https://api.cline.bot/api/v1", cline);
check("Cline model", /:free$/.test(cline.model), cline);

const groq = providers.defaultConfig("groq", {});
check("Groq base URL", groq.baseUrl === "https://api.groq.com/openai/v1", groq);
check("Groq default model", groq.model === "openai/gpt-oss-120b", groq);
check("Groq is in the registry", providers.get("groq") && providers.get("groq").id === "groq");

const secrets = {
  provider: "mercury",
  apiKey: "top",
  providers: {
    mercury: { apiKey: "mercury-key" },
    cline: { apiKey: "cline-key" },
    groq: { apiKey: "groq-key" },
  },
};
check("per-provider keys stay separate",
  providers.defaultConfig("mercury", secrets).apiKey === "mercury-key" &&
  providers.defaultConfig("cline", secrets).apiKey === "cline-key" &&
  providers.defaultConfig("groq", secrets).apiKey === "groq-key",
  secrets.providers);

check("detect Mercury", providers.detectProvider("https://api.inceptionlabs.ai/v1") === "mercury");
check("detect Cline", providers.detectProvider("https://api.cline.bot/api/v1") === "cline");
check("detect Groq", providers.detectProvider("https://api.groq.com/openai/v1") === "groq");
check("detect custom", providers.detectProvider("https://example.com/v1") === "custom");

const mercuryLive = providers.liveModelsFor("mercury", ["mercury-3", "mercury-decide"]);
check("mercury-decide excluded from chat", mercuryLive.length === 1 && mercuryLive[0] === "mercury-3", mercuryLive);

const clineLive = providers.liveModelsFor("cline", ["a:free", "paid/model", "b:free"]);
check("Cline keeps only :free ids", clineLive.length === 2 && clineLive.every((m) => /:free$/.test(m)), clineLive);

const mAlt = providers.alternatesFor("mercury", "mercury-3", ["mercury-3", "mercury-decide"]);
check("Mercury has no cross-provider fallback", mAlt.length === 0, mAlt);
check("Mercury custom model falls back to mercury-3",
  providers.alternatesFor("mercury", "custom-model", []).join() === "mercury-3",
  providers.alternatesFor("mercury", "custom-model", []));

const cAlt = providers.alternatesFor("cline", "nvidia/nemotron-3.5-super-vl:free", ["x:free", "paid/model"]);
check("Cline fallbacks are all :free", cAlt.length > 0 && cAlt.every((m) => /:free$/.test(m)), cAlt);
check("Cline fallback excludes the saved model", cAlt.indexOf("nvidia/nemotron-3.5-super-vl:free") === -1, cAlt);
check("Cline fallback cap is 4", cAlt.length <= 4, cAlt);

// Groq's /models mixes chat models with speech, TTS and guard models. Only the
// chat-capable ids may reach the model picker or a fallback ladder.
const groqLive = providers.liveModelsFor("groq", [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "whisper-large-v3",
  "canopylabs/orpheus-v1-english",
  "meta-llama/llama-prompt-guard-2-22m",
]);
check("Groq keeps only chat ids", groqLive.length === 2 && groqLive.every((m) => /gpt-oss/.test(m)), groqLive);

const gAlt = providers.alternatesFor("groq", "openai/gpt-oss-120b", groqLive);
check("Groq fallbacks exclude the saved model", gAlt.indexOf("openai/gpt-oss-120b") === -1, gAlt);
check("Groq fallback cap is 2", gAlt.length > 0 && gAlt.length <= 2, gAlt);
check("Groq fallbacks stay on Groq models",
  gAlt.every((m) => !/:free$/.test(m) && !/mercury/.test(m)),
  gAlt);

let fail = 0;
for (const [name, ok, got] of checks) {
  if (!ok) fail++;
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (ok ? "" : "  (got: " + JSON.stringify(got) + ")"));
}
console.log(fail ? "\n" + fail + " FAILED" : "\nALL PROVIDER CHECKS PASSED");
process.exit(fail ? 1 : 0);
