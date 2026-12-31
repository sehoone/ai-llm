# ADR-0034: 접근 제어 — 범용 리소스 grant + 사용자 그룹 (access 도메인)

- 상태: Accepted (§2 user_group·§4 그룹 라우터는 [ADR-0040](0040-hierarchical-organizations.md)이 대체 — 조직 계층화·리네임)
- 날짜: 2026-11-29
- 결정자: sehoone
- 관련: [ADR-0033](0033-assistants.md) (어시스턴트 — 이 grant의 첫 소비자) · [ADR-0009](0009-self-id-password-auth.md) (인증 — `users.role` 신원의 출처) · [ADR-0012](0012-engine-rag.md) · [ADR-0030](0030-plugins.md) (RAG·플러그인 — 향후 grant 소비자, 역할 가시성 통합 대상) · [ADR-0020](0020-user-portal-frontend.md) (포털 — 데이터 스코핑 §3) · [ADR-0005](0005-ai-engine-layer.md) (경계 — grant는 domain, engine 아님)

## Context (맥락)

ADR-0033(어시스턴트)에서 "로그인한 사용자에게 어떤 어시스턴트가 보이는가"를 정의하다 보니, 가시성 모델의 요구가 **역할 단일값을 넘어선다**: 한 리소스를 **여러 역할 · 특정 사용자 · 부서(그룹)** 단위로 노출해야 한다. `users.role`은 사용자당 단일값(ADR-0009)이고, 그룹(부서·팀) 개념은 아직 없다.

핵심은 이 요구가 **어시스턴트만의 문제가 아니라는 점**이다 — "이 리소스를 누가 접근·조회할 수 있는가"는 RAG 지식베이스(ADR-0012)·플러그인(ADR-0030) 등 **다수 리소스에 공통**이다. 각 도메인이 `assistant_grant`·`rag_grant`처럼 자기 grant 테이블과 매칭 로직을 중복 구현하면 **drift와 IDOR 리스크가 n배**가 된다. 또 그룹은 특정 도메인이 아니라 **플랫폼 공용 개념**이다.

> 결정의 본질: 접근 제어(누가 어떤 리소스를 보는가)와 그룹을 **리소스 횡단 플랫폼 primitive로 1회 구현**하고, 도메인들이 **느슨하게 재사용**한다.

## Decision (결정)

### 1. 범용 `resource_grant` — (리소스) × (주체) 매핑

특정 도메인에 묶이지 않는 범용 접근 부여 테이블. 리소스를 `(resource_type, resource_id)` **문자열 쌍**으로만 식별하므로 어떤 도메인과도 **느슨 결합**(FK·import 없음)이다.

**`llmonl.resource_grant`**:

```
id TEXT PK
resource_type TEXT     -- 'assistant' | 'rag_group' | 'plugin' | …  (상수로 관리)
resource_id   TEXT     -- 그 리소스의 id
subject_type  TEXT     -- all | role | user | group
subject_id    TEXT     -- role: 역할명 · user: users.id · group: user_group.id · all: NULL
created_at
-- INDEX (resource_type, resource_id)         : 리소스 → grant (목록/단건 체크)
-- INDEX (subject_type, subject_id)            : 주체 → 접근 가능 리소스 (역방향·감사)
```

허용(allow)만 표현한다 — **grant가 하나도 없으면 비노출**(안전 기본값). deny 규칙은 범위 밖(§Consequences).

### 2. 공용 `user_group` + 멤버십

플랫폼 공용 그룹(부서·팀). user당 단일 `role`과 **직교**하며 다대다다.

```
llmonl.user_group
  id TEXT PK · name · description · created_at · updated_at

llmonl.user_group_member
  id TEXT PK · group_id TEXT · user_id BIGINT · created_at
  UNIQUE(group_id, user_id)        -- 다대다, FK 없이 repository가 정합 관리
```

### 3. 새 도메인 `domains/access/` (수직 슬라이스, grant·group 소유)

CLAUDE.md 규칙대로 `api·service·repository·schema·model` 슬라이스 + `main.py` 라우터 등록. AI 연산 없음(ADR-0005 — domain 계층). 접근 제어 primitive를 **한 곳에 집약**한다(그룹은 user 도메인에 둘 수도 있으나, grant와 응집도가 높아 access로 통합 — §Alternatives).

**`GrantService`** — 도메인들이 재사용하는 공용 API 두 축:

- `visible_ids(user, resource_type) -> set[str]` — **목록 필터**(카탈로그). 사용자 그룹 1회 조회 후 grant 조인.
- `can_access(user, resource_type, resource_id) -> bool` — **단건 가드**(상세·세션생성·stream 등 모든 진입점, IDOR 방지).
- `set_grants(resource_type, resource_id, grants[])` — 리소스의 grant 목록 교체(저작).
- `purge(resource_type, resource_id)` — 리소스 삭제 시 grant 정리(소비 도메인이 삭제 시 호출).
- `list_grants(resource_type, resource_id)` — 편집기용 조회.

매칭 규칙(allow-only):

```
can_access  ⟺  ∃ grant(resource_type, resource_id) s.t.
      subject_type='all'
   ∨ (subject_type='role'  ∧ subject_id = user.role)
   ∨ (subject_type='user'  ∧ subject_id = user.id)
   ∨ (subject_type='group' ∧ subject_id ∈ user의 그룹들)
```

> `resource_type`은 문자열이라 access 도메인이 소비 도메인을 **import하지 않는다**(단방향·느슨). 소비 도메인(assistant 등)만 access를 import해 GrantService를 쓴다. engine 격리(ADR-0005)와 별개로 domain↔domain import는 허용되므로 계약 위반 아님.

### 4. 라우터 — 그룹은 공용, grant는 리소스 도메인이 위임

```
# access 도메인 (그룹·멤버십 — 공용) — require_admin
POST   /api/v1/groups                생성
GET    /api/v1/groups                목록
PUT    /api/v1/groups/{id}           수정
DELETE /api/v1/groups/{id}           삭제(+멤버십·관련 group grant 정리)
PUT    /api/v1/groups/{id}/members   멤버 교체(user_id 목록)
GET    /api/v1/groups/{id}/members   멤버 조회
```

**grant 저작은 각 소비 리소스 도메인이 자기 라우터에서 GrantService로 위임**한다 — 리소스별 권한·존재 검증이 다르기 때문(예: assistant는 `PUT /api/v1/assistants/{id}/grants`가 `set_grants('assistant', id, …)` 호출 — ADR-0033 §6). 공용 grant 라우터를 따로 두지 않는다(리소스 컨텍스트 없는 grant 편집은 위험).

### 5. 소비 패턴 (assistant 선례, rag·plugin 확장)

- **목록**: `ids = GrantService.visible_ids(user, 'assistant')` → `WHERE status='published' AND id IN ids`.
- **단건**(상세·세션생성·stream): `GrantService.can_access(user, 'assistant', id)` 선검사, 실패 시 404/403.
- **삭제**: 리소스 삭제 트랜잭션에서 `GrantService.purge('assistant', id)`.

## Alternatives considered (대안)

| 대안 | 장점 | 기각 사유 |
|------|------|-----------|
| **범용 resource_grant + 공용 group (access 도메인)** (채택) | 1회 구현·n 도메인 재사용, 느슨 결합(resource_type 문자열), 그룹 공용화 | 고아 grant 정리·resource_type 오타·조인 성능 관리 필요(수용) |
| 도메인별 grant 테이블(assistant_grant·rag_grant…) | 도메인 자족·FK 가능 | 매칭 로직 n배 중복·drift·IDOR 리스크 n배. 그룹도 중복 |
| 그룹을 user 도메인에, grant를 access에 분리 | 책임 경계 명확 | grant·group이 함께 쓰여 응집도 높음 — 호출 2도메인 분산. 통합이 단순(후속 분리 가능) |
| grant를 core에 | 어디서나 import | core는 config·security·db·storage 성격. 관계형 비즈니스 로직은 domain(ADR-0005) |
| 외부 정책엔진(OPA/Cedar) | 표현력·deny·조건 | 현 규모 과함. allow-only 매칭이면 테이블 1개로 충분(YAGNI) |
| role 다중값(users.role → roles[]) | 그룹 불필요 | 부서·특정 사용자 지정 미해결. 역할과 그룹은 직교 개념 |

## Consequences (결과)

**긍정**
- 접근 제어·그룹을 **1회 구현**하고 assistant·rag·plugin이 동일 서비스로 재사용 — drift·IDOR 리스크 집약.
- `resource_type` 문자열 식별로 access가 소비 도메인을 **모른다**(느슨·단방향) — 새 리소스 추가 시 access 무변경.
- 그룹이 `role`과 직교하는 공용 primitive가 되어 조직 구조(부서·팀)를 표현.
- allow-only·grant 없으면 비노출이라 **기본 안전**.

**부정 / 리스크**
- **고아 grant**: 리소스 삭제 시 `purge` 호출을 빠뜨리면 grant가 남는다 — 소비 도메인 삭제 경로에 강제(테스트로 가드). `resource_type` 오타는 상수/Enum으로 방지.
- **IDOR**: `can_access`를 목록뿐 아니라 **상세·세션생성·stream 모든 단건 진입점**에 강제해야 한다(ADR-0033 §Consequences와 동일 원칙).
- **성능**: 카탈로그마다 그룹 조회 + grant 조인 — 인덱스 필수, 대규모면 사용자 그룹·visible_ids 캐시(요청 스코프).
- **멤버십 운영**: 퇴사·이동 시 `user_group_member` 동기화 책임(수동 or 후속 IdP/HR 연동).
- grant 미설정 발행 시 "안 보임" 혼선 — 소비 도메인 admin UI가 발행 시 grant 미설정 경고.

**후속 작업 / 미결**
- 그룹 자동 동기화(IdP/HR 소스) — 현재 수동 CRUD.
- grant 변경 감사 로그(누가 언제 접근을 부여/회수했는가).
- deny 규칙·우선순위(현재 allow-only) — 필요 시 도입.
- 리소스 "소유자" 개념(저작자 자동 접근) 표준화.
- rag·plugin 가시성을 이 grant로 통합(ADR-0012·0030 개정) — 현재는 사용자 소유/설치 모델.
