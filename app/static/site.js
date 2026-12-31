const batch = document.documentElement.dataset.batch === "true";
const $ = (id) => document.getElementById(id);
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const clock = (t) =>
  new Date(t).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const date = (t) =>
  new Date(t).toLocaleDateString([], {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const tag = (v) => `<span class="tag ${v}">${v}</span>`;
const colors = [
  "#1e554f",
  "#3c476f",
  "#854736",
  "#615d78",
  "#435973",
  "#7c483e",
];
let state,
  selected = location.hash.slice(1),
  view = "Cited",
  hidden = new Set(),
  last = "",
  logOpen = false;
const verdict = (c) => c.decision?.fit || "Retry";
const chosen = () => state.companies.find((c) => c.host === selected);
const order = (c) => ({ Pursue: 0, Verify: 1, Pass: 2, Retry: 3 })[verdict(c)];
function list() {
  const q = $("search").value.trim().toLowerCase(),
    f = $("fit").value;
  const rows = state.companies.filter(
    (c) =>
      (f === "All" || verdict(c) === f) &&
      [c.name, c.host].join(" ").toLowerCase().includes(q),
  );
  $("count").textContent = rows.length + " / " + state.companies.length;
  if (rows.length && !rows.some((c) => c.host === selected)) {
    selected = rows[0].host;
    view = "Cited";
    hidden.clear();
  }
  $("list").innerHTML =
    rows
      .map(
        (
          c,
        ) => `<button class="item ${c.host === selected ? "active" : ""}" data-host="${esc(c.host)}" aria-pressed="${c.host === selected}">
    <span class="monogram" style="background:${colors[c.host.charCodeAt(0) % colors.length]}">${esc(c.name[0]?.toUpperCase())}</span>
    <span class="grow"><b>${esc(c.name)}</b><small>${esc(c.host)}</small></span>${tag(verdict(c))}</button>`,
      )
      .join("") || '<div class="empty">No matching companies</div>';
  if (!rows.length) {
    $("report").innerHTML = state.companies.length
      ? "<p>Try another company or clear your filters.</p>"
      : '<h2>Ready for research</h2><p class="note">Add a public company domain to the first column to get started.</p>';
    $("sources").innerHTML = "";
    return;
  }
  report();
}
function report() {
  const c = chosen(),
    d = c.decision;
  const refs = (s) =>
    esc(s).replace(/\[?(\bE\d+\b)\]?/g, (m, id) =>
      d.citations.includes(id)
        ? `<button class="ref" data-id="${id}">${id}</button>`
        : m,
    );
  const r = d?.review;
  $("report").innerHTML =
    `<div class="title"><h2>${esc(c.name)}</h2>${tag(verdict(c))}</div>
  <div class="meta"><a target="_blank" rel="noopener noreferrer" href="https://${esc(c.host)}">${esc(c.host)} ↗</a><span>/</span>${date(c.collected || c.updated)} <button class="link" id="timeline">Trace run ↗</button></div>` +
    (d
      ? `<div class="label">Why this call</div><p class="reason">${refs(d.rationale)}</p>
  <div class="row"><button class="link" id="why">Confidence ⓘ</button><span class="score">${d.confidence}%</span></div>
  <meter min="0" max="100" aria-label="Confidence" value="${d.confidence}"></meter>
  <p class="note">${esc(d.policy || "Based on " + d.citations.length + " excerpts from " + sourceCount(c) + " cited " + (sourceCount(c) === 1 ? "page." : "pages."))}</p>
  ${r ? `<div class="audit"><div class="row"><b>Evidence review</b><span>${esc(r.initial === d.fit ? r.support : r.initial + " → " + d.fit)}</span></div>${r.reason === d.rationale ? "" : `<p>${refs(r.reason)}</p>`}${r.originalReason ? `<details><summary>Inspect first judgment</summary><p>${refs(r.originalReason)}</p><p>${esc(r.originalTask)}</p></details>` : ""}</div>` : ""}
  ${r?.fixture ? `<button id="lab"><span><b>Test the pilot</b><small>3 cases · ${esc(r.fixture.record)} · synthetic data</small></span><span aria-hidden="true">→</span></button>` : ""}
  ${
    d.task && d.check
      ? `<div class="pilot"><h3>Proposed pilot</h3>
  <div class="step"><span class="num">01</span><div><b>Agent task</b><p>${esc(d.task)}</p></div></div>
  <div class="step"><span class="num">02</span><div><b>Pass condition</b><p>${esc(d.check)}</p></div></div></div>`
      : ""
  }
  <div class="risk"><b>What could change the call</b><p>${esc(d.uncertainty)}</p></div>
  <div class="ask"><div class="row"><span class="label">Ask the partner</span><button class="link" id="copy">Copy</button></div><p>${esc(d.question)}</p></div>
  <p class="note">Judged by ${esc(d.model)} &nbsp; · &nbsp; <button class="link" id="save">Export brief ↓</button></p>`
      : `<h3>Research paused</h3><p>${esc(c.error)}</p><p class="note">Attempt ${c.attempt}. Next retry after ${clock(c.retryAt * 1000)}.</p>`);
  $("timeline").onclick = () => timeline(c);
  if ($("lab")) $("lab").onclick = () => pilot(c);
  if (d) {
    $("why").onclick = method;
    $("copy").onclick = async () => {
      try {
        await navigator.clipboard.writeText(d.question);
        $("copy").textContent = "Copied";
      } catch {
        modal("<h3>Follow-up question</h3><p>" + esc(d.question) + "</p>");
      }
    };
    $("save").onclick = () => {
      const brief = [
        c.name + " · " + c.host,
        c.updated,
        d.fit + " · " + d.confidence + "%",
        d.rationale,
        ...(r
          ? ["Evidence review · " + r.initial + " → " + d.fit, r.reason]
          : []),
        "Proposed task",
        d.task,
        "Pass condition",
        d.check,
        "Uncertainty",
        d.uncertainty,
        "Question",
        d.question,
        "Evidence",
        ...c.evidence
          .filter((e) => d.citations.includes(e.id))
          .map((e) => e.id + "  " + e.quote + "\n" + e.url),
        d.model,
      ];
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([brief.join("\n\n")], { type: "text/plain" }),
      );
      a.download = c.host + "-brief.txt";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    };
  }
  sources();
}
const cited = (c) =>
  c.evidence.filter((e) => c.decision?.citations.includes(e.id));
const pages = (c) => Array.from(new Map(cited(c).map((e) => [e.url, e.kind])));
const sourceCount = (c) => pages(c).length;
function sources() {
  const c = chosen(),
    d = c.decision,
    es = view === "Cited" && d ? cited(c) : c.evidence;
  $("sources").innerHTML =
    `<div class="section-head">Evidence <span>${new Set(c.evidence.map((e) => e.url)).size} pages</span></div>
  ${d ? `<div class="mode">${["Cited", "All excerpts"].map((v) => `<button class="${v === view ? "on" : ""}" data-view="${v}">${v} (${v === "Cited" ? d.citations.length : c.evidence.length})</button>`).join("")}</div>` : ""}
  <div id="evidence">${es.map((e) => `<div class="ev ${hidden.has(e.url) ? "dim" : ""}" id="ev-${e.id}"><div class="evtop"><span class="ref">${e.id}</span><a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">${esc(e.kind)} ↗</a><span class="grow"></span>${esc(e.method)}</div><p>“${esc(e.quote)}”</p></div>`).join("") || '<p class="note">No usable excerpts yet.</p>'}</div>
  ${!batch && state.explorer?'<p class="note"><a class="link" href="/explore/" target="_blank" rel="noopener">Search across companies by meaning ↗</a></p>':""}
  ${c.gaps.length ? `<p class="note">Unavailable during research &nbsp; ${esc(c.gaps.join(", "))}</p>` : ""}
  ${
    d
      ? `<details class="stress" ${hidden.size ? "open" : ""}><summary>What if a source is wrong?</summary><p>Uncheck a page to test the confidence limit. This leaves the saved verdict unchanged.</p>
  ${pages(c)
    .map(
      ([url, name], i) =>
        `<label><input type="checkbox" data-page="${i}" ${hidden.has(url) ? "" : "checked"}>${esc(name)}</label>`,
    )
    .join("")}
  <div class="simulation" id="limit"></div></details>`
      : ""
  }`;
  if (d) simulate();
}
function simulate() {
  const c = chosen(),
    n = sourceCount(c) - hidden.size,
    cap = [0, 45, 78][n] ?? 90;
  $("limit").textContent = n
    ? "Confidence capped at " +
      cap +
      "%. " +
      (n < 2
        ? "One page cannot support outreach."
        : c.decision.fit === "Pursue"
          ? "Source threshold still met."
          : "This only tests source coverage.")
    : "No cited evidence remains. Withhold judgment.";
  for (const e of c.evidence)
    $("ev-" + e.id)?.classList.toggle("dim", hidden.has(e.url));
}
function modal(html, wide = false) {
  dialog.classList.toggle("wide", wide);
  dialog.scrollTop = 0;
  $("modal").innerHTML = html;
  if (!dialog.open) dialog.showModal();
}
function method() {
  const d = chosen()?.decision;
  modal(`<h2>How Trace decides</h2><p>Should a founder approach this company about testing an agent in a replica of its software?</p>
  <p><b>Pursue</b> requires a repeatable action, a checkable result, at least two cited pages and confidence of 60% or higher.</p>
  <p><b>Verify</b> means an important question remains. <b>Pass</b> needs evidence that the product does not fit. A blocked site goes back into the queue.</p>
  <p>A second call to the same model reads just the cited quotes and challenges the proposed action. A challenged Pursue or Pass moves to Verify with confidence limited to 55%. Pursue also requires a usable test case. Both calls can miss the same mistake.</p>
  <p>One cited page caps confidence at 45%, two at 78%, and three or more at 90%. Several pages can share one publisher. These are conservative limits, not measured success probabilities.</p>
  ${d ? `<div class="simulation">Model estimate ${d.rawConfidence}% &nbsp; / &nbsp; Limit ${d.cap}% &nbsp; / &nbsp; Displayed ${d.confidence}%</div>` : ""}`);
}
function logs() {
  logOpen = true;
  const finished = state.runs.filter((r) => r.status !== "Running");
  const complete = finished.filter((r) => r.status === "Complete").length;
  const total = (k) => finished.reduce((v, r) => v + r[k], 0);
  modal(
    `<h2>Run history</h2>${finished.length ? `<div class="strip">${complete} of ${finished.length} recent runs complete · ${total("processed")} processed · ${total("failed")} failed · ${total("writes")} row updates</div>` : ""}<p class="subtle">${esc(state.mode)} · ${batch ? "Scheduled every 15 minutes. GitHub can delay starts." : "Checks every " + state.interval + " seconds while online. Empty polls are omitted."}</p>` +
      (state.runs
        .map(
          (r) =>
            `<div class="row"><div><b>${esc(r.trigger)} · ${esc(r.status)}</b><br><span class="time">${date(r.started)} &nbsp; ${clock(r.started)}</span></div><span class="subtle">${r.processed} processed · ${r.failed} failed · ${r.writes} updates</span></div>`,
        )
        .join("") || "<p>No runs this session.</p>"),
  );
}
const dialog = document.querySelector("dialog");
dialog.onclose = () => (logOpen = false);
$("log").onclick = $("status").onclick = logs;
$("method").onclick = method;
$("close").onclick = () => dialog.close();
$("list").onclick = (e) => {
  const b = e.target.closest("[data-host]");
  if (!b) return;
  selected = b.dataset.host;
  history.replaceState(null, "", "#" + selected);
  view = "Cited";
  hidden.clear();
  list();
  if (innerWidth < 760) $("report").scrollIntoView();
};
$("sources").onclick = (e) => {
  if (e.target.dataset.view) {
    view = e.target.dataset.view;
    sources();
  }
};
$("sources").onchange = (e) => {
  const url = pages(chosen())[Number(e.target.dataset.page)][0];
  if (e.target.checked) hidden.delete(url);
  else hidden.add(url);
  simulate();
};
$("report").onclick = (e) => {
  const id = e.target.dataset.id;
  if (id) {
    const el = $("ev-" + id);
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    el.classList.add("highlight");
    setTimeout(() => el.classList.remove("highlight"), 2000);
  }
};
$("search").oninput = $("fit").onchange = () => {
  if (state) list();
};
function notice(msg) {
  $("notice").hidden = !msg;
  $("notice").textContent = msg;
}
let busy = false;
async function load() {
  if (busy) return;
  busy = true;
  try {
    const r = await fetch(batch ? "./state.json" : "/api/state", {
      cache: "no-store",
    });
    if (!r.ok) throw Error();
    state = await r.json();
    const idle = state.phase === "Idle";
    $("status").textContent = state.issue
      ? "Sync failed"
      : !idle
        ? state.phase + " " + (state.active || "")
        : state.checked
          ? state.mode +
            " · Checked " +
            date(state.checked) +
            " at " +
            clock(state.checked)
          : "Starting…";
    $("status").className = state.issue ? "warn" : idle ? "" : "busy";
    $("run").disabled = !idle;
    if (state.sheet) {
      $("sheet").href = state.sheet;
      $("sheet").hidden = false;
    }
    $("hint").textContent =
      state.mode === "Google Sheets"
        ? "Add a public domain in column A. Trace checks for new rows every " +
          state.interval +
          " seconds."
        : "Add domains to data/rows.json to run locally.";
    if (batch) {
      $("run").textContent = "View runs ↗";
      $("hint").textContent =
        "Add a domain in the shared Sheet. Checks are scheduled every 15 minutes. GitHub can delay starts. Repository writers can start a run from Actions.";
    }
    if (batch && state.live) {
      $("run").textContent = "Live app ↗";
      $("hint").textContent =
        "This is a saved snapshot. Open the live app to check the Sheet now or follow a run.";
    }
    if (state.issue) notice(state.issue);
    else if (
      $("notice").textContent.startsWith("Sync failed") ||
      $("notice").textContent.startsWith("Reconnecting")
    )
      notice("");
    state.companies.sort(
      (a, b) =>
        order(a) - order(b) ||
        (b.decision?.confidence ?? 0) - (a.decision?.confidence ?? 0) ||
        sourceCount(b) - sourceCount(a) ||
        a.name.localeCompare(b.name),
    );
    overview();
    const key = JSON.stringify(state.companies);
    if (key !== last) {
      last = key;
      hidden.clear();
      list();
    }
    if (logOpen && dialog.open) logs();
  } catch {
    notice("Reconnecting to Trace…");
  } finally {
    busy = false;
  }
}
$("run").onclick = async () => {
  if (batch) {
    window.open(
      state?.live
        ? state.live + "/#" + (selected || "")
        : "https://github.com/SumedhKolte/trace-intelligence/actions/workflows/research.yml",
      "_blank",
      "noopener",
    );
    return;
  }
  $("run").disabled = true;
  try {
    const r = await fetch("/api/run", {
      method: "POST",
      headers: { "X-Trace": "dashboard" },
    });
    const msg = await r.json();
    notice(
      r.ok ? "Checking the Sheet for new or changed domains…" : msg.detail,
    );
    setTimeout(() => {
      if (!state.issue) notice("");
    }, 4500);
    await load();
  } catch {
    notice("Could not reach the worker. Try again.");
  }
};

function overview() {
  const counts = ["Pursue", "Verify", "Pass", "Retry"].map((v) => [
    v,
    state.companies.filter((c) => verdict(c) === v).length,
  ]);
  $("metrics").innerHTML = counts
    .filter(([v, n]) => n || v !== "Retry")
    .map(
      ([v, n]) =>
        `<button data-count="${v}" title="Filter by ${v}"><b>${n}</b>${tag(v)}</button>`,
    )
    .join("");
  $("activity").hidden = !state.active;
  if (state.active)
    $("activity").innerHTML =
      `<b>${esc(state.active)}</b> ${steps(state.events)}`;
  $("compare").disabled = !state.companies.length;
}
function steps(events = []) {
  return events
    .map(
      (e) =>
        `<span class="event"><small>${clock(e.at)}</small>${esc(e.step)}</span>`,
    )
    .join("");
}
function timeline(c) {
  modal(`<div class="label">Run trace &nbsp; / &nbsp; ${esc(c.host)}</div><h2>${date(c.updated)}</h2><p>Evidence captured ${date(c.collected || c.updated)} at ${clock(c.collected || c.updated)}. Stage start times are local to your browser.</p>
 <div class="trace">${steps(c.events) || "Stage timestamps unavailable for this older record."}</div>
 <div class="strip">${c.synced ? "Output synced" : "Sync unconfirmed"} · ${esc(state.mode)}</div>`);
}
$("metrics").onclick = (e) => {
  const v = e.target.closest("[data-count]")?.dataset.count;
  if (!v) return;
  $("fit").value = $("fit").value === v ? "All" : v;
  $("search").value = "";
  list();
};
function compare() {
  const rows = state.companies;
  const first = chosen() || rows[0],
    other = rows.find((c) => c !== first) || first;
  const column = (c) =>
    `<div class="duel">${tag(verdict(c))}<h3>${esc(c.name)}</h3><div class="label">Testable action</div><p>${esc(c.decision?.review?.fixture?.action || c.decision?.task || "No supported pilot")}</p><div class="label">Resolve before a pilot</div><p>${esc(c.decision?.review?.fixture?.prerequisite || c.decision?.question || c.error)}</p><button class="link" data-open="${esc(c.host)}">Open report →</button></div>`;
  modal(
    `<div class="label">Opportunity matrix</div><h2>Compare partners</h2><p class="subtle">Ordered by verdict, then confidence and cited page count. A high confidence Pass still means skip outreach.</p>
 <div class="matrix"><table><thead><tr><th>Company</th><th>Call</th><th>Confidence</th><th>Pages cited</th><th>Review</th></tr></thead><tbody>
 ${rows.map((c) => `<tr><td><button class="link" data-open="${esc(c.host)}">${esc(c.name)}</button></td><td>${tag(verdict(c))}</td><td>${c.decision ? c.decision.confidence + "%" : "—"}</td><td>${sourceCount(c)}</td><td>${esc(c.decision?.review?.support || "Pending")}</td></tr>`).join("")}</tbody></table></div>
 <div class="pair">${[first, other].map((c, i) => `<div><select aria-label="Company ${i + 1}" id="choice${i}">${rows.map((r) => `<option value="${esc(r.host)}" ${r === c ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select><div id="side${i}">${column(c)}</div></div>`).join("")}</div>`,
    true,
  );
  for (const i of [0, 1])
    $("choice" + i).onchange = (e) => {
      $("side" + i).innerHTML = column(
        rows.find((r) => r.host === e.target.value),
      );
    };
}
$("compare").onclick = compare;
$("modal").addEventListener("click", (e) => {
  const host = e.target.dataset.open;
  if (!host) return;
  dialog.close();
  $("search").value = "";
  $("fit").value = "All";
  list();
  document.querySelector(`[data-host="${CSS.escape(host)}"]`)?.click();
});
function pilot(c) {
  const plan = blueprint(c);
  modal(
    `<div class="label">Pilot blueprint &nbsp; / &nbsp; ${esc(c.name)}</div>
 <h2>Test the grader</h2><p class="subtle">Simulate an agent’s output on two fictional records. This never changes a live account. The fields are proposed for a replica.</p>
 <div class="tabs">${plan.cases.map((t, i) => `<button id="case${i}">0${i + 1} &nbsp; ${t.name}</button>`).join("")}</div>
 <div id="exercise"></div><div class="prereq"><b>Before a real pilot</b><p>${esc(plan.prerequisite)}</p>
 <a class="link" href="${esc(plan.basis.url)}" target="_blank" rel="noopener noreferrer">${esc(plan.basis.id)} · ${esc(plan.basis.kind)} ↗</a> &nbsp; “${esc(plan.basis.quote)}”</div>
 <button class="outline" id="download">Download 3 test cases · JSON ↓</button>`,
    true,
  );
  function scenario(i) {
    const t = plan.cases[i];
    plan.cases.forEach((_, j) =>
      $("case" + j).setAttribute("aria-pressed", i === j),
    );
    $("exercise").innerHTML =
      `<h3>${esc(t.instruction)}</h3><p class="subtle">Compare the final ${esc(plan.field)} for each ${esc(plan.record)}. Leave absent records blank.</p>
 <div class="grid"><b>Record</b><b>Before</b><b>Expected</b><b>Agent output</b>
 ${["A", "B"].map((k) => `<b>${k === "A" ? "A · target" : "B · control"}</b><span>${esc(t.start[k] ?? "Absent")}</span><span>${esc(t.expected[k] ?? "Absent")}</span><input autocomplete="off" aria-label="Record ${k}" id="value${k}" value="${esc(t.expected[k] ?? "")}">`).join("")}</div>
 <div class="actions"><button class="primary" id="grade">Grade output</button><button class="link" id="corrupt">Try a side effect</button><button class="link" id="reset">Reset</button></div><div aria-live="polite" class="result" id="result">Edit either output or try a side effect.</div>`;
    function check() {
      const result = grade(
        t,
        Object.fromEntries(
          ["A", "B"].map((k) => [k, $("value" + k).value || null]),
        ),
      );
      $("result").className = "result " + (result.pass ? "good" : "bad");
      $("result").textContent = result.pass
        ? "Pass · Both records match the expected state."
        : "Fail · " + result.failures.join(" ");
    }
    $("grade").onclick = check;
    $("corrupt").onclick = () => {
      $("valueB").value = "Changed";
      check();
    };
    $("reset").onclick = () => scenario(i);
    $("valueA").oninput = $("valueB").oninput = () => {
      $("result").className = "result";
      $("result").textContent = "Output changed. Grade again.";
    };
  }
  plan.cases.forEach((_, i) => ($("case" + i).onclick = () => scenario(i)));
  scenario(0);
  $("download").onclick = () => {
    const a = document.createElement("a");
    a.download = c.host + "-pilot.json";
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(plan, null, 2)], { type: "application/json" }),
    );
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  };
}
function theme(mode) {
  document.documentElement.dataset.theme = mode;
  $("theme").setAttribute("aria-pressed", mode === "dark");
}
try {
  theme(localStorage.getItem("trace-theme") || "light");
} catch {
  theme("light");
}
$("theme").onclick = () => {
  const mode =
    document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  theme(mode);
  try {
    localStorage.setItem("trace-theme", mode);
  } catch {}
};
load();
setInterval(load, batch ? 45000 : 2000);
