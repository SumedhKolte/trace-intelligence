# Trace

[Open the deployed dashboard](https://sumedh3456-trace-intelligence.hf.space/) · [Latest JSON](https://sumedh3456-trace-intelligence.hf.space/api/state)

**Which software companies should a founder approach about an AI evaluation pilot?**

Trace reads company domains from Google Sheets. For each company it recommends a next step, cites the exact public excerpts behind it and proposes a task with a measurable pass condition. It also asks the partner one question that could change the call.

[![Checks](https://github.com/SumedhKolte/trace-intelligence/actions/workflows/checks.yml/badge.svg)](https://github.com/SumedhKolte/trace-intelligence/actions/workflows/checks.yml) · [Scheduled runs](https://github.com/SumedhKolte/trace-intelligence/actions/workflows/research.yml)

![Trace dashboard showing the decision, proposed pilot and source excerpts](docs/dashboard.png)

## A two-minute review

1. Open [Sentry](https://sumedh3456-trace-intelligence.hf.space/#sentry.io) and click **Test the pilot**. Grade the proposed output. Choose **Try a side effect**. The intended pull request still exists, but the grader now fails the attempt because the control record changed.
2. Open [Stripe](https://sumedh3456-trace-intelligence.hf.space/#stripe.com) and expand **Inspect first judgment**. The initial proposal included marking an invoice paid. The citations support creating an invoice. The second review caught the gap and moved the recommendation to Verify.
3. Choose **Compare partners** to see the proposed action and the question to resolve for each candidate. The table sorts by verdict, confidence, cited pages and name. **Trace run** shows actual stage start times. **Run history** reports counts across the last 12 logged runs, including failed attempts.

These are examples from the original review set. A fresh run can change a decision.

You can also [search public excerpts by meaning](https://sumedh3456-trace-intelligence.hf.space/explore/). MiniLM embeds the query and up to 1,000 saved passages on demand. Cosine similarity ranks the ten closest excerpts. This optional Gradio feature uses shared ZeroGPU capacity. A search can queue or exhaust its free allowance. Research and verdicts use a separate CPU worker and Groq.

## Try it

The [live Space](https://sumedh3456-trace-intelligence.hf.space/) checks for new rows 45 seconds after each run finishes. Free hardware can sleep during inactivity. Allow time for a cold start. The [Pages backup](https://sumedhkolte.github.io/trace-intelligence/) displays a saved snapshot if the live service is unavailable. GitHub Actions requests a check every 15 minutes and mirrors the public results when the worker is idle. GitHub can delay scheduled starts. The demo shows the same service running locally.

1. Open the separately shared Google Sheet. In **Companies**, add a public domain such as `github.com` in column A. The display name in B is optional. Leave C blank.
2. In continuous service mode the worker checks every 45 seconds. **Run now** checks immediately. New rows appear in the dashboard once research finishes. A public visitor can trigger a check but cannot submit an arbitrary URL through the API.
3. Click an evidence ID to locate the cited excerpt. Open **What if a source is wrong?** and deselect a page. This recomputes the confidence ceiling using the remaining pages locally. It neither changes the record nor calls the LLM again.
4. In continuous service mode click **Run now** again and check **Run history**. An unchanged list should produce zero new assessments. Change the Refresh value in C to force fresh research.

Use public company information only. The deployed dashboard displays names, domains and results publicly. Sheet edit access is separate. The app never contacts a prospective partner.

## What counts as fit

I chose an outreach decision inspired by [LH2’s description of real software environments](https://lh2.ai/). An interesting software partner exposes a repeatable action with an observable change in state. For instance, rescheduling one fictional booking could be tested by checking both its new time and an untouched control booking. A product description cannot establish permission to build a replica. The follow-up question is for resolving that kind of uncertainty.

| Call | Decision rule |
| --- | --- |
| Pursue | The model identifies a concrete workflow, a proposed task and a pass condition. Code requires at least two different cited pages, confidence of at least 60%, a supported review and a valid fixture. |
| Verify | The opportunity is plausible but a critical detail is missing, or the outreach threshold fails. |
| Pass | There is affirmative evidence of mismatch, such as a parked documentation domain. Common missing-evidence rationales are downgraded to Verify. |
| Retry pending | A collection or model failure is an operational issue. No fit judgment is invented. |

An LLM estimate is capped at **45%** with one cited page, **78%** with two and **90%** with three or more. These are policy choices that keep a single marketing page below the outreach threshold. They are uncalibrated. Multiple first-party pages may still repeat the same claim. The evidence panel separates cited passages from every collected passage. Validation catches missing or invented IDs. A human still needs to check whether each passage actually supports the model's interpretation. Tasks and checks are proposals.

### How the second review works

A separate request to the same Groq model sees only the proposal and its cited excerpts. It challenges the action and can propose a narrower synthetic task. It cannot promote a decision. A challenged Pursue or Pass becomes Verify with a 55% ceiling. A Pursue without a usable fixture gets the same treatment. The original call is retained for inspection. The reviewer can make correlated errors or be too conservative. It never establishes contractual permissions.

If review fails, the worker retains the draft privately for a retry. When the review policy changes, it can recheck existing judgments from their saved evidence. **Trace run** distinguishes restored stages from new collection. The continuous server also reports live progress. A Pages snapshot contains completed work as of its displayed check time.

### Run a pilot offline

A blueprint describes a synthetic two-record model. The first case changes just A, the second repeats that request and the third withholds permission. The browser checks exact final state, including the untouched control B. A null value means absent. These tests exercise a proposed grader. No agent is being run on a real customer account.

Download a blueprint from **Test the pilot**. Supply an array of three output objects in case order, each keyed by A and B. For the Sentry example the first object could be `{"A":"FixCrash","B":"Control B"}`. Use the generated values from your download. Node runs the same grader as the browser and rejects extra records.

```bash
node tools/grade.cjs sentry.io-pilot.json outputs.json
# Exit 0 when all three pass, 1 for any failed case
node tests/pilot.cjs
```

## Architecture

```mermaid
flowchart LR
  A[45 s poll] --> W[FastAPI worker]
  B[GitHub Actions schedule] --> W
  C[Run now] --> W
  S[Google Sheets] -->|A through C| W
  W --> D[Playwright Chromium]
  D --> E[Linked docs, workflows, pricing and GitHub]
  E --> G[Groq JSON verdict]
  G --> V[Pydantic and evidence checks]
  V --> R[Second review and pilot fixture]
  R --> Q[(SQLite)]
  Q --> F[(Firestore checkpoint)]
  F -->|Typed update to D through M| S
  Q --> U[Dashboard and query API]
```

- **FastAPI and a single async worker** keep deployment small. One lock prevents a poll, dashboard click and cron run from duplicating work. A batch handles five domains and checks up to 500 input rows. Run one replica and one Uvicorn worker.
- **Playwright** opens the public product page, waits for the rendered DOM, reads visible text and discovers links. Linked developer guides, workflows and plan pages provide different signals. An optional GitHub organization lookup checks the organization website against the company domain before admitting repository metadata. The domain cannot be inferred safely from a company name alone.
- **Network boundaries** restrict browser requests to HTTPS GETs on the same registrable site, use validated public DNS addresses with hostname-verified TLS, cap page size and block service workers, WebSockets and login routes. A fresh browser gets no service credentials. A detected challenge ends collection. Some JavaScript-heavy or cross-domain sites will have gaps. For larger deployments I would isolate the browser in a separate network sandbox.
- **Groq** serves GPT-OSS 120B in JSON mode. The prompt treats page text as untrusted data. The model receives snippet IDs and excerpts. The collector owns the URLs. The worker retries malformed output once and applies bounded exponential backoff to per-company failures. Saved evidence allows a rate-limited model to retry without immediately revisiting the site.
- **SQLite in WAL mode** commits a result and pending cloud write together. Firestore preserves the latest record per normalized domain across disposable container restarts. Firestore also keeps the 12 most recent run summaries. Full verdict history is local to the disk. On a clean start the worker restores saved records before polling. If sync fails, the next poll compares saved output with the current Sheet. A fresh domain lookup before writing handles ordinary sorting. A concurrent edit in the final read/write window may require the next poll to reconcile.
- **Google Sheets** uses service-account OAuth, never a public write URL. Typed cell updates prevent formula-like strings from executing. Only D through M are filled. Duplicate domains share one record. The first occurrence controls name and refresh value. A conflict in refresh values is flagged. Removing a row hides it after polling but does not delete database history.
- **GitHub Actions** runs lint, tests, a Docker build and a browser smoke test on pushes and pull requests. A second workflow requests a Docker batch every 15 minutes, or posts to the running worker if TRACE_URL is set. It verifies acceptance and health. See Run history for individual outcomes. GitHub scheduling and free hosting can introduce delays.

## Setup

Use Python 3.12 and a free Groq account. Create a dedicated Google Cloud project without billing, enable the Sheets API and create a service account. Share the new Sheet only with that account as editor and the intended reviewers. Create a tab named **Companies**. Paste this tab-separated header into A1.

```text
Domain	Company	Refresh	Verdict	Confidence	Reason	Follow-up	Pilot task	Pass condition	Open risk	Evidence	Updated (UTC)	Report
```

For ephemeral hosting, enable Firestore Native on the free plan, create the default database and grant the worker the Datastore User role on the dedicated project. Keep client access rules closed. For a persistent local volume, omit Firestore.

| Setting | Purpose |
| --- | --- |
| SHEET_ID | ID from the Google Sheet URL. Omit for local file mode. |
| GOOGLE_SERVICE_ACCOUNT_JSON | Entire service account JSON, stored as a runtime secret. |
| LLM_KEY | Free Groq API key. |
| LLM_MODEL | Defaults to openai/gpt-oss-120b. |
| RUN_SECRET | Random bearer token shared only with the scheduler. |
| PUBLIC_URL | App origin without trailing slash, used for links in column M. |
| FIRESTORE | Set to 1 to checkpoint to the service account project. |
| POLL_SECONDS | Defaults to 45. Minimum 20. |
| SHEET_URL | Optional. Only set when the link should appear publicly. |

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-dev.txt
python -m playwright install --with-deps --only-shell chromium
python -m pytest -q
ruff check app tests
ruff format --check app tests
# Set the above variables in a secret manager or in the shell.
python -m uvicorn app.main:app --port 7860
```

Open http://localhost:7860. To try without Google, set LLM_KEY, omit SHEET_ID and FIRESTORE and write `[["linear.app","Linear"],["example.com","Example Domain"]]` to `data/rows.json`. Local mode uses the same research code and writes results back to that file. Optional offline inference requires llama-cpp-python and MODEL_PATH pointing to a local Qwen3 4B GGUF. It uses a JSON grammar and supersedes Groq.

### Docker and deployment

```bash
docker build -t trace .
docker run --rm -p 127.0.0.1:7860:7860 -v trace-data:/srv/trace/data \
  -e SHEET_ID -e GOOGLE_SERVICE_ACCOUNT_JSON -e LLM_KEY -e RUN_SECRET \
  -e FIRESTORE -e PUBLIC_URL trace
```

**Batch deployment** — Enable GitHub Pages with Actions as source. Set SHEET_ID, GOOGLE_SERVICE_ACCOUNT_JSON and LLM_KEY as Actions secrets. Leave TRACE_URL unset. Update the Pages URL in research.yml and links in site.js for your fork. The batch image restores Firestore, processes the queue once, and exports only the UI and public JSON to Pages. The last successful deployment stays readable between runs. Run history includes up to 12 recent summaries. GitHub Actions has job-level logs.

**Continuous service** — Run the Docker image on a compatible host, or use a free Gradio ZeroGPU Space if eligible. For the latter, copy the contents of `space/` to the root of the Space and include the entire `app/` directory next to `serve.py`. Update the links in the Space card. The hosted runtime builds a container from the Gradio configuration, with Chromium installed via `packages.txt`. Set `CHROMIUM_EXECUTABLE=/usr/bin/chromium`, `FIRESTORE=1` and `PUBLIC_URL` to the app origin. Store the service account JSON, Sheet ID, Groq key and scheduler token in Space secrets using the environment variable names above. Use only a repository-scoped deployment token. No Hugging Face write token is needed at runtime.

Configure the GitHub Actions variable `TRACE_URL` with the same origin and the secret `RUN_SECRET` with the matching scheduler token. Run Scheduled research once to verify the handoff. With this variable set, the workflow calls the live worker and publishes its public state to Pages. The independent batch writer stays off. To revert, stop the live worker before removing the variable and running the batch workflow. This prevents two writers from processing the same Sheet.

### Query and trigger

```bash
curl "$TRACE_URL/healthz"
curl "$TRACE_URL/api/state"
curl "$TRACE_URL/api/companies/linear.app"
curl -X POST -H "Authorization: Bearer $RUN_SECRET" "$TRACE_URL/api/run"
```

A 202 response acknowledges a check. Poll the state endpoint for progress. The public dashboard has a 15-second cooldown and accepts no company inputs in the request. Treat the Sheet editor list as the boundary protecting free-tier usage.

## What I would change next

Collect human decisions on a small evaluation set before adjusting the confidence caps. Measure false rejections from the second review and isolate Chromium in a dedicated sandbox. At larger volumes, use a durable task queue, per-domain leases and stable row IDs. The current design deliberately targets one small reviewer Sheet.
