/* Print the local secrets.js with every string literal redacted, so the file's
 * shape can be reviewed without exposing any key material. */
const fs = require("fs");
const path = require("path");

const file = path.join(__dirname, "..", "extension", "src", "secrets.js");
if (!fs.existsSync(file)) {
  console.log("no extension/src/secrets.js on this machine");
  process.exit(0);
}
const txt = fs.readFileSync(file, "utf8");
const redacted = txt.replace(/(["'`])([^"'`\n]*)\1/g, (m, q, v) => {
  const kind = /^[A-Za-z_$][\w$]*$/.test(v) ? "ident" : "value";
  return q + "<" + kind + ":" + v.length + ">" + q;
});
console.log(redacted);
