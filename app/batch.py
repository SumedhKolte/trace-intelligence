"""Run one scheduled batch and publish a read-only research dashboard."""

import asyncio
import os
from pathlib import Path

from .cloud import Firestore
from .pipeline import Pipeline
from .publish import publish
from .sheets import GoogleSheet


async def main():
    directory = Path(os.getenv("DATA_DIR", "data"))
    directory.mkdir(exist_ok=True)
    worker = Pipeline(directory / "batch.db", GoogleSheet(), Firestore())
    await worker.run("Schedule" if os.getenv("TRIGGER") == "schedule" else "Manual")
    if worker.issue:
        raise SystemExit("Could not reconcile the Sheet and database")
    publish(worker.state(), directory / "public")
    worker.db.close()


if __name__ == "__main__":
    asyncio.run(main())
