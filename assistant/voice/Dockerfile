FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 OMP_NUM_THREADS=1 \
    OTEL_SDK_DISABLED=true HOME=/home/voice
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 assistant-worker \
    && useradd --uid 10001 --gid 10001 --home-dir /home/voice --create-home assistant-worker
COPY requirements.lock .
RUN pip install --no-cache-dir -r requirements.lock && pip check
ARG WITH_VOSK=false
COPY requirements-vosk.lock .
RUN if [ "$WITH_VOSK" = true ]; then pip install --no-cache-dir -c requirements.lock -r requirements-vosk.lock && pip check; fi
COPY bridge.py local_stt.py providers.py worker.py ./
USER 10001:10001
HEALTHCHECK --interval=30s --timeout=4s --start-period=45s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8081/', timeout=3).close()"
CMD ["python", "worker.py", "start"]
