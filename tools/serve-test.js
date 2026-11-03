/* Serves the localhost sandbox forms so OpenFill (which only runs on http/https
 * pages) can be tested deterministically.
 *
 *   /       -> tools/test-form.html       (v4, the standard sandbox)
 *   /hard   -> tools/test-form-hard.html  (v5, same questions, new layout)
 *
 * Reads the HTML per-request, so edits show up on refresh — no restart needed.
 * Usage: node tools/serve-test.js  ->  open http://localhost:8788
 */
const http = require("http");
const fs = require("fs");
const path = require("path");

const FILES = {
  "/": "test-form.html",
  "/test-form.html": "test-form.html",
  "/hard": "test-form-hard.html",
  "/test-form-hard.html": "test-form-hard.html",
};

http
  .createServer((req, res) => {
    const key = String(req.url || "/").split("?")[0];
    const name = FILES[key];
    if (!name) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found. Try / or /hard.");
      return;
    }
    let html;
    try {
      html = fs.readFileSync(path.join(__dirname, name));
    } catch (e) {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end(name + " missing: " + e.message);
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(html);
  })
  .listen(8788, "127.0.0.1", () => {
    console.log("OpenFill test forms ready:");
    console.log("  standard:  http://localhost:8788/");
    console.log("  hard mode: http://localhost:8788/hard");
    console.log("(reads the HTML per request — edit + refresh, no restart)");
  });
