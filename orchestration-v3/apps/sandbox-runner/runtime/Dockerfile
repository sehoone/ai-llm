# sandbox-runtime (ADR-0037) — 실제 코드가 실행되는 격리 샌드박스 이미지.
# runner가 이 이미지로 세션별 컨테이너를 gVisor(runsc)에서 띄운다. 네트워크는 internal 전용
# (인터넷 egress 차단), read-only rootfs + tmpfs /workspace, non-root.
#
# 빌드:  docker build -t sandbox-runtime:latest apps/sandbox-runner/runtime
# 라이브러리는 pre-bake(핀 고정) — 런타임에 네트워크가 없으므로 pip 설치 불가.
FROM python:3.13-slim

# 분석 상용 라이브러리 pre-bake (핀 고정). 필요 라이브러리는 여기서 추가.
RUN pip install --no-cache-dir \
    "ipykernel==6.29.5" \
    "numpy==2.1.3" \
    "pandas==2.2.3" \
    "matplotlib==3.9.2" \
    "scipy==1.14.1"

# matplotlib: ipykernel inline 백엔드로 plt.show()가 PNG를 display_data(iopub)로 발행하게 한다.
# (Agg는 헤드리스지만 show()가 no-op이라 display가 안 잡힘 — ADR-0037 Phase 2 플롯 캡처에 필수.)
# 캐시/설정 경로는 read-only rootfs라 tmpfs로.
ENV MPLBACKEND=module://matplotlib_inline.backend_inline \
    MPLCONFIGDIR=/tmp/mpl \
    HOME=/workspace \
    PYTHONDONTWRITEBYTECODE=1

COPY launch_kernel.py /opt/launch_kernel.py

# non-root (uid 1000). rootfs는 runner가 read-only로 마운트, /workspace·/tmp만 tmpfs 쓰기.
RUN useradd -u 1000 -m sandbox
USER 1000

WORKDIR /workspace
ENTRYPOINT ["python", "/opt/launch_kernel.py"]
