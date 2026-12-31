"""Gradio ZeroGPU semantic search over the same public evidence as Trace."""

import os

import gradio as gr
import spaces
import torch
import uvicorn
from transformers import AutoModel, AutoTokenizer

from app.main import app

MODEL = "sentence-transformers/all-MiniLM-L6-v2"
tokenizer = AutoTokenizer.from_pretrained(MODEL)
encoder = AutoModel.from_pretrained(MODEL, use_safetensors=True).eval().to("cuda")


@spaces.GPU(duration=12)
def rank(query, quotes):
    """Batch sentence embeddings and rank by cosine similarity."""
    with torch.inference_mode():
        vectors = []
        texts = [query, *quotes]
        for start in range(0, len(texts), 64):
            batch = tokenizer(
                texts[start : start + 64],
                padding=True,
                truncation=True,
                max_length=128,
                return_tensors="pt",
            ).to("cuda")
            words = encoder(**batch).last_hidden_state
            weights = batch.attention_mask.unsqueeze(-1)
            vectors.append((words * weights).sum(1) / weights.sum(1).clamp(min=1))
        unit = torch.nn.functional.normalize(torch.cat(vectors), dim=1)
        return (unit[1:] @ unit[0]).cpu().tolist()


def search(query):
    records = app.state.worker.public_excerpts
    query = query.strip()[:160]
    if not query or not records:
        return []
    scores = rank(query, [r["quote"] for r in records])
    hits = sorted(zip(scores, records, strict=True), key=lambda pair: -pair[0])
    return [{"similarity": round(score, 3), **row} for score, row in hits[:10]]


with gr.Blocks(title="Trace · Evidence explorer") as explorer:
    gr.Markdown(
        "# Search saved evidence\nFind passages by meaning across up to 1,000 public excerpts. Similarity measures relevance to your query. It does not change any verdict."
    )
    query = gr.Textbox(
        label="What workflow should an agent perform?",
        placeholder="Reschedule a meeting",
        max_lines=1,
    )
    submit = gr.Button("Search evidence")
    results = gr.JSON(label="Closest excerpts")
    submit.click(search, inputs=query, outputs=results, api_name="search")


if __name__ == "__main__":
    app.state.explorer = True
    service = gr.mount_gradio_app(
        app, explorer, path="/explore", ssr_mode=False, blocked_paths=[os.path.abspath("data")]
    )
    port = int(os.environ.get("GRADIO_SERVER_PORT", "7860"))
    print("Starting Trace on assigned port", port, flush=True)
    uvicorn.run(service, host="0.0.0.0", port=port)
