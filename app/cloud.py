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
