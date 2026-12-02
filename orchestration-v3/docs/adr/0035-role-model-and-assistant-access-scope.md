# ADR-0035: 역할 3단계 재편 + 어시스턴트 전체접근 (wildcard grant)

- 상태: Accepted
- 날짜: 2026-11-30
- 결정자: sehoone
- 관련: [ADR-0009](0009-self-id-password-auth.md) (자체 인증·역할 — 본 ADR이 역할 집합을 개정) · [ADR-0034](0034-resource-grants-and-user-groups.md) (범용 grant — 본 ADR이 wildcard/access-scope로 확장) · [ADR-0033](0033-assistants.md) (어시스턴트 — 가시성 소비처) · [ADR-0023](0023-admin-portal-split.md) (저작 admin / 사용 portal)

## Context (맥락)

ADR-0033/0034에서 어시스턴트 가시성은 **어시스턴트 하나하나에 거는 grant**(allow-only, grant 없으면 비노출)로 정의됐다. 운영에서 "**권한(역할)에 따라 전체 어시스턴트를 접근 가능/불가능하게**" 하려는 요구가 생겼다. 현재 모델로 "전체 접근"을 주려면 **모든 어시스턴트마다 grant를 걸어야** 하고 신규 어시스턴트는 매번 누락된다 — 비효율·오류.

또한 현재 역할 집합 `SUPERADMIN·ADMIN·MANAGER·CASHIER·USER`(ADR-0009)는 이 제품(LLM 포털)에 비해 과하게 분화돼 있다. 관리자 2종(SUPERADMIN·ADMIN)과 도메인 특화(CASHIER)는 혼선을 준다. 접근 정책을 역할로 다루려면 **역할이 명료한 소수 계층**이어야 한다.

## Decision (결정)

### 1. 역할 3단계 재편 — `USER · MANAGER · SYSADMIN` (ADR-0009 개정)

`UserRole`을 세 계층으로 단순화한다:

| 역할 | 의미 | 관리 권한 |
|---|---|---|
| **SYSADMIN** | 시스템 관리자(저작자) | 전체 관리(어시스턴트·사용자·그룹·LLM 리소스 저작/발행) |
| **MANAGER** | 중간 관리자/파워유저 | 비관리(기본) — 접근 정책으로 확장 가능 |
| **USER** | 일반 사용자 | 없음 |

**기존 데이터 마이그레이션**(idempotent `UPDATE`):

| 기존 | 신규 |
|---|---|
| SUPERADMIN, ADMIN | **SYSADMIN** |
| MANAGER | MANAGER |
| CASHIER, USER | **USER** |

**인증 의존성 재매핑**(`auth/dependencies.py`):
- `require_superadmin` → `role == SYSADMIN`
- `require_admin` → `role == SYSADMIN` (관리 권한은 SYSADMIN 단일 계층. MANAGER는 기본적으로 비관리)
- seed 관리자(`SEED_ADMIN_*`) 역할 = SYSADMIN

영향 지점: `user/model.py` enum, admin UI 역할 드롭다운, grant role 옵션 셀렉터, grant subject role 목록. DB `users.role` 체크 제약이 있으면 갱신.

### 2. 어시스턴트 전체접근 = **wildcard grant** (ADR-0034 확장)

`resource_grant`에 **`resource_id = '*'` 센티넬**을 "해당 `resource_type`의 **모든 리소스**"로 해석한다 — **스키마 추가 없음**.

```
resource_grant(resource_type='assistant', resource_id='*', subject_type='role', subject_id='MANAGER')
→ "MANAGER 역할은 모든 어시스턴트 접근"
```

`GrantService`에 접근 범위 리졸버를 추가한다:

```
access_scope(user, resource_type) -> "ALL" | set[str]:
    1) user.role == SYSADMIN                         → "ALL"   (암묵·저작자, §3)
    2) (resource_type, '*') grant 중 user 신원 매칭   → "ALL"   (wildcard)
    3) 그 외                                          → 매칭 id 집합 (기존 동작)

can_access(user, type, id):  access_scope=="ALL" or id ∈ 집합
```

소비처(assistant 도메인) 변경:
- `catalog(user)`: `scope=="ALL"`이면 **발행된 전체**, 아니면 발행 ∩ 집합.
- `assert_accessible`: `access_scope` 기반으로 판정(단건 IDOR 가드 유지).

→ 전체접근 권한자는 **신규 어시스턴트도 자동 포함**. 개별 grant와 **합집합**(공존).

### 3. 전체접근 기본 정책 — SYSADMIN 암묵, 나머지는 명시

- **SYSADMIN**: 코드 상수로 **암묵적 전체접근**(저작자이므로 항상 전부 봄). grant 불필요.
- **MANAGER·USER**: 기본 전체접근 **없음** — grant된 어시스턴트만. 관리자가 **접근 정책 화면**에서 MANAGER(또는 특정 그룹·사용자)에 "전체 어시스턴트 접근"을 켜면 wildcard grant가 생성된다.

### 4. 관리자 "접근 정책" 화면 (admin)

어시스턴트별 grant 편집기(ADR-0033 §8)와 별개로, **역할 → 전체접근 토글** 1개 화면. 토글 = `resource_type='assistant', resource_id='*'` wildcard grant 추가/삭제.

```
PUT  /api/v1/assistants/access-policy   {grants:[{subject_type, subject_id}]}   # wildcard 교체(require_sysadmin)
GET  /api/v1/assistants/access-policy                                            # 현재 wildcard grant 목록
```

내부적으로 `GrantService.set_grants('assistant', '*', …)` / `list_grants('assistant', '*')` 재사용(정적 라우트는 `/{id}`보다 먼저 선언).

### 5. DENY 없음 (allow-only 유지)

전체 허용 상태에서 특정 대상만 차단하는 deny 규칙은 두지 않는다. allow-only·grant 없으면 기본 차단이라 "열어준 대상만 접근"으로 요구를 충족한다. deny>allow 우선순위는 필요 시 후속 ADR.

## Alternatives considered (대안)

| 대안 | 장점 | 기각 사유 |
|------|------|-----------|
| **역할 3단계 + wildcard grant + SYSADMIN 암묵** (채택) | 전체접근을 1행 grant로, 신규 자동 포함, 역할 명료, deny 불필요 | 역할 enum·인증 재매핑 + 데이터 마이그레이션(수용) |
| 어시스턴트마다 all grant 반복 | 모델 무변경 | 신규 어시스턴트 누락·운영 폭증. 요구(전체접근) 비효율 |
| 역할에 별도 capability 플래그 테이블 | 세밀 | grant와 병행하는 2번째 권한 체계 — 중복·혼선. wildcard가 기존 grant 재사용 |
| 역할 유지(5단계) + wildcard | 마이그레이션 없음 | 역할 혼선 유지. 사용자가 3단계 명시 요청 |
| deny 규칙 도입 | 콕 집어 차단 | 현 요구 밖(YAGNI). 우선순위 로직 복잡도↑ |

## Consequences (결과)

**긍정**
- "역할별 전체접근"을 wildcard grant 1행으로 표현 — 신규 어시스턴트 자동 포함, 운영 단순.
- 역할 3단계로 권한 모델 명료화. 접근 정책을 역할로 직관적 관리.
- grant 모델 재사용(새 테이블·병행 권한체계 없음). SYSADMIN 암묵 규칙만 코드 상수.
- allow-only 유지로 기본 안전(미grant = 차단).

**부정 / 리스크**
- **역할 마이그레이션이 파괴적 경계** — 기존 `users.role` 일괄 변경 + `require_admin`/`require_superadmin` 의미 변화. 누락 시 권한 오작동(관리 UI 접근 불가/과다). 마이그레이션·코드 변경을 **원자적으로** 배포하고 스모크(로그인·관리 접근) 필수.
- `require_admin`을 SYSADMIN 단일로 좁히면, 기존 ADMIN(→SYSADMIN 승격됨)은 유지되나 **의도치 않게 MANAGER로 분류된 계정은 관리 UI 접근 상실** — 매핑 검토 필요(본 ADR 매핑은 ADMIN→SYSADMIN이라 관리자 유지).
- `resource_id='*'`는 매직 센티넬 — 실제 어시스턴트 id와 충돌 불가(uuid)하지만 상수로 문서화·가드.
- `access_scope`가 "ALL"을 반환하면 목록 쿼리가 전체 스캔 — 대규모 시 페이지네이션 고려(현 규모 무관).
- 전체접근 권한자에게는 draft는 여전히 비노출(published만) — "전체"의 범위는 발행본 한정임을 UI에 명시.

**후속 작업 / 미결**
- wildcard grant를 rag·plugin 등 타 리소스에도 일반화(접근 정책 공용 화면).
- deny 규칙·우선순위(필요 시).
- 역할 변경 감사 로그.
- MANAGER에 부분 관리 권한(예: 어시스턴트 저작만) 부여 여부 — 현재 MANAGER는 비관리.
