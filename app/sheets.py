import asyncio
import json
import os
from pathlib import Path

import httpx
from google.auth.transport.requests import Request
from google.oauth2.service_account import Credentials

HEADER = [
    "Domain",
    "Company",
    "Refresh",
    "Verdict",
    "Confidence",
    "Reason",
    "Follow-up",
    "Pilot task",
    "Pass condition",
    "Open risk",
    "Evidence",
    "Updated (UTC)",
    "Report",
]
TAB = "Companies"
LIMIT = 500


class GoogleSheet:
    def __init__(self):
        self.id = os.environ["SHEET_ID"]
        self.url = f"https://sheets.googleapis.com/v4/spreadsheets/{self.id}"
        self.creds = Credentials.from_service_account_info(
            json.loads(os.environ["GOOGLE_SERVICE_ACCOUNT_JSON"]),
            scopes=["https://www.googleapis.com/auth/spreadsheets"],
        )

    async def request(self, suffix, body=None):
        if not self.creds.valid:
            await asyncio.wait_for(asyncio.to_thread(self.creds.refresh, Request()), 25)
        async with httpx.AsyncClient(timeout=12) as client:
            for attempt in range(3):
                r = await client.request(
                    "GET" if body is None else "POST",
                    self.url + suffix,
                    json=body,
                    headers={"Authorization": "Bearer " + self.creds.token},
                )
                if r.status_code not in (429, 500, 502, 503, 504) or attempt == 2:
                    return r.raise_for_status().json()
                await asyncio.sleep(2**attempt)

    async def read(self):
        values = (
            await self.request(f"/values/{TAB}!A1:M{LIMIT + 1}?valueRenderOption=UNFORMATTED_VALUE")
        ).get("values", [])
        if not values or values[0] != HEADER:
            raise ValueError("Unexpected columns")
        return values[1:]

    async def write(self, changes):
        if not changes:
            return
        if not hasattr(self, "tab_id"):
            tabs = await self.request("?fields=sheets(properties(sheetId,title))")
            self.tab_id = next(
                t["properties"]["sheetId"]
                for t in tabs["sheets"]
                if t["properties"]["title"] == TAB
            )
        requests = []
        for i, row in changes.items():
            cells = []
            for j, value in enumerate(row):
                # Explicit typed values prevent even formula-like model text from executing.
                cell = {
                    "userEnteredValue": {"numberValue": value}
                    if isinstance(value, (float, int))
                    else {"stringValue": value},
                    "userEnteredFormat": {"verticalAlignment": "MIDDLE", "wrapStrategy": "WRAP"},
                }
                if j == 1:
                    cell["userEnteredFormat"]["numberFormat"] = {"type": "PERCENT", "pattern": "0%"}
                cells.append(cell)
            requests.append(
                {
                    "updateCells": {
                        "start": {"sheetId": self.tab_id, "rowIndex": i - 1, "columnIndex": 3},
                        "rows": [{"values": cells}],
                        "fields": "userEnteredValue,userEnteredFormat(verticalAlignment,wrapStrategy,numberFormat)",
                    }
                }
            )
        requests.append(
            {
                "autoResizeDimensions": {
                    "dimensions": {
                        "sheetId": self.tab_id,
                        "dimension": "ROWS",
                        "startIndex": min(changes) - 1,
                        "endIndex": max(changes),
                    }
                }
            }
        )
        await self.request(":batchUpdate", {"requests": requests})


class LocalSheet:
    """An explicitly local adapter for offline development and automated tests."""

    id = None

    def __init__(self, path):
        self.path = Path(path)

    async def read(self):
        return json.loads(self.path.read_text())[:LIMIT]

    async def write(self, changes):
        if not changes:
            return
        rows = await self.read()
        for i, values in changes.items():
            rows[i - 2] = (rows[i - 2] + [""] * 3)[:3] + values
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(rows, indent=2))
        tmp.replace(self.path)
