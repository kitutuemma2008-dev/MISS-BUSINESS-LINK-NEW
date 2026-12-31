import fs from "node:fs";
import path from "node:path";

const source = path.resolve("public");
const destination = path.resolve(".cloudflare-public");

const required = [
  "index.html",
  "admin.html",
  "assets/mbl-logo.svg"
];

for (const relative of required) {
  const file = path.join(source, relative);

  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    throw new Error(`Required public asset is missing: ${relative}`);
  }
}

fs.rmSync(destination, { recursive: true, force: true });
fs.mkdirSync(destination, { recursive: true });

for (const relative of required) {
  const from = path.join(source, relative);
  const to = path.join(destination, relative);

  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

console.log("Cloudflare static assets prepared:");
for (const relative of required) {
  console.log(`- ${relative}`);
}
