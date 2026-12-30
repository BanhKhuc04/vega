# vega-voice: edge-tts natural voice (brief 0030), Piper text-to-speech offline as fallback (M5). Build context is the repository root:
#   docker build -f voice/Dockerfile -t vega-voice .
FROM python:3.12.16-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76
# arm64 (Pi) and amd64 wheels exist for piper-tts and onnxruntime: nothing to compile
RUN pip install --no-cache-dir piper-tts==1.8.0
# brief 0030: Microsoft's natural voice HoaiMy, no key (pure Python); Piper reads when it fails
RUN pip install --no-cache-dir edge-tts==7.4.2
# the voices are baked into the image (~130 MB): the Pi speaks without internet
RUN python -m piper.download_voices --data-dir /voices vi_VN-vais1000-medium en_US-lessac-medium
COPY voice/server.py voice/spoken.py /app/
USER nobody
ENV VOICE_DIR=/voices PORT=5002 PYTHONUNBUFFERED=1
EXPOSE 5002
HEALTHCHECK --interval=30s --timeout=3s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:5002/health')"
CMD ["python", "/app/server.py"]
