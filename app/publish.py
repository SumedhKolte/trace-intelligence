"""Build a static snapshot from public worker data using only the standard library."""

import json
import os
import sys
from pathlib import Path
from shutil import copyfile


def publish(state, out, live=""):
    state = dict(state)
    state.update(interval=900, sheet="", batch=True, live=live)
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


if __name__ == "__main__":
    state = json.loads(Path(sys.argv[1]).read_text())
    publish(state, Path("public"), os.environ["TRACE_URL"])
