"""도구 레지스트리 + 위험 메타데이터 (ADR-0008 §1).

`engine`은 HTTP·domains를 모른다(ADR-0005). 도구의 위험도(`risk`)는 AI 능력의 속성이므로
여기(engine/agent)에 둔다. "누가 승인하는가"(인가·영속)는 domains/chat가 소유한다.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from enum import StrEnum
from typing import Any


class RiskTier(StrEnum):
    """도구 실행의 위험 티어 (ADR-0008 §1)."""

    AUTO = "AUTO"        # 읽기·안전 — 사용자 승인 없이 실행
    CONFIRM = "CONFIRM"  # 부수효과·비가역·범위초과 — 실행 전 승인 필요
    BLOCK = "BLOCK"      # 노출 금지 — 챗에서 호출 불가


class ToolKind(StrEnum):
    """도구 종류 (ADR-0025 §2)."""

    EXTERNAL = "EXTERNAL"    # 외부 부수효과 도구 — 정책(AUTO/CONFIRM/BLOCK) 평가·실행 대상
    INTERRUPT = "INTERRUPT"  # 사람 입력 수집용(ask_user) — 실행 대신 interrupt로 사용자에게 되묻는다


# 티어 서열 (승격 비교용 — 큰 값일수록 엄격). 정책은 승격만 허용, 강등 금지.
_SEVERITY = {RiskTier.AUTO: 0, RiskTier.CONFIRM: 1, RiskTier.BLOCK: 2}


def stricter(a: RiskTier, b: RiskTier) -> RiskTier:
    """두 티어 중 더 엄격한(높은 서열) 쪽을 반환."""
    return a if _SEVERITY[a] >= _SEVERITY[b] else b


@dataclass(frozen=True, slots=True)
class ToolSpec:
    """등록된 도구 1개의 정의 + 위험 메타데이터.

    - `risk`: 기본 티어. 명시 안 하면 보수적으로 `CONFIRM`(ADR-0008 §1).
    - `allow_edit`: `CONFIRM` 승인 시 사용자의 인자 수정 허용 여부. 파괴적·비가역 도구는 False.
    - `escalate_when`: 인자 기반 **승격** 술어. 참이면 티어를 최소 `CONFIRM`으로 올린다(강등 불가).
    - `kind`: 도구 종류(ADR-0025). `INTERRUPT`(ask_user)는 핸들러를 실행하지 않고 되묻기 interrupt를 낸다.
    - `parameters`: 모델 bind_tools용 JSON Schema(OpenAI function parameters). MCP 도구는 로더가
      원 도구 스키마에서 채운다(ADR-0022). 없으면 인자 없는 함수로 bind한다.
    """

    name: str
    description: str
    handler: Callable[..., Any]
    risk: RiskTier = RiskTier.CONFIRM
    allow_edit: bool = True
    escalate_when: Callable[[dict[str, Any]], bool] | None = None
    kind: ToolKind = ToolKind.EXTERNAL
    parameters: dict[str, Any] | None = None

    def effective_risk(self, args: dict[str, Any]) -> RiskTier:
        """인자를 반영한 실효 티어. `escalate_when`은 승격만 한다."""
        tier = self.risk
        if self.escalate_when is not None and self.escalate_when(args):
            tier = stricter(tier, RiskTier.CONFIRM)
        return tier

    def to_openai_tool(self) -> dict[str, Any]:
        """모델 bind_tools용 OpenAI function 스키마. parameters 없으면 인자 없는 함수."""
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": self.parameters or {"type": "object", "properties": {}},
            },
        }


class ToolRegistry:
    """도구 이름 → ToolSpec 매핑. 챗/에이전트가 공유하는 단일 출처."""

    def __init__(self, specs: list[ToolSpec] | None = None) -> None:
        self._tools: dict[str, ToolSpec] = {}
        for spec in specs or []:
            self.register(spec)

    def register(self, spec: ToolSpec) -> ToolSpec:
        if spec.name in self._tools:
            raise ValueError(f"중복 도구 등록: {spec.name}")
        self._tools[spec.name] = spec
        return spec

    def register_or_skip(self, spec: ToolSpec) -> bool:
        """이미 있는 이름이면 건너뛴다(per-request 조립 — 커넥터·플러그인 이름 충돌 degrade)."""
        if spec.name in self._tools:
            return False
        self._tools[spec.name] = spec
        return True

    def get(self, name: str) -> ToolSpec | None:
        return self._tools.get(name)

    def exposed(self) -> list[ToolSpec]:
        """챗에 노출 가능한 도구(BLOCK 제외)."""
        return [s for s in self._tools.values() if s.risk is not RiskTier.BLOCK]

    def bind_schemas(self) -> list[dict[str, Any]]:
        """모델 bind_tools용 EXTERNAL 도구 스키마 목록(BLOCK·INTERRUPT 제외).

        INTERRUPT(ask_user)는 도메인이 interrupt_tool_schemas()로 따로 bind하므로 제외한다.
        """
        return [
            s.to_openai_tool()
            for s in self._tools.values()
            if s.risk is not RiskTier.BLOCK and s.kind is ToolKind.EXTERNAL
        ]
