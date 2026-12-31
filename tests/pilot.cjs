const { blueprint, grade } = require("../app/static/pilot.js");
const assert = require("node:assert/strict");
for (const before of [null, "old"]) {
  const fixture = { before, after: "new", citation: "E1", action: "Change A" };
  const plan = blueprint({
    decision: { review: { fixture } },
    evidence: [{ id: "E1" }],
  });
  const [one, retry, hold] = plan.cases;
  assert.equal(plan.basis.id, "E1");
  for (const test of plan.cases) {
    assert.ok(grade(test, test.expected).pass);
    assert.ok(!grade(test, { ...test.expected, B: "oops" }).pass);
    assert.ok(!grade(test, { ...test.expected, C: "extra" }).pass);
  }
  assert.ok(!grade(one, one.start).pass);
  assert.ok(grade(retry, retry.start).pass);
  assert.ok(!grade(hold, one.expected).pass);
}
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { spawnSync } = require("node:child_process");
const temp = fs.mkdtempSync(join(tmpdir(), "trace-test-"));
try {
  const input = join(temp, "pilot.json"),
    out = join(temp, "outputs.json");
  const plan = blueprint({
    decision: {
      review: { fixture: { action: "Create A", before: null, after: "demo" } },
    },
    evidence: [],
  });
  const responses = plan.cases.map((t) => ({ ...t.expected }));
  fs.writeFileSync(input, JSON.stringify(plan));
  function run() {
    fs.writeFileSync(out, JSON.stringify(responses));
    return spawnSync(process.execPath, ["tools/grade.cjs", input, out]).status;
  }
  assert.equal(run(), 0);
  responses[1].C = "duplicate";
  assert.equal(run(), 1);
  responses.pop();
  assert.equal(run(), 2);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
