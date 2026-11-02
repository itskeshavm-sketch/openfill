/* Serves tools/test-form.html on http://localhost:8788 so OpenFill (which only
 * runs on http/https pages) can be tested locally and deterministically.
 * Usage: node tools/serve-test.js  →  open http://localhost:8788 */
const http = require("http");
const fs = require("fs");
const path = require("path");

const HTML = fs.readFileSync(path.join(__dirname, "test-form.html"));

http
  .createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(HTML);
  })
  .listen(8788, "127.0.0.1", () => {
    console.log("OpenFill test form ready:  http://localhost:8788");
    console.log("(Ctrl+C to stop)");
  });
