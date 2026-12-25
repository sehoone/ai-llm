"""engine/llm Azure Responses 분기 + 내장도구 config 테스트 (ADR-0036).

build_chat_model이 azure provider + builtin_tools일 때만 Responses 경로로 가는지,
그 외엔 기존 ChatLiteLLM 경로를 유지하는지 검증한다. langchain_openai 실제 호출은
monkeypatch로 가로채 미설치 환경에서도 통과한다.
"""

from __future__ import annotations

import src.engine.llm.model as model_mod
import src.engine.llm.responses as responses_mod
from src.engine.llm.config import LlmConfig


def test_builtin_tools_default_empty() -> None:
    assert LlmConfig().builtin_tools == ()


def test_llmconfig_hashable_with_builtin_tools() -> None:
    # _model_cache 키로 쓰이므로 frozen·해시 가능해야 한다.
    cfg = LlmConfig(provider="azure", model="dep", builtin_tools=("code_interpreter",))
    assert hash(cfg) == hash(cfg)
    assert cfg == LlmConfig(provider="azure", model="dep", builtin_tools=("code_interpreter",))


def test_supported_builtin_tools_has_code_interpreter() -> None:
    assert "code_interpreter" in responses_mod.supported_builtin_tools()


def test_azure_endpoint_strips_full_url() -> None:
    # llm_resource.api_base는 deployment 경로+쿼리가 붙은 전체 URL일 수 있다(갭 A).
    full = (
        "https://orch-dev-aifr-eastus2.cognitiveservices.azure.com"
        "/openai/deployments/gpt-4.1-gs-2025-04-14/chat/completions?api-version=2025-01-01-preview"
    )
    assert (
        responses_mod._azure_endpoint(full)
        == "https://orch-dev-aifr-eastus2.cognitiveservices.azure.com"
    )


def test_azure_endpoint_passes_bare_host() -> None:
    bare = "https://orch-dev-aifr-eastus2.cognitiveservices.azure.com"
    assert responses_mod._azure_endpoint(bare) == bare
    assert responses_mod._azure_endpoint(bare + "/") == bare


def test_azure_with_builtin_routes_to_responses(monkeypatch) -> None:
    captured: dict = {}

    def fake_build_responses_model(config, *, tools=None, system_prompt=None):
        captured["config"] = config
        captured["system_prompt"] = system_prompt
        return "RESPONSES_MODEL"

    monkeypatch.setattr(responses_mod, "build_responses_model", fake_build_responses_model)

    cfg = LlmConfig(provider="azure", model="dep", builtin_tools=("code_interpreter",))
    result = model_mod.build_chat_model(cfg, system_prompt="sys")

    assert result == "RESPONSES_MODEL"
    assert captured["config"] is cfg
    assert captured["system_prompt"] == "sys"


def test_azure_without_builtin_skips_responses(monkeypatch) -> None:
    # azure여도 builtin_tools 비면 Responses 경로로 가면 안 된다(기존 ChatLiteLLM 유지).
    def boom(*args, **kwargs):
        raise AssertionError("builtin 없음에도 Responses 경로로 분기됨")

    monkeypatch.setattr(responses_mod, "build_responses_model", boom)

    cfg = LlmConfig(provider="azure", model="dep", api_key="k", builtin_tools=())
    model = model_mod.build_chat_model(cfg)  # ChatLiteLLM 조립(네트워크 불필요)
    assert model is not None


def test_non_azure_with_builtin_skips_responses(monkeypatch) -> None:
    # openai provider는 builtin_tools가 있어도 Responses 경로로 가지 않는다(azure 전용).
    def boom(*args, **kwargs):
        raise AssertionError("비-azure인데 Responses 경로로 분기됨")

    monkeypatch.setattr(responses_mod, "build_responses_model", boom)

    cfg = LlmConfig(
        provider="openai", model="gpt-4o-mini", api_key="k", builtin_tools=("code_interpreter",)
    )
    model = model_mod.build_chat_model(cfg)
    assert model is not None
