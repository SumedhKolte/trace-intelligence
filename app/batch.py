"""Run one scheduled batch and publish a read-only research dashboard."""

import asyncio
import json
import os
from pathlib import Path
from shutil import copyfile

from .cloud import Firestore
from .pipeline import Pipeline
from .sheets import GoogleSheet


async def main():
    directory = Path(os.getenv("DATA_DIR", "data"))
    directory.mkdir(exist_ok=True)
    worker = Pipeline(directory / "batch.db", GoogleSheet(), Firestore())
    await worker.run("Schedule" if os.getenv("TRIGGER") == "schedule" else "Manual")
    if worker.issue:
        raise SystemExit("Could not reconcile the Sheet and database")
    state = worker.state()
    state.update(interval=900, sheet="", batch=True)
    out = directory / "public"
    out.mkdir(exist_ok=True)
    root = Path(__file__).parent / "static"
    for file in ["site.css", "site.js", "pilot.js"]:
        copyfile(root / file, out / file)
    page = (root / "index.html").read_text()
    page = page.replace("/static/", "./").replace('href="/docs"', 'href="./state.json"')
    page = page.replace('<html lang="en">', '<html lang="en" data-batch="true">')
    (out / "index.html").write_text(page)
    (out / "state.json").write_text(json.dumps(state))
    print("Published records:", len(state["companies"]))
    worker.db.close()


if __name__ == "__main__":
    asyncio.run(main())
