# ADR-0036: 챗 호스티드 code interpreter (Azure Responses API)

- 상태: Superseded by [ADR-0037](0037-self-hosted-code-sandbox.md) · (이전) Accepted · 구현 완료(1·2단계, 2026-12-24)
- 날짜: 2026-12-24
- 결정자: sehoone
- 관련: [ADR-0010](0010-engine-llm-provider.md)(engine/llm provider 추상화 — 본 ADR이 azure Responses 경로로 확장) · [ADR-0008](0008-chat-human-approval.md)(HITL 승인 — 본 ADR이 호스티드 서버사이드 도구를 HITL 범위 밖으로 규정) · [ADR-0011](0011-chat-streaming-contract.md)(스트리밍 계약 — Responses 이벤트 매핑) · [ADR-0033](0033-assistants.md)(어시스턴트 번들 — 활성화 범위 소비처) · [ADR-0007](0007-llm-observability-langfuse.md)(관측 — 통제 수단) · [ADR-0005](0005-ai-engine-layer.md)(engine 경계)
- 참조: [langchain#31653](https://github.com/langchain-ai/langchain/issues/31653)(AzureChatOpenAI + use_responses_api 버그), [LiteLLM Code Interpreter](https://docs.litellm.ai/docs/guides/code_interpreter)(폴백 경로)

## Context (맥락)

챗에서 "실제로 Python을 실행해 결과를 내는" 능력(예: 해시 계산·데이터 집계·플롯)이 요구됐다. 현재 구조로는 불가능하다:

- `engine/llm`은 `ChatLiteLLM`으로 **Chat Completions**만 호출한다(ADR-0010). 모델은 텍스트/tool-call만 반환하며, 코드를 **실행**할 수단이 없다 — 모델이 해시 등을 "지어내면"(환각) 거의 틀린다.
- 챗 도구 레지스트리(`engine/agent`)의 도구는 전부 **우리 프로세스에서 실행되는 로컬 핸들러**다(`tools.py`). "임의 코드 실행"을 로컬 도구로 만들면 **샌드박스 격리를 우리가 직접 구현·운영**해야 한다(보안 표면 급증).

OpenAI/Azure는 **Responses API**에서 `code_interpreter`를 **호스티드 도구**로 제공한다 — 모델이 생성한 코드를 **Azure 샌드박스 컨테이너**에서 서버사이드로 실행하고 결과를 반영해 최종 답을 낸다. 우리가 샌드박스를 운영하지 않아도 된다. 단 이 기능은 **Chat Completions에는 없고** Responses API 경로에서만 나온다.

제약·전제:
- **레이어 경계**(ADR-0005): `engine`은 `domains`·DB·FastAPI를 모른다. provider 선택·도구 활성화는 **값(`LlmConfig`)으로 주입**받는다.
- **실행 위치 결정**: 코드 실행은 **Azure 호스티드 컨테이너**에서 한다(자체 샌드박스 운영 회피). 폴백은 LiteLLM 프록시+e2b(§Alternatives).
- **활성화 범위 결정**: **어시스턴트 번들(ADR-0033)에 한정**해 노출한다. 전역·일반 챗에는 켜지 않는다(과금·보안 통제).
- **라이브러리 리스크**: `AzureChatOpenAI(use_responses_api=True)` 조합은 `langchain#31653`("Unsupported data type") 사례가 있어, 본 결정은 **0단계 spike 실동작 검증을 전제**로 한다(§Consequences 후속).

## Decision (결정)

### 1. azure Responses 경로 분기 — `engine/llm` (ADR-0010 확장)

`ChatLiteLLM`은 Responses 호스티드 도구를 매끄럽게 노출하지 못하므로, **provider가 azure이고 내장 도구가 요청된 경우에만** `langchain-openai`의 `AzureChatOpenAI(use_responses_api=True)`로 분기한다. **기존 Chat Completions(`ChatLiteLLM`) 경로는 불변** — 회귀 없음, 다른 provider·일반 챗은 영향 없음.

```
engine/llm/
  config.py     # LlmConfig에 builtin_tools: tuple[str, ...] = () 추가 (frozen → 해시 가능, _model_cache 키 자연 반영)
  responses.py  # (신규) build_responses_model(config, *, tools, system_prompt) -> LlmChatModel
  model.py      # build_chat_model 상단 가드:
                #   if config.provider == "azure" and config.builtin_tools:
                #       return build_responses_model(...)
```

`build_responses_model`은 `AzureChatOpenAI(use_responses_api=True, streaming=True)`를 조립하고, `"code_interpreter" in config.builtin_tools`일 때 호스티드 도구 스펙을 bind한다:

```python
[{"type": "code_interpreter", "container": {"type": "auto"}}]
```

azure 좌표(endpoint·key·api_version·deployment)는 전부 `llm_resource` 행에서 온다(ADR-0010 — engine은 DB 미조회). `api_version`은 **Responses API 지원 버전**이어야 한다(리소스 설정 책임).

### 2. 내장 도구 wiring — `domains/assistant` + `domains/chat` (ADR-0033 확장)

`assistant_item.item_type`에 **`builtin_tool`** 을 추가한다(기존 `connector|skill|tool_policy`와 동형, **스키마 변경 없음**). `ref_id`는 없고 `config = {"tool": "code_interpreter"}`.

- admin 어시스턴트 저작 UI: "Code Interpreter" 토글 1개 → `builtin_tool` 아이템 추가/삭제.
- `chat/service.py`의 어시스턴트 경로(`_build_registry`/`_resolve_llm_config`)에서 `builtin_tool` 아이템을 수집해 `LlmConfig.builtin_tools`로 주입한다. **어시스턴트 세션에서만** 채워지므로 일반·프로젝트 챗은 빈 튜플 → 기존 Chat Completions 경로 유지.
- 재생성(`regenerate`)·승인 재개(`resume`)·되묻기 재개(`resume_clarify`) 경로도 동일하게 `builtin_tools`를 재주입한다(일관성 — 재개 시 Fake/Chat Completions로 폴백되지 않도록).

### 3. HITL 관계 — 호스티드 도구는 승인 게이트 밖 (ADR-0008 보완)

호스티드 code interpreter는 `agent` 노드 **내부**(Azure 호출 1회)에서 코드 생성→실행→결과반영이 끝난다. 우리 `approval_gate`/`tools` 노드가 **가로챌 tool_call이 없다**. 따라서:

- `code_interpreter`는 **`ToolRegistry`에 `ToolSpec`으로 등록하지 않는다**(로컬 `RiskTier` 정책 대상 아님). gate/tools 노드는 무변경.
- 서버사이드 코드 실행은 ADR-0008의 3-티어 HITL **범위 밖**임을 명시한다. 통제는 아래 2중으로 대체한다:
  - **① 범위 제한**: per-assistant 활성화(관리자만 켬) — 임의 코드 실행이 무제한 노출되지 않는다.
  - **② 관측**(ADR-0007): code interpreter 호출을 Langfuse 트레이스 메타에 기록해 사후 감사한다.

### 4. 스트리밍 — ADR-0011 유지

`AzureChatOpenAI.astream`은 Responses 이벤트를 LangChain `AIMessageChunk`로 정규화한다. 기존 `_chunk_text`(`chat/service.py`)가 **최종 답변 텍스트를 그대로** 뽑으므로 토큰 SSE 계약은 유지된다.

- **1단계(구현 완료)**: 실행 코드·중간 결과는 숨기고 최종 텍스트만 스트리밍(최소 변경).
- **2단계(구현 완료)**: `code_interpreter_call` 블록을 새 SSE `code_execution`(`{id, code, status}`)으로 흘려 "실행 중 코드" UI를 표시. api는 `domains/chat/service.py`의 `_chunk_code_calls`로 블록을 뽑아 messages 분기에서 id dedup 방출(라이브 전용, 영속 안 함 — 실행 결과는 후속 text 블록으로 흐르므로 코드만 노출). UI는 portal `CodeExecutionPanel`(접이식). admin은 대화형 챗 미보유(ADR-0020)라 표시 지점 없음.

### 5. 의존성·설정 (ADR-0018)

- 신규 의존성 `langchain-openai`를 `apps/api/pyproject.toml`에 추가(기존 `langchain-litellm`과 공존).
- **env 추가 없음** — azure 좌표는 전부 `llm_resource` 행에서 온다. `api_version`을 Responses 지원 버전으로 설정하는 것은 리소스 등록 책임.

## Alternatives considered (대안)

| 대안 | 장점 | 기각 사유 |
|------|------|-----------|
| **azure Responses 분기 + per-assistant 내장도구** (채택) | Azure가 샌드박스 운영, 추가 인프라 0, 범위 통제, 기존 경로 불변 | `langchain-openai` 의존성 + azure만 분기(ADR-0010 확장). langchain#31653 spike 전제 |
| LiteLLM 프록시 + e2b/OpenSandbox 인터셉트 | `ChatLiteLLM` 어댑터 유지, 코드가 **사내 통제 샌드박스**에서 실행(데이터 유출 통제 유리) | LiteLLM 게이트웨이 인프라 추가 운영. **langchain#31653로 azure 호스티드가 막힐 때의 폴백으로 보류** |
| 자체 engine 도구 + 로컬 샌드박스 | HITL(ADR-0008) 100% 보존 | 샌드박스 격리를 직접 구현·운영(보안 표면·운영 부담 최대). code interpreter를 재발명 |
| 전역 활성화 | 모든 챗에서 사용 | 임의 코드 실행 무제한 노출 — 보안·과금 리스크 최대 |
| `ChatLiteLLM`에 호스티드 도구 bind 시도 | 분기 불필요 | LangChain-LiteLLM 경로가 Responses 호스티드 도구를 매끄럽게 노출하지 못함(SDK는 `/v1/responses` 지원하나 어댑터 표면 별개) |

## Consequences (결과)

**긍정**
- 챗이 **실제 코드 실행 결과**(해시·수치·집계)를 제공 — 환각 대신 샌드박스 실측값.
- 샌드박스를 **Azure가 운영** — 자체 격리 인프라 불필요(운영 부담 0).
- per-assistant 범위로 **임의 코드 실행을 통제** — 관리자가 켠 어시스턴트에서만 노출.
- 기존 Chat Completions·HITL·다른 provider 경로 **전부 불변**(회귀 없음). 분기는 azure+내장도구 조건에서만.
- `assistant_item` 재사용 — **DB 스키마 변경 없음**(값 추가만).

**부정 / 리스크**
- **(최상위) 라이브러리 호환성** — `AzureChatOpenAI(use_responses_api=True)`+code_interpreter가 현재 버전·`api_version`에서 실동작하는지 **spike 선검증 필수**(langchain#31653). 실패 시 폴백(LiteLLM+e2b)으로 전환.
- 신규 의존성 `langchain-openai`가 기존 `langchain-litellm`/`litellm`과 **버전 공존** 필요 — `uv sync` 충돌 확인.
- 서버사이드 코드 실행은 **HITL 범위 밖** — ADR-0008의 3-티어 보증이 code interpreter에는 적용되지 않는다. 범위 제한·관측으로만 통제.
- **데이터 전송**: 프롬프트·첨부가 Azure 샌드박스로 전송돼 실행된다 — 민감정보 취급을 어시스턴트 저작 가이드에 명시.
- **과금**: 코드 실행·컨테이너는 추가 과금. per-assistant 격리로 범위 한정하되 모니터링 필요.
- 1단계는 실행 코드·중간결과를 UI에 노출하지 않음(최종 텍스트만) — 투명성은 2단계(후속)에 의존.

**완료된 검증 (2026-12-24)**
- **0단계 spike**: azure Responses+code_interpreter 실동작·스트리밍 PASS — langchain#31653 **미재현**(`langchain-openai` 1.8.11 + api_version `2025-03-01-preview`). 설계 A(Azure 호스티드) 확정, 폴백 불필요. 검증 후 spike 삭제.
- **통합 전제 2건 확정**: ① azure `llm_resource.api_version`은 Responses 지원 버전(≥`2025-03-01-preview`) 필수 — 미만은 400(볼륨 유지 DB라 환경별 수동 UPDATE). ② `api_base`가 전체 URL이어도 `responses.py _azure_endpoint()`가 base로 정규화.
- **2단계 HTTP E2E PASS**: 실 stg api(nginx→api→graph→Azure 샌드박스)로 어시스턴트 챗 시 `event: code_execution` 프레임 방출 확인(실행 코드 전문 + text 스트리밍 공존).

**후속 작업 / 미결**
- code interpreter 호출의 과금·사용량 대시보드(ADR dashboard 연계).
- 호스티드 도구 일반화: web search·file search 등 다른 Responses 호스티드 도구로 `builtin_tool` 확장.
- 폴백 경로(LiteLLM 프록시+e2b)의 별도 ADR화(azure 호스티드가 막힐 경우).
- (선택) 실행 코드 DB 영속 — 현재 라이브 SSE만이라 새로고침하면 패널이 사라짐.
