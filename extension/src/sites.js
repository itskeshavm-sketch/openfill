/* OpenFill — site detection recipes.
 * Public URL namespaces of common ATS providers (our own list and format).
 * These are the *domains* of the systems, not vendor internals. */
(function () {
  "use strict";
  if (window.__OF && window.__OF.sites) return;

  const SITES = [
    { id: "workday", match: "*://*.myworkdayjobs.com/*", label: "Workday" },
    { id: "workday", match: "*://*.wd*.myworkday.com/*", label: "Workday" },
    { id: "greenhouse", match: "*://boards.greenhouse.io/*", label: "Greenhouse" },
    { id: "greenhouse", match: "*://*.greenhouse.io/*", label: "Greenhouse" },
    { id: "lever", match: "*://jobs.lever.co/*", label: "Lever" },
    { id: "lever", match: "*://*.lever.co/*", label: "Lever" },
    { id: "ashby", match: "*://jobs.ashbyhq.com/*", label: "Ashby" },
    { id: "smartrecruiters", match: "*://jobs.smartrecruiters.com/*", label: "SmartRecruiters" },
    { id: "smartrecruiters", match: "*://careers.smartrecruiters.com/*", label: "SmartRecruiters" },
    { id: "icims", match: "*://*.icims.com/*", label: "iCIMS" },
    { id: "icims", match: "*://*.icims.com/jobs/*", label: "iCIMS" },
    { id: "taleo", match: "*://*.taleo.net/*", label: "Taleo" },
    { id: "taleo", match: "*://taleo.net/*", label: "Taleo" },
    { id: "avature", match: "*://*.avature.net/*", label: "Avature" },
    { id: "successfactors", match: "*://*.sapsf.com/*", label: "SuccessFactors" },
    { id: "successfactors", match: "*://*.successfactors.com/*", label: "SuccessFactors" },
    { id: "workable", match: "*://apply.workable.com/*", label: "Workable" },
    { id: "bamboohr", match: "*://*.bamboohr.com/*", label: "BambooHR" },
    { id: "jobvite", match: "*://jobs.jobvite.com/*", label: "Jobvite" },
    { id: "eightfold", match: "*://*.eightfold.ai/*", label: "Eightfold" },
    { id: "breezy", match: "*://*.breezy.hr/*", label: "BreezyHR" },
    { id: "teamtailor", match: "*://*.teamtailor.com/*", label: "Teamtailor" },
    { id: "recruitee", match: "*://*.recruitee.com/*", label: "Recruitee" },
    { id: "pinpoint", match: "*://*.pinpoint.com/*", label: "Pinpoint" },
    { id: "phenom", match: "*://*.phe-all.com/*", label: "Phenom" },
    { id: "comeet", match: "*://*.comeet.com/*", label: "Comeet" },
    { id: "jazz", match: "*://*.applytojob.com/*", label: "JazzHR" },
    { id: "paylocity", match: "*://recruiting.paylocity.com/*", label: "Paylocity" },
    { id: "adp", match: "*://recruiting.adp.com/*", label: "ADP" },
    { id: "brassring", match: "*://jobs.brassring.com/*", label: "BrassRing" },
    { id: "myworkday-jp", match: "*://jobs.myworkdaycom/*", label: "Workday" },
    { id: "oracle", match: "*://*.oraclecloud.com/hcmUI/*", label: "Oracle Cloud" },
    { id: "govjobs", match: "*://www.governmentjobs.com/*", label: "GovernmentJobs" },
    { id: "seek", match: "*://www.seek.com.au/*", label: "SEEK" },
    { id: "naukri", match: "*://*.naukri.com/*", label: "Naukri" },
    { id: "indeed", match: "*://*.indeed.com/*", label: "Indeed" },
    { id: "linkedin", match: "*://www.linkedin.com/jobs/*", label: "LinkedIn" },
    { id: "handshake", match: "*://app.joinhandshake.com/*", label: "Handshake" },
    { id: "githubjobs", match: "*://github.com/*", label: "GitHub" },
  ];

  // Job-boards where we add light "track this job" affordances only (no buttons into host forms)
  const BOARDS = [{ id: "linkedin", match: "*://www.linkedin.com/jobs/view/*" }];

  const sites = { SITES, BOARDS, detect };

  function detect(url) {
    const u = url || location.href;
    for (const s of SITES) {
      if (window.__OF.util.matchUrl(u, [s.match])) return s;
    }
    return null;
  }

  const w = window.__OF || (window.__OF = {});
  w.sites = sites;
})();
