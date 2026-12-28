# 샌드박스 & 코드 실행 — 현황 및 구현 방향 (인프라팀 협의용)

- 상태: 협의 진행 중 (인프라팀)
- 날짜: 2026-12-28 (2026-12-29 멀티-provider 검토 5장 추가)
- 작성: sehoone
- 관련 ADR: [ADR-0036](adr/0036-chat-code-interpreter.md)(챗 호스티드 code interpreter) · [ADR-0013](adr/0013-artifacts.md)(아티팩트) · [ADR-0008](adr/0008-chat-human-approval.md)(HITL) · [ADR-0007](adr/0007-llm-observability-langfuse.md)(관측) · [ADR-0010](adr/0010-engine-llm-provider.md)(engine/llm provider 추상화)

> **이 문서의 목적**: 이 프로젝트에서 "샌드박스"라는 말이 가리키는 **두 가지 서로 다른 격리 메커니즘**을 구분하고, 각각의 현재 구현 상태와 앞으로의 방향을 정리한다. 이 중 **서버사이드 코드 실행 샌드박스(2장)**는 실행 인프라의 위치·네트워크·과금·데이터 반출에 대한 결정이 필요해 **인프라팀 협의 대상**이다. 프론트 아티팩트 샌드박스(1장)는 브라우저 내에서 완결되어 별도 인프라가 필요 없으나, 경계를 명확히 하기 위해 함께 기술한다.
>
> **5장(멀티-provider 확장)**: ADR-0036은 **Azure 단일·네이티브 전제**로 작성됐다. 이후 "Azure OpenAI·AWS Bedrock(Claude)·Google Vertex(Gemini) **3개 provider를 동시에 제공하는 플랫폼**"으로 전제가 바뀌면서, code interpreter 구현 전략을 재검토했다. 5장은 그 결과이며 **ADR-0036을 사실상 개정하는 방향**을 담는다(확정 시 별도 ADR화).

---

## 요약 (TL;DR)

| 구분 | 무엇을 격리하나 | 실행 위치 | 현재 상태 | 인프라 협의 |
|------|----------------|-----------|-----------|:-----------:|
| **① 아티팩트 렌더 샌드박스** | LLM이 생성한 HTML/React/SVG/Mermaid를 **브라우저에서 렌더** | 사용자 브라우저(iframe) | **구현 완료** | 불필요 |
| **② 코드 실행 샌드박스** | LLM이 생성한 **Python 코드를 실제로 실행** | 서버사이드 컨테이너 | **설계 확정(ADR-0036 Accepted) · 본구현 전(spike 검증 단계)** | **필요** |

핵심: 두 샌드박스는 **보호 대상과 신뢰 경계가 완전히 다르다.** ①은 "브라우저가 렌더하는 신뢰할 수 없는 마크업"을 사용자 환경·앱 오리진으로부터 격리하는 것이고, ②는 "모델이 생성한 임의 코드를 실제로 실행"할 때 서버·내부망·데이터로부터 격리하는 것이다. ②만이 실행 인프라 결정을 수반한다.

---

## 1. 아티팩트 렌더 샌드박스 (프론트 — 구현 완료)

### 1.1 무엇인가

챗에서 LLM이 자립적 산출물(HTML 페이지·React 컴포넌트·SVG·Mermaid 다이어그램)을 아티팩트로 내보내면(ADR-0013), 이를 **사용자 브라우저에서 미리보기로 렌더**한다. 이 마크업/스크립트는 모델이 생성한 **신뢰할 수 없는 콘텐츠**이므로, 앱의 오리진(쿠키·토큰·DOM)과 격리해 실행해야 한다.

### 1.2 구현

- 위치: `apps/portal/src/components/artifacts/sandbox-frame.tsx` · `apps/admin/src/features/artifacts/components/sandbox-frame.tsx`
- 격리 방식: **브라우저 iframe 샌드박스** — 서버사이드 실행이 전혀 없다.
  - `sandbox="allow-scripts"` (단, **`allow-same-origin` 없음**) → 문서가 고유 opaque 오리진에서 돌아 부모의 쿠키·스토리지·DOM에 접근 불가.
  - 문서 내 `<meta http-equiv="Content-Security-Policy">`로 **네트워크 차단**(`connect-src 'none'`) + 스크립트/스타일 출처를 소수 공개 CDN(cdnjs·unpkg·jsDelivr·Tailwind·jQuery)으로 제한 → 데이터 유출·콜백 불가.
  - 런타임 에러는 `postMessage`로 부모에 중계해 오버레이 표시.
  - 인터랙티브 데이터 저장(`window.artifactData`)은 샌드박스에 네트워크가 없으므로 **호스트(부모 창)가 대신 API 호출**하는 브릿지 패턴.
- 시스템 프롬프트(`engine/prompts/system.md`)가 모델에게 "아티팩트는 네트워크 없는 잠긴 샌드박스에서 돈다 — CSS/JS 인라인, 이미지 data URI, 라이브러리는 허용 CDN만"을 명시.

### 1.3 인프라 관점

- **추가 인프라 0.** 모든 격리가 사용자 브라우저 안에서 완결된다. 서버는 아티팩트 **본문 텍스트만 저장/전달**(`artifact_version` 테이블)하며 코드를 실행하지 않는다.
- 공개 링크(publish)로 미인증 접근이 가능하므로(ADR-0013) 토큰 노출 범위만 관리 대상 — 이 역시 앱 레벨.

> 이 장은 협의가 불필요하다. 아래 2장이 본 협의의 본체다.

---

## 2. 코드 실행 샌드박스 (서버사이드 — 인프라 협의 필요)

### 2.1 왜 필요한가

챗에서 "실제로 Python을 실행해 결과를 내는" 능력(해시 계산·데이터 집계·플롯 등)이 요구된다. 현재 구조로는 불가능하다:

- `engine/llm`은 LiteLLM 어댑터로 **Chat Completions**만 호출(ADR-0010). 모델은 텍스트/tool-call만 반환하고, 코드를 **실행**할 수단이 없다 → 해시·수치를 "지어내면"(환각) 거의 틀린다.
- "임의 코드 실행"을 우리 프로세스 내 로컬 도구로 만들면 **샌드박스 격리를 우리가 직접 구현·운영**해야 한다(보안 표면 급증). 이것이 인프라 부담의 핵심이다.

### 2.2 결정된 방향 (ADR-0036, Accepted)

**설계 A를 1순위로 채택**: 코드 실행을 **Azure OpenAI Responses API의 호스티드 `code_interpreter` 도구**에 위임한다. 모델이 생성한 코드를 **Azure가 자사 샌드박스 컨테이너에서 서버사이드로 실행**하고 결과를 반영해 최종 답을 낸다. **우리가 샌드박스를 운영하지 않는다.**

```python
# engine/llm — provider가 azure이고 내장도구가 요청된 경우에만 Responses API로 분기
AzureChatOpenAI(use_responses_api=True, streaming=True)
    .bind_tools([{"type": "code_interpreter", "container": {"type": "auto"}}])
```

통제 수단(ADR-0036 §3):
- **범위 제한**: per-assistant 활성화(관리자가 켠 어시스턴트에서만 노출) — 임의 코드 실행이 무제한 노출되지 않음.
- **관측**(ADR-0007): code interpreter 호출을 Langfuse 트레이스에 기록해 사후 감사.
- 서버사이드 호스티드 실행은 ADR-0008의 3-티어 HITL **범위 밖**(우리 그래프가 가로챌 tool_call이 없음)임을 명시.

### 2.3 폴백 방향 (설계 B — 자체 운영)

Azure 호스티드 경로가 막힐 경우(§2.5 라이브러리 리스크)의 폴백: **LiteLLM 프록시 + e2b / OpenSandbox 인터셉트**. 코드가 **사내 통제 샌드박스**에서 실행되어 데이터 유출 통제에는 유리하나, **샌드박스 격리 인프라를 우리가 직접 운영**해야 한다(이것이 인프라팀 부담이 가장 큰 경로). 별도 ADR로 구체화 예정.

| 대안 | 샌드박스 운영 주체 | 추가 인프라 | 데이터 반출 | 비고 |
|------|-------------------|-------------|-------------|------|
| **A. Azure 호스티드** (채택) | Azure | **0** | 프롬프트·첨부가 Azure 샌드박스로 전송 | 추가 과금·langchain 호환성 리스크 |
| **B. LiteLLM + e2b/OpenSandbox** (폴백) | **우리(사내)** | LiteLLM 게이트웨이 + 샌드박스 런타임 | 사내 통제 가능 | 격리·운영 부담 최대 |
| C. 자체 engine 도구 + 로컬 샌드박스 | 우리 | 최대 | 사내 | 기각 — 보안 표면·운영 부담 최대 |

### 2.4 현재 구현 상태 (중요 — 아직 본구현 전)

ADR은 **Accepted**이나, 본구현 코드는 **아직 들어가지 않았다.** 현재 존재하는 것은 **0단계 spike(실동작 검증)** 자산뿐이다:

| 자산 | 위치 | 성격 |
|------|------|------|
| spike 스크립트 (langchain 경로) | `apps/api/spike_code_interpreter.py` | `AzureChatOpenAI(use_responses_api=True)` + code_interpreter가 실제로 코드를 실행하는지 + 스트리밍 + langchain#31653 재현 여부 검증. **임시 검증물** |
| 단독 테스트 (openai SDK 직접) | `docs/samlple/test_code_interpreter.py` + `README.md` | 모노레포와 독립. Responses API v1 엔드포인트로 code_interpreter 동작만 순수 확인 |

**아직 없는 것**(ADR-0036 §1·§2 본구현 대기):
- `engine/llm/config.py`에 `builtin_tools` 필드 — **미추가**
- `engine/llm/responses.py` (`build_responses_model`) — **미생성**
- `engine/llm/model.py`의 azure+내장도구 분기 가드 — **미적용**
- `domains/assistant`의 `builtin_tool` 아이템 타입 + admin 토글 UI — **미구현**
- `domains/chat`의 `builtin_tools` 주입 배선 — **미구현**
- 의존성 `langchain-openai` 추가 — **미추가**

즉 **"설계는 확정, 샌드박스 실행 경로의 실동작 검증(spike)과 인프라 전제가 충족되면 본구현 착수"** 단계다.

### 2.5 리스크 (인프라 결정에 영향)

- **(최상위) 라이브러리 호환성**: `AzureChatOpenAI(use_responses_api=True)` + code_interpreter 조합이 현재 버전·`api_version`에서 실동작하는지 **spike 선검증이 본구현의 선행 조건**(langchain#31653 "Unsupported data type" 사례). 실패 시 설계 B(자체 운영)로 전환 → **인프라 부담이 크게 달라짐.**
- **데이터 반출**: 설계 A는 프롬프트·첨부가 **Azure 샌드박스로 전송·실행**된다. 민감정보 취급 정책·데이터 레지던시(리전) 확인 필요.
- **과금**: code interpreter 실행·컨테이너는 토큰과 **별도 추가 과금**(container는 미사용 시 ~20분 후 만료). 사용량 모니터링 필요.

### 2.6 A/B 선택 결정 트리 — "샌드박스를 내부에 둘 이유가 있는가"

**자주 나오는 오해**: "LLM을 외부(Azure/AWS)로 쓰니까 샌드박스도 외부(A)로, 반대로 데이터를 지키려면 내부(B)로." → **절반만 맞다.**

샌드박스를 내부에 두는 근거는 두 축인데, **LLM이 이미 외부면 첫 번째 축은 대부분 무력화**되고 두 번째 축만 남는다.

- **축 ① 데이터 반출 방지** — 프롬프트·첨부가 **이미 외부 LLM으로 나가고 있다면**, 샌드박스만 내부에 둬도 "앞문 열고 뒷문만 잠그는" 격이라 한계 효용이 작다. 이 축만으로는 **내부 샌드박스를 정당화하지 못한다.**
- **축 ② 내부 자원 접근 필요성(← 진짜 기준)** — 외부 호스티드 샌드박스(Azure)는 **우리 내부망으로 들어올 경로가 없다.** 거기서 도는 코드는 사내 DB·내부 API·파일서버·사내 전용 데이터셋에 **닿을 수 없다.** 실행 코드가 이런 **내부 전용 자원**을 다뤄야 할 때만 B가 물리적으로 필요하다.

```
코드 실행 샌드박스가 필요하다
   │
   ├─ 실행 코드가 "대화에 이미 들어온 데이터"만 다루나?
   │   (해시 계산 · 업로드 CSV 파싱 · 플롯 등)
   │        │
   │        └─ 예 ──────────────────────────────► 설계 A (외부 호스티드)
   │                                               LLM이 외부면 내부에 둘 이유 없음
   │
   ├─ 실행 코드가 "사내 전용 자원"에 접근해야 하나?
   │   (내부 DB 쿼리 · 내부 서비스 호출 · 외부 반출 불가 데이터)
   │        │
   │        └─ 예 ──────────────────────────────► 설계 B (내부 자체 운영)
   │                                               외부 샌드박스로는 물리적으로 불가
   │
   ├─ 법·컴플라이언스가 "코드 실행 자체"를 외부 불허로 별도 분류하나?
   │        │
   │        └─ 예 ──────────────────────────────► 설계 B
   │
   └─ A가 spike에서 기술적으로 실패했나? (langchain#31653)
            │
            └─ 예 ──────────────────────────────► 설계 B (강제 폴백)
```

| 상황 | 내부 샌드박스 필요? | 선택 |
|------|:---:|:---:|
| LLM 외부 + 코드가 대화 내 데이터만 처리 | 불필요 | **A** |
| LLM 외부지만 코드가 **사내 전용 자원** 접근 필요 | 필요 | B |
| 법·컴플라이언스가 "코드 실행 자체"를 외부 불허로 별도 분류 | 필요 | B |
| A가 spike 실패(langchain#31653) | — | B (강제 폴백) |

> **역설 — 내부가 오히려 더 위험할 수 있음**: 임의 코드 실행 엔진을 **내부망 안에** 두면, 격리가 조금만 뚫려도 공격 코드가 사내 자원에 바로 닿는다. 외부 호스티드는 provider가 격리 폭발 반경을 책임지고 우리 내부망과 분리돼 있다. 따라서 **내부 자원 접근이 꼭 필요한 게 아니라면**, 내부 샌드박스(B)는 데이터 통제 이득은 작고 보안 책임만 떠안는 선택이 된다. ADR-0036이 A를 1순위로 둔 핵심 근거다.

---

## 3. 인프라팀 협의 포인트

아래 항목이 결정되어야 어느 설계(A/B)로 **본구현을 착수**할지 확정된다.

### 설계 A(Azure 호스티드)를 택할 경우 — 인프라 확인 사항

1. **Azure OpenAI 리소스**: Responses API + `code_interpreter` 도구를 **지원하는 모델이 배포(deployment)** 되어 있는가? 지원 리전인가?
2. **`api_version`**: Responses API 지원 버전으로 설정 가능한가? (예: `2025-03-01-preview` 계열). 좌표는 전부 `llm_resource` 행에서 오며(ADR-0010) **env 추가는 없음** — 리소스 등록 책임만.
3. **데이터 반출 승인**: 프롬프트·첨부가 Azure 샌드박스 컨테이너로 전송·실행되는 것에 대한 보안/컴플라이언스 승인. 민감정보 범위.
4. **과금·쿼터**: code interpreter 실행/컨테이너 추가 과금에 대한 예산·쿼터·모니터링 합의.
5. **네트워크**: api 컨테이너 → Azure OpenAI Responses 엔드포인트 egress 허용(기존 Azure LLM 호출과 동일 경로인지 확인).

### 설계 B(자체 운영)로 가야 할 경우 — 인프라 결정 사항

1. **샌드박스 런타임 선정**: e2b(SaaS/self-host) vs OpenSandbox vs 기타. 컨테이너 격리 수준.
2. **게이트웨이**: LiteLLM 프록시 운영(배포·스케일·인증).
3. **격리·네트워크 정책**: 샌드박스에서 내부망·크리덴셜 접근 차단, egress 제한, 리소스 제한(CPU/메모리/시간).
4. **운영 부담**: 패치·모니터링·용량 — 자체 운영 주체 지정.

### 공통

- 본 프로젝트의 **아티팩트 렌더 샌드박스(1장)는 협의 대상이 아님** — 브라우저 내 완결, 추가 인프라 0임을 공유.
- 활성화 범위는 **per-assistant**(관리자 토글)로 제한되므로, 전사 노출이 아니라 **선택된 어시스턴트 한정**임을 전제로 용량·비용을 산정.

---

## 4. 다음 단계

1. **spike 실행**(선행 조건): `apps/api/spike_code_interpreter.py` 또는 `docs/samlple/test_code_interpreter.py`를 **실제 Azure 좌표로 실행**해 호스티드 code_interpreter 실동작·스트리밍·langchain#31653 여부 확인. → PASS면 설계 A 확정, FAIL이면 설계 B ADR 개정.
2. **인프라 협의 종결**: 위 3장 항목 합의 → 설계 A/B 확정.
3. **본구현 착수**(ADR-0036 §1·§2): `engine/llm` 분기 + `domains/assistant·chat` 내장도구 배선 + `langchain-openai` 의존성.
4. (후속) `response.code_interpreter_call.*` → SSE `code_execution` 매핑으로 "실행 중 코드" UI(ADR-0036 §4 2단계), 과금·사용량 대시보드.

---

## 5. 멀티-provider 플랫폼에서의 code interpreter (확장 검토)

> 전제 변경: ADR-0036은 **Azure 단일·네이티브** 전제였다. 플랫폼이 **Azure OpenAI · AWS Bedrock(Claude) · Google Vertex(Gemini) 3종**을 제공하면 code interpreter 설계 축이 달라진다. 아래는 각 provider 지원 현황과 전략 비교, 결정 프레임이다.

### 5.1 provider별 코드 실행 지원 매트릭스

| Provider | 코드 실행 방식 | 샌드박스 운영 | **모델 호출 내부?** | HITL(ADR-0008) | 샌드박스 역량 | 우리 통합 |
|---|---|:---:|:---:|:---:|---|---|
| **Azure OpenAI** | Responses `code_interpreter` 호스티드 도구 | Azure | **예** | 밖 | 넉넉(세션 유지·과금형) | azure 분기(`langchain-openai`, Responses) — ADR-0036 A. **ChatLiteLLM으론 노출 안 됨** |
| **Google Vertex (Gemini)** | `code_execution` 내장 도구 | Google | **예** | 밖 | **빈약**(Python 3.11·30s·512MB·외부패키지/네트워크 없음) | **LiteLLM `vertex_ai` 라우트가 `/chat/completions`에서 네이티브 지원** → azure식 분기 불필요 가능. 단 응답 surfacing 수정(LiteLLM PR #34802) 포함 버전 + langchain-litellm 래퍼 노출 여부 spike |
| **AWS Bedrock (Claude)** | **모델 경로엔 없음** → tool_use만 반환 | AWS(AgentCore) 또는 자체 | **아니오** | **적용됨** | AgentCore 넉넉(최대 8h 세션) | `tools` 노드가 AgentCore Code Interpreter(관리형) 또는 자체 샌드박스 호출 |
| **자체** (provider 무관) | engine 도구 `execute_python` + 샌드박스 | 우리/외부서비스 | **아니오** | **적용됨** | 우리가 정의 | §5.4 |

**핵심 분류**:
- **A 유형(모델 호출 내부 호스티드)** = Azure · Gemini. provider가 샌드박스 운영, HITL 밖, 모델이 네이티브로 최적 사용.
- **비-A 유형(모델 밖 도구)** = Bedrock·자체. 모델은 tool_use만, 샌드박스는 우리가 도구로 호출, HITL 적용됨.

> ⚠️ **Vertex Gemini 통합 메모**: 요청은 `tools: [{"codeExecution": {}}]` 한 줄. 인증은 **GCP IAM(서비스계정/ADC)** — API 키 아님. 좌표(`VERTEXAI_PROJECT`·`VERTEXAI_LOCATION`·자격증명)는 ADR-0010 값주입·ADR-0018 env로 주입. 응답은 `executableCode`·`codeExecutionResult(outcome, output)` 파트.

### 5.2 세 가지 전략

| 전략 | 내용 | 장점 | 단점 |
|------|------|------|------|
| **A. provider 네이티브 위임** | Azure→Responses, Gemini→codeExecution, Bedrock→AgentCore 각자 사용 | provider가 샌드박스 운영(인프라 최소), 모델 네이티브 품질 최적 | **통합 경로 3개**, 역량·UX·HITL 불일치, Bedrock은 어차피 도구+샌드박스 필요 → 통일성 깨짐 |
| **B. 플랫폼 소유 단일 샌드박스를 "우리 도구"로** | `execute_python` 엔진 도구 1개 + 모든 provider는 표준 function calling | provider 분기 0(ADR-0010 보존), 역량/UX/관측 통일, 전 provider HITL 적용 가능, 데이터·라이브러리 통제 | 품질 갭(아래), 샌드박스 1개는 둬야 함, tool 루프 레이턴시/토큰 증가 |
| **하이브리드** | Azure/Gemini 네이티브 + Bedrock만 도구+샌드박스 | 각 provider 강점 활용, 샌드박스 범위 최소 | native 파싱 + tool 루프 **둘 다** 유지(표면 넓음) |

### 5.3 비판적 검토 — "무조건 B"는 과신 (주의)

초기 권장은 B였으나 재검토 결과 **조건부**로 내린다. 과대평가했던 점:

- **모델 품질 갭(최대 리스크)**: provider 네이티브 CI는 모델이 **post-training**돼 코드→실행→에러수정→재실행을 **1턴 안에서 능숙**하게 한다. 우리 generic `execute_python` 도구는 그 반복이 **우리 그래프를 통한 여러 번 LLM 왕복**이 되고, 품질은 **모델의 agentic tool-use 능력에 의존**한다. 외부 샌드박스를 써도 **"누가 운전하느냐"는 안 바뀌므로 이 갭은 그대로** → **spike 선검증 필수**.
- **HITL은 CI의 장점이 아니다**: ADR-0036 §3이 호스티드 CI를 **의도적으로 HITL 밖**에 두고 "per-assistant 범위 + 관측"으로 통제한 건 합당하다. 격리된 순수 연산에 **매 실행 사람 승인**은 오히려 UX를 망친다. 따라서 "B가 HITL을 탄다"는 장점으로 내세울 게 아니다.
- **균일성은 공리가 아니다**: 멀티모델 플랫폼 사용자는 모델별 역량 차이를 이미 수용한다. 균일성이 중요한 건 CI를 **광고하는 1급 토글 기능**으로 만들 때.
- **"B가 더 단순"은 틀림**: 모델 분기를 없애는 대신 **샌드박스 서브시스템+운영**을 떠안는 복잡도 이전일 뿐.

**놓쳤던 핵심**: **Bedrock은 인콜 CI가 없어 도구+샌드박스를 어차피 만들어야 한다.** 그래서 진짜 질문은 "A냐 B냐"가 아니라 **제품 결정 2개** — ① CI를 Bedrock에도 제공하나? ② CI는 균일 1급 기능인가, 모델 의존 능력인가?

| 조건 | 적합 전략 |
|------|-----------|
| CI를 Azure/Gemini에서만 줘도 됨 + 모델별 차이 수용 + 인프라 최소 | **네이티브만(A)** — 샌드박스 안 지음 |
| 3 provider 모두 CI 필요 + 균일성·거버넌스·**데이터 레지던시**가 1급 요구 | **플랫폼 소유 샌드박스(B)** |
| 3 provider 모두 CI 필요하지만 품질·저운영 우선 | **하이브리드** |

### 5.4 B의 최선형 — 코드 실행을 "외부 관리형 서비스"에서 공통으로

B를 택하되 샌드박스를 **직접 운영하지 않는** 방법. 코드 실행을 **외부 관리형 서비스**에서 공통으로 받아 단일 `execute_python` 도구 뒤에 꽂는다. B의 최대 약점(자체 운영)을 제거한다.

```
Azure / Bedrock / Vertex  (ChatLiteLLM, 표준 function calling)
        │  모델은 tool_use("execute_python", code)만
        ▼
engine: execute_python 도구  →  CodeSandbox 인터페이스(백엔드 교체 가능)
        │  REST/SDK 1개 통합
        ▼
외부 코드 실행 서비스 (공통, provider 무관)
```

**백엔드 후보 — 이미 쓰는 "신뢰경계"로 고른다**:

| 상황 | 권장 백엔드 | 성격 |
|------|-------------|------|
| Azure 주력 | **Azure Container Apps — Dynamic Sessions(code interpreter)** | 기존 Azure 경계 안, REST `code/execute`, 세션 풀 prewarm, 추가 벤더 없음 |
| AWS 주력 | **AWS Bedrock AgentCore Code Interpreter** | AWS 경계 안, 관리형 microVM(8h 세션) |
| 포터블·최고 DX·self-host 여지 | **e2b** | AI-CI 전용, Firecracker microVM, 상태유지 Jupyter. 데이터 레지던시 걸리면 self-host로 스왑 |
| GPU 필요 | Modal(Sandbox) | 서버리스, VM/gVisor |

**해결됨 ✅**: 샌드박스 운영 0(격리·스케일·패치 = 벤더), 3 provider 균일, 네트워크·라이브러리·타임아웃을 우리가 설정.

**여전히 남음 ⚠️**:
- **모델 품질 갭**(§5.3) — 외부화해도 그대로. **spike 필수**.
- **새 데이터 반출 면** — 코드·데이터가 LLM provider + **샌드박스 벤더** 두 곳으로. 외부 LLM을 이미 써도 **별도 벤더(e2b 클라우드 등)는 새 컴플라이언스 검토 대상**. (Azure Dynamic Sessions/AgentCore는 **이미 쓰는 클라우드 경계 안**이라 한계 노출이 작음 — 이 점이 백엔드 선택의 핵심)
- 새 3rd-party 의존성(가용성·락인·egress·실행당 과금·원격 왕복 레이턴시).

### 5.5 멀티-provider 결정의 선결 조건 (확정 전 必)

1. **품질 갭 spike**: 동일 데이터분석 과제를 ① provider 네이티브 CI vs ② 우리 `execute_python` 도구(+외부 샌드박스)로 돌려 **성공률·반복품질·레이턴시·토큰** 비교. **이 결과 없이 B/하이브리드 확정 금지.**
2. **데이터 반출 검토**: 선택 샌드박스가 신뢰경계 밖이면(e2b 클라우드 등) 민감정보 정책 승인. 경계 안(Azure/AWS 관리형)이면 부담 작음.
3. **제품 결정 2개**(§5.3): Bedrock에도 CI를 주는가 / CI는 균일 1급 기능인가.
4. **`CodeSandbox` 추상화**로 백엔드 교체 가능하게 설계 → 나중에 전략 수렴(A↔하이브리드↔B) 시 모델·HITL·UX 계약 불변.

### 5.6 현재 권장 (요약)

- **ADR-0036의 Azure 단일 전제는 멀티-provider에서 그대로 쓸 수 없다.** Bedrock은 인콜 CI가 없고, Gemini는 LiteLLM `vertex_ai`로 거의 공짜지만 샌드박스가 빈약하다.
- **기본값: 단계적/하이브리드** — Gemini(LiteLLM 네이티브)·Azure(Responses 분기)로 best-quality 먼저, **Bedrock에만** 관리형 샌드박스(AgentCore). `CodeSandbox` 추상화로 통일 옵션 보존.
- **순수 B(통일)**는 균일성·거버넌스·**데이터 레지던시**가 진짜 1급 요구일 때 확정하되, **외부 관리형 샌드박스(§5.4)** 형태로 — 이미 쓰는 클라우드 경계 안(Azure Dynamic Sessions / AgentCore)에서 백엔드를 고른다.
- **어느 경우든 품질 갭 spike(§5.5-1)가 선행 조건.** HITL은 CI의 선택 기준이 아니다(§5.3).

---

### 참고 자료

- ADR-0036 본문: [`docs/adr/0036-chat-code-interpreter.md`](adr/0036-chat-code-interpreter.md)
- spike 가이드: [`docs/samlple/README.md`](samlple/README.md)
- Azure: [Responses API how-to (Code Interpreter 섹션)](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/responses)
- OpenAI: [Code Interpreter tool guide](https://platform.openai.com/docs/guides/tools-code-interpreter)
- langchain#31653: [AzureChatOpenAI + use_responses_api 버그](https://github.com/langchain-ai/langchain/issues/31653)

**5장 (멀티-provider) 참고**
- Vertex(Gemini): [Execute code with the Gemini API](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/model-reference/code-execution-api) · [Code execution (Vertex)](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/multimodal/code-execution)
- LiteLLM: [Vertex AI Gemini provider (hosted tools)](https://docs.litellm.ai/docs/providers/vertex) · [PR #34802 — surface Gemini code execution parts](https://github.com/BerriAI/litellm/pull/34802)
- Bedrock: [AgentCore Code Interpreter — Executing code](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/code-interpreter-execute-code.html)
- 외부 샌드박스: [Azure Container Apps — Dynamic sessions](https://learn.microsoft.com/en-us/azure/container-apps/sessions) · [e2b](https://e2b.dev/) · [AI Agent 샌드박스 비교 2026](https://dev.to/aiboss88/ai-agent-sandboxes-code-execution-compared-2026-e2b-vs-modal-vs-cloudflare-agents-vs-4059)
