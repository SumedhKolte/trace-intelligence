FROM python:3.12-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PLAYWRIGHT_BROWSERS_PATH=/opt/chromium HOME=/home/trace
WORKDIR /srv/trace
COPY requirements.txt .
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1
RUN pip install --no-cache-dir -r requirements.txt && playwright install --with-deps --only-shell chromium && \
    useradd -m -u 1000 trace && mkdir /srv/trace/data && chown trace:trace /srv/trace/data && chmod -R a+rX /opt/chromium
COPY app app
USER trace
EXPOSE 7860
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:7860/healthz',timeout=4)"
CMD ["python","-m","uvicorn","app.main:app","--host","0.0.0.0","--port","7860","--workers","1"]
