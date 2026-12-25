"""ChatLiteLLM 기반 모델 어댑터 (ADR-0010 §1·§4).

`LlmChatModel`은 그래프의 `ChatModel` 프로토콜을 만족하는 **동기 invoke** 어댑터로,
시스템 프롬프트가 없으면 선주입한다. `build_chat_model`은 주입된 `LlmConfig`만으로 모델을 조립한다
(순수 — DB 미의존).
"""

from __future__ import annotations

from collections.abc import Iterator, Sequence
from typing import Any

from langchain_core.messages import AIMessage, BaseMessage, SystemMessage
from langchain_litellm import ChatLiteLLM

from src.engine.llm.config import LlmConfig

# Responses API 호스티드 code_interpreter를 지원하는 provider (ADR-0036·0037 §8).
# core/config의 동명 집합과 같은 사실 — 레이어 분리상 각자 보유(engine은 settings 비의존).
_HOSTED_PROVIDERS = frozenset({"azure", "openai"})


def _chunk_text(content: Any) -> str:
    """스트림 조각 content에서 텍스트만 추출. 블록 리스트 provider도 text만 모은다."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(
            str(p.get("text", "")) for p in content if isinstance(p, dict) and p.get("type") == "text"
        )
    return ""


class LlmChatModel:
    """그래프 모델 노드용 동기 어댑터. 내부 LangChain Runnable을 감싼다."""

    def __init__(self, runnable: Any, *, system_prompt: str | None = None) -> None:
        self._runnable = runnable
        self._system_prompt = system_prompt

    def invoke(self, messages: list[BaseMessage], config: Any = None) -> AIMessage:
        msgs = list(messages)
        if self._system_prompt and not any(isinstance(m, SystemMessage) for m in msgs):
            msgs = [SystemMessage(content=self._system_prompt), *msgs]
        # config 포워딩 → LangGraph stream_mode="messages" 토큰 콜백 전파.
        result = self._runnable.invoke(msgs, config=config) if config is not None else self._runnable.invoke(msgs)
        if isinstance(result, AIMessage):
            return result
        # chat model은 AIMessage를 반환하지만 방어적으로 변환.
        return AIMessage(content=getattr(result, "content", str(result)))

    async def ainvoke(self, messages: list[BaseMessage], config: Any = None) -> AIMessage:
        """`invoke`의 async 버전. 그래프 노드가 **취소 가능한** 모델 호출로 사용한다.

        클라이언트 연결 종료 시 태스크 취소가 이 await를 통해 내부 LLM 호출(astream/httpx)까지
        전파돼 토큰 생성·과금이 즉시 멈춘다. system prompt 선주입·config 포워딩은 `invoke`와 동일.
        """
        msgs = list(messages)
        if self._system_prompt and not any(isinstance(m, SystemMessage) for m in msgs):
            msgs = [SystemMessage(content=self._system_prompt), *msgs]
        result = (
            await self._runnable.ainvoke(msgs, config=config)
            if config is not None
            else await self._runnable.ainvoke(msgs)
        )
        if isinstance(result, AIMessage):
            return result
        return AIMessage(content=getattr(result, "content", str(result)))

    def stream(self, messages: list[BaseMessage], config: Any = None) -> Iterator[str]:
        """토큰 텍스트 조각을 순차 yield (HITL·도구 불필요한 단순 챗용).

        `invoke`와 동일하게 system prompt를 선주입하고 `config`(관측 콜백 등)를 포워딩한다.
        """
        msgs = list(messages)
        if self._system_prompt and not any(isinstance(m, SystemMessage) for m in msgs):
            msgs = [SystemMessage(content=self._system_prompt), *msgs]
        stream = (
            self._runnable.stream(msgs, config=config)
            if config is not None
            else self._runnable.stream(msgs)
        )
        for chunk in stream:
            text = _chunk_text(getattr(chunk, "content", ""))
            if text:
                yield text


def build_chat_model(
    config: LlmConfig,
    *,
    tools: Sequence[Any] | None = None,
    system_prompt: str | None = None,
) -> LlmChatModel:
    """`LlmConfig`로 ChatLiteLLM을 조립해 `LlmChatModel`로 감싼다.

    `tools`가 있으면 bind_tools(Phase 2+ 실도구용 — Phase 0 chat 기본 경로는 비움).

    호스티드 provider(azure·openai) + 내장도구(`builtin_tools`) 요청이면 Chat Completions 대신
    Responses API 경로로 분기한다(ADR-0036·0037 §8 — 호스티드 code_interpreter). 그 외는 ChatLiteLLM 불변.
    """
    if config.provider in _HOSTED_PROVIDERS and config.builtin_tools:
        from src.engine.llm.responses import build_responses_model

        return build_responses_model(config, tools=tools, system_prompt=system_prompt)
    # streaming=True → .invoke()도 토큰 콜백을 발생시켜 messages 모드가 조각을 포착.
    params: dict[str, Any] = {"model": config.model_id, "streaming": True}
    if config.api_key:
        params["api_key"] = config.api_key
    if config.api_base:
        params["api_base"] = config.api_base
    if config.api_version:
        params["api_version"] = config.api_version
    if config.max_tokens:
        params["max_tokens"] = config.max_tokens
    if not config.is_reasoning and config.temperature is not None:
        params["temperature"] = config.temperature

    llm: Any = ChatLiteLLM(**params)
    if tools:
        llm = llm.bind_tools(list(tools))
    return LlmChatModel(llm, system_prompt=system_prompt)
