"""Firestore checkpoints for single-instance hosts with disposable local disks."""

import asyncio
import json
import os

import httpx
from google.auth.transport.requests import Request
from google.oauth2.service_account import Credentials


class Firestore:
    def __init__(self):
        info = json.loads(os.environ["GOOGLE_SERVICE_ACCOUNT_JSON"])
        self.creds = Credentials.from_service_account_info(
            info, scopes=["https://www.googleapis.com/auth/datastore"]
        )
        self.base = f"https://firestore.googleapis.com/v1/projects/{info['project_id']}/databases/(default)/documents/companies"

        self.runs_url = self.base.rsplit("/", 1)[0] + "/audit/recent"

    async def save_runs(self, runs):
        # A small ring of anonymous counters survives replacement of the container.
        async with httpx.AsyncClient(timeout=10) as client:
            await self.request(
                client, self.runs_url, {"fields": {"runs": {"stringValue": json.dumps(runs[:12])}}}
            )

    async def restore_runs(self, client, worker):
        if worker.db.execute("SELECT 1 FROM runs LIMIT 1").fetchone():
            return
        try:
            doc = await self.request(client, self.runs_url)
            rows = json.loads(doc["fields"]["runs"]["stringValue"])
            with worker.db:
                worker.db.executemany(
                    "INSERT INTO runs(started,trigger,status,processed,failed,writes) VALUES (:started,:trigger,:status,:processed,:failed,:writes)",
                    reversed(rows[:12]),
                )
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code != 404:
                print("Run history unavailable:", exc.response.status_code, flush=True)

    async def request(self, client, url, body=None, params=None):
        if not self.creds.valid:
            await asyncio.wait_for(asyncio.to_thread(self.creds.refresh, Request()), 25)
        response = await client.request(
            "PATCH" if body else "GET",
            url,
            json=body,
            params=params,
            headers={"Authorization": "Bearer " + self.creds.token},
        )
        return response.raise_for_status().json()

    async def restore(self, worker):
        async with httpx.AsyncClient(timeout=15) as client:
            await self.restore_runs(client, worker)
            params = {"pageSize": 100}
            while True:
                data = await self.request(client, self.base, params=params)
                for document in data.get("documents", []):
                    item = json.loads(document["fields"]["payload"]["stringValue"])
                    old = worker.get(item["host"])
                    if not old or old["updated"] < item["updated"]:
                        worker.save(item, dirty=False)
                if not data.get("nextPageToken"):
                    break
                params["pageToken"] = data["nextPageToken"]

    async def flush(self, worker):
        async with httpx.AsyncClient(timeout=15) as client:
            for (host,) in worker.db.execute("SELECT host FROM outbox").fetchall():
                item = worker.get(host)
                await self.request(
                    client,
                    self.base + "/" + host,
                    {
                        "fields": {
                            "payload": {"stringValue": json.dumps(item)},
                            "updated": {"timestampValue": item["updated"]},
                            "fit": {"stringValue": item.get("decision", {}).get("fit", "Retry")},
                        }
                    },
                )
                with worker.db:
                    worker.db.execute("DELETE FROM outbox WHERE host=?", (host,))
