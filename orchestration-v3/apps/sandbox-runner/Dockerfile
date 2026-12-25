# sandbox-runner (ADR-0037) — 세션별 격리 코드 실행 서비스.
# ⚠️ 이 이미지는 "runner"(오케스트레이터)다. 실제 코드가 실행되는 샌드박스 런타임 이미지
#    (sandbox-runtime: numpy/pandas/matplotlib pre-baked)는 별도로 빌드한다 — RUNNER_CONTAINER_IMAGE.
# ⚠️ 프로덕션은 ContainerExecutor(gVisor runsc) 필수. subprocess executor는 dev 스모크 전용.
FROM python:3.13-slim

WORKDIR /app

# uv 설치 (워크스페이스 표준 도구)
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

COPY pyproject.toml ./
RUN uv sync --no-dev

COPY src ./src

# runner가 컨테이너를 spawn하려면 docker 소켓 접근이 필요하다(compose에서 /var/run/docker.sock 마운트).
EXPOSE 8900
CMD ["uv", "run", "uvicorn", "src.main:app", "--host", "0.0.0.0", "--port", "8900"]
