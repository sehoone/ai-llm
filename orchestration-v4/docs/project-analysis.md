#  프로젝트 분석 가이드 (Codebase Analysis Guide)

> orchestration-v4를 처음 받은 개발자(사람·AI 에이전트 공통)가 **프로젝트를 어떤 순서로 분석하고, 코드를 어디부터 따라가며 파악할지**를 안내한다.
>
> - 이 문서는 **길잡이(허브)** 다 — 내용을 중복 서술하지 않고 단일 출처로 링크한다. 현행 상태는 [`architecture.md`](architecture.md), 근거는 [`adr/`](adr/), 컨벤션·구현현황 총람은 [`../CLAUDE.md`](../CLAUDE.md), 스택은 [`stack.md`](stack.md).
> - **living doc** — 코드가 바뀌면 덮어써 갱신한다(ADR과 달리 불변 아님).
> - 최종 갱신: 2027-01-02

---

## 0. 이 문서의 위치 (다른 문서와의 관계)


| 질문                             | 읽을 문서                                                        |
| ------------------------------ | ------------------------------------------------------------ |
| **처음인데 뭘 어떤 순서로 보지?**          | **이 문서**                                                     |
| 지금 실제로 어떻게 구성돼 있나(토폴로지·도메인 현황) | [`architecture.md`](architecture.md)                         |
| 무엇으로 만들어졌나(언어·라이브러리·인프라)       | [`stack.md`](stack.md)                                       |
| 왜 이렇게 결정했나(대안·트레이드오프)          | [`adr/`](adr/) (+ [`adr/README.md`](adr/README.md) 목록)       |
| 구조가 업계 표준과 어떻게 정렬되나            | [`structure-and-references.md`](structure-and-references.md) |
| 작업 시 지켜야 할 컨벤션·경계·구현현황         | [`../CLAUDE.md`](../CLAUDE.md)                               |
| 어떻게 띄우고 디버깅하나                  | [`../README.md`](../README.md)                               |
| 운영 절차(체크포인터 업그레이드·백업)          | [`runbooks/`](runbooks/)                                     |


> **CLAUDE.md와의 차이**: CLAUDE.md는 *레퍼런스*(밀도 높은 규칙 총람, 작업 중 참조)다. 이 문서는 *학습 경로*(처음 한 번 통독)다. 둘 다 유지하되 역할이 다르다.

---

## 1. 한눈에 — 이 프로젝트가 뭔가

**멀티테넌트 LLM 오케스트레이션 플랫폼.** 단일 Python 백엔드(FastAPI) + Next.js 프론트 2개(관리자 `admin`·사용자 `portal`). 챗(HITL 승인·SSE 스트리밍)·지식(RAG)·아티팩트·프로젝트·어시스턴트·플러그인을 테넌트별 격리·커스텀 RBAC 위에서 제공한다.

가장 먼저 잡아야 할 **3개의 큰 그림**(나머지는 여기서 파생):

1. **레이어 단방향** `domains → engine → core` — HTTP 도메인이 AI 연산을 `engine/`에 위임, 공통 인프라는 `core/`. `import-linter`가 역방향 import를 빌드에서 차단. → [ADR-0005](adr/0005-ai-engine-layer.md)
2. **멀티테넌시** — 전 테넌트 소유 테이블에 `tenant_id`, 신뢰 원천은 URL이 아니라 **JWT·DB**. → [ADR-0037](adr/0037-multi-tenancy.md)
3. **계약 단방향** — 백엔드 OpenAPI가 유일 진실원 → `task gen-types`가 프론트 TS 타입 생성(수기 DTO 금지). → [ADR-0003](adr/0003-single-python-backend.md)

### 독서 순서 (처음 1회)

```
README.md (띄워보기)
  → 이 문서 §1~§4 (큰 그림 + 요청 1건 따라가기)
  → architecture.md (현행 전체)
  → 관심 도메인의 ADR + 해당 domains/<d>/ 코드
  → (깊게) structure-and-references.md, CLAUDE.md
```

---

## 2. 30분 안에 돌려보기

상세 절차는 [`README.md`](../README.md)의 **"로컬 서버 띄우기"** 와 **"로컬 디버깅"** 에 있다. 여기서는 체크리스트만:

1. **전제**: `uv`, `pnpm`, `docker`, `node` 설치 (PowerShell 기준).
2. **env 준비** — `deploy/environments/local/`의 `*.example`을 복사(local 더미값은 바로 사용 가능). *Claude Code 세션은 SessionStart hook이 자동 복사.*
3. **DB만 docker로**: pgvector 컨테이너 1개. (Langfuse·Redis·MinIO·관측 스택은 로컬 분석에 불필요 — 자동 비활성)
4. **api 기동**: `cd apps/api && uv sync --group dev && uv run poe dev` → `:8000`. health: `curl http://127.0.0.1:8000/health`.
5. **로그인 확인**: seed 계정으로 `POST /api/v1/auth/login` (비밀번호는 `api.env`의 `SEED_*_PASSWORD`).
   - `platform-admin` (시스템 테넌트) — 플랫폼 운영, bare `/admin`
   - `admin` (기본 테넌트, SYSADMIN) — 테넌트 path로 진입
6. **(선택) 프론트**: `apps/admin`(`:3000`, basePath `/admin`)·`apps/portal`(`:3100`).

> **소스 분석이 목적이면** VS Code `F5` → `api: FastAPI debug (no reload)`로 브레이크포인트 디버깅(`justMyCode:false`라 langgraph·litellm 내부까지 스텝인). — [README "로컬 디버깅"](../README.md).

---

## 3. 코드 읽는 법 — 요청 1건을 끝까지 따라가기

**이 프로젝트를 이해하는 가장 빠른 길은 요청 하나를 end-to-end로 추적하는 것이다.** 두 경로를 준비했다: ① 로그인(가장 단순, 경계 규칙이 다 보임) → ② 챗 메시지(가장 대표적, engine·HITL·SSE까지).

### 공통 골격 (모든 요청)

```
Browser → Nginx(:8060) → FastAPI main.py(라우터 등록)
  → domains/<d>/api.py  (HTTP 경계: 검증 + 인증 의존성)
  → domains/<d>/service.py  (유스케이스)
  → domains/<d>/repository.py  (DB 접근, tenant 스코프)
  → [필요 시] engine/*  (AI 연산 — LLM·RAG·graph)
  → ApiResponse[T] (snake_case) 로 감싸 반환
  → 프론트 axios 인터셉터가 unwrap + camelCase 변환 → 화면
```

- 라우터 조립 지점: [`apps/api/src/main.py`](../apps/api/src/main.py) — 모든 도메인 라우터가 `include_router(prefix="/api/v1/...")`로 등록된다. **"이 URL이 어느 코드로 가지?"는 항상 여기서 시작.**
- 응답 래퍼: [`core/response.py`](../apps/api/src/core/response.py) `ApiResponse[T]` = `{success, message, data}`. 프론트는 `data`만 다룬다.

### 경로 ① 로그인 (`POST /api/v1/auth/login`)

가장 단순하면서 **인증·테넌시·응답계약**이 한 번에 드러난다.


| 단계  | 파일·함수                                                                                                           | 하는 일                                                                                                         |
| --- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 1   | [`auth/api.py`](../apps/api/src/domains/auth/api.py) `login()`                                                  | 라우터 진입. `LoginRequest`(tenant\_path?·tenant\_slug?·username·password) 검증                                     |
| 2   | `auth/api.py` `_resolve_tenant()`                                                                               | 테넌트 해석 우선순위 **path > slug > `x-tenant-path` &gt; `x-tenant-slug` &gt; 기본**. path 실패 시 조용히 폴백하지 않음(잘못된 회사 방지) |
| 3   | [`auth/service.py`](../apps/api/src/domains/auth/service.py) `authenticate()`                                   | **테넌트 스코프** username 조회 + bcrypt `verify_password`. 사용자 부재 시에도 더미 해시 비교(타이밍 공격 완화). `status != active`면 거부   |
| 4   | `auth/api.py` `_issue_login()` → [`core/security.py`](../apps/api/src/core/security.py) `create_access_token()` | HS256 JWT 발급. subject=로컬 user id, 클레임에 `tid`·`tenant_slug`·`role_slug`·`roles`                               |
| 5   | 반환                                                                                                              | `ApiResponse.ok(LoginResponse{access_token, user})`                                                          |
| 6   | 프론트                                                                                                             | axios가 `data` unwrap → `stores/auth-store`(쿠키)에 토큰 저장. 이후 요청에 `Bearer` 첨부                                    |


```mermaid
sequenceDiagram
    participant FE as 프론트(axios)
    participant R as auth/api.py login()
    participant T as _resolve_tenant()
    participant S as service.authenticate()
    participant SEC as core/security
    participant DB as DB

    FE->>R: POST /api/v1/auth/login<br/>{tenant_path?, username, password}
    R->>T: 테넌트 해석 (path>slug>헤더>기본)
    T->>DB: Tenant 조회(path/slug)
    DB-->>T: tenant_id (없으면 401)
    R->>S: authenticate(tenant_id, username, password)
    S->>DB: get_by_username_in_tenant
    S->>SEC: verify_password(bcrypt)
    Note over S: 부재 시에도 더미 해시 비교(타이밍)<br/>status!=active면 거부
    S-->>R: User (실패 시 None→401)
    R->>SEC: create_access_token(sub=id, tid·role_slug…)
    SEC-->>R: HS256 JWT
    R-->>FE: ApiResponse.ok(LoginResponse)
    FE->>FE: unwrap data → auth-store(쿠키) 저장
```

**이후 모든 인증 요청**은 `get_current_user`를 거친다 — 여기가 멀티테넌시의 심장:


| 단계  | 파일·함수                                                                                    | 하는 일                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | [`auth/dependencies.py`](../apps/api/src/domains/auth/dependencies.py) `_resolve_user()` | ① `sk-` API 키 ② 자체 JWT 두 경로. JWT는 decode → 폐기(jti 블랙리스트) 확인 → 로컬 user 로드                                                                      |
| B   | `dependencies.py` `_establish_context()`                                                 | user의 테넌트·capability·교차범위를 1회 해석해 [`core/tenant`](../apps/api/src/core/tenant.py) **contextvar**에 주입. `X-Act-As-Tenant` 헤더면 교차 테넌트로 전환(범위 검증) |
| C   | `dependencies.py` `get_current_user` (**async 래퍼**)                                      | contextvar를 요청 태스크 프레임에서 세팅 — 그래야 sync 엔드포인트·`before_flush` 쓰기 스탬프·읽기 스코프·`require_permission`까지 전파된다                                         |


```mermaid
sequenceDiagram
    participant FE as 프론트(axios)
    participant EP as 보호된 엔드포인트
    participant GC as get_current_user (async)
    participant RU as _resolve_user()
    participant EC as _establish_context()
    participant CV as core/tenant contextvar
    participant DB as DB(+before_flush)

    FE->>EP: 요청 + Authorization: Bearer <JWT>
    EP->>GC: Depends(get_current_user)
    GC->>RU: sk- API키 또는 JWT 판별
    RU->>RU: JWT decode + jti 폐기 확인
    RU->>DB: user 로드(status active)
    RU-->>GC: User
    GC->>EC: 테넌트·capability·교차범위 해석
    EC->>CV: set_request_context(tenant_id, caps, scope)
    Note over CV,DB: 이후 읽기 스코프·쓰기 tenant_id 스탬프·<br/>require_permission이 이 contextvar를 참조
    GC-->>EP: User (컨텍스트 세팅 완료)
```

> 이 contextvar가 이후 **DB 쓰기 자동 `tenant_id` 스탬프**([`core/db.py`](../apps/api/src/core/db.py) `before_flush`)와 **읽기 스코프**·**capability 게이트**(`require_permission`)의 원천이다. 멀티테넌시를 이해하려면 이 세 지점을 함께 보라. → [CLAUDE.md "멀티테넌시·RBAC"](../CLAUDE.md), [ADR-0037](adr/0037-multi-tenancy.md)

### 경로 ② 챗 메시지 (`POST /api/v1/chat/sessions/{public_id}/messages`)

가장 대표적인 흐름. **domain → engine 위임**, **SSE 스트리밍**, **HITL 승인 게이트**가 전부 나온다.


| 단계  | 파일·함수                                                                                              | 하는 일                                                                                                                                                           |
| --- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | [`chat/api.py`](../apps/api/src/domains/chat/api.py) `send_message()`                              | `get_current_user` 통과 → `resolve_session_id(public_id)`로 외부 uuid를 내부 정수 id로 변환(ADR-0043) → `validate_files` (스트림 시작 전 400)                                     |
| 2   | [`chat/service.py`](../apps/api/src/domains/chat/service.py) `stream_message()`                    | 유스케이스. 사용자 메시지 영속 + system prompt 합성(skill·project·rag) + 그래프 실행                                                                                               |
| 3   | `service.py` `_resolve_model()` → [`engine/llm`](../apps/api/src/engine/llm/) `build_chat_model()` | per-request `LlmConfig`로 실모델(ChatLiteLLM) 조립. 리졸브 실패 시 `FakeToolCallingModel` 폴백                                                                               |
| 4   | [`engine/graph`](../apps/api/src/engine/graph/) (LangGraph)                                        | `stream_mode="messages"`로 토큰 스트림. tool call은 [`engine/agent`](../apps/api/src/engine/agent/) 3-티어 정책으로 판정                                                      |
| 5   | **HITL 분기**                                                                                        | CONFIRM 도구를 만나면 LangGraph `interrupt` → `event: approval_required`를 내고 **스트림을 닫는다**. 사용자가 `POST .../approvals`로 결정 제출 → `service.py` `resume()`이 체크포인트에서 이어 실행 |
| 6   | `chat/api.py` `_sse_response()`                                                                    | async 제너레이터를 `StreamingResponse`(text/event-stream)로 감쌈. 클라 연결 종료 시 취소가 모델까지 전파, 부분 응답 영속                                                                      |
| 7   | 프론트                                                                                                | [`lib/sse.ts`](../apps/portal/src/lib/sse.ts) `postStream`(fetch, 인터셉터 밖)으로 수신 → 이벤트 payload를 `keysToCamel`로 직접 변환                                             |


```mermaid
sequenceDiagram
    participant FE as 프론트(lib/sse.ts)
    participant API as chat/api.py send_message()
    participant SVC as service.stream_message()
    participant ENG as engine (llm·graph·agent)
    participant CP as Postgres 체크포인터

    FE->>API: POST /chat/sessions/{public_id}/messages (SSE)
    API->>API: resolve_session_id(uuid→id) + validate_files
    API->>SVC: stream_message(...)
    SVC->>SVC: 사용자 메시지 영속 + system prompt 합성
    SVC->>ENG: _resolve_model → LlmConfig (ChatLiteLLM)
    ENG->>CP: 그래프 상태 저장(스트림 단계마다)

    loop stream_mode="messages"
        ENG-->>FE: event: token (SSE 토큰)
    end

    alt CONFIRM 도구 만남 (HITL)
        ENG->>ENG: LangGraph interrupt
        ENG-->>FE: event: approval_required → 스트림 종료
        FE->>API: POST /chat/sessions/{public_id}/approvals (결정)
        API->>SVC: resume(group_key, decisions)
        SVC->>CP: 체크포인트에서 상태 복원
        SVC->>ENG: 이어서 실행
        ENG-->>FE: event: token … event: done
    else 승인 불필요
        ENG-->>FE: event: done
    end
```

**핵심 관찰**:

- **SSE는 `ApiResponse`로 감싸지 않는다** — 이벤트 프레이밍(ADR-0011). axios 인터셉터를 안 타므로 케이싱 변환을 `lib/sse.ts`에서 직접 한다.
- **engine은 DB·HTTP를 모른다** — 도메인이 값을 주입하고 engine이 실행만. `engine/`에서 `domains/`나 FastAPI를 import하면 `poe lint`(import-linter)가 깨진다.
- **체크포인터가 HITL 내구성의 핵심** — 기본 Postgres(`AsyncPostgresSaver`). interrupt된 세션이 재시작을 넘어 살아남는다. → [ADR-0042](adr/0042-postgres-checkpointer-default.md)·[0008](adr/0008-chat-human-approval.md)

---

## 4. 꼭 알아야 할 경계 규칙 (위반하면 리뷰·lint에서 막힘)


| 규칙            | 요지                                                                               | 강제·근거                                                                 |
| ------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| **레이어 단방향**   | `domains → engine → core`. engine은 domains·FastAPI import 금지                     | `import-linter`(`poe lint`) · [ADR-0005](adr/0005-ai-engine-layer.md) |
| **멀티테넌시**     | 테넌트 소유 테이블 `tenant_id NOT NULL` + `before_flush` 자동 스탬프. 읽기 스코프·capability 판정    | [ADR-0037](adr/0037-multi-tenancy.md) · [CLAUDE.md](../CLAUDE.md)     |
| **응답 래퍼**     | 백엔드는 `ApiResponse[T]`(snake\_case), 프론트는 axios 인터셉터 **한 곳**에서 unwrap + camelCase | `core/response.py` · `lib/case.ts`                                    |
| **계약 단방향**    | 백엔드 OpenAPI가 진실원 → `task gen-types`로 TS 생성. **수기 `interface`/DTO 금지**            | [ADR-0003](adr/0003-single-python-backend.md)                         |
| **인증**        | 백엔드가 ID/PW 검증 + HS256 JWT 발급. OIDC 코드는 보존·비활성                                    | [ADR-0009](adr/0009-self-id-password-auth.md)                         |
| **env 단일 소스** | `deploy/environments/<env>/{compose.env, api.env}`에만. app-level `.env*` 금지       | [ADR-0018](adr/0018-env-config-layout.md)                             |
| **로깅**        | `getLogger(__name__)` + snake\_case 이벤트 키 + `extra={}`. **f-string 금지**          | [ADR-0031](adr/0031-structured-logging-and-request-context.md)        |


---

## 5. "X 하려면 어디를 보나" — 과업별 진입점


| 하고 싶은 것                | 시작 지점                                                                                  | 참고                                                                                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **새 도메인 추가**           | `domains/<name>/`에 수직 슬라이스(`api·service·repository·schema·model`) + `main.py`에 라우터 등록  | [`domains/README.md`](../apps/api/src/domains/README.md)                                                                                                         |
| **기존 도메인에 새 API**      | 해당 `domains/<d>/api.py`에 라우트 추가 → service → repository                                 | 계약 변경 시 `task gen-types`                                                                                                                                         |
| **새 AI 능력(LLM·RAG 등)** | `engine/<cap>/`에 추가. DB·HTTP 의존 금지                                                     | [`engine/README.md`](../apps/api/src/engine/README.md) · [ADR-0005](adr/0005-ai-engine-layer.md)                                                                 |
| **새 프론트 화면**           | `apps/admin/src/` (shadcn 전체) 또는 `apps/portal/src/` (린). api 호출은 `src/api/<domain>.ts` | [CLAUDE.md "계약·경계"](../CLAUDE.md)                                                                                                                                |
| **권한·역할·조직 작업**        | `domains/access/` (roles·permissions·organizations·grant·audit)                        | [ADR-0034](adr/0034-resource-grants-and-user-groups.md)·[0035](adr/0035-role-model-and-assistant-access-scope.md)·[0040](adr/0040-hierarchical-organizations.md) |
| **외부 시스템 연동(MCP)**     | `templates/mcp-server/`를 `apps/<name>-mcp/`로 복제                                        | [`templates/mcp-server/README.md`](../templates/mcp-server/README.md)·[ADR-0022](adr/0022-connectors-mcp.md)                                                     |
| **디버깅(브레이크포인트)**       | VS Code `F5` → `api: FastAPI debug (no reload)`                                        | [README "로컬 디버깅"](../README.md)                                                                                                                                  |
| **특정 URL이 어느 코드로?**    | [`main.py`](../apps/api/src/main.py) 라우터 등록표                                           | —                                                                                                                                                                |


---

## 6. 자주 막히는 곳 (함정)

- **docker compose를 직접 조작할 때 프로젝트명**: 반드시 `-p orchestration-v4-<env>` + 셸 `DEPLOY_ENV=<env>`. 빼면 별도 네트워크에 고립 컨테이너가 떠 db·langfuse DNS에 못 붙는다. → [CLAUDE.md "로컬 docker 스택 운영"](../CLAUDE.md)
- **배포 스택 api는 hot-reload 안 됨**(이미지 빌드). 코드 수정 반영은 재빌드. `poe dev`(bare-metal)만 `--reload`. `api.env` 변경도 컨테이너 재생성 필요.
- **VS Code 디버그는 `--reload` 없음** — uvicorn reload가 하위 프로세스를 띄워 브레이크포인트가 안 붙는다. 수정 반영은 세션 재시작.
- **uv·ruff·pnpm이 PATH에 없을 수 있음** — lint/test/build는 사용자가 직접 실행(Claude 셸에서 실패할 수 있음).
- **도메인 로그가 안 보임**: `main.py`가 루트 로깅을 설정해야 나온다(`configure_logging()`). 상세 분석은 `api.env`의 `LOG_LEVEL=DEBUG`.
- **기동 즉시 중단**: `core/db.py check_connection`이 먼저 DB를 점검 — 좌표·비밀번호가 틀리면 `DB 연결 실패:` 로그와 함께 fail-fast. `compose.env`·`api.env`의 `POSTGRES_PASSWORD` 일치 확인.
- **세션 URL은 정수 id가 아니라 uuid**(`public_id`). API 경계에서 `resolve_session_id`로 내부 id 변환. → [ADR-0043](adr/0043-chat-session-public-identifier.md)

---

## 7. 다음 단계 — ADR 읽는 순서

전체 목록은 [`adr/README.md`](adr/README.md). 처음이라면 이 순서를 권장:

1. [0003](adr/0003-single-python-backend.md) 단일 Python 백엔드 — 전체 방향
2. [0004](adr/0004-apps-packages-monorepo-layout.md) 모노레포 레이아웃
3. [0005](adr/0005-ai-engine-layer.md) AI 엔진 레이어 — `domains→engine→core`
4. [0037](adr/0037-multi-tenancy.md) 멀티테넌시 + RBAC — **여러 파일에 걸친 핵심 규칙**
5. [0009](adr/0009-self-id-password-auth.md) 자체 ID/PW 인증
6. [0008](adr/0008-chat-human-approval.md)·[0011](adr/0011-chat-streaming-contract.md) 챗 HITL·스트리밍 계약
7. 이후 관심 도메인별 ADR (rag 0012·0038 / artifact 0013 / project 0021 / assistant 0033 / plugin 0030 …)

---

### 관련 문서

- [`architecture.md`](architecture.md) — 현행 아키텍처(토폴로지·도메인 현황)
- [`stack.md`](stack.md) — 기술 스택
- [`structure-and-references.md`](structure-and-references.md) — 구조 ↔ 외부표준 정렬
- [`../CLAUDE.md`](../CLAUDE.md) — 컨벤션·경계·구현현황 총람
- [`adr/README.md`](adr/README.md) — 설계 결정 이력