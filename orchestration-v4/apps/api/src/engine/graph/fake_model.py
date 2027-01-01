"""데모용 가짜 tool-calling 모델 (ADR-0008 후속 — engine/llm 이식 시 교체).

실제 LLM 없이 승인(HITL) 흐름을 end-to-end로 구동·검증하기 위한 결정적 스텁이다.
동작: 아직 도구 결과가 없으면 `send_email`(CONFIRM) 호출을 1건 제안하고, 도구 결과가
생기면 최종 답변을 낸다.
"""

from __future__ import annotations

from typing import Any

from langchain_core.messages import AIMessage, BaseMessage, ToolMessage


class FakeToolCallingModel:
    """ChatModel Protocol 구현(데모). 운영에서는 engine/llm 실모델로 대체한다."""

    def invoke(self, messages: list[BaseMessage], config: Any = None) -> AIMessage:
        if any(isinstance(m, ToolMessage) for m in messages):
            last_tool = next(m for m in reversed(messages) if isinstance(m, ToolMessage))
            return AIMessage(content=f"처리했습니다. 결과: {last_tool.content}")

        return AIMessage(
            content="",
            tool_calls=[
                {
                    "name": "send_email",
                    "args": {
                        "to": "user@example.com",
                        "subject": "확인 요청",
                        "body": "승인 흐름 데모 메일입니다.",
                    },
                    "id": "call_demo_1",
                    "type": "tool_call",
                }
            ],
        )

    async def ainvoke(self, messages: list[BaseMessage], config: Any = None) -> AIMessage:
        """async 그래프(ADR-0026)용 — 결정적 스텁이라 동기 invoke로 위임한다."""
        return self.invoke(messages, config)


# 리소스 미설정 시 사용자에게 보여줄 안내(ADR-0010 §3 폴백 — 데모 send_email 흐름 대체).
NO_LLM_MESSAGE = (
    "현재 사용할 수 있는 LLM 모델이 설정되어 있지 않습니다.\n"
    "관리자 설정에서 chat용 LLM 리소스를 등록·활성화한 뒤 다시 시도해 주세요."
)


class NoLlmConfiguredModel:
    """활성 chat `llm_resource`가 없을 때의 폴백 모델.

    도구를 호출하지 않고(= 데모 send_email 흐름 없음) 입력과 무관하게 항상 안내 메시지만
    낸다. 그래프는 model→(tool_calls 없음)→end로 끝나 사용자에게 안내가 그대로 전달된다.
    """

    def invoke(self, messages: list[BaseMessage], config: Any = None) -> AIMessage:
        return AIMessage(content=NO_LLM_MESSAGE)

    async def ainvoke(self, messages: list[BaseMessage], config: Any = None) -> AIMessage:
        return self.invoke(messages, config)
