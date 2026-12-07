const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

function collect(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...collect(full));
    else if (/\.(?:html|js)$/i.test(entry.name)) files.push(full);
  }
  return files;
}

const files = collect("public");
const wildcard = /\.postMessage\s*\([\s\S]{0,3000}?,\s*(['"])\*\1\s*\)/g;
const remoteScript = /<script\b[^>]*\bsrc\s*=\s*(['"])(https?:\/\/[^'"]+)\1[^>]*>/gi;
const failures = [];
for (const file of files) {
  const source = fs.readFileSync(file, "utf8");
  const isThirdPartyVendorBundle = path.normalize(file).split(path.sep).includes("vendor");
  if (!isThirdPartyVendorBundle) {
    for (const match of source.matchAll(wildcard)) {
      failures.push(file + ": wildcard postMessage destination at offset " + match.index);
    }
  }
  if (/\.html?$/i.test(file)) {
    for (const match of source.matchAll(remoteScript)) {
      if (!/\bintegrity\s*=\s*(['"])[^'"]+\1/i.test(match[0])) {
        failures.push(file + ": remote script without integrity attribute: " + match[2]);
      }
    }
  }
}
assert.deepEqual(failures, [], failures.join("\n"));

for (const file of ["public/dbs-control.html", "public/dbs-control-shell.html", "public/treasury.html"]) {
  const source = fs.readFileSync(file, "utf8");
  const listeners = source.match(/addEventListener\s*\(\s*(['"])message\1/g) || [];
  assert.ok(listeners.length > 0, file + " should retain its expected iframe listeners");
  assert.match(source, /event\.origin\s*!==?\s*window\.location\.origin|event\.origin\s*!==?\s*location\.origin/i, file + " must validate message origin");
  assert.match(source, /event\.source\s*!==?\s*window\.parent/i, file + " must validate message source");
}
console.log("Public messaging and supply-chain guard: no wildcard postMessage destinations and no remote script without SRI.");
