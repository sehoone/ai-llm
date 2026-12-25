"""code_interpreter 로컬 도구 팩토리 (ADR-0037 §1·§2).

code interpreter를 `engine/agent` 레지스트리의 일반 `ToolSpec`으로 등록한다 — 모델은
`code_interpreter(code=...)` tool_call을 뱉고, 어떤 provider든 ChatLiteLLM 함수호출로
동작한다(provider 독립). tool_call이 approval_gate/tools 노드를 통과하므로 HITL(ADR-0008)이
자동 적용된다.

세션 식별(ADR-0037 §2): tools 노드는 `handler(**args)`를 `{code}`로만 호출하므로, 레지스트리를
per-request로 조립할 때 대화 `thread_id`(체크포인터 키 — ADR-0028)를 핸들러 클로저로 캡처한다.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from src.engine.agent.registry import RiskTier, ToolSpec
from src.engine.sandbox.client import ExecResult, SandboxBusy, SandboxClient

# 플롯 등 rich output을 도메인(MinIO·아티팩트)으로 넘기는 싱크. engine은 값만 — 저장은 도메인 몫.
DisplaySink = Callable[[list[dict[str, Any]]], None]

# 내장도구 이름(assistant_item.config["tool"])과 레지스트리 도구 이름의 단일 출처.
CODE_INTERPRETER_TOOL = "code_interpreter"

_PARAMETERS = {
    "type": "object",
    "properties": {
        "code": {
            "type": "string",
            "description": "실행할 Python 코드. 결과는 stdout과 반환 표현으로 돌려받는다.",
        }
    },
    "required": ["code"],
}

_DESCRIPTION = (
    "Python 코드를 격리 샌드박스에서 실행하고 stdout·오류·결과를 돌려준다. "
    "해시·수치 계산·데이터 집계·플롯 등 '실제로 실행해야 정확한' 작업에 사용한다. "
    "같은 대화 안에서는 변수·파일 상태가 유지된다."
)


def _render(result: ExecResult) -> str:
    """ExecResult를 모델에 되돌릴 텍스트로 정규화. (displays→아티팩트는 Phase 2.)"""
    if result.status == "timeout":
        return f"[timeout] {result.stderr or '실행 시간 초과'}"
    if result.status == "error":
        return f"[error] {result.stderr or '실행 실패'}"
    parts: list[str] = []
    if result.stdout:
        parts.append(result.stdout.rstrip())
    if result.stderr:
        parts.append(f"[stderr]\n{result.stderr.rstrip()}")
    if result.displays:
        parts.append(f"[{len(result.displays)}개의 시각 출력이 생성됨]")
    return "\n".join(parts) if parts else "(출력 없음)"


def build_code_interpreter_tool(
    client: SandboxClient,
    *,
    thread_id: str,
    tenant_id: str | None = None,
    display_sink: DisplaySink | None = None,
) -> ToolSpec:
    """대화 thread에 바인딩된 code_interpreter `ToolSpec`을 만든다.

    핸들러는 `thread_id`를 클로저로 캡처해 세션을 식별하고, runner로 실행을 위임한다.
    기본 티어는 `CONFIRM`(임의 코드 = 부수효과) — 신뢰 어시스턴트는 tool_policy(tier=AUTO)로
    면제할 수 있다(도메인이 레지스트리 조립 시 risk를 AUTO로 승격).

    `display_sink`가 주어지면 실행 성공 시 생성된 rich output(플롯 등 `result.displays`)을 넘긴다
    — 도메인이 MinIO 저장·아티팩트 영속을 담당한다(ADR-0037 §6). engine은 저장을 모른다(ADR-0005).
    """

    def _handler(code: str) -> str:
        try:
            result = client.exec(session_id=thread_id, code=code, tenant=tenant_id)
        except SandboxBusy:
            return (
                "[busy] 코드 실행 자원이 혼잡합니다. 잠시 후 다시 시도하거나, "
                "코드 실행 없이 답할 수 있으면 그렇게 하세요."
            )
        if result.status == "ok" and result.displays and display_sink is not None:
            display_sink(result.displays)
        return _render(result)

    return ToolSpec(
        name=CODE_INTERPRETER_TOOL,
        description=_DESCRIPTION,
        handler=_handler,
        risk=RiskTier.CONFIRM,
        allow_edit=False,  # 실행 전 코드 수정 비허용 — 승인/거부만
        parameters=_PARAMETERS,
    )
