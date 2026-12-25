"""사내 격리 샌드박스 — code interpreter 로컬 도구 (ADR-0037).

`engine/sandbox`는 코드 실행을 **api 프로세스 밖의 sandbox-runner**에 HTTP로 위임하는 얇은
클라이언트 + `code_interpreter` 도구 팩토리다. engine 경계(ADR-0005): `SandboxConfig` 값만
사용 — domains·DB·FastAPI 비의존. runner는 import하지 않고 HTTP로만 대화한다.
"""

from __future__ import annotations

from src.engine.sandbox.client import ExecResult, SandboxClient, SandboxConfig
from src.engine.sandbox.tool import CODE_INTERPRETER_TOOL, build_code_interpreter_tool

__all__ = [
    "CODE_INTERPRETER_TOOL",
    "ExecResult",
    "SandboxClient",
    "SandboxConfig",
    "build_code_interpreter_tool",
]
