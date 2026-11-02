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

const secrets = {
  provider: "mercury",
  apiKey: "top",
  providers: {
    mercury: { apiKey: "mercury-key" },
    cline: { apiKey: "cline-key" },
  },
};
check("per-provider keys stay separate",
  providers.defaultConfig("mercury", secrets).apiKey === "mercury-key" &&
  providers.defaultConfig("cline", secrets).apiKey === "cline-key",
  secrets.providers);

check("detect Mercury", providers.detectProvider("https://api.inceptionlabs.ai/v1") === "mercury");
check("detect Cline", providers.detectProvider("https://api.cline.bot/api/v1") === "cline");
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

let fail = 0;
for (const [name, ok, got] of checks) {
  if (!ok) fail++;
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (ok ? "" : "  (got: " + JSON.stringify(got) + ")"));
}
console.log(fail ? "\n" + fail + " FAILED" : "\nALL PROVIDER CHECKS PASSED");
process.exit(fail ? 1 : 0);
