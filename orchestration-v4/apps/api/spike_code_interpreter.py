"""Spike: Azure Responses API + 호스티드 code_interpreter 실동작 검증 (ADR-0036 0단계).

목적: langchain-openai `AzureChatOpenAI(use_responses_api=True)`에 code_interpreter 호스티드
도구를 바인딩했을 때, 모델이 샌드박스에서 **실제로 코드를 실행**하는지 확인한다. 알려진
"Unsupported data type" 버그(langchain#31653)가 현재 버전에서 재현되는지도 함께 본다.

검증 질의: 문자열 "ci-test-20261224"의 SHA-256. 모델은 이 값을 암산할 수 없으므로,
응답에 **정답 해시가 들어 있으면 = 샌드박스에서 코드가 실제 실행된 증거**다. 없으면 환각(미실행).

실행 (uv가 PATH에 있는 사용자):
  # Azure 좌표 = llm_resource 행과 동일(api_base·api_key·api_version·deployment_name)
  export AZURE_OPENAI_ENDPOINT=https://<your>.openai.azure.com
  export AZURE_OPENAI_API_KEY=...
  export AZURE_OPENAI_API_VERSION=2025-03-01-preview   # Responses 지원 버전
  export AZURE_OPENAI_DEPLOYMENT=<deployment-name>
  uv run --project apps/api python apps/api/spike_code_interpreter.py

PowerShell이면:
  $env:AZURE_OPENAI_ENDPOINT='https://<your>.openai.azure.com'  # 등으로 설정

이 스크립트는 **임시 검증물**이다 — 결과 확인 후 삭제한다(ADR-0036 본구현 커밋 전).
"""

from __future__ import annotations

import asyncio
import hashlib
import os
import sys

# 우리가 독립적으로 계산한 정답(= Bash python hashlib와 동일). 모델 응답과 대조한다.
EXPECTED = hashlib.sha256(b"ci-test-20261224").hexdigest()

PROMPT = (
    "Use the code interpreter tool to compute the SHA-256 hex digest of the exact "
    "ASCII string ci-test-20261224 (16 characters, no quotes, no surrounding "
    "whitespace or newline). Actually run Python (hashlib) in the sandbox — do not "
    "guess. Report only the resulting 64-character lowercase hex digest."
)

_ENV_KEYS = (
    "AZURE_OPENAI_ENDPOINT",
    "AZURE_OPENAI_API_KEY",
    "AZURE_OPENAI_API_VERSION",
    "AZURE_OPENAI_DEPLOYMENT",
)


def _require_env() -> dict[str, str]:
    missing = [k for k in _ENV_KEYS if not os.environ.get(k)]
    if missing:
        print(f"[FAIL] 환경변수 누락: {', '.join(missing)}")
        print("       파일 상단 docstring의 export 예시대로 Azure 좌표를 설정한 뒤 재실행하세요.")
        sys.exit(2)
    return {k: os.environ[k] for k in _ENV_KEYS}


def _build_model(env: dict[str, str]):
    try:
        from langchain_openai import AzureChatOpenAI
    except ImportError:
        print("[FAIL] langchain-openai 미설치.")
        print("       `uv add --project apps/api langchain-openai` 후 재시도하세요.")
        sys.exit(2)

    model = AzureChatOpenAI(
        azure_endpoint=env["AZURE_OPENAI_ENDPOINT"],
        api_key=env["AZURE_OPENAI_API_KEY"],
        api_version=env["AZURE_OPENAI_API_VERSION"],
        azure_deployment=env["AZURE_OPENAI_DEPLOYMENT"],
        use_responses_api=True,  # ← 핵심: Chat Completions가 아닌 Responses API 경로
        streaming=True,
    )
    # 호스티드 도구 — Azure가 자기 샌드박스 컨테이너에서 코드를 실행한다(서버사이드).
    return model.bind_tools([{"type": "code_interpreter", "container": {"type": "auto"}}])


def _extract_text(content) -> str:
    """AIMessage content에서 텍스트만 추출 (str 또는 블록 리스트)."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(
            str(p.get("text", ""))
            for p in content
            if isinstance(p, dict) and p.get("type") == "text"
        )
    return str(content)


def _verdict(label: str, text: str) -> bool:
    ok = EXPECTED in text.lower()
    print(f"\n[{label}] 정답 해시 : {EXPECTED}")
    print(f"[{label}] 응답 포함 : {'예 ✅ (코드 실제 실행됨)' if ok else '아니오 ❌ (환각/미실행)'}")
    return ok


def _run_sync(model) -> str:
    from langchain_core.messages import HumanMessage

    print("\n── invoke (동기) ──")
    resp = model.invoke([HumanMessage(content=PROMPT)])
    text = _extract_text(resp.content)
    print(text)
    return text


async def _run_stream(model) -> str:
    from langchain_core.messages import HumanMessage

    print("\n── astream (스트리밍 — ADR-0011 계약 검증) ──")
    buf: list[str] = []
    async for chunk in model.astream([HumanMessage(content=PROMPT)]):
        piece = _extract_text(chunk.content)
        if piece:
            buf.append(piece)
            print(piece, end="", flush=True)
    print()
    return "".join(buf)


async def main() -> int:
    env = _require_env()
    print(f"대상 deployment : {env['AZURE_OPENAI_DEPLOYMENT']}")
    print(f"api_version     : {env['AZURE_OPENAI_API_VERSION']}")
    model = _build_model(env)

    try:
        sync_text = _run_sync(model)
    except Exception as e:  # noqa: BLE001 — spike: 예외 유형을 그대로 진단에 노출
        print(f"\n[FAIL] invoke 예외: {type(e).__name__}: {e}")
        if "Unsupported data type" in str(e):
            print("       → langchain#31653 재현. 설계 폴백(LiteLLM 프록시+e2b) 검토 필요.")
        return 1
    sync_ok = _verdict("invoke", sync_text)

    try:
        stream_text = await _run_stream(model)
    except Exception as e:  # noqa: BLE001
        print(f"\n[FAIL] astream 예외: {type(e).__name__}: {e}")
        return 1
    stream_ok = _verdict("astream", stream_text)

    print("\n═══════════ 결과 ═══════════")
    print(f"invoke  : {'PASS ✅' if sync_ok else 'FAIL ❌'}")
    print(f"astream : {'PASS ✅' if stream_ok else 'FAIL ❌'}")
    both = sync_ok and stream_ok
    print(
        "\n종합: "
        + (
            "✅ 설계 A(Azure 호스티드 컨테이너) 그대로 진행 가능 — ADR-0036 확정."
            if both
            else "⚠️ Azure 호스티드 경로에 문제 — 폴백(LiteLLM+e2b) 검토 필요."
        )
    )
    return 0 if both else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
