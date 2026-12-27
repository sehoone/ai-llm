# ADR-0037: 멀티테넌시 + 테넌트 RBAC — 회사 단위 격리·커스텀 역할·권한·공유

- 상태: Proposed
- 날짜: 2026-12-26
- 결정자: sehoone
- 관련: [ADR-0009](0009-self-id-password-auth.md) (자체 ID/PW 인증 — 로그인·역할·seed를 테넌트 인지로 확장) · [ADR-0035](0035-role-model-and-assistant-access-scope.md) (역할 3단계 — **본 ADR이 역할을 테넌트 커스텀 역할로 재편, enum 권한모델 개정**) · [ADR-0034](0034-resource-grants-and-user-groups.md) (grant·group — 테넌트 스코프 + 소유자·공유·access_level로 확장) · [ADR-0031](0031-structured-logging-and-request-context.md) (request contextvar — 테넌트·권한 컨텍스트 동형) · [ADR-0003](0003-single-python-backend.md)·[ADR-0005](0005-ai-engine-layer.md) (단일 백엔드·도메인 경계) · [ADR-0018](0018-env-config-layout.md) (seed·env) · [ADR-0020](0020-user-portal-frontend.md) (포털 — 서브도메인/slug 진입·개인 리소스 공유 UI)

## Context (맥락)

현재 플랫폼은 **단일 테넌트**이고 권한이 두 축뿐이다:

- **역할(RBAC)**: `users.role` 단일 enum `SYSADMIN·MANAGER·USER`(+본 ADR의 PLATFORM_ADMIN). `require_admin`은 사실상 SYSADMIN만 통과, **MANAGER는 비관리**(ADR-0035). 즉 "전부 아니면 전무".
- **리소스 가시성(grant)**: `resource_grant` allow-only — "이 어시스턴트를 누가 **보나**"만 표현(ADR-0034/0035).

두 가지 공백을 함께 메운다:

1. **회사 단위 격리 부재** — username/email 전역 UNIQUE, grant wildcard(`role`/`all`/`*`) 교차 노출, SYSADMIN 월권, 카탈로그 혼재.
2. **액션/관리 권한 위임 부재** — "누가 사용자·어시스턴트·지식베이스·커넥터를 **관리**할 수 있나"를 테넌트별로 세분해 위임할 수 없다. 회사마다 권한 체계가 다른데 고정 역할로는 표현 불가.

추가로, 사용자가 **자기 리소스(프로젝트·대화·지식)를 같은 회사 동료와 공유**하려는 요구가 있다 — 현재는 전부 `user_id` 단독 소유라 공유 불가.

> 결정의 본질: **테넌트를 1급 격리 경계**로 도입하고, 그 안에서 **권한을 테넌트 커스텀 역할(capability 집합)로 위임**하며, 리소스 공유를 기존 grant에 **소유자·공유·레벨**로 확장한다. 격리·권한 판정은 **한 곳에서 중앙 강제**한다.

## Decision (결정)

확정된 설계 축(결정자 선택):

| 축 | 선택 |
|---|---|
| 사용자↔테넌트 | **1 사용자 = 1 테넌트 (siloed)** — `users.tenant_id` 단일값 |
| 로그인 식별 | **테넌트 지정 로그인 (slug/서브도메인)** — `UNIQUE(tenant_id, username/email)` |
| 격리 강제 | **전 테이블 `tenant_id` + 중앙 강제** (앱 베이스 리포 1차 + RLS 백스톱) |
| 플랫폼 운영 | **`PLATFORM_ADMIN`**(교차 테넌트) — SYSADMIN은 "테넌트 내 관리자" |
| 권한 모델 | **테넌트별 커스텀 역할** — `tenant_role(permissions[])`, `users.role_id` |
| 권한 세분화 | **리소스종류별 관리 capability** (고정 enum 카탈로그) |
| 개인 공유 | **resource_grant를 사용자 소유 리소스까지 확장** + 소유자·access_level |
| 메뉴 관리 | **DB 메뉴 + capability 바인딩**(공통 템플릿) — §H |
| RLS 도입 | **Phase 1 앱 강제만, RLS는 Phase 2 후속** — §A4 |
| 테넌트 삭제 | **소프트 삭제(suspend)+유예 후 purge 배치** — §A6 |
| 공용 리소스 풀 | **없음(전부 테넌트 전용)** — 필요 시 후속 nullable 센티넬 |
| 감사 로그 | **지금 포함** — 권한·역할·grant·교차위임·act-as 변경 기록 §J |

---

### A. 테넌트 격리 (멀티테넌시)

#### A1. `tenant` 테이블 + 예약 플랫폼 테넌트

```
llmonl.tenant
  id          TEXT PK (uuid)
  slug        TEXT NOT NULL UNIQUE     -- 로그인·서브도메인 식별자(소문자 kebab, 불변 권장)
  name        TEXT NOT NULL            -- 표시명(회사명)
  status      VARCHAR(50) NOT NULL DEFAULT 'active'   -- active | suspended
  deleted_at  TIMESTAMP                -- NULL=live. 설정 시 삭제 예정(유예 후 purge 배치가 하드 삭제, §A6)
  created_at, updated_at
```

- **예약 시스템 테넌트**(slug=`platform`): `PLATFORM_ADMIN` 계정 소속처. `users.tenant_id NOT NULL` 불변식을 유지하기 위한 센티넬. 일반 테넌트로 노출/삭제 불가(상수 가드).
- `suspended`·`deleted_at` 테넌트는 로그인·API 전면 차단.

#### A2. `users` — 테넌트 소속 + 테넌트 스코프 UNIQUE

```sql
ALTER TABLE llmonl.users ADD COLUMN tenant_id TEXT;          -- 마이그레이션 후 NOT NULL
ALTER TABLE llmonl.users DROP CONSTRAINT users_username_key;  -- 실제 제약명 확인
ALTER TABLE llmonl.users DROP CONSTRAINT users_email_key;
ALTER TABLE llmonl.users ADD CONSTRAINT uq_users_tenant_username UNIQUE (tenant_id, username);
ALTER TABLE llmonl.users ADD CONSTRAINT uq_users_tenant_email    UNIQUE (tenant_id, email);
-- idp_subject(보존·비활성)도 복귀 시: UNIQUE(tenant_id, idp_subject)
```

#### A3. 로그인 — 테넌트 식별 (ADR-0009 개정)

진입점은 둘 중 하나로 테넌트 slug를 전달한다(둘 다 지원):

- **서브도메인**: `acme.portal.example.com` → nginx가 `X-Tenant-Slug: acme` 주입(ADR-0020 진입 재사용).
- **명시 필드**: `POST /api/v1/auth/login { tenant_slug, username, password }`.

```
1. slug → tenant 조회 (없거나 suspended면 401, 존재 노출 최소화)
2. (tenant_id, username) → user 조회 → verify_password
3. JWT 발급: 기존 클레임 + tid=<tenant_id>, tenant_slug, role_slug
```

JWT에 `tid`가 실리지만 **신뢰 원천은 DB `users.tenant_id`**다 — `get_current_user`가 user 로드 후 그 값으로 컨텍스트 세팅(위조 방지). 셀프 가입(`/auth/register`)은 `tenant_slug` 필수화(초대 토큰 흐름은 후속).

#### A4. 중앙 격리 강제 — contextvar + 스코프드 리포지토리 (+ RLS 백스톱)

**(a) 컨텍스트 (ADR-0031 request_id 동형)** — `core/tenant.py`:

```python
tenant_id_var: ContextVar[str | None]      # 현재 요청의 "작업 대상" 테넌트 (교차 운영 시 act-as 대상)
home_tenant_var: ContextVar[str | None]    # 사용자의 실제 소속 테넌트 (users.tenant_id)
platform_scope_var: ContextVar[object]     # 교차 테넌트 범위: NONE | ALL | frozenset[tenant_id] (§F)
capabilities_var: ContextVar[frozenset[str]]  # 작업 대상 테넌트에서의 유효 capability (§B4·§F)
def current_tenant_id() -> str: ...        # 미설정이면 예외(fail-closed)
```

`get_current_user`가 user 로드 **직후** 세팅한다. 일반 사용자는 `tenant_id=home_tenant`·`platform_scope=NONE`. 교차 테넌트 주체(§F)는 요청의 **작업 대상 테넌트**(path `/tenants/{id}/…` 또는 `X-Act-As-Tenant` 헤더)를 scope로 검증한 뒤 `tenant_id_var`를 그 대상으로, `capabilities_var`를 그 대상에서의 교차 capability로 세팅한다. 즉 과거의 "platform bypass 불리언"을 **범위 있는 act-as**로 일반화한다.

**(b) 앱 계층 중앙 강제 (1차 — 구현 반영)** — 두 메커니즘으로 수렴한다:
- **쓰기 스탬프**: `core/db.py`의 `before_flush` SQLAlchemy 이벤트 1곳이, 신규 객체 중 `tenant_id`가 비고 요청 컨텍스트가 있으면 `current_tenant_id()`로 자동 스탬프(전 테이블 커버, 리포 미변경). 컨텍스트 없음(워커·기동·공개 라우트)이면 건드리지 않아 nullable 유지(크래시 방지). `audit_log`는 제외(플랫폼 이벤트 의도적 NULL).
- **읽기 스코프**: `user_id` 소유가 없는 **공유/카탈로그**(llm_resource·assistant·plugin)는 리포의 `_scoped` 헬퍼로 `current_tenant_id()` 조건 부착(컨텍스트 있을 때만) + 단건 `get`에 IDOR 가드. `user_id` 소유 리소스는 기존 user_id 스코프로 **전이적 격리**.
> 설계 초안의 `TenantScopedRepository` 베이스 상속안은 채택하지 않았다(리포 전면 재작성 회귀 리스크 > 이점). 교차 운영은 `current_tenant_id()`가 act-as 대상을 가리켜 단일 테넌트로 수렴(§F); 전 테넌트 집계는 명시적 unscoped 조회로만(PLATFORM_ADMIN).

**(c) Postgres RLS (심층 방어 백스톱 — Phase 2 확정 후속)**: 테이블별 `tenant_isolation` 정책 + 요청 트랜잭션 GUC(`app.tenant_id`). ⚠️ 리포가 요청 중간에 `commit()`하므로 `SET LOCAL` 소실 → **세션 레벨 `SET` + 커넥션 반납 시 `RESET`**로 해결. **결정: Phase 1은 (b) 앱 강제만으로 출시·안정화, RLS는 GUC/커넥션 반납 리스크를 검증한 뒤 Phase 2로 도입**(이번 범위 밖). 전 테이블 `tenant_id`(§A5)는 Phase 1에 넣어 RLS 전환을 무스키마변경으로 가능케 한다.

#### A5. 전 도메인 테이블에 `tenant_id` (심층 방어)

`users·api_key·llm_resource·chat_*·rag_*·document·artifact_*·meeting_*·workflow_*·project·project_skill·connector·skill·plugin_*·assistant_*·user_group·user_group_member·resource_grant·tenant_role·tenant_role_permission` — 전부 `tenant_id TEXT NOT NULL` + 인덱스.

**누수 1순위(공유·가시성·권한)**: `resource_grant`·`user_group`·`tenant_role`·`assistant`·`plugin`·`llm_resource`는 반드시 테넌트 스코프 — wildcard/role/all/group 매칭이 테넌트를 넘지 않도록.

**열 추가 제외(사유)**: `tenant`(테넌트 자체)·`platform_grant`(§F — 본질적으로 교차 테넌트라 `tenant_scope`가 역할)·`menu`(§H — 공통 템플릿, 플랫폼 전역)·`audit_log`(§J — 플랫폼 전역, tenant_id는 대상 표시용)·`checkpoints/checkpoint_*`(LangGraph 소유, thread_id=세션 전이 격리)·`longterm_memory`(mem0 payload 필터)·`revoked_token`(jti 전역)·`job_queue`(payload에 tenant_id 실어 워커가 컨텍스트 복원).

#### A6. 신규 도메인 `domains/tenant/` (PLATFORM_ADMIN)

```
POST   /api/v1/tenants            생성(slug 검증·예약어 금지 + 기본 역할·메뉴 시딩 §B3·§H)
GET    /api/v1/tenants            전체 목록(교차)
PUT    /api/v1/tenants/{id}       수정(name·status — suspend/activate)
DELETE /api/v1/tenants/{id}       소프트 삭제: deleted_at 설정 + 즉시 차단(§A6 정책)
POST   /api/v1/tenants/{id}/admins  초기 SYSADMIN 프로비저닝
```

**삭제 정책(소프트 + 유예 purge)**: `DELETE`는 **하드 삭제가 아니라** `deleted_at`을 찍어 **즉시 로그인·API 차단**(데이터는 보존 — 가역·실수 복구 창). 유지보수 배치(chat 스윕과 동형, ADR-0029 advisory lock)가 **유예기간 경과**(config `tenant_purge_grace_days`) 테넌트를 골라 **연쇄 하드 삭제**(그 테넌트 `tenant_id`의 전 테이블 행 + user_group/grant/role/platform_grant 관련분). 복구는 `deleted_at` NULL 복원. 시스템 테넌트는 삭제 불가. **감사 로그(§J)에 삭제·purge 기록.**

---

### B. 테넌트 RBAC (권한 관리)

> ADR-0035의 고정 enum 역할을 **테넌트별 커스텀 역할 + capability 집합**으로 재편한다. 권한 판정은 **역할이 보유한 capability**로 하고, 역할 이름(slug)은 신원·builtin 식별에만 쓴다.

#### B1. capability 카탈로그 — 고정 enum (코드 상수)

리소스종류별 **관리 권한**. 전 테넌트 공통 어휘(코드 `Capability` StrEnum). 새 관리형 도메인 추가 시 여기에 더한다.

```
# 테넌트 스코프 (tenant_role에 부여 가능)
user:manage          사용자 CRUD·역할 배정
role:manage          테넌트 역할·권한 편집 (이 권한 자체의 위임 — 신중)
group:manage         그룹·멤버십
assistant:author     어시스턴트 저작·발행·접근정책
rag:manage           지식베이스(그룹·문서) 관리
connector:manage     커넥터(MCP) 관리
llm_resource:manage  LLM 리소스·키 관리
skill:manage         스킬 프리셋 관리
plugin:author        플러그인 저작·발행
workflow:manage      (선택) 워크플로우 관리형 운영
meeting:manage       (선택) 회의록 관리형 운영

# 플랫폼 스코프 (tenant_role에 부여 불가 — PLATFORM_ADMIN 또는 교차 위임 §F로만)
tenant:manage        테넌트 CRUD·정지
tenant:provision     테넌트 관리자 프로비저닝 + 교차 위임(platform_grant) 발급
tenant:read          전 테넌트 메타 조회(목록·상태)
support:read         교차 테넌트 읽기(지원·감사 — 변경 불가)
menu:manage          메뉴(공통 템플릿) 관리 (§H)
```

> **두 스코프**: *테넌트 스코프* capability는 `tenant_role`로 테넌트 **안**에서 위임(§B), *플랫폼 스코프* capability는 `platform_grant`로 테넌트를 **넘어** 위임(§F). 테넌트 capability도 `platform_grant`의 대상 테넌트에 걸어 교차 위임할 수 있다(파트너가 특정 회사의 `user:manage`).

> 일반 **사용(use)**(챗 대화·자기 리소스 CRUD·발행된 어시스턴트 이용)은 capability가 아니다 — 로그인 사용자 기본. capability는 **관리·저작**에만 건다. (ADR-0035의 "병행 권한체계" 우려는 *가시성* 축 중복을 겨눴고, 여기 capability는 *액션* 축이라 직교·비중복.)

#### B2. 역할 저장 — `tenant_role` + `tenant_role_permission`

```
llmonl.tenant_role
  id TEXT PK (uuid)
  tenant_id  TEXT NOT NULL
  slug       TEXT NOT NULL          -- sysadmin|manager|user|platform_admin|<custom-kebab>
  name       TEXT NOT NULL          -- 표시명
  is_builtin BOOLEAN NOT NULL DEFAULT false   -- 삭제·slug변경 금지
  created_at, updated_at
  UNIQUE(tenant_id, slug)

llmonl.tenant_role_permission
  role_id    TEXT NOT NULL
  capability TEXT NOT NULL
  PRIMARY KEY(role_id, capability)
```

`users`: `role_id TEXT NOT NULL`(→ tenant_role)가 **권한 원천**. `users.role`은 **denormalized slug 캐시**로 보존(JWT 표시·`is_admin` fast-path·로그) — 역할 배정 경로 1곳에서 `role_id`·`role`을 함께 갱신(drift 방지). `UserRole` enum은 **builtin slug 상수**로만 잔존(권한 판정원 아님).

- **capability는 role에만** 붙는다(사용자·그룹 직접 부여 없음 — 모델 단순·RBAC 정석). 그룹은 여전히 **리소스 가시성**(resource_grant subject=group)용.
- 커스텀 역할: 테넌트가 자유 생성(`KnowledgeManager = {rag:manage, skill:manage}` 등). 삭제 시 배정 사용자는 기본 `user` 역할로 강등.

#### B3. builtin 역할 — 테넌트 생성 시 시딩

| slug | 기본 capability | 편집 |
|---|---|---|
| `sysadmin` | **전체 테넌트 capability(암묵)** | 불가(항상 전부) |
| `manager` | 기본 subset(예: assistant:author·rag:manage·skill:manage) | **가능**(테넌트가 조정) |
| `user` | 없음 | 불가(비관리 baseline) |
| `platform_admin` | 플랫폼 capability — **시스템 테넌트에만** | 불가 |

builtin은 `is_builtin=true`로 slug/삭제 보호. SYSADMIN의 전체권은 **코드 상수**(행으로 전 capability를 나열하지 않음 — 신규 capability 자동 포함).

#### B4. 유효 권한 해석 + 강제

`PermissionService.effective_capabilities(user) -> frozenset[str]`:

```
1) role_slug == 'platform_admin'  → PLATFORM_CAPS        (교차 테넌트)
2) role_slug == 'sysadmin'        → ALL_TENANT_CAPS       (암묵·불변)
3) 그 외                          → tenant_role_permission(role_id) 조회
```

- `has_capability(user, cap)` / 의존성 **`require_permission(cap)`**(factory) — `capabilities_var` 조회.
- 기존 `require_admin`(소유권 바이패스·관리 UI 게이트)은 유지하되 의미 = **작업 대상 테넌트에서 관리 권한 보유**(builtin sysadmin 또는 교차 위임 §F). 세밀 엔드포인트는 `require_admin` → `require_permission('<domain>:manage')`로 **점진 이관**(예: `POST /users` → `user:manage`, 어시스턴트 저작 → `assistant:author`).
- 교차 테넌트 주체의 `effective_capabilities`는 **작업 대상 테넌트**에서의 위임 capability다(§F). `require_permission(cap)`은 테넌트 내 역할이든 교차 위임이든 동일하게 `capabilities_var`만 본다 — 엔드포인트는 "어디서 왔는지" 몰라도 된다.

#### B5. 역할·권한 관리 도메인 — `access` 확장 (ADR-0034 응집)

`access` 도메인(이미 그룹·grant = 인가 primitive 소유)에 **역할·권한**을 더한다(인가 응집, 별도 `domains/role` 대안은 §Alternatives). `require_permission('role:manage')`:

```
GET    /api/v1/permissions          capability 카탈로그(정적, 라벨·설명)
GET    /api/v1/roles                테넌트 역할 목록(+capability)
POST   /api/v1/roles                커스텀 역할 생성
PUT    /api/v1/roles/{id}           이름·capability 교체 (builtin은 capability만, user/sysadmin 불변)
DELETE /api/v1/roles/{id}           커스텀 역할 삭제(+배정자 user로 강등)
PUT    /api/v1/users/{id}/role      사용자 역할 배정 (require 'user:manage')
```

---

### C. 개인 리소스 공유 (resource_grant 확장 — ADR-0034)

#### C1. 소유자(owner) 개념 표준화

사용자 소유 리소스(`project·rag_group·chat_session·workflow` 등)는 `user_id`=**소유자**. 소유자는 **grant 없이 항상 전체 접근**(ADR-0034 §후속 "소유자 자동 접근" 실현). 소유 판정은 **소비 도메인**이 하고(느슨 결합 유지 — access는 owner를 모름), grant 매칭만 `GrantService`에 위임:

```
can_access(user, type, id) ⟺ owner(id)==user.id  OR  GrantService.can_access(user, type, id)
```

#### C2. grant에 `access_level` 추가

```sql
ALTER TABLE llmonl.resource_grant ADD COLUMN access_level TEXT NOT NULL DEFAULT 'view';  -- view | edit
```

- 관리자 **가시성** grant(assistant 등)는 `view`.
- 개인 **공유**는 `view`(열람) 또는 `edit`(협업). 소유자는 항상 full.
- `GrantService.can_access(..., require='edit')`로 편집 가드. `ResourceType`에 `project·rag_group` 등 사용자 리소스 추가.

#### C3. 공유 엔드포인트 (portal, 소유자 전용)

소비 도메인이 소유자 검증 후 `GrantService.set_grants`에 위임(테넌트 스코프). 예:

```
PUT  /api/v1/projects/{id}/shares   {grants:[{subject_type,subject_id,access_level}]}  # owner만
GET  /api/v1/projects/{id}/shares
```

목록은 `owned ∪ shared-in`(visible_ids + 소유분). **같은 테넌트 내 subject만** 허용(교차 공유 불가 — 테넌트 스코프가 자연 차단).

#### C4. 확정·구현 (2026-12) — 전 리소스 통합

§C1–C3의 패턴을 **전 사용자 리소스로 일관 적용**했다. 확정된 3개 결정:

1. **적용 범위 = 전 리소스**: `project`(기존) + `meeting`·`chat`·`workflow`·`skill`. `ResourceType`에 각 추가.
2. **SYSADMIN 공유 편집 가능**: 관리자는 접근(ACCESS_ALL)뿐 아니라 남의 개인 리소스 **공유 설정 변경**도 가능(`get_owned`가 owner∪admin). 모든 공유 변경은 **감사 로그(`grant.set`)** 기록.
3. **subject = 사용자 + 그룹**: `user_group`을 grant subject로 재사용(부서·팀 공유).

**공통 헬퍼 `access/sharing.py::PersonalSharing`** — 리소스 종류 1개를 받아 `can_read/can_edit`(소유자∪SYSADMIN∪grant)·`shared_in_ids`('Shared with me')·`list_shares`·`set_shares`(감사 포함)·`purge`를 제공. 소비 도메인은 `(repo.get, user_id)`만 넘기고 위임 — 20줄 공유 로직을 재구현하지 않는다. 레벨 가드는 `GrantService.can_access(..., require=EDIT)` + `GrantRepository.best_level_for`(wildcard 포함, edit>view>None).

**리소스별 레벨 매핑** — 읽기(view)/편집(edit)/소유자전용 3단계:

| 리소스 | view | edit | 소유자 전용 |
|---|---|---|---|
| project | 상세 열람 | — | 지식·세션·설정·삭제·공유설정 (§C4 주 참고) |
| meeting | 열람·전사·오디오 | 화자·회의록 수정·재생성 | 발행·삭제·공유설정 |
| chat | 메시지·첨부 열람 | (없음 — 읽기 공유) | 전송·재생성·이름변경·삭제·공유설정 |
| workflow | 실행·결과·스케줄/엔드포인트 조회 | 그래프·스케줄·엔드포인트·웹훅 편집 | 공유설정 |
| skill | 열람 | (없음 — 읽기 공유) | 수정·삭제·공유설정 |

**공유 대상 picker** — `GET /api/v1/directory/{users,groups}`(모든 인증 사용자, 현재 테넌트 스코프, 최소 필드). 관리 API(`require_admin`)와 분리. portal 재사용 `ShareDialog`(체크박스+레벨)로 projects·meeting·chat 배선(workflow는 portal 화면 없음, skill은 plugins 탭 — 백엔드·API·다이얼로그 준비 완료).

**삭제 연쇄** — 리소스 삭제 시 `PersonalSharing.purge`; 그룹 삭제 시 `GrantService.purge_subject`(기존).

> **알려진 한계(후속)**: 프로젝트 **지식/세션 read-through**는 rag 문서가 `user_isolated`(user_id 스코프)라 공유 멤버에게 자동 노출되지 않는다. 프로젝트 공유는 컨테이너·메타 수준(기존 baseline). 멤버 지식 공유는 rag의 **rag_group 스코프 조회**(user_id 무시, 프로젝트 접근자면 허용) 도입이 필요 — 별도 과제.

---

### D. Seed·마이그레이션 (ADR-0018 · 볼륨 유지)

**config**: `seed_tenant_slug`(`default`)·`seed_tenant_name`, `seed_platform_admin_*`(시스템 테넌트 PLATFORM_ADMIN). 기존 `seed_admin_*` = 기본 테넌트의 **sysadmin 역할** 사용자.

**기동 seed**: ① 시스템 테넌트(`platform`) + builtin platform_admin 역할 + PLATFORM_ADMIN 계정 → ② 기본 테넌트(`default`) + builtin(sysadmin/manager/user) 역할 + seed_admin(sysadmin). create-if-not-exists.

**마이그레이션(멱등 — init.sql 빈 볼륨 최초만, 유지 볼륨엔 수동 idempotent DDL)**:

```
1. tenant / tenant_role / tenant_role_permission / platform_grant / menu / audit_log 테이블 생성
   + 시스템·기본 테넌트 + builtin 역할 시딩 + menu 템플릿 시딩(§H4, 비어있을 때만)
2. 전 테넌트 소유 테이블에 tenant_id 추가(nullable) → 기존 전 행 backfill(기본 테넌트) → NOT NULL + 인덱스
3. users: role_id 추가 → 현재 role 문자열을 테넌트의 동명 builtin 역할로 매핑 backfill → NOT NULL
4. users 전역 UNIQUE drop → 테넌트 스코프 UNIQUE add
5. resource_grant.access_level 추가(기본 'view')
6. (RLS phase면) 정책 ENABLE
```

⚠️ **파괴적 경계**(역할 enum→role_id + 전역 UNIQUE 재정의 + 전 테이블 열) — 코드·DDL **원자적** 배포 + **테넌트별 로그인·관리접근·권한 스모크** 필수(task deploy-test 확장).

### E. 프론트·규약

- **portal**: 서브도메인 진입 → 로그인 slug 자동. **개인 리소스 공유 UI**(프로젝트/지식 "공유" — subject·access_level 편집).
- **admin**: 로그인 slug + **플랫폼 관리 화면**(PLATFORM_ADMIN: 테넌트 CRUD·정지·프로비저닝) + **역할·권한 관리 화면**(capability 체크박스로 역할 편집, 사용자 역할 배정). 기존 관리 화면은 자동 테넌트 스코프라 변경 최소. **메뉴·내비게이션 상세는 §G**(capability 게이트 + 테넌트 전환기).
- 계약 변경(JWT `tid`·`role_slug`, login `tenant_slug`, tenant/role/permission API, grant `access_level`) → `task gen-types` 양쪽 재생성.
- **CLAUDE.md 규칙 추가**: 새 테넌트 소유 테이블은 `tenant_id` 컬럼 + ORM 모델 필드(= before_flush 자동 스탬프 대상); 공유/카탈로그(user_id 없음) 리포는 `_scoped` 필터; 새 관리 엔드포인트는 `require_admin` 대신 **capability `require_permission`**; 새 관리형 도메인은 capability 카탈로그에 1개 추가. **convention-checker**에 테넌트 스코프·capability 게이트 점검 추가.

---

### F. 교차 테넌트 권한 (platform scope) — 범위 있는 위임

> "테넌트별 권한"(§B)만으로는 **여러 회사를 넘나드는 운영**이 안 된다. PLATFORM_ADMIN 전부/전무 바이패스 하나로는 "특정 회사 몇 곳만 관리하는 파트너", "전 테넌트 조회만 가능한 지원팀" 같은 **한정 범위 교차 권한**을 표현 못 한다. 이를 **(대상 테넌트 범위) × (capability)** 위임으로 일반화한다.

#### F1. `platform_grant` — 교차 테넌트 위임

```
llmonl.platform_grant
  id           TEXT PK (uuid)
  user_id      BIGINT NOT NULL        -- 교차 운영 주체(시스템 테넌트 소속)
  tenant_scope TEXT   NOT NULL        -- '*'(전 테넌트) | 특정 tenant_id
  capability   TEXT   NOT NULL        -- '*'(전체) | 테넌트 capability(§B1) | 플랫폼 capability
  created_at
  UNIQUE(user_id, tenant_scope, capability)
```

- **PLATFORM_ADMIN builtin** = 암묵 `('*','*')`(코드 상수, 행 불요) — 신규 테넌트·capability 자동 포함.
- **파트너/MSP**: `(user=42, tenant_scope=<tenantA>, capability='*')`, `(42, <tenantB>, 'user:manage')` → A는 전권, B는 사용자 관리만.
- **지원/감사**: `(user=99, '*', 'support:read')` 같은 **읽기 전용 플랫폼 capability**(카탈로그에 `support:read`·`tenant:read` 등 플랫폼 스코프 추가). 전 테넌트 조회 가능·변경 불가.
- `platform_grant`는 **시스템 테넌트 소속 주체**에만 의미(일반 테넌트 사용자는 자기 테넌트에 갇힘 — siloed 불변식 유지).

#### F2. 해석 — act-as 대상 테넌트별로 수렴

```
platform_scope(user) -> NONE | ALL | set[tenant_id]     # user_id의 platform_grant tenant_scope 합
platform_caps(user, target_tenant) -> set[cap]          # 해당 target에 유효한 capability 합
                                                        #  ('*',*)→전체, (target,*)→전체, (target,cap)→cap, ('*',cap)→cap
```

요청 처리:

```
1. 교차 주체가 작업 대상 테넌트 T 지정 (path /tenants/{T}/… 또는 X-Act-As-Tenant: T)
2. T ∈ platform_scope(user) 검증 (아니면 403)  — 범위 밖 테넌트 접근 차단
3. tenant_id_var = T,  capabilities_var = platform_caps(user, T)
4. 이후 전 도메인은 §A4 중앙 강제로 T에 스코프 + §B4 require_permission으로 판정
   → 도메인 코드는 "교차에서 왔는지" 모른 채 평소대로 동작
```

- 대상 미지정 **전 테넌트 집계**(플랫폼 대시보드·테넌트 목록)는 `ALL` 범위 + 플랫폼 capability가 필요하고, 리포의 `unscoped()` escape-hatch로만 교차 조회(§A4 b). 일반 엔드포인트엔 열지 않는다.
- **감사 필수**: 교차 주체의 act-as 접근은 `user_id`·`target_tenant`·`capability`를 구조화 로깅(ADR-0031) — "누가 어느 회사 데이터를 만졌나" 추적.

#### F3. 관리 — PLATFORM_ADMIN이 위임

```
GET    /api/v1/platform/grants?user_id=      교차 위임 목록
PUT    /api/v1/platform/grants/{user_id}     위임 교체 {grants:[{tenant_scope, capability}]}   # require 'tenant:provision'
```

위임 생성은 **플랫폼 capability**(`tenant:manage`/`tenant:provision`) 보유자만 — 교차 권한의 발급 자체가 교차 권한이라 권한 상승 경로를 PLATFORM_ADMIN로 가둔다(§Consequences).

---

### G. 관리자 메뉴·내비게이션 — capability 기반 (admin)

> admin 사이드바는 현재 **정적** `components/layout/data/sidebar-data.ts`(`navGroups` → `NavLink`/`NavCollapsible`) + 상단 `team-switcher`다. 멀티테넌시·RBAC·교차 위임을 노출하려면 메뉴를 **capability로 게이트**하고, 교차 주체용 **테넌트 전환기**를 둔다. 메뉴 숨김은 **표시(cosmetic)**일 뿐 — 모든 라우트·API는 서버에서 `require_permission`로 재강제(§B4).

#### G1. 메뉴 트리 (capability 태그)

각 항목에 **요구 capability**를 태그한다(보유해야 노출). 그룹은 노출 항목이 하나도 없으면 **그룹째 숨김**.

```
[테넌트 전환기]  team-switcher 재사용 — §G3

General (전원)
  Dashboard               /                     (게이트 없음)

Workspace — 테넌트 콘텐츠 저작/관리
  Assistants              /assistants           assistant:author
  Plugins                 /plugins              plugin:author
  RAG Documents           /rag-documents        rag:manage
  Workflows               /workflows            workflow:manage
  Chat History            /chat-history         user:manage        (관리자 열람)

Access — 인가(테넌트)                                   ← 신규 그룹
  User Management         /users                user:manage
  User Groups             /groups               group:manage
  Roles & Permissions     /roles                role:manage        ← 신규 (§B5)

Configuration — 설정
  LLM Resources           /llm-resources        llm_resource:manage
  Auth Keys               /api-keys             user:manage

Platform — 플랫폼 운영(교차)                            ← 신규 그룹·platform 스코프만 노출
  Tenants                 /tenants              tenant:manage | tenant:read
  Cross-tenant Grants     /platform/grants      tenant:provision
  Platform Overview       /platform             tenant:read | support:read
```

- **SYSADMIN**은 전체 테넌트 capability 암묵 보유(§B3) → Workspace·Access·Configuration 전부 노출, Platform 그룹은 숨김(테넌트 안 역할).
- **커스텀 역할**(예: `rag:manage`만)은 "RAG Documents"만 노출.
- **Platform 그룹**은 플랫폼 스코프 capability(§B1·§F)가 하나라도 있을 때만 — 일반 테넌트 관리자에겐 안 보임.

#### G2. 게이트 메커니즘

메뉴 트리 자체는 **DB에서 관리**(§H)하고, 노출은 capability로 필터한다. G1은 그 **초기 seed 트리**다.

- **capability 원천**: 로그인 후 **`GET /api/v1/auth/me`** (신규)가 `{ user, tenant, role_slug, capabilities[], platform_scope }`를 반환 → `stores/auth-store.ts`에 보관. SYSADMIN의 암묵 전체권·교차 act-as는 **서버가 전개해** capabilities[]로 내려줌(프론트가 역할 특수규칙을 모르게).
- **메뉴 필터**: `GET /api/v1/menus`(§H2)가 `enabled ∧ capability` 조건으로 걸러진 **유효 트리**를 반환 → `app-sidebar.tsx`가 그대로 렌더(정적 `sidebar-data.ts` 필터링이 아니라 서버 트리 렌더 — §H4).
- **라우트 가드**: `(authenticated)` 레이아웃이 토큰을 보듯, 페이지도 자기 capability를 검사해 미보유 시 403/리다이렉트(메뉴 숨김과 **이중**, 서버가 최종 권위).

#### G3. 테넌트 전환기 (team-switcher 재사용 — §F act-as)

상단 `team-switcher`(현재 정적 "AI ADMIN")를 테넌트 컨텍스트로 바꾼다:

- **일반 테넌트 관리자**: 소속 테넌트명 **배지**(전환 불가, 읽기 전용).
- **교차 주체**(platform_scope ≠ NONE): `platform_scope` 테넌트 목록을 드롭다운으로 — 선택 = **act-as 대상 전환**. 선택값을 스토어에 저장하고 **axios 인터셉터가 `X-Act-As-Tenant` 헤더를 첨부**(§F2). 전환 시 메뉴·데이터가 그 테넌트 capability로 재구성(현재 어느 회사에서 작업 중인지 상시 표기 — §Consequences act-as 혼동 가드).
- `ALL` 범위(PLATFORM_ADMIN)는 "플랫폼(집계)" 가상 항목 + 개별 테넌트 선택 모두 제공.

#### G4. 신규 라우트·화면

```
/tenants, /tenants/[id]      테넌트 CRUD·정지·초기 SYSADMIN 프로비저닝  (§A6)
/platform/grants             교차 위임 편집 — 사용자별 (tenant_scope × capability)  (§F3)
/platform                    플랫폼 개요(테넌트·사용량 집계, unscoped 조회)
/roles, /roles/[id]          역할 목록·capability 체크박스 편집 + 사용자 역할 배정  (§B5)
/menus                       메뉴 트리 CRUD·순서·노출·아이콘 + required_capability 바인딩  (§H3)
```

- 기존 `/users`·`/groups`·`/assistants` 등은 **자동 테넌트 스코프**(§A4)라 화면 로직 거의 무변경 — 데이터가 현재(또는 act-as) 테넌트로 한정될 뿐.
- 계약: `/auth/me`·tenant·role·permission·platform_grant API → `task gen-types`로 admin TS 재생성(단방향).

#### G5. portal(사용자) 메뉴

사용자 포털은 capability 메뉴가 아니라 **소유·공유 리소스** 중심이다 — "공유됨(Shared with me)" 섹션 추가(§C: `owned ∪ shared-in`), 각 리소스에 **공유 버튼**(소유자만, subject·access_level 편집). 관리 메뉴 없음.

---

### H. 메뉴 관리 — DB 메뉴 + capability 바인딩 (공통 템플릿)

> §G는 메뉴를 **코드 고정**(`sidebar-data.ts`)했다. 운영자가 메뉴를 **데이터로 관리**(등록·순서·아이콘·노출)하도록 DB로 승격한다. 단 **권한의 단일 진실원은 capability**(§B) — 메뉴는 그 capability를 **참조만** 하는 표현 계층이다. 메뉴를 역할에 직접 바인딩하는 "2번째 권한 그리드"는 두지 않는다(메뉴↔API drift 방지).

#### H1. `menu` 테이블 (공통 템플릿 — tenant_id NULL)

```
llmonl.menu
  id                  TEXT PK (uuid)
  parent_id           TEXT            -- 그룹/계층(자기참조). NULL=최상위 그룹
  title               TEXT NOT NULL
  path                TEXT            -- 라우트 경로. 그룹(헤더)이면 NULL
  icon                TEXT            -- lucide 아이콘 '이름'(문자열 → 프론트가 컴포넌트 매핑)
  sort_order          INT  NOT NULL DEFAULT 0
  required_capability TEXT            -- Capability(§B1) 참조. NULL=게이트 없음(전원)
  is_system           BOOLEAN NOT NULL DEFAULT false  -- 코어 메뉴(삭제 금지, path 고정)
  enabled             BOOLEAN NOT NULL DEFAULT true
  created_at, updated_at
```

- **공통 템플릿**: `tenant_id` 없음(결정자 선택) — 전 테넌트 동일 트리, **보이는 것만 capability로 달라진다**. 따라서 `menu`는 **플랫폼 전역 테이블**(테넌트 스코프 아님, §A5 제외군). 관리 주체는 PLATFORM_ADMIN.
- `required_capability`는 **그 메뉴가 가리키는 페이지의 실제 API capability와 일치**해야 한다 — 코드의 **route→capability 레지스트리**를 진실원으로, 관리 UI가 그 값을 기본 제시·검증(H3).

#### H2. 노출 해석 — enabled ∧ capability

```
메뉴 노출  ⟺  enabled = true
            ∧ (required_capability IS NULL  ∨  hasCapability(user, required_capability))
```

- 백엔드 **`GET /api/v1/menus`** 가 사용자 **유효 트리**(위 조건으로 필터 + parent 접힘 정리)를 반환 → 프론트는 **그대로 렌더**(존재 미노출로 메뉴 정보 누수도 차단). capability 전개(SYSADMIN 암묵전권·교차 act-as)는 서버가 수행(§G2 동일 원천).
- **권위는 여전히 API**: 메뉴가 보여도 페이지·API는 `require_permission` 재강제(§B4). 메뉴는 cosmetic(§Consequences).

#### H3. 메뉴 관리 화면 + 안전장치

capability 카탈로그에 **`menu:manage`(플랫폼 스코프)** 추가. 화면 `/menus`(require `menu:manage`):

- 트리 CRUD·드래그 순서(`sort_order`)·enable 토글·아이콘 선택(**lucide 이름 고정 목록**).
- **`path`는 자유 입력이 아니라 "등록된 라우트" 선택기**(코드의 route 레지스트리 enum) — 죽은 링크 방지(메뉴는 페이지를 만들지 못한다).
- **`required_capability`는 route→capability 레지스트리 기본값 제시** + 다른 값 선택 시 **불일치 경고**("메뉴는 보이나 페이지에서 403날 수 있음"). 이로써 메뉴 설정이 느슨해도 API가 최종 차단.
- `is_system` 메뉴는 삭제·path 변경 금지(노출·순서·아이콘만).

#### H4. 프론트 전환 — 정적 → DB, 코드는 seed·fallback

- `app-sidebar.tsx`가 `sidebar-data.ts` 대신 **`/menus` 결과**를 렌더. `types.ts`는 서버 트리 형태로(아이콘=문자열).
- `sidebar-data.ts`(현 §G1 트리)는 **menu 테이블 seed 정의**(최초 기동 시 비어있으면 삽입) + 네트워크 실패 시 **오프라인 fallback**으로 보존.
- **아이콘 매핑**: DB는 React 컴포넌트를 못 담으므로 `icon`은 문자열, 프론트가 `{ 'Bot': Bot, ... }` 맵으로 해석(미등록 이름은 기본 아이콘).
- 신규 페이지는 **여전히 배포 필요**(라우트+레지스트리 등록) → 이후 메뉴 행을 그 라우트로 가리키면 즉시 노출(코드 배포 없이 메뉴 추가·순서·노출 변경 가능).

---

### I. 권한관리 화면 (admin)

> §B(역할·capability)·§C(공유)·§F(교차)·§H(메뉴)의 **저작 UI**를 구체화한다. 혼선을 막기 위해 **권한의 3면(surface)** 을 화면에서도 분리한다 — 섞으면 "어디서 뭘 바꾸는지" 모호해진다.

#### I0. 권한 3면 — 어디서 무엇을 관리하나

| 면(surface) | 질문 | 화면 | 모델 |
|---|---|---|---|
| **역할·권한** | "무엇을 **할** 수 있나(관리/저작)" | `/roles` (§I1) + `/users` 역할배정(§I2) | tenant_role × capability (§B) |
| **리소스 가시성** | "이 리소스를 누가 **보나**" | 리소스별 **Access 탭**(어시스턴트 등) + 어시스턴트 전체접근 정책 | resource_grant (§C·ADR-0033/0035) |
| **교차 테넌트** | "어느 **회사**를 넘나드나" | `/platform/grants` (§I3) | platform_grant (§F) |
| **메뉴** | "무엇을 **보여줄** 것인가(표현)" | `/menus` (§H3) | menu × required_capability |

그룹(`/groups`)은 독립 권한면이 아니라 위 grant의 **주체 묶음**일 뿐(§B2) — 화면도 "그룹=사람 묶음"으로만 안내.

#### I1. 역할·권한 — `/roles` (`features/roles/`)

하우스 컨벤션(`index.tsx` = Provider+Content, `components/` data-table·columns·dialog·provider, `data/schema.ts`). require `role:manage`.

- **목록 테이블**: `name` · `slug` · `builtin` 배지 · **capability 수** · **배정 사용자 수** · 행 액션(편집/삭제). Primary 버튼 "새 역할".
- **역할 편집기**(dialog 또는 `/roles/[id]`) — 중심은 **capability 매트릭스**:

```
역할: KnowledgeManager                       [이름 편집]
─ 리소스별 관리 권한 (도메인 그룹, 체크박스) ──────────────
 ▢ 사용자    user:manage
 ▢ 역할·권한 role:manage        ⚠ 권한상승 주의(§Consequences)
 ▢ 그룹      group:manage
 ☑ 지식      rag:manage
 ☑ 스킬      skill:manage
 ▢ 어시스턴트 assistant:author
 ▢ 커넥터    connector:manage
 ▢ LLM 리소스 llm_resource:manage
 ▢ 플러그인  plugin:author
 … (그룹 헤더에 "그룹 전체 선택")
```

- **builtin 제약**(§B3): `sysadmin` = 전체 체크+**비활성**("항상 전부"), `user` = 전체 해제+비활성, `manager` = 편집 가능, `platform_admin` = 시스템 테넌트에서만·플랫폼 capability. 커스텀 = 자유.
- **플랫폼 capability**(`tenant:*`·`support:read`·`menu:manage`)는 **tenant_role 매트릭스에 미표시**(§B1 — 테넌트 역할에 부여 불가). 교차 위임은 §I3.
- 저장 → `PUT /api/v1/roles/{id}`(capability 교체, §B5). 삭제(커스텀만) → 배정 사용자 `user`로 강등 안내 다이얼로그.
- `role:manage` 자가 부여 경고 + **자기 역할엔 자기권한 확대 금지** 가드(§Consequences 권한상승).

#### I2. 사용자 역할 배정 — `/users` 확장

기존 users feature에 최소 증분: **Role 컬럼** 추가 + 행 액션 "역할 변경"(role 드롭다운 다이얼로그) → `PUT /api/v1/users/{id}/role`(require `user:manage`). 생성/수정 다이얼로그(`users-action-dialog`)의 role 입력을 **enum → 테넌트 역할 목록**(`GET /roles`)으로 교체. 현재 role은 자동 테넌트 스코프(§A4)라 **자기 테넌트 역할만** 선택지.

#### I3. 교차 테넌트 위임 — `/platform/grants` (`features/platform-grants/`)

Platform 그룹(§G1), require `tenant:provision`. **PLATFORM_ADMIN 전용 저작**(§F3).

- **목록**: 교차 주체(시스템 테넌트 사용자)별 요약 — 사용자 · 범위 요약(`전체` 또는 `회사 N곳`) · capability 요약.
- **위임 편집기**(사용자 1명): 행 추가 = `(tenant_scope, capability)`.
  - `tenant_scope`: **전체(`*`)** 또는 테넌트 선택기(`GET /tenants`).
  - `capability`: **전체(`*`)** 또는 카탈로그 선택(테넌트 capability + 플랫폼 capability 모두 선택 가능 — §F1).
  - 예: `(회사A, *)` + `(회사B, user:manage)`. 저장 → `PUT /api/v1/platform/grants/{user_id}`(§F3).
- **가드**: 자기 자신 범위 확대 금지 · 발급 전수 감사(§F2·Consequences).

#### I4. 리소스 가시성·개인 공유 — 중앙 화면 아님(리소스에 귀속)

- **어시스턴트 Access 탭**(ADR-0033 §8)·**전체접근 정책**(ADR-0035 §4)은 기존 어시스턴트 저작 화면에 귀속 — grant subject(role/user/group/all·wildcard)를 편집. require `assistant:author`.
- **개인 공유**는 portal의 리소스별 "공유" 버튼(§C3·§G5) — admin 중앙 화면 아님.
- 즉 권한관리 메뉴(`/roles`·`/platform/grants`)는 **capability·교차**만, **가시성은 각 리소스가 자기 Access로** 소유(ADR-0034 느슨결합과 일관).

#### I5. 공용 데이터·계약

- 모든 화면이 쓰는 **capability 카탈로그**는 `GET /api/v1/permissions`(정적, 라벨·설명·도메인그룹·스코프) 1소스 — 매트릭스·선택기가 이것으로 렌더(프론트 하드코딩 금지, 백엔드가 진실원 — ADR-0003).
- 계약(roles·permissions·users/{id}/role·platform/grants·tenants) → `task gen-types` 재생성. DTO는 생성 스키마 파생(수기 interface 금지, CLAUDE.md 규약).

---

### J. 권한 변경 감사 로그

> 권한·역할·grant·교차위임·act-as는 **보안 민감 변경**이다 — "누가 언제 무엇을" 추적을 **지금 포함**(결정). 구조화 로깅(ADR-0031)과 별개로, **조회·운영용 영속 감사 테이블**을 둔다.

#### J1. `audit_log` 테이블 (append-only)

```
llmonl.audit_log
  id          BIGSERIAL PK
  tenant_id   TEXT            -- 대상 테넌트. 플랫폼 이벤트(테넌트 CRUD·교차위임)는 NULL
  actor_user_id BIGINT NOT NULL  -- 행위자(교차면 시스템 테넌트 사용자)
  acting_as_tenant TEXT         -- act-as 대상(§F). 일반 요청은 NULL
  action      TEXT NOT NULL    -- role.update | user.role_change | grant.set | platform_grant.set | tenant.delete | tenant.purge | act_as.enter …
  target_type TEXT             -- role | user | resource_grant | platform_grant | tenant | menu
  target_id   TEXT
  before      JSONB            -- 변경 전(민감값 마스킹)
  after       JSONB            -- 변경 후
  request_id  TEXT             -- ADR-0031 상관관계
  created_at  TIMESTAMP NOT NULL DEFAULT NOW()
  -- INDEX (tenant_id, created_at) · (actor_user_id, created_at) · (action)
```

- **append-only**(UPDATE/DELETE 없음, 유지보수 배치가 보존기간 경과분만 정리). **민감값 마스킹**(비밀번호·키 — 미들웨어 `_redact` 재사용).
- 기록 대상(최소): **역할 capability 변경·사용자 역할 배정·resource_grant 변경·platform_grant 발급/회수·act-as 진입·테넌트 생성/삭제/purge·메뉴 변경.**

#### J2. 기록 지점·조회

- **서비스 계층 1곳**: `AuditService.record(action, target, before, after)` — 변경 서비스(role·grant·platform·tenant·menu)가 트랜잭션 내에서 호출. 컨텍스트(actor·tenant·act-as·request_id)는 contextvar(§A4)에서 자동 주입 → 호출부는 action·target·diff만 넘긴다.
- `audit_log`는 **플랫폼 전역**(tenant_id 컬럼은 대상 표시용, 테넌트 스코프 테이블 아님 — 교차 이벤트 수용). 조회 API: 테넌트 관리자는 자기 테넌트 감사만(`tenant_id=현재`), PLATFORM_ADMIN은 전체.
- 화면(후속 가능): `/audit`(또는 각 관리 화면의 "변경 이력" 탭). 본 ADR은 **테이블·기록 지점**을 범위로, 전용 뷰어는 후속.

## Alternatives considered (대안)

| 주제 | 대안 | 기각 사유 |
|---|---|---|
| 격리 모델 | **공유 스키마 + tenant_id**(채택) / 스키마-per-테넌트 / DB-per-테넌트 | 후자 둘은 마이그레이션·운영·비용 n배(YAGNI). pgvector·langgraph 테이블 중복 |
| 사용자↔테넌트 | **1:1 siloed**(채택) / N:M 멤버십 | 멤버십은 활성 테넌트 전환·JWT 선택·UI 복잡 — "회사 분리"엔 과함 |
| 로그인 | **slug/서브도메인**(채택) / email 전역 UNIQUE | 후자는 회사 간 동일 아이디 불가 — 진짜 분리 미충족 |
| 격리 강제 | **앱 베이스 1차 + RLS 백스톱**(채택) / RLS 단독 / 앱 단독 / 도메인별 수기 | RLS 단독=커밋스코프 GUC 미묘; 앱 단독=백스톱 없음; 수기=n배 drift·IDOR |
| 플랫폼 운영 | **PLATFORM_ADMIN 역할**(채택) / SYSADMIN 겸임 | 겸임은 경계 바이패스를 일반 관리자에 부여 — 월권 |
| **교차 테넌트** | **platform_grant (범위×capability 위임)**(채택) | — |
| | PLATFORM_ADMIN 단일 바이패스만 | 전부/전무 — 파트너·지원팀 한정 범위 표현 불가(요구 미충족) |
| | 교차 주체를 각 테넌트에 중복 계정 | 계정 n개·동기화 지옥·감사 분산. siloed 불변식 위배 |
| | 사용자 N:M 테넌트 멤버십으로 교차 | 일반 사용자까지 멤버십 복잡도 전파(§사용자↔테넌트에서 기각). 운영자만의 교차는 platform_grant로 국소화 |
| **권한 모델** | **테넌트 커스텀 역할 + capability**(채택) | — |
| | capability grant를 subject(role/user/group)에 직접 | 가시성 grant와 유사하나 **액션 권한은 역할 단위가 정석**(RBAC) — user/group 직접 부여는 추적 난해·권한 폭발. 그룹은 가시성 전용 유지 |
| | 고정 역할 권한셋(MANAGER 하드코딩) | 회사별 커스터마이즈 불가(요구 미충족) |
| | 외부 정책엔진(OPA/Cedar) | 현 규모 과함. capability 집합 매칭이면 테이블 2개로 충분 |
| 권한 세분화 | **리소스종류별 관리 capability**(채택) / 액션별 CRUD / 코스 단일 플래그 | CRUD=권한 폭증; 단일 플래그=현행과 동일(세분화 무의미) |
| 역할 도메인 위치 | **access 확장**(채택) / 신규 domains/role | 그룹·grant·역할·권한은 **인가 primitive**로 응집(ADR-0034 논리 연장). 과대해지면 후속 분리 |
| 개인 공유 | **resource_grant 확장 + 소유자·access_level**(채택) / 도메인별 share 테이블 | 후자는 매칭 n배 중복·drift(ADR-0034 교훈). grant 재사용이 일관 |
| **메뉴 관리** | **DB 메뉴 + capability 바인딩**(채택) | — |
| | 역할×메뉴 권한 그리드(고전 SI) | 메뉴 노출을 역할에 직접 바인딩 — API capability와 **별도 축** → 메뉴는 보이나 403, drift·IDOR(ADR-0034/0035 경계) |
| | 코드 고정 메뉴(정적 §G) | 운영자 메뉴 관리 불가·변경마다 배포 — 요구 미충족 |
| | 테넌트별 메뉴 override | 공통 템플릿으로 충분(결정자 선택) — 병합 로직·시딩 복잡 회피 |

## Consequences (결과)

**긍정**
- 회사 단위로 사용자·데이터 격리 + 회사별 동일 아이디 허용. grant/role/group이 테넌트 안에 갇힘.
- 격리·권한 판정을 **한 곳**(contextvar + 베이스 리포 + PermissionService)에서 강제 — 도메인 대부분 무변경, 신규 도메인도 상속·capability 1개 추가로 편입.
- 테넌트가 자기 역할·권한을 **자유 설계**(커스텀 역할). SYSADMIN 암묵 전체권으로 신규 capability 자동 포함.
- 개인 리소스 공유를 grant 1모델 재사용으로 실현(소유자 자동 접근 + view/edit 레벨).
- capability(액션)와 grant(가시성)가 **직교** — 서로 간섭 없음.
- **교차 테넌트를 범위×capability로 위임**(§F) — 파트너/지원/감사 등 한정 운영을 PLATFORM_ADMIN 전권 없이 표현. act-as가 단일 테넌트로 수렴하므로 **도메인 코드는 교차 여부를 모른 채** 중앙 강제·권한 판정이 그대로 적용.

**부정 / 리스크**
- **대규모·파괴적 마이그레이션**: 전 테이블 열 + backfill + UNIQUE 재정의 + 역할 enum→role_id. 원자적 배포·테넌트별 스모크 필수. 유지 볼륨은 수동 idempotent DDL.
- **역할/권한 drift**: `users.role_id`(원천)와 `users.role`(캐시 slug) 2중화 → 배정 경로 1곳 수렴으로 방지. SYSADMIN 암묵 전체권은 코드 상수(테스트 가드).
- **`role:manage` 위임 위험**: 이 권한 보유자가 자기 역할에 capability를 추가해 권한 상승(privilege escalation) 가능 → 기본은 **sysadmin만** 보유, 커스텀 역할에 부여 시 경고(UI). SYSADMIN 승격은 sysadmin만.
- **교차 위임 권한 상승**: `platform_grant` 발급 자체가 교차 권한이라, 발급 권한(`tenant:provision`)을 받은 교차 주체가 자신에게 더 넓은 범위를 부여할 수 있음 → 발급은 **PLATFORM_ADMIN(또는 `tenant:provision` 보유자)만**, 자기 자신 범위 확대는 금지(가드). 교차 act-as 접근은 **전수 감사 로깅** 필수(F2).
- **act-as 혼동**: 교차 주체가 어느 테넌트에서 작업 중인지 UI·로그에 **항상 명시**(대상 테넌트 배지 §G3). 대상 미지정 요청은 home=시스템 테넌트로 스코프되어 일반 데이터가 안 보이는 게 정상(fail-closed).
- **메뉴는 cosmetic**: capability 기반 메뉴 숨김(§G·§H)은 UX일 뿐 권한 경계가 아니다 — 페이지·API가 서버에서 `require_permission`을 재강제해야 한다(숨은 라우트 직접 호출 방어). `/auth/me`의 capabilities[]는 **서버가 전개**(SYSADMIN 암묵전권 포함)해 프론트가 역할 특수규칙을 중복 구현하지 않게 한다.
- **메뉴 설정 느슨함(§H)**: 운영자가 메뉴의 `required_capability`를 실제 페이지보다 느슨하게 걸면 "보이는데 403". route→capability 레지스트리 기본값·불일치 경고로 완화하되, **API가 최종 차단**이라 보안상 안전(표시 품질 문제일 뿐). `path`는 등록 라우트 선택기라 죽은 링크 불가. `menu` 공통 템플릿이라 **메뉴 변경은 전 테넌트 즉시 반영** — PLATFORM_ADMIN만 `menu:manage`.
- **공개(미인증) 라우트·워커 컨텍스트 공백**: public_token·webhook·job 워커는 contextvar 없음 → 토큰 캐퍼빌리티 조회·payload tenant_id로 복원. RLS 시 bypass GUC/선조회 필요.
- **소유자 판정 분산**: access가 owner를 모르므로 `owner OR grant` 합성을 **모든 단건 진입점**에서 소비 도메인이 수행(IDOR 가드 — ADR-0034 원칙).
- **성능**: 테넌트 필터·권한 조회 추가. `get_current_user`가 역할·capability 1회 조회(요청 스코프 캐시). `(tenant_id, …)` 복합 인덱스 검토.
- **engine 경계(ADR-0005)**: 테넌트·권한은 **domain 관심사**. engine은 모름 — 도메인이 스코프된 데이터만 주입. `core/tenant.py`(contextvar·GUC)만 횡단 인프라로 core에.

**확정된 결정(과거 미결 — 본 개정에서 확정)**
- **RLS**: Phase 1 앱 강제만 출시, RLS는 Phase 2 후속(§A4c). 전 테이블 `tenant_id`는 Phase 1 포함.
- **테넌트 삭제**: 소프트 삭제(`deleted_at`)+즉시 차단, 유예 후 purge 배치가 하드 삭제(§A6).
- **공용 리소스 풀**: 없음(전부 테넌트 전용). 후속 nullable 센티넬로 무파괴 확장 여지만 둠.
- **감사 로그**: 지금 포함 — `audit_log` 테이블 + 변경 서비스 기록 지점(§J).

**후속 작업 / 미결 (범위 밖)**
- RLS Phase 2 실제 도입(1차 앱 강제 안정화·GUC/커넥션 반납 검증 후).
- 테넌트 purge 배치 세부(유예일 config·연쇄 삭제 순서·객체 스토리지(MinIO) 정리·감사).
- 감사 로그 전용 뷰어 화면(`/audit` — 테이블·기록 지점은 §J에 포함, 뷰어만 후속).
- 초대 기반 셀프 가입·테넌트별 비밀번호 정책·브랜딩.
- capability의 리소스-인스턴스 조건화(예: "특정 지식베이스만 관리") — 현재 종류 단위. 필요 시 grant와 교차.
- longterm_memory 테넌트 분리(payload tenant_id + 검색 필터).
- OIDC 복귀 시 테넌트↔IdP 매핑 + IdP 역할 클레임 → tenant_role 매핑.
```
