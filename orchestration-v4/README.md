# orchestration-v4

**LLM 오케스트레이션 플랫폼** v4 — 멀티테넌트 환경에서 챗(HITL 승인·스트리밍)·지식(RAG)·
아티팩트·프로젝트·어시스턴트·플러그인을 제공한다. **단일 Python 백엔드(FastAPI) + Next.js 프론트엔드
(관리자 admin · 사용자 portal)** 구성이며, 테넌트별 격리·커스텀 역할(RBAC)을 기본으로 한다.

- **처음이라면 → 프로젝트 분석 가이드**: [`docs/project-analysis.md`](docs/project-analysis.md) — 분석 순서·요청 흐름 추적·과업별 진입점
- **아키텍처 1장 요약**: [`docs/architecture.md`](docs/architecture.md)
- **설계 결정(근거)**: [`docs/adr/`](docs/adr/) — 시작점은 [ADR-0003](docs/adr/0003-single-python-backend.md)(단일 백엔드)·[0005](docs/adr/0005-ai-engine-layer.md)(엔진 레이어)·[0037](docs/adr/0037-multi-tenancy.md)(멀티테넌시)
- **구조↔표준 정렬·참조 소스**: [`docs/structure-and-references.md`](docs/structure-and-references.md)
- **기여자·에이전트 가이드**: [`CLAUDE.md`](CLAUDE.md)

## 주요 기능

- **멀티테넌시 + RBAC** (ADR-0037) — 테넌트 단위 격리(전 테이블 `tenant_id`), 커스텀 역할+capability 권한, 교차 테넌트 위임, `/t/<path>` 경로 로그인, 계층형 조직(ADR-0040), 감사 로그.
- **챗** (ADR-0008·0011) — 실 LLM(ChatLiteLLM 멀티 provider) + tool call **HITL 승인**(3-티어) + SSE 토큰 스트리밍 + 멀티모달 첨부(ADR-0014) + 장기 메모리(ADR-0015).
- **RAG** (ADR-0012·0038) — 지식베이스 그룹·문서·검색(pgvector), 테넌트·격리 타입별 스코프.
- **아티팩트** (ADR-0013) — 스트리밍 산출물 + 버전관리 + 공개 링크(토큰).
- **프로젝트·어시스턴트·스킬·커넥터·플러그인** — 대화/지침/지식 작업공간(0021), admin 저작 챗 서비스(0033), 재사용 지침 프리셋(0024), MCP 도구 확장(0022), 설치형 능력 번들(0030).
- **관측** (ADR-0007) — Langfuse(self-host) 트레이싱, opt-in.
- **인증** (ADR-0009) — 자체 ID/PW + HS256 JWT(OIDC 위임은 보존·비활성).

## 구조

모노레포 레이아웃(ADR-0004) — 배포 단위 기준 `apps/*` + `packages/*`.

```
orchestration-v4/
├─ apps/
│  ├─ api/       FastAPI 단일 백엔드 (uv) — 아래 레이어 구조 참고
│  ├─ admin/     Next.js (TS) — 관리자 UI (shadcn-admin, basePath=/admin — ADR-0006·0020)
│  └─ portal/    Next.js (TS) — 사용자 UI (린 구성, nginx 루트 `/` — ADR-0020)
├─ packages/
│  └─ contracts/ api OpenAPI → admin·portal TS 타입 (단방향 생성물, gitignore)
├─ deploy/       Docker Compose · Nginx · Postgres(init.sql) · 관측 스택 · 환경 파일(ADR-0018)
├─ tools/        OpenAPI export · 배포 · 로컬 env 부트스트랩 등 유틸
├─ docs/         architecture.md · adr/ · structure-and-references.md
└─ Taskfile.yml  루트 태스크 러너 (go-task)
```

### 백엔드 레이어 (`apps/api/src`) — 단방향 `domains → engine → core` (ADR-0005)

```
apps/api/src/
├─ domains/<d>/   # 수직 슬라이스 = HTTP 경계. 계층: api(라우터)·service·repository·schema
│    auth user tenant access menu dashboard api_key llm_resource   # 플랫폼·멀티테넌시·RBAC
│    chat project assistant skill connector plugin rag artifact     # 제품 기능
│    agent(골격)                                                     # 이식 대기
├─ engine/        # AI 실행 능력(재사용·provider 추상화). domains·FastAPI를 import하지 않음(import-linter 강제)
│    llm prompts graph agent rag memory artifact extraction observability
├─ core/          # 횡단 인프라: config · security(bcrypt·JWT) · tenant(contextvar·capability) ·
│                 # db(세션+before_flush 테넌트 스탬프) · response(ApiResponse) · storage(MinIO) ·
│                 # logging · middleware(request_id) · jobqueue(in-process 워커) · errors
└─ main.py        # 도메인 라우터 등록 + lifespan(관측 flush 등)
```

- **도메인**은 HTTP 경계 + 관계형 영속화만 — AI 연산은 `engine/`에 위임. 새 기능은 `domains/<name>/`에 수직 슬라이스로 추가 후 `main.py`에 라우터 등록.
- **계약은 단방향**: api가 유일 진실원 → `task gen-types`가 OpenAPI를 `packages/contracts`로 뽑고 admin·portal TS 타입을 생성(수기 DTO 금지, ADR-0003).
- **응답/케이싱 경계**: 백엔드는 `ApiResponse[T]`(snake_case) → 프론트 axios 인터셉터가 언랩 + camelCase 변환.
- 프론트 레이어·컨벤션 상세는 [`CLAUDE.md`](CLAUDE.md), 각 레이어 규칙은 `apps/api/src/{domains,engine}/README.md` 참고.

## 핵심 설계 (ADR-0003)

- **백엔드 단일 언어(Python)** — 폴리글랏의 계약 중복·drift 비용 제거.
- **인증 = 자체 ID/PW (ADR-0009)** — 백엔드가 자격 검증 후 HS256 JWT 발급(0003의 OIDC 위임 대체). OIDC(JWKS 검증) 코드는 보존·비활성.
- **멀티테넌시 + RBAC (ADR-0037)** — 테넌트 단위 격리(전 테이블 `tenant_id`), 커스텀 역할+capability, `/t/<path>` 경로 로그인. 신뢰 원천은 JWT·DB.
- **moon·교차언어 codegen 불필요** — 얇은 Taskfile + 단방향 OpenAPI→TS 생성.

## 개발

```bash
# 전제: uv, pnpm, go-task 설치
task dev          # api(:8000) + admin(:3000) + portal(:3100) 동시 기동
task lint
task test
task gen-types    # api OpenAPI → admin·portal TS 타입 재생성
```

go-task가 없으면 아래 "로컬 서버 띄우기"의 개별 명령으로 띄운다.

## 로컬 서버 띄우기 (빠른 시작)

최소 구성: **DB(pgvector)만 docker로, api·프론트는 bare-metal**로 띄운다. 작업 큐 워커는 api 프로세스
안에서 in-process로 함께 돈다(ADR-0032, `WORKER_IN_PROCESS=true` 기본) — 별도 worker 컨테이너 불필요.
Langfuse·Redis·MinIO·ClickHouse·관측 스택은 띄우지 않는다.

전제: `uv`, `pnpm`, `docker`, `node` 설치 (PowerShell 기준).

### 1. 환경 파일 준비 (최초 1회)

`local` example은 바로 쓸 수 있는 더미값이 채워져 있어 **복사만 하면 된다**(편집 불필요).

```powershell
cd deploy/environments/local
cp api.env.example api.env
cp compose.env.example compose.env
```

> **Claude Code 세션에선 자동이다.** `.claude/settings.json`의 SessionStart hook이
> `tools/bootstrap-local-env.mjs`를 돌려 `api.env`·`compose.env`가 없으면 example에서 복사한다(멱등).
> 새 Orca 워크스페이스(별도 worktree/clone)에서도 세션 시작만으로 local env가 준비된다 — 위 수동 복사는 폴백.
>
> 두 파일의 `POSTGRES_PASSWORD`는 일치해야 한다(기본 더미값은 이미 일치). `api.env`·`compose.env`
> 실파일은 gitignore된다(ADR-0018). dev/stg/prd는 example의 `REPLACE_ME`를 실제 값으로 교체해야 한다.

### 2. DB(pgvector) 기동

```powershell
cd ../../          # deploy/
$env:DEPLOY_ENV = "local"; docker compose -p orchestration-v4-local --env-file ./environments/local/compose.env up -d db
```

> `-p orchestration-v4-local` 프로젝트명과 `DEPLOY_ENV`는 반드시 맞춘다(아래 "로컬 디버깅" 참고).
> 빈 볼륨 최초 기동 시 `postgres/init.sql`이 `llmonl` 스키마·테이블·pgvector 확장을 자동 생성한다.

### 3. api 기동 (:8000)

```powershell
cd ../apps/api
uv sync --group dev   # 최초 1회
uv run poe dev        # --reload 포함, 로그가 터미널에 출력. in-process 워커 포함
```

- health 확인: `curl http://127.0.0.1:8000/health` → `{"status":"ok","env":"local"}`
- seed 로그인 계정(ADR-0037 멀티테넌시, 비밀번호는 `api.env`의 `SEED_*_PASSWORD`):
  - **플랫폼 운영자**: `platform-admin`(시스템 테넌트) — bare `/admin` 진입
  - **테넌트 관리자**: `admin`(기본 테넌트, SYSADMIN) — 테넌트 path로 진입
  - 로그인은 `POST /api/v1/auth/login {tenant_path?, tenant_slug?, username, password}` → HS256 JWT

### 4. (선택) 프론트엔드

```powershell
cd ../admin;  pnpm install; pnpm dev   # http://localhost:3000/admin  (/api → :8000 프록시)
cd ../portal; pnpm install; pnpm dev   # http://localhost:3100        (/api → :8000 프록시)
```

> admin은 basePath=/admin이라 루트(`/`)는 404 — 진입은 `/admin/login`(플랫폼) 또는 `/admin/t/<path>`(테넌트). portal은 `/`(기본) 또는 `/t/<path>`(테넌트) → 로그인 리다이렉트. 테넌트 path는 URL에 상주한다(ADR-0037 §A3, `proxy.ts` rewrite).

### 종료

```powershell
cd ../../deploy
$env:DEPLOY_ENV = "local"; docker compose -p orchestration-v4-local --env-file ./environments/local/compose.env stop db
```

## 로컬 디버깅 (브레이크포인트 · 모니터링 서버 제외)

소스 분석을 위해 **api만 디버거로 bare-metal 실행하고, 의존 인프라는 DB(pgvector) 하나만 docker로 띄우는** 구성.
모니터링 스택(grafana·prometheus·loki·promtail·cadvisor)과 Langfuse·Redis·ClickHouse·MinIO는 띄우지 않는다.

- `STORAGE_BACKEND=local` → 첨부는 로컬 디스크(`uploads/`)에 저장, MinIO 불필요
- Langfuse는 `api.env`의 `LANGFUSE_PUBLIC_KEY`·`LANGFUSE_SECRET_KEY`가 비면 **자동 비활성**(local example 기본값) → 관측 콜백·flush가 no-op(`engine/observability/langfuse.py`), Langfuse/Redis/ClickHouse 불필요. 완전히 끄려면 `LANGFUSE_ENABLED=false`.
- api 런타임의 유일한 필수 의존성은 **pgvector DB**(JWT 검증·장기메모리·전 도메인 영속화)

사전 준비(환경 파일 복사 → DB 기동 → api 의존성 동기화)는 위 **"로컬 서버 띄우기" 1~3단계**와 동일하다.
여기서는 브레이크포인트 디버깅 차이만 다룬다.

### VS Code 디버그 실행

1. `orchestration-v4` 폴더를 VS Code로 연다.
2. 분석할 코드에 브레이크포인트를 찍는다.
3. **실행 및 디버그(F5)** → `api: FastAPI debug (no reload)` 선택 (`.vscode/launch.json`).

디버그 구성의 핵심:
- **`--reload` 없음** — uvicorn reload는 하위 프로세스를 띄워 브레이크포인트가 바인딩되지 않는다. 코드 수정 반영이 필요하면 디버그 세션을 재시작한다.
- **`justMyCode: false`** — langgraph·litellm·fastapi 등 라이브러리 내부까지 스텝인 가능(엔진 동작 분석용).
- **`console: integratedTerminal`** — 디버그 세션 중에도 서버 로그가 통합 터미널에 그대로 출력된다.
- `ENV_FILE`로 `api.env`를 주입 → DB는 `localhost:8066`으로 접속.

### 로그 보기 (디버거 없이 터미널 실행)

브레이크포인트 없이 로그만 보며 띄우려면 터미널에서 직접 실행한다.

```powershell
cd apps/api
# poe dev: --reload 포함, 로그가 터미널에 출력됨 (ENV_FILE은 poe가 자동 주입)
uv run poe dev
```

reload 없이 실행하려면 uvicorn을 직접:

```powershell
cd apps/api
$env:ENV_FILE = "../../deploy/environments/local/api.env"
uv run uvicorn src.main:app --host 0.0.0.0 --port 8000
```

- 앱 로그 레벨은 `api.env`의 `LOG_LEVEL`(기본 `INFO`)로 조절한다 — 상세 분석 시 `LOG_LEVEL=DEBUG`.
  `main.py`가 루트 로깅을 설정하므로 도메인·엔진의 `logger.info()`도 터미널에 출력된다.
- 기동 시 DB 연결을 먼저 점검하므로(`core/db.py check_connection`), DB 좌표·비밀번호가 틀리면
  `DB 연결 실패: postgresql://…@host:port/db — <사유>` 로그와 함께 즉시 기동이 중단된다.

프론트엔드·종료는 위 **"로컬 서버 띄우기" 4단계·종료**와 동일하다.
