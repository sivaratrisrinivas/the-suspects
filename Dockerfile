# The Suspects: single container (FastAPI + DuckDB + static web UI).
# Works on Hugging Face Spaces Docker SDK (port 7860) and any container host.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=7860

WORKDIR /app

COPY requirements.txt ./
RUN pip install -r requirements.txt

COPY src/ src/
COPY web/ web/
COPY scripts/ scripts/
COPY data/cases/ data/cases/

# The answer key (data/private_answers.json) is never committed. Build it inside the image
# from the public RCAEval dataset, then drop the raw download (it holds real folder names).
RUN python scripts/load_cases.py && rm -rf data/raw \
    && test -f data/private_answers.json

# Run as a non-root user (Hugging Face Spaces runs containers as uid 1000).
RUN useradd -m -u 1000 appuser && chown -R appuser /app
USER appuser

EXPOSE 7860
CMD ["sh", "-c", "exec uvicorn server:app --app-dir src --host 0.0.0.0 --port ${PORT:-7860}"]
