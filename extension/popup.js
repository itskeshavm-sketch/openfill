"use strict";

document.getElementById("demo").href = chrome.runtime.getURL("demo.html");
document.getElementById("dashboard").href = chrome.runtime.getURL("dashboard.html");
document.getElementById("settings").href = chrome.runtime.getURL("options.html");
document.getElementById("assistant").href = chrome.runtime.getURL("options.html#assistant");

(async () => {
  // effective settings from the SW (storage merged with built-in secrets.js)
  const eff = await chrome.runtime.sendMessage({ type: "getSettings" }).catch(() => null);
  const s = eff && eff.apiKey ? eff : {};
  const hasKey = !!s.apiKey;
  document.getElementById("dot").classList.toggle("ok", hasKey);
  if (!hasKey) {
    document.getElementById("notice").textContent = "No API key yet — open Settings → AI & models, or add one in extension/src/secrets.js for a built-in build.";
  } else {
    document.getElementById("notice").textContent = "Model: " + (s.model || "default") + " · only AI requests leave this browser.";
  }
  // first-run banner until the user has entered basic info
  const { profile } = await chrome.storage.local.get("profile");
  const p = profile || {};
  if (!p.firstName && !p.email && !p.phone) {
    document.getElementById("firstRun").style.display = "block";
  }
})();
document.getElementById("goProfile").onclick = () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("options.html#profile") });
};
document.getElementById("goDemo").onclick = () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("demo.html?welcome=1") });
};

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

(async () => {
  const tab = await activeTab();
  const siteQ = document.getElementById("site");
  if (tab && /^(http|https):/.test(tab.url || "")) {
    const id = new URL(tab.url).hostname;
    const known =
      /myworkdayjobs|greenhouse|lever|ashbyhq|smartrecruiters|icims|taleo|avature|bamboohr|jobvite|successfactors|sapsf|eightfold|paylocity|adp|brassring/i.test(id);
    siteQ.textContent = (known ? "Recognized ATS host: " + id : "Site: " + id) + (known ? " ✓" : " (generic form mode)");
  } else {
    siteQ.textContent = "Open a job application page to autofill.";
  }
  // injection on popup open so content script exists even if the tab predated install
  if (tab && /^https?:/.test(tab.url || "") && tab.id) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: ["src/util.js", "src/config.js", "src/sites.js", "src/llm.js", "src/parser.js", "src/matcher.js", "src/filler.js", "src/historyFill.js", "src/siteMemory.js", "src/tracker.js", "src/panel.js", "src/content.js"],
      });
    } catch {}
  }

  const send = (type) => {
    if (!tab || !tab.id) return;
    try {
      chrome.tabs.sendMessage(tab.id, { type }, () => void chrome.runtime.lastError);
    } catch {}
    window.close();
  };
  document.getElementById("fill").onclick = () => send("fill");
  document.getElementById("fillai").onclick = () => send("fillAI");
  document.getElementById("track").onclick = () => send("track");
})();
