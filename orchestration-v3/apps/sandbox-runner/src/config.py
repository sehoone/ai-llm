"""sandbox-runner 설정 (ADR-0037 §4·§5).

env 단일 소스(ADR-0018)를 따른다 — docker는 compose가 주입, bare-metal은 ENV_FILE.
"""

from __future__ import annotations

import os

from pydantic_settings import BaseSettings, SettingsConfigDict

_ENV_FILE = os.environ.get("ENV_FILE", ".env")


class RunnerSettings(BaseSettings):
    model_config = SettingsConfigDict(env_file=_ENV_FILE, extra="ignore", env_prefix="RUNNER_")

    app_env: str = "development"
    log_level: str = "INFO"
    host: str = "0.0.0.0"  # noqa: S104 — 내부망 전용 컨테이너
    port: int = 8900

    # 실행 백엔드 (ADR-0037 §3·§4):
    #   container : 세션별 격리 컨테이너 + Jupyter 커널 (prd — 구현 TODO)
    #   subprocess: 로컬 subprocess (dev 스모크 전용, 격리 없음 — allow_unsafe 필요)
    executor: str = "container"
    allow_unsafe_subprocess: bool = False  # subprocess executor를 쓰려면 명시 opt-in

    # 격리 런타임(container executor): prd=runsc(gVisor), dev(Linux)=runc.
    container_runtime: str = "runsc"
    container_image: str = "sandbox-runtime:latest"  # numpy/pandas/matplotlib pre-baked
    container_mem_mb: int = 512
    container_cpus: float = 1.0
    container_pids_limit: int = 128
    # 내부 전용 docker 네트워크(internal=true → 인터넷 egress 차단, runner↔커널만 허용).
    # runner가 없으면 생성한다. runner 자신도 이 네트워크에 붙어 있어야 커널에 닿는다(compose).
    container_network: str = "sandbox-net"
    container_workspace_mb: int = 256   # tmpfs /workspace 크기
    container_tmp_mb: int = 64          # tmpfs /tmp 크기(connection.json·mpl 캐시)

    # 커널 ZMQ 고정 포트(컨테이너마다 독립 net namespace라 충돌 없음).
    kernel_shell_port: int = 51000
    kernel_iopub_port: int = 51001
    kernel_stdin_port: int = 51002
    kernel_control_port: int = 51003
    kernel_hb_port: int = 51004
    kernel_startup_timeout_s: float = 30.0  # 커널 ready 대기
    kernel_interrupt_grace_s: float = 2.0   # 타임아웃 인터럽트 후 drain 유예

    # 풀 매니저 (ADR-0037 §5):
    max_containers: int = 10        # K — active + warm 상한(노드 메모리 기준)
    max_sessions_per_tenant: int = 0  # per-tenant 동시 세션 상한(0=무제한). 소수 헤비유저 격리.
    warm_target: int = 2            # 유지할 유휴 예비 컨테이너 수(콜드스타트 숨김)
    idle_ttl_s: float = 600.0       # 유휴 세션 축출 임계(10분)
    sweep_interval_s: float = 30.0  # evict 스윕 주기
    queue_timeout_s: float = 10.0   # 포화 시 슬롯 대기 상한 → 초과면 503(busy)
    max_queue_depth: int = 32       # 대기열 상한 → 초과면 즉시 503

    exec_timeout_s: float = 30.0    # 단일 셀 실행 wall-clock 상한


settings = RunnerSettings()
