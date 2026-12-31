import asyncio
import hmac
import os
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .cloud import Firestore
from .pipeline import Pipeline
from .sheets import GoogleSheet, LocalSheet

ROOT = Path(__file__).parent / "static"
INTERVAL = max(20, int(os.getenv("POLL_SECONDS", "45")))


async def watch(worker):
    while True:
        await worker.run("Poll")
        await asyncio.sleep(INTERVAL)


@asynccontextmanager
async def lifespan(app):
    data = Path(os.getenv("DATA_DIR", "data"))
    data.mkdir(exist_ok=True, parents=True)
    if os.getenv("SHEET_ID"):
        sheet = GoogleSheet()
    else:
        source = data / "rows.json"
        if not source.exists():
            source.write_text("[]")
        sheet = LocalSheet(source)
    worker = Pipeline(
        data / "trace.db", sheet, Firestore() if os.getenv("FIRESTORE") == "1" else None
    )
    app.state.worker = worker
    app.state.last = -100.0
    app.state.manual = None
    task = asyncio.create_task(watch(worker))
    try:
        yield
    finally:
        tasks = [t for t in [task, app.state.manual] if t]
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        worker.db.close()


app = FastAPI(title="Trace", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=ROOT), name="static")


@app.get("/", include_in_schema=False)
def home():
    return FileResponse(
        ROOT / "index.html",
        headers={
            "Cache-Control": "no-cache",
            "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; object-src 'none'",
        },
    )


@app.get("/healthz")
async def health():
    worker = app.state.worker
    return dict(
        status="degraded" if worker.issue else "ok", phase=worker.phase, checked=worker.last_check
    )


@app.get("/api/state")
async def state():
    worker = app.state.worker
    return {
        **worker.state(),
        "interval": INTERVAL,
        "sheet": os.getenv("SHEET_URL", ""),
        "explorer": getattr(app.state, "explorer", False),
    }


@app.get("/api/companies/{domain}")
async def detail(domain: str):
    for item in app.state.worker.state()["companies"]:
        if item["host"] == domain:
            return item
    raise HTTPException(404, "Domain is absent from this Sheet")


@app.post("/api/run", status_code=202)
async def run(request: Request):
    worker = app.state.worker
    token = os.getenv("RUN_SECRET", "")
    auth = request.headers.get("authorization", "")
    if auth and (not token or not hmac.compare_digest(auth.encode(), ("Bearer " + token).encode())):
        raise HTTPException(401, "Invalid automation credential")
    if worker.lock.locked() or (app.state.manual and not app.state.manual.done()):
        return {"status": "Already running"}
    if not auth:
        if request.headers.get("x-trace") != "dashboard":
            raise HTTPException(403, "Use the dashboard")
        if time.monotonic() - app.state.last < 15:
            raise HTTPException(429, "Please wait 15 seconds between checks.")
        app.state.last = time.monotonic()
    app.state.manual = asyncio.create_task(worker.run("GitHub" if auth else "Dashboard"))
    return {"status": "Started"}
