"""sandbox-runtime 컨테이너 엔트리포인트 — IPython 커널 기동 (ADR-0037).

runner가 생성한 접속 정보(서명 키·고정 포트)를 env로 받아 connection.json을 쓰고 ipykernel을
띄운다. 커널은 컨테이너 안에서 0.0.0.0에 바인딩되고, runner는 내부 전용 docker 네트워크의
컨테이너 IP로 ZMQ 채널에 연결한다(인터넷 egress는 internal 네트워크가 차단).

env (runner가 주입):
  KERNEL_KEY           HMAC-SHA256 서명 키(runner와 공유)
  KERNEL_SHELL_PORT, KERNEL_IOPUB_PORT, KERNEL_STDIN_PORT,
  KERNEL_CONTROL_PORT, KERNEL_HB_PORT   고정 ZMQ 포트
"""

from __future__ import annotations

import json
import os
import runpy
import sys

_CONNECTION_PATH = "/tmp/connection.json"  # noqa: S108 — 컨테이너 내부 tmpfs


def _write_connection_file() -> str:
    info = {
        "transport": "tcp",
        "ip": "0.0.0.0",  # noqa: S104 — 격리된 컨테이너 내부, 내부망만 접근
        "signature_scheme": "hmac-sha256",
        "key": os.environ["KERNEL_KEY"],
        "shell_port": int(os.environ["KERNEL_SHELL_PORT"]),
        "iopub_port": int(os.environ["KERNEL_IOPUB_PORT"]),
        "stdin_port": int(os.environ["KERNEL_STDIN_PORT"]),
        "control_port": int(os.environ["KERNEL_CONTROL_PORT"]),
        "hb_port": int(os.environ["KERNEL_HB_PORT"]),
        "kernel_name": "python3",
    }
    with open(_CONNECTION_PATH, "w", encoding="utf-8") as f:
        json.dump(info, f)
    return _CONNECTION_PATH


def main() -> None:
    conn = _write_connection_file()
    # ipykernel_launcher를 이 프로세스로 교체(PID 1 유지 → SIGINT 인터럽트가 커널에 전달).
    sys.argv = ["ipykernel_launcher", "-f", conn]
    runpy.run_module("ipykernel_launcher", run_name="__main__", alter_sys=True)


if __name__ == "__main__":
    main()
