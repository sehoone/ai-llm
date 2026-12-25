"""실행 백엔드 (ADR-0037 §3·§4).

`Executor`는 "격리된 실행 런타임 1개"의 생성·실행·파기를 추상화한다. 풀 매니저(`pool.py`)는
이 인터페이스 위에서 세션↔런타임 매핑·warm pool·축출을 관리한다(백엔드 무관).

- `ContainerExecutor`: 세션별 격리 컨테이너(gVisor `runsc`) + IPython 커널. 커널이 호출 간
  변수·파일 상태를 유지하고 플롯을 `display_data`로 수집한다. 인터넷 egress는 internal
  docker 네트워크가 차단한다(데이터 주권). **Linux + docker(+gVisor) 필요.**
- `SubprocessExecutor`: 로컬 subprocess. **dev 스모크 전용·격리 없음** — opt-in에서만.

docker·jupyter_client는 무거운 선택적 의존이라 `ContainerExecutor` 내부에서 lazy import한다
(FakeExecutor로 테스트하는 pool 단위테스트는 이 import를 타지 않는다).
"""

from __future__ import annotations

import asyncio
import logging
import re
import secrets
import shutil
import sys
import tempfile
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Protocol

from src.schema import ExecResponse

if TYPE_CHECKING:
    from src.config import RunnerSettings

logger = logging.getLogger(__name__)

_ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")  # 트레이스백 색상 코드 제거


@dataclass(slots=True)
class ExecHandle:
    """실행 런타임 1개에 대한 백엔드 불투명 핸들(컨테이너·커널 클라이언트 등)."""

    id: str
    workdir: str | None = None
    meta: dict[str, Any] = field(default_factory=dict)


class Executor(Protocol):
    async def spawn(self) -> ExecHandle: ...
    async def run(self, handle: ExecHandle, code: str, *, timeout_s: float) -> ExecResponse: ...
    async def destroy(self, handle: ExecHandle) -> None: ...


# ──────────────────────────────────────────────────────────────────────────
# ContainerExecutor — gVisor 컨테이너 + IPython 커널 (ADR-0037 §3·§4)
# ──────────────────────────────────────────────────────────────────────────
class ContainerExecutor:
    def __init__(self, settings: RunnerSettings) -> None:
        self._cfg = settings
        self._docker: Any = None  # lazy
        self._network_ready = False

    # docker·네트워크 lazy 준비 ──────────────────────────────────────────
    def _client(self) -> Any:
        if self._docker is None:
            import docker  # lazy — 테스트/subprocess 경로는 미로딩

            self._docker = docker.from_env()
        return self._docker

    def _ensure_network(self) -> None:
        """internal 전용 네트워크 확보(인터넷 egress 차단, runner↔커널만)."""
        if self._network_ready:
            return
        client = self._client()
        name = self._cfg.container_network
        existing = client.networks.list(names=[name])
        if not existing:
            client.networks.create(name, driver="bridge", internal=True)
            logger.info("sandbox_network_created", extra={"network": name})
        self._network_ready = True

    # spawn ────────────────────────────────────────────────────────────
    async def spawn(self) -> ExecHandle:
        return await asyncio.to_thread(self._spawn_sync)

    def _spawn_sync(self) -> ExecHandle:
        self._ensure_network()
        cfg = self._cfg
        key = secrets.token_hex(32)
        ports = {
            "KERNEL_KEY": key,
            "KERNEL_SHELL_PORT": str(cfg.kernel_shell_port),
            "KERNEL_IOPUB_PORT": str(cfg.kernel_iopub_port),
            "KERNEL_STDIN_PORT": str(cfg.kernel_stdin_port),
            "KERNEL_CONTROL_PORT": str(cfg.kernel_control_port),
            "KERNEL_HB_PORT": str(cfg.kernel_hb_port),
        }
        container = self._client().containers.run(
            cfg.container_image,
            detach=True,
            runtime=cfg.container_runtime,  # runsc(gVisor) / runc(dev)
            network=cfg.container_network,  # internal → 인터넷 차단
            mem_limit=f"{cfg.container_mem_mb}m",
            nano_cpus=int(cfg.container_cpus * 1_000_000_000),
            pids_limit=cfg.container_pids_limit,
            read_only=True,  # rootfs read-only
            cap_drop=["ALL"],
            security_opt=["no-new-privileges"],
            user="1000:1000",
            tmpfs={
                "/workspace": f"rw,size={cfg.container_workspace_mb}m,uid=1000",
                "/tmp": f"rw,size={cfg.container_tmp_mb}m,uid=1000",  # noqa: S108
            },
            environment=ports,
        )
        try:
            ip = self._await_container_ip(container)
            client = self._connect_kernel(ip, key)
        except Exception:
            self._force_remove(container)
            raise
        logger.info("sandbox_container_spawned", extra={"container": container.short_id})
        return ExecHandle(id=container.id, meta={"container": container, "kernel": client})

    def _await_container_ip(self, container: Any) -> str:
        """컨테이너가 네트워크에 붙어 IP를 받을 때까지 짧게 폴링."""
        import time

        name = self._cfg.container_network
        deadline = time.monotonic() + 10.0
        while time.monotonic() < deadline:
            container.reload()
            nets = container.attrs["NetworkSettings"]["Networks"]
            ip = (nets.get(name) or {}).get("IPAddress")
            if ip:
                return str(ip)
            if container.status in {"exited", "dead"}:
                raise RuntimeError(f"sandbox 컨테이너 조기 종료: {container.short_id}")
            time.sleep(0.1)
        raise TimeoutError("sandbox 컨테이너 IP 할당 대기 초과")

    def _connect_kernel(self, ip: str, key: str) -> Any:
        from jupyter_client import BlockingKernelClient

        cfg = self._cfg
        client = BlockingKernelClient()
        client.load_connection_info(
            {
                "transport": "tcp",
                "ip": ip,
                "signature_scheme": "hmac-sha256",
                "key": key,  # 연결 정보는 str 형식(커넥션 파일 관례)
                "shell_port": cfg.kernel_shell_port,
                "iopub_port": cfg.kernel_iopub_port,
                "stdin_port": cfg.kernel_stdin_port,
                "control_port": cfg.kernel_control_port,
                "hb_port": cfg.kernel_hb_port,
            }
        )
        client.session.key = key.encode("ascii")  # HMAC 키를 컨테이너와 정확히 일치
        client.start_channels()
        client.wait_for_ready(timeout=cfg.kernel_startup_timeout_s)
        return client

    # run ──────────────────────────────────────────────────────────────
    async def run(self, handle: ExecHandle, code: str, *, timeout_s: float) -> ExecResponse:
        return await asyncio.to_thread(self._run_sync, handle, code, timeout_s)

    def _run_sync(self, handle: ExecHandle, code: str, timeout_s: float) -> ExecResponse:
        import time
        from queue import Empty

        client = handle.meta["kernel"]
        msg_id = client.execute(code, allow_stdin=False, store_history=True)
        stdout: list[str] = []
        stderr: list[str] = []
        displays: list[dict[str, Any]] = []
        status = "ok"
        deadline = time.monotonic() + timeout_s
        interrupted = False

        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                if not interrupted:
                    # 하드 타임아웃 → 커널에 SIGINT(KeyboardInterrupt) 후 짧게 drain.
                    self._interrupt(handle)
                    interrupted = True
                    status = "timeout"
                    deadline = time.monotonic() + self._cfg.kernel_interrupt_grace_s
                    continue
                break
            try:
                msg = client.get_iopub_msg(timeout=min(remaining, 1.0))
            except Empty:
                continue
            if msg.get("parent_header", {}).get("msg_id") != msg_id:
                continue  # 다른 요청의 잔여 메시지 무시
            mtype = msg["msg_type"]
            content = msg["content"]
            if mtype == "stream":
                (stdout if content.get("name") == "stdout" else stderr).append(content.get("text", ""))
            elif mtype == "execute_result":
                data = content.get("data", {})
                text = data.get("text/plain")
                if text:
                    stdout.append(text + "\n")
                self._collect_displays(data, displays)
            elif mtype == "display_data":
                self._collect_displays(content.get("data", {}), displays)
            elif mtype == "error":
                if status != "timeout":
                    status = "error"
                stderr.append(_ANSI_RE.sub("", "\n".join(content.get("traceback", []))))
            elif mtype == "status" and content.get("execution_state") == "idle":
                break

        return ExecResponse(
            status=status, stdout="".join(stdout), stderr="".join(stderr), displays=displays
        )

    @staticmethod
    def _collect_displays(data: dict[str, Any], out: list[dict[str, Any]]) -> None:
        """text/plain 외 rich output(이미지 등)을 displays로 모은다 — Phase 2에서 아티팩트화."""
        for mime, payload in data.items():
            if mime == "text/plain":
                continue
            out.append({"mime": mime, "data": payload})

    def _interrupt(self, handle: ExecHandle) -> None:
        try:
            handle.meta["container"].kill(signal="SIGINT")  # 커널(PID1)에 KeyboardInterrupt
        except Exception:  # noqa: BLE001
            logger.exception("sandbox_interrupt_failed", extra={"container": handle.id[:12]})

    # destroy ──────────────────────────────────────────────────────────
    async def destroy(self, handle: ExecHandle) -> None:
        await asyncio.to_thread(self._destroy_sync, handle)

    def _destroy_sync(self, handle: ExecHandle) -> None:
        client = handle.meta.get("kernel")
        if client is not None:
            try:
                client.stop_channels()
            except Exception:  # noqa: BLE001
                logger.exception("sandbox_kernel_stop_failed")
        container = handle.meta.get("container")
        if container is not None:
            self._force_remove(container)

    @staticmethod
    def _force_remove(container: Any) -> None:
        try:
            container.remove(force=True)
        except Exception:  # noqa: BLE001
            logger.exception("sandbox_container_remove_failed")


# ──────────────────────────────────────────────────────────────────────────
# SubprocessExecutor — dev 전용(격리 없음)
# ──────────────────────────────────────────────────────────────────────────
class SubprocessExecutor:
    """⚠️ 격리 없음. opt-in에서만. 호출 간 상태 미유지(exec마다 새 프로세스)."""

    def __init__(self) -> None:
        logger.warning("subprocess_executor_unsafe_enabled")

    async def spawn(self) -> ExecHandle:
        workdir = tempfile.mkdtemp(prefix="sbx-")
        return ExecHandle(id=workdir, workdir=workdir)

    async def run(self, handle: ExecHandle, code: str, *, timeout_s: float) -> ExecResponse:
        try:
            proc = await asyncio.create_subprocess_exec(
                sys.executable,
                "-c",
                code,
                cwd=handle.workdir,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
        except OSError as e:
            return ExecResponse(status="error", stderr=f"프로세스 기동 실패: {e}")
        try:
            stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout_s)
        except asyncio.TimeoutError:
            proc.kill()
            return ExecResponse(status="timeout", stderr="실행 시간이 초과되었습니다.")
        status = "ok" if proc.returncode == 0 else "error"
        return ExecResponse(
            status=status,
            stdout=stdout.decode(errors="replace"),
            stderr=stderr.decode(errors="replace"),
        )

    async def destroy(self, handle: ExecHandle) -> None:
        if handle.workdir:
            shutil.rmtree(handle.workdir, ignore_errors=True)


def build_executor(settings: RunnerSettings) -> Executor:
    """설정에 따라 executor를 고른다. subprocess는 allow_unsafe opt-in 필수."""
    if settings.executor == "subprocess":
        if not settings.allow_unsafe_subprocess:
            raise RuntimeError(
                "RUNNER_EXECUTOR=subprocess는 격리가 없어 위험합니다. "
                "dev에서만 RUNNER_ALLOW_UNSAFE_SUBPROCESS=true로 명시 허용하세요."
            )
        return SubprocessExecutor()
    return ContainerExecutor(settings)
