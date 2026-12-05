# syntax=docker/dockerfile:1.7
# FastAPI analytics/geospatial service (stateless). Build context = repository root.
FROM python:3.13-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /srv
COPY apps/property-analytics/requirements.txt ./
# Debian security updates published after the base image was built.
# test-only packages (pytest, httpx) are not needed at runtime; pip itself is removed afterwards (it bundles vulnerable libraries).
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/* \
 && grep -viE '^(pytest|httpx)==' requirements.txt > runtime-requirements.txt \
 && pip install -r runtime-requirements.txt \
 && pip uninstall -y pip \
 && useradd --system --uid 10001 --no-create-home app
COPY apps/property-analytics/app ./app
USER 10001
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=5   CMD ["python", "-c", "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/ready', timeout=2).status == 200 else 1)"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
