"""Single writer. Commit each verdict before acknowledging it in Sheets."""

import asyncio
import json
import os
import sqlite3
import time
from datetime import UTC, datetime

import httpx

from .enrich import collect, domain
from .judge import judge
from .review import original, review


def stamp():
    return datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def unpack(row):
    return tuple(str(v).strip() for v in (row + ["", "", ""])[:3])


def parse(rows):
    unique = {}
    for row in rows:
        raw, name, rev = unpack(row)
        try:
            host = domain(raw)
        except ValueError:
            continue
        unique.setdefault(host, (name[:80] or host.split(".")[0].capitalize(), rev[:64]))
    return unique


def cells(item):
    v = item.get("decision") or {}
    base = os.getenv("PUBLIC_URL", "").rstrip("/")
    sources = "\n".join(
        f"{e['id']}  {e['url']}" for e in item["evidence"] if e["id"] in v.get("citations", [])
    )
    return [
        v.get("fit", "Retry pending"),
        v["confidence"] / 100 if v else "",
        v.get("rationale", item.get("error", "")),
        v.get("question", ""),
        v.get("task", ""),
        v.get("check", ""),
        v.get("uncertainty", ""),
        sources,
        item["updated"],
        base + "/#" + item["host"] if base else "",
    ]


class Pipeline:
    def __init__(self, path, sheet, cloud=None):
        self.cloud = cloud
        self.restored = False
        self.db = sqlite3.connect(path)
        self.db.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS companies(host TEXT PRIMARY KEY, payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS outbox(host TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS history(host TEXT, captured TEXT, payload TEXT NOT NULL, PRIMARY KEY(host,captured));
        CREATE TABLE IF NOT EXISTS runs(id INTEGER PRIMARY KEY, started TEXT, trigger TEXT, status TEXT, processed INTEGER, failed INTEGER, writes INTEGER);
        UPDATE runs SET status='Interrupted' WHERE status='Running';
        """)
        self.sheet = sheet
        self.lock = asyncio.Lock()
        self.phase = "Idle"
        self.active = None
        self.last_check = None
        self.issue = ""
        self.active_hosts = set()
        self.events = []
        self.synced = set()
        self.public_excerpts = []

    def mark(self, phase):
        self.phase = phase
        self.events.append({"step": phase, "at": stamp()})

    def get(self, host):
        record = self.db.execute("SELECT payload FROM companies WHERE host=?", (host,)).fetchone()
        return json.loads(record[0]) if record else None

    def save(self, item, dirty=True):
        with self.db:
            self.db.execute(
                "INSERT OR REPLACE INTO companies VALUES (?,?)", (item["host"], json.dumps(item))
            )
            if self.cloud and dirty:
                self.db.execute("INSERT OR IGNORE INTO outbox VALUES(?)", (item["host"],))
            if item.get("decision"):
                self.db.execute(
                    "INSERT OR REPLACE INTO history VALUES (?,?,?)",
                    (item["host"], item["updated"], json.dumps(item)),
                )

    def state(self):
        items = [
            json.loads(row[0])
            for row in self.db.execute("SELECT payload,host FROM companies ORDER BY rowid DESC")
            if row[1] in self.active_hosts
        ]
        cur = self.db.execute("SELECT * FROM runs ORDER BY id DESC LIMIT 12")
        logs = [
            dict(zip([d[0] for d in cur.description], row, strict=False)) for row in cur.fetchall()
        ]
        for item in items:
            item.pop("revision", None)
            item.pop("draft", None)
            item["synced"] = item["host"] in self.synced
        return dict(
            companies=items,
            events=list(self.events),
            runs=logs,
            phase=self.phase,
            active=self.active,
            checked=self.last_check,
            issue=self.issue,
            mode="Google Sheets" if self.sheet.id else "Local workspace",
        )

    async def process(self, host, name, rev, old):
        retry = bool(old and old["revision"] == rev and old.get("error"))
        item = dict(
            host=host,
            name=name,
            revision=rev,
            evidence=[],
            gaps=[],
            attempt=old["attempt"] + 1 if retry else 1,
        )
        self.active = host
        self.synced.discard(host)
        self.events = []
        upgrade = bool(
            old
            and old["revision"] == rev
            and old.get("decision")
            and old["decision"].get("review", {}).get("version") != 2
        )
        draft = old.get("draft") if retry else original(old["decision"]) if upgrade else None
        reuse = upgrade or (retry and old["evidence"] and (draft or old["attempt"] < 4))
        self.mark("Restoring evidence" if reuse else "Reading public pages")
        try:
            if reuse:
                item["collected"] = old.get("collected", old["updated"])
                item.update(evidence=old["evidence"], gaps=old["gaps"])
            else:
                item["evidence"], item["gaps"] = await collect(host)
                item["collected"] = stamp()
            if not item["evidence"]:
                raise ValueError("No public evidence")
            self.mark("Restoring judgment" if draft else "Evaluating evidence")
            if not draft:
                draft = await judge(host, item["evidence"])
            self.mark("Checking claims")
            item["decision"] = await review(host, draft, item["evidence"])
        except Exception as exc:
            if draft:
                item["draft"] = draft
            message = (
                "No usable public page. Check the domain or try later."
                if not item["evidence"]
                else "Model unavailable or invalid citations. Evidence saved for retry."
            )
            if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 429:
                message = "Model rate limit. Evidence saved for retry."
            item.update(
                error=message,
                retryAt=time.time() + min(3600, 60 * 2 ** min(6, item["attempt"] - 1)),
            )
        self.mark("Saving for retry" if item.get("error") else "Saving decision")
        item["events"] = list(self.events)
        item["updated"] = stamp()
        self.save(item)
        return item

    async def sync(self, rows, planned):
        # Reconcile by domain, never by the original row number.
        changes = {}
        matched = set()
        for i, row in enumerate(rows, 2):
            raw, _name, rev = unpack(row)
            try:
                host = domain(raw)
            except ValueError:
                out = (
                    (["Check domain", "", "Use a public domain such as linear.app."] + [""] * 7)
                    if raw
                    else [""] * 10
                )
            else:
                item = self.get(host)
                if host not in planned or rev[:64] != planned[host][1]:
                    out = (
                        ["Check refresh", "", "Use the same refresh value for duplicate domains."]
                        + [""] * 7
                        if host in planned
                        else ["Queued"] + [""] * 9
                    )
                elif not item or item["revision"] != rev[:64]:
                    out = ["Queued"] + [""] * 9
                else:
                    out = cells(item)
                    matched.add(host)
            if (row[3:] + [""] * 10)[:10] != out:
                changes[i] = out
        await self.sheet.write(changes)
        self.synced = matched
        return len(changes)

    async def run(self, trigger):
        if self.lock.locked():
            return
        async with self.lock:
            started = stamp()
            run_id = None
            done = failed = writes = 0
            status = "Complete"
            self.events = []
            self.mark("Checking rows")
            try:
                if self.cloud and not self.restored:
                    await self.cloud.restore(self)
                    self.restored = True
                if self.cloud:
                    await self.cloud.flush(self)
                rows = await self.sheet.read()
                self.last_check = stamp()
                planned = parse(rows)
                self.active_hosts = set(planned)
                queue = []
                for host, (name, rev) in planned.items():
                    old = self.get(host)
                    if old and old["revision"] == rev:
                        if old["name"] != name:
                            old["name"] = name
                            with self.db:
                                self.db.execute(
                                    "UPDATE companies SET payload=? WHERE host=?",
                                    (json.dumps(old), host),
                                )
                        if old.get("decision", {}).get("review", {}).get("version") == 2 or (
                            old.get("error") and old["retryAt"] > time.time()
                        ):
                            continue
                    queue.append((host, name, rev, old))
                queue.sort(key=lambda q: bool(q[3] and q[3].get("error")))
                if queue or trigger != "Poll":
                    with self.db:
                        run_id = self.db.execute(
                            "INSERT INTO runs VALUES(NULL,?,?,'Running',0,0,0)", (started, trigger)
                        ).lastrowid
                for host, name, rev, old in queue[:5]:
                    # A previous company can take seconds. Do not visit a removed or replaced row.
                    if parse(rows).get(host) != (name, rev):
                        continue
                    item = await self.process(host, name, rev, old)
                    done += 1
                    failed += int(bool(item.get("error")))
                    self.mark("Syncing verdicts")
                    if self.cloud:
                        await self.cloud.flush(self)
                    rows = await self.sheet.read()
                    current = parse(rows)
                    self.active_hosts = {
                        key for key, value in planned.items() if current.get(key) == value
                    }
                    writes += await self.sync(rows, planned)
                if not queue:
                    writes = await self.sync(rows, planned)
                self.issue = ""
                if failed:
                    status = "Partial"
            except Exception as exc:
                status = "Sync failed"
                self.issue = "Sync failed. Check Sheet access, headers and database. Saved verdicts will retry automatically."
                print("Run interrupted:", type(exc).__name__, flush=True)
            finally:
                with self.db:
                    if run_id:
                        self.db.execute(
                            "UPDATE runs SET status=?,processed=?,failed=?,writes=? WHERE id=?",
                            (status, done, failed, writes, run_id),
                        )
                    elif writes or status == "Sync failed":
                        self.db.execute(
                            "INSERT INTO runs VALUES(NULL,?,?,?,?,?,?)",
                            (started, trigger, status, done, failed, writes),
                        )
                    self.db.execute("DELETE FROM runs WHERE id <= (SELECT max(id)-200 FROM runs)")
                if self.cloud and self.restored and (run_id or writes or self.issue):
                    try:
                        await self.cloud.save_runs(self.state()["runs"])
                    except Exception as exc:
                        # Audit history is best effort and must not invalidate a saved verdict.
                        print("Run summary unavailable:", type(exc).__name__, flush=True)
                if (
                    run_id
                    or writes
                    or not self.public_excerpts
                    or self.last_domains != self.active_hosts
                ):
                    self.public_excerpts = [
                        {"domain": item["host"], "quote": e["quote"], "source": e["url"]}
                        for item in self.state()["companies"]
                        for e in item["evidence"]
                    ][:1000]
                    self.last_domains = self.active_hosts.copy()
                self.events = []
                self.phase = "Idle"
                self.active = None
