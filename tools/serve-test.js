/* Serves tools/test-form.html on http://localhost:8788 so OpenFill (which only
 * runs on http/https pages) can be tested locally and deterministically.
 * Reads the HTML per-request, so edits to test-form.html show up on refresh —
 * no server restart needed.
 * Usage: node tools/serve-test.js  →  open http://localhost:8788 */
const http = require("http");
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "test-form.html");

http
  .createServer((req, res) => {
    let html;
    try {
      html = fs.readFileSync(FILE);
    } catch (e) {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("test-form.html missing: " + e.message);
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(html);
  })
  .listen(8788, "127.0.0.1", () => {
    console.log("OpenFill test form ready:  http://localhost:8788");
    console.log("(reads test-form.html per request — edit + refresh, no restart)");
  });
