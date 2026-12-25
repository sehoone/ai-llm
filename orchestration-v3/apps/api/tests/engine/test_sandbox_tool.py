"""engine/sandbox code_interpreter 도구 단위 테스트 (ADR-0037).

runner 없이 도구 조립·thread_id 캡처·결과 렌더링·busy degrade를 검증한다(클라이언트는 페이크).
"""

from __future__ import annotations

from src.engine.agent.registry import RiskTier
from src.engine.sandbox import CODE_INTERPRETER_TOOL, build_code_interpreter_tool
from src.engine.sandbox.client import ExecResult, SandboxBusy


class _FakeClient:
    def __init__(self, *, result: ExecResult | None = None, exc: Exception | None = None) -> None:
        self._result = result
        self._exc = exc
        self.calls: list[tuple[str, str]] = []

    def exec(self, *, session_id: str, code: str) -> ExecResult:
        self.calls.append((session_id, code))
        if self._exc is not None:
            raise self._exc
        assert self._result is not None
        return self._result


def test_spec_metadata() -> None:
    spec = build_code_interpreter_tool(_FakeClient(result=ExecResult("ok")), thread_id="7:0")
    assert spec.name == CODE_INTERPRETER_TOOL
    assert spec.risk is RiskTier.CONFIRM  # 임의 코드 → HITL 기본
    assert spec.allow_edit is False
    assert spec.parameters is not None
    assert "code" in spec.parameters["properties"]


def test_handler_captures_thread_id_and_renders_stdout() -> None:
    client = _FakeClient(result=ExecResult("ok", stdout="1024\n"))
    spec = build_code_interpreter_tool(client, thread_id="7:0")
    out = spec.handler(code="print(2**10)")
    assert "1024" in out
    # thread_id가 클로저로 캡처돼 session_id로 전달됐는지.
    assert client.calls == [("7:0", "print(2**10)")]


def test_handler_busy_degrades() -> None:
    client = _FakeClient(exc=SandboxBusy("queue_full"))
    spec = build_code_interpreter_tool(client, thread_id="7:0")
    out = spec.handler(code="x = 1")
    assert "[busy]" in out


def test_handler_error_and_timeout() -> None:
    err = build_code_interpreter_tool(_FakeClient(result=ExecResult("error", stderr="boom")), thread_id="t")
    assert "[error]" in err.handler(code="x") and "boom" in err.handler(code="x")
    to = build_code_interpreter_tool(_FakeClient(result=ExecResult("timeout", stderr="slow")), thread_id="t")
    assert "[timeout]" in to.handler(code="x")


def test_display_sink_called_on_ok_with_displays() -> None:
    sunk: list[dict] = []
    displays = [{"mime": "image/png", "data": "QUJD"}]
    client = _FakeClient(result=ExecResult("ok", stdout="done", displays=displays))
    spec = build_code_interpreter_tool(client, thread_id="7:0", display_sink=sunk.extend)
    spec.handler(code="plot()")
    assert sunk == displays


def test_display_sink_not_called_on_failure_or_empty() -> None:
    # busy
    sunk: list[dict] = []
    busy = build_code_interpreter_tool(
        _FakeClient(exc=SandboxBusy("q")), thread_id="t", display_sink=sunk.extend
    )
    busy.handler(code="x")
    # error
    err = build_code_interpreter_tool(
        _FakeClient(result=ExecResult("error", displays=[{"mime": "image/png", "data": "x"}])),
        thread_id="t",
        display_sink=sunk.extend,
    )
    err.handler(code="x")
    # ok without displays
    ok = build_code_interpreter_tool(
        _FakeClient(result=ExecResult("ok", stdout="hi")), thread_id="t", display_sink=sunk.extend
    )
    ok.handler(code="x")
    assert sunk == []
