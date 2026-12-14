/* Python ↔ JS 엔진 결과 비교용 실행기: node tests/parity_runner.js <data_dir> <cases.json> */
const fs = require("fs");
const path = require("path");
const { create } = require("../frontend/js/engine.js");
const [dataDir, casesFile] = process.argv.slice(2);
const engine = create(async (name) => JSON.parse(fs.readFileSync(path.join(dataDir, name), "utf8")));
(async () => {
  const cases = JSON.parse(fs.readFileSync(casesFile, "utf8"));
  const out = [];
  for (const c of cases) {
    try { out.push({ ok: true, result: await engine.request(c.path, c.params || {}, c.body || null) }); }
    catch (e) { out.push({ ok: false, status: e.status || 500, message: e.message }); }
  }
  process.stdout.write(JSON.stringify(out));
})();
