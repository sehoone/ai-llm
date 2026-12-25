# ADR-0033: 어시스턴트 — admin 저작 독립 챗 서비스 (assistant 도메인)

- 상태: Accepted
- 날짜: 2026-11-29
- 결정자: sehoone
- 관련: [ADR-0034](0034-resource-grants-and-user-groups.md) (접근 제어 — 어시스턴트 가시성이 위임하는 범용 grant·그룹) · [ADR-0021](0021-projects.md) (프로젝트 — chat 재사용 메커니즘을 공유, 소유·거버넌스로 대비) · [ADR-0030](0030-plugins.md) (플러그인 — 같은 "원시 참조 번들" 구조, 소비 모델로 대비) · [ADR-0024](0024-skills-instruction-presets.md) (스킬 — 어시스턴트 프롬프트의 담지체) · [ADR-0022](0022-connectors-mcp.md) (커넥터 — 어시스턴트가 번들하는 MCP 도구) · [ADR-0012](0012-engine-rag.md) (RAG — 어시스턴트가 번들하는 지식) · [ADR-0010](0010-engine-llm-provider.md) (llm_resource — 어시스턴트별 모델 선택) · [ADR-0008](0008-chat-human-approval.md) (HITL — 어시스턴트 도구의 승인 티어) · [ADR-0020](0020-user-portal-frontend.md) (포털 — 어시스턴트 카탈로그 UI) · [ADR-0023](0023-admin-portal-split.md) (관리자/포털 분리 — 저작은 admin, 사용은 portal) · [ADR-0005](0005-ai-engine-layer.md) (engine↔domain 경계 — 어시스턴트는 engine 무변경)

## Context (맥락)

포털(ADR-0020)에서 사용자가 **기능별로 구분된 서비스**를 쓰고 싶어 한다 — "계약서 리뷰 봇", "회의록 요약 봇", "코드 도우미"처럼 각자 **자체 프롬프트·모델·도구·지식**을 가진 독립 진입점을 골라 바로 대화하는 모델이다. 각 서비스의 시스템 프롬프트·LLM 등은 **관리자가 admin에서 정의**하고, 포털 사용자는 소비만 한다(저작 불가). 그리고 **사용자가 어시스턴트에 들어가면 그 설정에 한정되어 이용한다** — 관리자가 정한 프롬프트·모델·도구·지식 안에서만 대화하고, 모델을 바꾸거나 임의 스킬·도구를 끌어들일 수 없다(잠긴 경험). 이 "한정 이용"이 project(사용자가 자유롭게 구성하는 작업공간)와의 결정적 차이다.

이는 claude.ai의 **커스텀 GPT / 어시스턴트** 개념에 대응한다. 과거 이 저장소에도 `gpts`(커스텀 GPT) 도메인이 있었으나 **"project와 기능 중복"으로 완전 제거**됐다(commit `bb08bb6`). 제거가 옳았던 이유는 gpts가 **사용자가 만드는** 봇이라, 사용자 소유 작업공간인 `project`(ADR-0021)와 소유·성격이 겹쳤기 때문이다.

따라서 이번 결정의 본질은 "어시스턴트를 새로 만드느냐"가 **아니라**:

> 어시스턴트를 **어느 소유·거버넌스 층에 두어** project와의 중복을 피하느냐.

핵심 통찰: 어시스턴트를 **사용자 층이 아니라 admin 거버넌스 층**에 두면 project와 겹치지 않는다. 이 제품에는 이미 어시스턴트가 번들할 **능력 원시(primitive)가 전부 구현**돼 있고, chat은 이 원시들을 **컨텍스트 주입만으로 조립하는 경로**를 이미 갖고 있다:

| 어시스턴트 구성 요소 | orchestration-v4 기존 자산 |
|---|---|
| 프롬프트(지침) | `skill` 도메인 — system prompt 합성 (ADR-0024) / 또는 인라인 `instructions` |
| 모델 | `llm_resource` + `engine/llm` per-request 리졸브 (ADR-0010·0011) |
| 도구 | `connector` 도메인 + engine MCP 로더 (ADR-0022) |
| 지식 | `rag` 도메인 + engine/rag, pgvector (ADR-0012) |
| 도구 승인 | `engine/agent` 3-티어 정책 + HITL (ADR-0008) |
| 대화 엔진 | `chat` — `MessageRequest`가 이미 `llm_resource_id`·`rag_group`·`skill_ids`를 받고, `SessionCreateRequest`가 `project_id`로 세션을 워크스페이스에 바인딩 |

`project`(ADR-0021)가 바로 이 조립을 한다 — 세션에 `project_id`를 달고 `ChatService`가 매 턴 `project.instructions`·기본 스킬·`rag_group`을 주입한다. **어시스턴트는 같은 메커니즘을, 소유권만 뒤집어 재사용한다.**

## Decision (결정)

### 1. 어시스턴트 = project의 **거버넌스 쌍둥이** (chat 시딩 메커니즘 공유, 소유만 반전)

`project`와 `assistant`는 **chat 컨텍스트 주입 메커니즘이 동일**하고, 차이는 소유·거버넌스뿐이다.

| | `project` (ADR-0021) | **`assistant` (신규)** |
|---|---|---|
| 소유 | 사용자(1인 인스턴스) | **admin 저작, 전사 카탈로그** |
| 사용자에게 | 편집 가능한 개인 작업공간 | **읽기 전용 진입점** |
| 설정 적용 | 기본값 주입 — 사용자가 모델·스킬 **변경/추가 가능**(증강) | 관리자 설정 **강제** — 사용자 override 무시(한정·치환) |
| 라이프사이클 | 없음 | draft → published → deprecated (ADR-0030 패턴 재사용) |
| chat 시딩 | `project_id` → instructions·스킬·rag 주입(override 허용) | `assistant_id` → prompt·model·tool·rag 강제 주입 |

이로써 gpts 제거 사유(사용자 층에서 project와 중복)가 해소된다 — 어시스턴트는 사용자 작업공간이 아니라 **관리자가 큐레이션하는 배포 카탈로그**이므로, `plugin`(ADR-0030)과 같은 "패키징·거버넌스" 성격이다. **AI 연산이 없다**(원시를 참조·합성만) → ADR-0005 경계상 `engine/` 추가는 0줄.

### 2. 어시스턴트 = 능력 원시를 **참조·합성하는 저작형 프리셋** (원시 재구현 아님)

어시스턴트는 프롬프트·모델·도구·지식을 직접 구현하지 않는다. admin이 저작한 원시 정의를 **참조**해 하나의 "서비스"로 묶을 뿐이다. 실행은 전부 기존 경로(ADR-0024 스킬 합성·0010 모델 리졸브·0022 커넥터 로드·0012 RAG·0008 HITL)에 위임한다.

### 3. 새 도메인 `domains/assistant/` (수직 슬라이스, engine 무변경)

CLAUDE.md 규칙대로 `api·service·repository·schema·model` 슬라이스 + `main.py` 라우터 등록. AI 연산 없음(ADR-0005 경계 준수).

**`llmonl.assistant`** (카탈로그 엔트리 — admin 저작):

```
id TEXT PK · category_id TEXT         -- 기능별 구분 (nullable, FK 없음 — 도메인 관례)
name · description · icon TEXT · color TEXT
instructions TEXT DEFAULT ''          -- 프롬프트 (§4 — 인라인 기본, skill 참조는 확장)
llm_resource_id BIGINT                -- 기본 모델 (nullable → chat 기본 폴백)
rag_group TEXT                        -- 번들 지식 (nullable)
status TEXT DEFAULT 'draft'           -- draft | published | deprecated
sort_order INT DEFAULT 0
author_id BIGINT                      -- 저작 관리자
created_at · updated_at
```

> 가시성은 어시스턴트 전용 컬럼이 아니라 **범용 `resource_grant`(ADR-0034)** 로 정의한다(§6) — 역할 단일값으로는 "여러 역할"·"특정 사용자/부서"를 표현할 수 없고, 이 "누가 보는가"는 rag·plugin에도 공통이라 리소스 횡단 primitive로 뺐다. assistant는 `resource_type='assistant'` grant를 소비할 뿐 자기 grant 테이블·그룹 모델을 갖지 않는다(ADR-0034가 `resource_grant`·`user_group`·`GrantService` 소유).

**`llmonl.assistant_item`** (번들 구성 — 어시스턴트가 참조하는 원시; `plugin_item`과 의도적으로 동형):

```
id TEXT PK · assistant_id TEXT
item_type TEXT        -- connector | skill | tool_policy
ref_id TEXT           -- 참조하는 connector/skill id (tool_policy면 null)
config JSONB          -- 예: tool_policy면 {tool: 'jira.create', tier: 'AUTO'}
sort INT
```

> `category`는 신규 `assistant_category`를 두지 않고 **`plugin_category`를 공용 분류 테이블로 재사용**하는 것을 1안으로 한다(둘 다 "기능별 섹션" 그룹핑이 목적). 재사용이 결합을 만들면 자체 테이블로 분기(§Alternatives).

FK 없이 repository가 연쇄 정리(chat/project/plugin 비정규화 관례). 어시스턴트 삭제 → `assistant_item` 정리 + 소속 세션의 `assistant_id` 처리(§Consequences).

### 4. 프롬프트 저작 위치 — 인라인 기본, 공용 skill 참조는 확장

"프롬프트를 admin에서 정의"는 두 방식이 가능하다:

- **(a) 인라인 `instructions` 필드 (채택·기본)** — 어시스턴트 1개당 프롬프트 1개. 가장 단순하고 `project.instructions` 선례와 동일. 대부분의 서비스가 전용 프롬프트를 가지므로 여기서 시작한다.
- **(b) admin 스코프 `skill` 참조 (확장)** — 현재 `skill`은 `user_id` 전용(ADR-0024)이다. `skill`에 **소유 스코프**(`scope: user | system` 또는 `owner_type`)를 추가하면 admin이 **공용 시스템 스킬**을 저작하고 여러 어시스턴트가 `assistant_item(item_type=skill)`로 재사용할 수 있다. **프롬프트를 여러 서비스에 공유할 수요가 생길 때** 도입한다.

두 방식 모두 프롬프트 텍스트는 **도메인에 머물고 engine은 모른다**(ADR-0005) — chat이 system prompt로 합성해 주입할 뿐이다. (b)의 `skill.scope` 추가는 ADR-0024를 §개정하는 후속 작업으로 둔다.

### 5. chat 통합 — 세션 바인딩 + **어시스턴트 설정 강제(한정 이용)**

**어시스턴트는 project와 결정적으로 다르다.** project는 사용자 작업공간이라 어시스턴트의 지침·지식을 **기본값으로 주입하되 사용자가 모델·스킬을 추가/변경**할 수 있다. 반면 **어시스턴트에 들어간 세션은 그 설정에 잠긴다(한정 이용)** — 사용자는 관리자가 정한 프롬프트·모델·도구·지식 안에서만 대화하고 이를 바꿀 수 없다. 이것이 요구의 핵심이다.

구현은 `project_id`와 같은 **세션 바인딩 + 서버 측 리졸브** 패턴을 쓰되, 주입 의미가 "기본값(default·augment)"이 아니라 **"강제(enforce·replace)"** 다. 클라이언트가 보낸 override는 **무시**한다(변조 방지 — connector·tool_policy는 애초에 `MessageRequest`에 없음).

- `SessionCreateRequest`에 **`assistant_id: str | None`** 추가(`project_id` 옆, 비정규화 — `chat_session`에 `ADD COLUMN IF NOT EXISTS assistant_id TEXT` + 인덱스, `project_id` 선례).
- `ChatService`에 두 지점을 보강하되 **어시스턴트 분기는 강제 의미**다:
  1. **`create_session(..., assistant_id=None)`** — 세션 생성 시 소속 어시스턴트 기록.
  2. **`stream_message(...)`** — 세션에 `assistant_id`가 있으면(= 어시스턴트 세션):
     ① **프롬프트 강제** — `instructions`(또는 system skill 본문)를 system prompt로 주입하고, **요청의 `skill_ids`는 무시**(사용자가 임의 스킬로 지침을 바꿀 수 없음).
     ② **모델 강제** — 모델은 **항상** 어시스턴트의 `llm_resource_id`. 요청의 `llm_resource_id` override는 무시.
     ③ **지식 한정** — 검색은 **어시스턴트의 `rag_group`으로 고정**. 요청의 `rag_group` override는 무시.
     ④ **도구 한정(치환)** — `_build_registry`(ADR-0022 §3)를 `베이스(ask_user 등) ∪ 어시스턴트 커넥터·tool_policy`로 **치환**한다. 사용자 개인 커넥터·설치 플러그인과 **합집합하지 않는다**(project/plugin의 증강 모델과 반대 — 한정의 핵심).

system prompt 우선순위 — 어시스턴트 세션은 체인을 **대체**한다(누적 아님):

```
일반/프로젝트 세션:  베이스 system  <  project.instructions  <  설치 플러그인 skill  <  대화별 활성 스킬  <  (사용자 턴)
어시스턴트 세션:      베이스 system  <  assistant.instructions                                           <  (사용자 턴)
                     (plugin·사용자 스킬·사용자 커넥터 전부 배제 — 관리자 설정에 한정)
```

세션은 `project_id` / `assistant_id` 중 **하나**에만 바인딩된다(상호 배타 — 생성 시 강제, 둘 다면 400). **포털의 "일반 대화"는 항상 어시스턴트 바인딩**이다(§7) — 포털에는 자유·비한정 대화가 없으므로 `assistant_id`·`project_id` 둘 다 없는 세션을 **포털은 생성하지 않는다**(바인딩 없는 세션은 데이터 계층상 가능하나 포털 비노출 — admin/API 테스트용). → HITL·스트리밍·아티팩트·첨부·메모리는 **추가 엔진 코드 없이** 어시스턴트 대화에서 동작하되, **능력 범위는 관리자 설정으로 한정**된다.

> 첨부·장기메모리처럼 "능력 범위"로 볼 수 있는 토글은 어시스턴트 단위 허용 플래그로 둘지 후속 결정(§Consequences). 1차는 프롬프트·모델·도구·지식만 한정한다.

### 6. 거버넌스 — 저작은 admin, 사용은 portal (ADR-0023 계승)

- **라이프사이클**: `draft → published → deprecated`. `published`만 포털 카탈로그에 노출.
- **가시성 = 범용 grant 위임 (ADR-0034)**: 어시스턴트가 로그인 사용자에게 보일지는 `GrantService`(ADR-0034)에 `resource_type='assistant'`로 위임한다. grant 주체는 `all`(전원) · `role:<역할>` · `user:<id>` · `group:<id>`(부서·팀) 네 가지다. 로그인 시 "어떤 챗이 나올지"는 **발행됨 ∧ `GrantService.can_access(user, 'assistant', id)`** 로 정의된다. **grant가 하나도 없으면 비노출**(안전 기본값). 소비 패턴(ADR-0034 §5):
  - 카탈로그 목록: `ids = GrantService.visible_ids(user, 'assistant')` → `WHERE status='published' AND id IN ids`.
  - 상세·세션생성·stream(단건): `GrantService.can_access(user, 'assistant', id)` 선검사(IDOR 방지).
  - 어시스턴트 삭제: `GrantService.purge('assistant', id)`로 grant 정리.

  사용자는 설정할 게 없고, 전적으로 관리자가 grant로 제어한다.
- **권한**: 저작·발행·삭제·grant 관리는 `require_admin`. 조회·대화 시작은 일반 사용자(portal).

**라우터** (`ApiResponse[T]` 래핑):

```
# admin (저작·거버넌스) — require_admin
POST   /api/v1/assistants                  생성(draft)
GET    /api/v1/assistants                  전체 카탈로그(관리자)
GET    /api/v1/assistants/{id}             상세(번들 구성 포함)
PUT    /api/v1/assistants/{id}             메타·프롬프트·모델·카테고리·status 수정
DELETE /api/v1/assistants/{id}             삭제(+item·grant 연쇄, 소속 세션 분리)
PUT    /api/v1/assistants/{id}/items       번들 구성(connector/skill/tool_policy 참조 설정)
PUT    /api/v1/assistants/{id}/grants      가시성 grant 설정 → GrantService.set_grants('assistant', id, …) (ADR-0034)
POST   /api/v1/assistants/{id}/publish     발행(status=published)

# portal (탐색·사용) — get_current_user
GET    /api/v1/assistants/catalog          published + 역할 가시 목록 (카테고리별 그룹)
GET    /api/v1/assistants/{id}             상세(프롬프트 본문은 비노출, 구성 요약만)
POST   /api/v1/assistants/{id}/sessions    이 어시스턴트로 새 대화 → ChatService.create_session(assistant_id)
```

정적 라우트(`/catalog`)는 `/{id}`보다 먼저 선언해 경로 충돌을 피한다(ADR-0030 선례). 카탈로그 응답은 카테고리 섹션 배열로 그룹핑(`[{category, assistants[]}, …]`).

### 7. 포털 UI — "일반 대화" = 어시스턴트 전용, 프로젝트는 별도 메뉴 (ADR-0020 앱 셸)

포털 내비게이션 구조는 **두 축으로 분리**된다:

- **"일반 대화" 메뉴 = 어시스턴트 한정 경험** — 자유(비한정) 대화는 **없다**. 사용자는 "일반 대화"에 들어가 어시스턴트를 고른 뒤, 그 어시스턴트 설정에 한정되어 대화한다(§5 강제).
- **"프로젝트" 메뉴 = 별도·자유 작업공간** — ADR-0021 그대로. 사용자가 지침·지식·모델을 자유 구성. 어시스턴트와 독립.

```
┌─────────────────────┐
│  ✦ AI 포털           │
│                     │
│  💬 일반 대화     ▸  │  ← 어시스턴트 선택 → 한정 대화
│  📁 프로젝트      ▸  │  ← 별도·자유 작업공간 (ADR-0021)
│  ✦ 아티팩트         │
│ ─────────────────── │
│  최근 대화           │
│  · [계약서리뷰] …    │  ← 대화마다 소속 어시스턴트 배지
│  · [코드도우미] …    │
│ ─────────────────── │
│  👤 sehoone      ⌄  │
└─────────────────────┘
```

- **`/chat` (일반 대화 진입)** — 어시스턴트 미선택 시 **카탈로그(카테고리 섹션 카드 그리드)** 를 보여주고, 선택해야 대화가 시작된다. 별도 `/assistants` 페이지를 두지 않고 "일반 대화"의 시작 화면이 곧 카탈로그다.

```
┌──────────────────────────────────────────────────────┐
│  일반 대화 — 어시스턴트를 골라 시작하세요  🔍 검색…     │
│  ▸ 업무                                               │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐  │
│  │ 📝 계약서리뷰 │ │ 🎙 회의록요약 │ │ 💻 코드도우미 │  │
│  │ 조항 검토·요약│ │ STT+요약      │ │ 리뷰·리팩터   │  │
│  │ [ 대화 시작 ] │ │ [ 대화 시작 ] │ │ [ 대화 시작 ] │  │
│  └──────────────┘ └──────────────┘ └──────────────┘  │
└──────────────────────────────────────────────────────┘
```

- **대화 화면** — 어시스턴트 선택 후 기존 chat 화면 재사용하되 **컴포저가 잠긴다(한정 이용 §5)**. 상단에 어시스턴트 배지 표시, **모델 선택기·스킬 칩·커넥터 칩을 숨기거나 비활성화**한다. 설정은 읽기 전용 표기만. UI 잠금은 편의일 뿐 **실제 강제는 서버(§5)** 이므로 프론트가 override를 보내도 백엔드가 무시한다.
- `src/api/assistants.ts`(`assistantApi`, `BASE='v1/assistants'`, project.ts 패턴), `chat-store.ts`에 `activeAssistantId` 추가. 최근 대화 목록은 세션의 소속 어시스턴트/프로젝트 배지로 출처를 구분.

### 8. 어드민 UI — 어시스턴트 저작·발행 (ADR-0023)

`apps/admin/src/features/assistants/`: 목록·CRUD·프롬프트 편집기·번들 구성(기존 connector/skill 선택기 조합)·모델 선택(llm-resources)·발행·카테고리 배정 + **가시성 grant 편집기**(전원/역할/사용자/그룹 선택기 — ADR-0034 공용 컴포넌트 재사용). 그룹·멤버십 관리 화면은 access(ADR-0034) feature로 별도. 기존 admin feature(plugins·llm-resources) 패턴 재사용.

### 9. plugin(ADR-0030)·project(ADR-0021)와의 관계 — 공존·직교

- **Assistant** = **독립 진입점**. 하나를 골라 그 컨텍스트(프롬프트 교체)로 대화. admin 저작 카탈로그.
- **Plugin** = 일반 챗에 **설치해 누적**하는 능력 애드온. 사용자가 여러 개 동시 install/enable.
- **Project** = 사용자가 만드는 사적 작업공간.

세 가지는 직교한다. Assistant와 Plugin은 "원시 참조 번들" 구조만 공유하고 소비 모델이 다르다(교체 진입점 vs 누적 애드온). 후속으로 어시스턴트 대화 안에서 플러그인 애드온을 조합(모델 A+B)하는 것도 가능하다(§Consequences).

## Alternatives considered (대안)

| 대안 | 장점 | 기각 사유 |
|------|------|-----------|
| **admin 저작 어시스턴트 + chat 시딩 재사용** (채택) | 능력 재구현 0·engine 무변경, project 중복 회피(소유 반전), claude.ai 커스텀 GPT 패리티 | chat에 assistant 분기 추가·세션 바인딩 상호배타 규칙(수용) |
| gpts 도메인 부활(사용자 저작) | 익숙함 | **제거 사유 재발** — 사용자 층에서 project와 중복(commit bb08bb6) |
| project 확장으로 "공유·발행" 추가 | 테이블 절약 | project는 1인 인스턴스 모델 — 전사 카탈로그·역할 거버넌스와 성격 충돌(ADR-0030 선례와 동일 판단) |
| plugin으로 흡수(어시스턴트=특수 플러그인) | 도메인 1개 절약 | 소비 모델이 다름(교체 진입점 vs 누적 애드온). install/enable·marketplace 의미가 어긋남 |
| 클라이언트가 매 요청에 프리셋 전송 | 백엔드 변경 최소 | 변조·누락 위험, connector·policy는 MessageRequest에 없음. 거버넌스 불가 |
| 프롬프트를 처음부터 공용 skill 참조(§4b) | 재사용 | 초기 수요 불명확 — 인라인으로 시작, 수요 시 skill.scope 도입(YAGNI) |
| **범용 grant 위임(ADR-0034 resource_grant)** (채택 §6) | 세분 제어(다중 역할·사용자·그룹) + rag/plugin과 공용, assistant는 grant 테이블 안 가짐 | access 도메인·`user_group` 선행 전제(ADR-0034로 분리) |
| assistant 전용 `assistant_grant` 테이블 | 도메인 자족 | 매칭 로직·그룹이 rag·plugin과 중복 — 횡단 primitive가 맞음(ADR-0034) |
| visibility 단일 역할 문자열(ADR-0030 모델) | 가장 단순, 테이블 0 | 한 어시스턴트를 여러 역할·특정 사용자에 노출 불가 — 요구(사용자/그룹 지정) 미충족 |

## Consequences (결과)

**긍정**
- 어시스턴트 대화가 chat 전 기능(HITL·스트리밍·아티팩트·첨부·메모리)을 **코드 추가 없이** 획득 — `project_id` 시딩 경로 복제(단, 설정은 강제).
- **한정 이용이 서버에서 강제**된다 — 모델·도구·프롬프트·지식이 관리자 설정으로 잠겨, 사용자가 비용 큰 모델로 바꾸거나 허용 외 도구를 쓰는 것을 차단(거버넌스·비용 통제).
- 능력 재구현 없음 — skill·connector·rag·llm_resource·HITL을 참조·합성만. engine 0줄(ADR-0005 준수).
- gpts 제거 사유 해소 — admin 거버넌스 층이라 사용자 project와 직교.
- `assistant_id` nullable·`assistant` 테이블 가산이라 기존 동작 전부 하위 호환.
- 저작(admin)/사용(portal) 분리가 ADR-0023 경계와 일치. claude.ai 커스텀 GPT 패리티.

**부정 / 리스크**
- **한정 강제는 서버에서 누락 없이 적용**해야 한다 — override 무시(llm_resource_id·rag_group·skill_ids)와 registry 치환을 `stream_message`·재생성·resume 등 **모든 진입점**에 일관 적용해야 한다. 한 경로라도 빠지면 사용자가 모델·도구 제한을 우회(권한·비용 누수). project의 "증강" 분기와 의미가 반대이므로 분기 혼선 주의.
- `ChatService`에 project에 더해 assistant 분기까지 들어가 시딩 경로가 복잡해진다 — 주입 지점(system prompt·모델·rag·registry)을 공통 리졸버로 격리하되 project(기본값)·assistant(강제) **의미 차이를 명확히** 분리.
- 세션 바인딩이 `project_id`·`assistant_id` 양립 가능 — 상호 배타를 생성 시 강제(둘 다면 400).
- 데이터 스코핑(ADR-0020 §3): 포털 조회는 `status='published' AND GrantService 매칭` 필수, 프롬프트 본문은 포털 응답에서 비노출(저작 IP 보호·프롬프트 유출 방지). **`can_access`를 카탈로그 목록뿐 아니라 상세·세션생성·stream 모든 진입점에 강제** — 목록에서 숨겨도 id 직접 호출로 바인딩되면 IDOR(미발행/미grant 어시스턴트로 대화 금지).
- **접근 제어·그룹은 ADR-0034(access 도메인)에 의존** — assistant 구현 전/동시에 `resource_grant`·`user_group`·`GrantService`가 선행돼야 한다. grant·그룹 운영 부담(멤버십 동기화 등)은 ADR-0034가 소유.
- grant가 없으면 비노출(안전 기본값)이라, 관리자가 발행만 하고 grant를 안 걸면 "왜 안 보이지" 혼선 — admin UI가 발행 시 grant 미설정을 경고.
- 어시스턴트 `tool_policy`의 `AUTO` 승격은 HITL 우회(ADR-0008) — 발행 전 관리자 검토 게이트.
- deprecated 어시스턴트에 바인딩된 기존 세션 처리 정책 필요(읽기 전용 유지 / 새 대화 차단).
- **"일반 대화"에 자유 대화가 없다** → 포털은 **published 어시스턴트가 최소 1개** 있어야 비어 보이지 않는다. seed 단계에서 범용 "기본 어시스턴트"(기본 모델·일반 지침)를 발행해 빈 상태를 방지하고, 카탈로그 빈 상태 UX도 필요(관리자에게 안내).
- `plugin_category` 공용 재사용이 두 도메인을 결합 — 분류 taxonomy가 갈라지면 `assistant_category`로 분기.

**후속 작업 / 미결**
- §4(b) `skill.scope` 도입(admin 공용 프롬프트 재사용) — ADR-0024 개정.
- 어시스턴트 대화 안에서 플러그인 애드온 조합(모델 A+B 합성 우선순위 정리).
- 어시스턴트 버전·변경 추적(프롬프트 개정 이력), deprecated 유예 UX.
- 어시스턴트별 관측(ADR-0007) — 어떤 어시스턴트가 얼마나 쓰였는지.
- 첨부·멀티모달·meeting 등 도메인 특화 능력을 어시스턴트 구성에 노출할지(현 범위는 prompt·model·connector·rag·policy).
