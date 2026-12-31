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
  $("report").innerHTML =
    `<div class="title"><h2>${esc(c.name)}</h2>${tag(verdict(c))}</div>
  <div class="meta"><a target="_blank" rel="noopener noreferrer" href="https://${esc(c.host)}">${esc(c.host)} ↗</a><span>/</span>${date(c.updated)}</div>` +
    (d
      ? `<div class="label">Why this call</div><p class="reason">${refs(d.rationale)}</p>
  <div class="row"><button class="link" id="why">Confidence ⓘ</button><span class="score">${d.confidence}%</span></div>
  <meter min="0" max="100" aria-label="Confidence" value="${d.confidence}"></meter>
  <p class="note">${esc(d.policy || "Based on " + d.citations.length + " excerpts from " + sourceCount(c) + " cited " + (sourceCount(c) === 1 ? "page." : "pages."))}</p>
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
function modal(html) {
  $("modal").innerHTML = html;
  document.querySelector("dialog").showModal();
}
function method() {
  const d = chosen()?.decision;
  modal(`<h2>How Trace decides</h2><p>Should a founder approach this company about testing an agent in a replica of its software?</p>
  <p><b>Pursue</b> requires a repeatable action, a checkable result, at least two cited pages and confidence of 60% or higher.</p>
  <p><b>Verify</b> means an important question remains. <b>Pass</b> needs evidence that the product does not fit. A blocked site goes back into the queue.</p>
  <p>One cited page caps confidence at 45%, two at 78%, and three or more at 90%. Several pages can share one publisher. These are conservative limits, not measured success probabilities.</p>
  ${d ? `<div class="simulation">Model estimate ${d.rawConfidence}% &nbsp; / &nbsp; Limit ${d.cap}% &nbsp; / &nbsp; Displayed ${d.confidence}%</div>` : ""}`);
}
function logs() {
  logOpen = true;
  modal(
    `<h2>Run history</h2><p class="subtle">${esc(state.mode)} · ${batch ? "Scheduled every 15 minutes. GitHub can delay starts." : "Checks every " + state.interval + " seconds while online. Empty polls are omitted."}</p>` +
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
    if (state.issue) notice(state.issue);
    else if (
      $("notice").textContent.startsWith("Sync failed") ||
      $("notice").textContent.startsWith("Reconnecting")
    )
      notice("");
    state.companies.sort(
      (a, b) => order(a) - order(b) || b.updated.localeCompare(a.updated),
    );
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
      "https://github.com/SumedhKolte/trace-intelligence/actions/workflows/research.yml",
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
load();
setInterval(load, batch ? 45000 : 3500);
