"""chat `_chunk_code_calls` — 호스티드 code interpreter 실행 블록 추출 (ADR-0036 2단계).

azure Responses astream이 싣는 `code_interpreter_call` content 블록에서 실행 코드만
뽑아 SSE `code_execution`으로 흘리기 위한 파서. 텍스트·비대상 청크는 무시해야 한다.
"""

from __future__ import annotations

from langchain_core.messages import AIMessage, HumanMessage

from src.domains.chat.service import _chunk_code_calls


def _msg(content: object) -> tuple:
    # stream_mode="messages" 조각 형태: (message_chunk, metadata)
    return (AIMessage(content=content), {})


def test_extracts_code_interpreter_call() -> None:
    block = {
        "id": "ci_abc",
        "code": "import hashlib\nprint(1)",
        "container_id": "cntr_x",
        "status": "completed",
        "type": "code_interpreter_call",
        "index": 0,
    }
    calls = _chunk_code_calls(_msg([block]))
    assert calls == [{"id": "ci_abc", "code": "import hashlib\nprint(1)", "status": "completed"}]


def test_mixed_blocks_returns_only_code_calls() -> None:
    content = [
        {"type": "text", "text": "The answer is"},
        {"type": "code_interpreter_call", "id": "ci_1", "code": "x=1", "status": "in_progress"},
    ]
    calls = _chunk_code_calls(_msg(content))
    assert calls == [{"id": "ci_1", "code": "x=1", "status": "in_progress"}]


def test_text_only_chunk_returns_empty() -> None:
    assert _chunk_code_calls(_msg([{"type": "text", "text": "hi"}])) == []


def test_str_content_returns_empty() -> None:
    assert _chunk_code_calls(_msg("plain text")) == []


def test_non_ai_message_returns_empty() -> None:
    assert _chunk_code_calls((HumanMessage(content="hi"), {})) == []


def test_malformed_chunk_returns_empty() -> None:
    assert _chunk_code_calls(None) == []
    assert _chunk_code_calls("nope") == []
