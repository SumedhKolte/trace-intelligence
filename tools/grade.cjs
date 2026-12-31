// Grade a saved pilot offline without any network requests or model calls.
const { readFileSync } = require("node:fs");
const { grade } = require("../app/static/pilot.js");
const [planFile, outputFile] = process.argv.slice(2);
if (!planFile || !outputFile) {
  console.error("Usage: node tools/grade.cjs pilot.json outputs.json");
  process.exit(2);
}
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const plan = read(planFile);
const outputs = read(outputFile);
const record = (obj) => obj && typeof obj === "object" && !Array.isArray(obj);
if (
  plan.version !== 1 ||
  !Array.isArray(plan.cases) ||
  plan.cases.length !== 3 ||
  !Array.isArray(outputs) ||
  outputs.length !== plan.cases.length ||
  !outputs.every(record) ||
  !plan.cases.every(
    (t) =>
      record(t) &&
      record(t.expected) &&
      record(t.start) &&
      ["A", "B"].every(
        (k) => Object.hasOwn(t.expected, k) && Object.hasOwn(t.start, k),
      ),
  )
) {
  console.error(
    "Expected a Trace v1 blueprint and an array of three record maps.",
  );
  process.exit(2);
}
const results = plan.cases.map((test, i) => ({
  name: test.name,
  ...grade(test, outputs[i]),
}));
console.log(JSON.stringify(results, null, 2));
if (results.some((r) => !r.pass)) process.exitCode = 1;
