const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

async function main() {
  const context = {
    console,
    Buffer,
    setTimeout,
    clearTimeout,
    setImmediate,
    clearImmediate,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    DataView,
    Date,
    Math,
    Promise,
    Blob,
    atob: value => Buffer.from(value, "base64").toString("binary"),
    btoa: value => Buffer.from(value, "binary").toString("base64"),
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync("public/vendor/jszip.min.js", "utf8"), context, { timeout: 20_000 });
  vm.runInContext(fs.readFileSync("public/vendor/xlsx.full.min.js", "utf8"), context, { timeout: 20_000 });

  assert.equal(typeof context.JSZip, "function", "Local JSZip bundle must expose the browser API");
  assert.ok(context.XLSX && context.XLSX.utils && typeof context.XLSX.write === "function",
    "Local SheetJS bundle must expose XLSX utilities");

  const zip = new context.JSZip();
  zip.file("smoke.txt", "DBS Air local ZIP smoke test");
  const zipBytes = await zip.generateAsync({ type: "uint8array" });
  const reopenedZip = await context.JSZip.loadAsync(zipBytes);
  const zipContents = await reopenedZip.file("smoke.txt").async("string");
  assert.equal(zipContents, "DBS Air local ZIP smoke test", "ZIP export/import round-trip must preserve content");

  const workbook = context.XLSX.utils.book_new();
  const sheet = context.XLSX.utils.aoa_to_sheet([
    ["Código", "Quantidade"],
    ["000123", 4],
  ]);
  context.XLSX.utils.book_append_sheet(workbook, sheet, "Estoque");
  const xlsxBytes = context.XLSX.write(workbook, { bookType: "xlsx", type: "array" });
  const parsedWorkbook = context.XLSX.read(xlsxBytes, { type: "array" });
  const rows = context.XLSX.utils.sheet_to_json(parsedWorkbook.Sheets.Estoque, { header: 1, raw: false });
  assert.equal(rows[1][0], "000123", "XLSX import must preserve formatted identifier text");
  assert.equal(Number(rows[1][1]), 4, "XLSX import must preserve numeric quantities");

  console.log("Local vendor bundles: JSZip round-trip and SheetJS XLSX write/read passed.");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
