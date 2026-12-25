"""Azure Responses API 어댑터 — 호스티드 내장도구 (ADR-0036).

`provider == "azure"` + 내장도구(`builtin_tools`)가 요청된 경우에만, `ChatLiteLLM`(Chat
Completions) 대신 `langchain-openai`의 `AzureChatOpenAI(use_responses_api=True)`로 조립한다.
`code_interpreter` 같은 호스티드 도구는 **Azure 샌드박스 컨테이너에서 서버사이드로 실행**되므로
로컬 도구 레지스트리(`engine/agent`)·HITL 게이트(ADR-0008) 밖이다.

engine 경계(ADR-0005): `LlmConfig` 값만 사용 — DB·domains·FastAPI 비의존. azure 좌표(endpoint·
key·api_version·deployment)는 도메인이 `llm_resource` 행에서 해석해 주입한다.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any
from urllib.parse import urlsplit

from src.engine.llm.config import LlmConfig
from src.engine.llm.model import LlmChatModel

# 내장도구 이름 → Responses 호스티드 도구 스펙. 미지원 이름은 무시(degrade).
_HOSTED_TOOL_SPECS: dict[str, dict[str, Any]] = {
    "code_interpreter": {"type": "code_interpreter", "container": {"type": "auto"}},
}


def supported_builtin_tools() -> frozenset[str]:
    """지원하는 Responses 호스티드 내장도구 이름 집합(도메인 검증·UI 노출용)."""
    return frozenset(_HOSTED_TOOL_SPECS)


def _azure_endpoint(api_base: str) -> str:
    """`azure_endpoint`용 bare endpoint(scheme+host)로 정규화.

    `llm_resource.api_base`는 `https://host/openai/deployments/<dep>/chat/completions?...`
    전체 URL로 등록돼 있을 수 있다(ChatLiteLLM은 전체 URL을 관용 처리하나, `AzureChatOpenAI`는
    `azure_endpoint`에 **base만** 요구 → 경로가 붙으면 400). 경로·쿼리를 떼고 `scheme://host`만
    남긴다. 이미 bare면 그대로(trailing slash만 제거).
    """
    parts = urlsplit(api_base)
    if parts.scheme and parts.netloc:
        return f"{parts.scheme}://{parts.netloc}"
    return api_base.rstrip("/")


def _build_responses_llm(config: LlmConfig) -> Any:
    """provider별 Responses API chat 모델 조립 (azure→AzureChatOpenAI, openai→ChatOpenAI).

    `langchain-openai`는 선택적 의존성이라 함수 내부에서 import한다(미설치 시 호스티드 경로에서만 실패).
    """
    common: dict[str, Any] = {
        "use_responses_api": True,
        "streaming": True,  # .astream() 토큰 전파 — ADR-0011
    }
    if config.api_key:
        common["api_key"] = config.api_key
    if config.max_tokens:
        common["max_tokens"] = config.max_tokens
    if not config.is_reasoning and config.temperature is not None:
        common["temperature"] = config.temperature

    if config.provider == "azure":
        from langchain_openai import AzureChatOpenAI

        params = {**common, "azure_deployment": config.model}  # azure는 deployment_name이 model
        if config.api_base:
            params["azure_endpoint"] = _azure_endpoint(config.api_base)  # base만 요구
        if config.api_version:
            params["api_version"] = config.api_version
        return AzureChatOpenAI(**params)

    # openai (ADR-0037 §8 — 호스티드 provider 확장). base_url은 전체 URL 관용 처리.
    from langchain_openai import ChatOpenAI

    params = {**common, "model": config.model}
    if config.api_base:
        params["base_url"] = config.api_base
    return ChatOpenAI(**params)


def build_responses_model(
    config: LlmConfig,
    *,
    tools: Sequence[Any] | None = None,
    system_prompt: str | None = None,
) -> LlmChatModel:
    """Responses API 모델(azure/openai)을 조립하고 내장 호스티드 도구를 bind (ADR-0036·0037 §8).

    `tools`(함수형 도구 스키마)는 로컬 도구 wiring용으로 그대로 bind하고, `config.builtin_tools`의
    호스티드 도구 스펙을 추가로 합쳐 bind한다.
    """
    llm: Any = _build_responses_llm(config)

    bindable: list[Any] = list(tools or [])
    for name in config.builtin_tools:
        spec = _HOSTED_TOOL_SPECS.get(name)
        if spec is not None:
            bindable.append(spec)
    if bindable:
        llm = llm.bind_tools(bindable)
    return LlmChatModel(llm, system_prompt=system_prompt)
