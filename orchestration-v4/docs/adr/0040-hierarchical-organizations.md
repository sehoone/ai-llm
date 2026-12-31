# ADR-0040: 조직(계층형) — user_group을 organization으로 재편 + 테넌트 하위 계층

- 상태: Accepted
- 날짜: 2026-12-31
- 결정자: sehoone
- 관련: [ADR-0034](0034-resource-grants-and-user-groups.md) (범용 grant + 사용자 그룹 — §2·§4를 이 ADR이 부분 대체) · [ADR-0037](0037-multi-tenancy.md) (멀티테넌시 — 테넌트가 조직의 상위 컨테이너, 메뉴 §H) · [ADR-0038](0038-rag-tenancy-and-permissions.md)·[ADR-0039](0039-rag-group-identity-normalization.md) (RAG 지식 "그룹" — **이 ADR의 조직과 별개 개념**, 미변경)

## Context (맥락)

ADR-0034는 공용 `user_group`(부서·팀)을 **평면(flat)** 다대다로 도입했다. 이름은 "그룹"이지만 실제 운영 의미는 **조직(부서)** 이고, 요구가 둘로 확장됐다:

1. **계층** — 실제 조직은 평면이 아니라 트리(본부 > 부서 > 팀)다. 상위 조직에 부여한 접근권은 하위 전원에 적용돼야 한다.
2. **테넌트 하위 배치** — ADR-0037로 테넌트(회사)가 최상위 컨테이너가 됐다. 조직은 그 **하위**에 놓이고 테넌트 경계를 넘지 않아야 한다.
3. **명칭 정합** — admin 메뉴·용어를 "조직관리"로 통일한다(사용자 관리는 별도 메뉴로 조회 유지).

여기에 **용어 충돌**이 있다: 리포에는 "group"이 두 개의 전혀 다른 개념으로 쓰인다 — (a) 이 ADR의 조직(`user_group`), (b) RAG 지식베이스 "그룹"(`rag_group`, ADR-0038/0039). 재편 시 둘을 섞으면 지식베이스가 깨진다.

## Decision (결정)

### 1. `user_group` → `organization` 전면 리네임 + 계층

`llmonl.user_group` → **`llmonl.organization`** (`parent_id` 자기참조 추가), `user_group_member` → **`organization_member`** (`group_id` → `org_id`).

```
llmonl.organization
  id TEXT PK · tenant_id TEXT · parent_id TEXT(NULL=테넌트 직속 루트)
  name · description · created_at · updated_at

llmonl.organization_member
  id TEXT PK · tenant_id · org_id TEXT · user_id BIGINT · created_at
  UNIQUE(org_id, user_id)
```

- `parent_id`는 **조직↔조직** 자기참조 전용(FK 없음 — 도메인 관례, 앱이 정합 관리). **테넌트를 `parent_id`로 가리키지 않는다.**
- **테넌트 연결은 `tenant_id`가 담당**한다(ADR-0037 §A5). 최상위 조직 = `parent_id IS NULL` = 테넌트 직속. 즉 **테넌트가 트리의 암묵 루트**다. 테넌트당 루트 조직을 자동 생성하지 않는다(테넌트 바로 아래 여러 루트 조직 허용).

### 2. 레이어: Tenant → Organization 트리 → User

```
Tenant (회사 — /tenants · tenant:manage · 플랫폼 스코프)        ADR-0037
└─ Organization 트리 (조직관리 · /organizations · organization:manage · 테넌트 스코프)
   본부 ├─ 개발부 ├─ 1팀 / 2팀
        └─ 기획부
   └─ organization_member (사용자 맵핑)
```

테넌트 관리(플랫폼 스코프)와 조직관리(테넌트 스코프)는 스코프가 달라 역할이 겹치지 않는다. 조회·쓰기는 전부 `current_tenant_id()`로 스코프(ADR-0037 §A4) — 교차 테넌트 누수 없음.

### 3. grant 상속 — 조상 확장 (ancestor-expansion)

grant 매칭에서 **상위 조직에 부여한 권한은 하위 조직 전원에 적용**된다. 구현은 "사용자의 소속 조직 집합"을 **직속 + 모든 조상**으로 펼치는 것으로 끝낸다:

```
org_ids_for_user(user) = { 직속 조직 } ∪ { 그 조직들의 모든 조상 }
예) 팀A 소속, 팀A < 개발부 < 본부  ⇒  {팀A, 개발부, 본부}
```

`resource_grant.subject_type='organization'` 매칭 규칙(`subject_id ∈ org_ids_for_user`)은 **그대로** 두고 집합만 확장하므로, 소비 도메인(assistant 등)은 무변경이다. 매칭 어휘는 ADR-0034 §3을 이어받아 `subject_type`의 `group` 값을 **`organization`** 으로 교체한다(all·role·user는 불변).

### 4. 삭제 = cascade, 사이클 방지

- **삭제(cascade)**: 조직 삭제 시 모든 후손 조직 + 각 조직의 멤버십 + 그 조직을 가리키는 `subject_type='organization'` grant를 함께 정리한다(테넌트 스코프). ADR-0034의 `purge_subject`를 후손마다 호출.
- **사이클 방지**: `parent_id` 설정 시 자기 자신·후손을 부모로 지정하면 거부(400). 상위로 올라가며 검사.

### 5. capability·메뉴 리네임

- `Capability.GROUP_MANAGE='group:manage'` → **`ORGANIZATION_MANAGE='organization:manage'`**. 카탈로그 라벨 "그룹 관리" → "조직 관리"(domain_group `access` 유지).
- 메뉴(ADR-0037 §H): `User Groups`/`/groups`/`group:manage` → **`조직관리`/`/organizations`/`organization:manage`** (아이콘 `Building2`). 사용자 관리 메뉴(`/users`)는 유지.
- access API는 기존처럼 `require_admin`으로 가드(이 capability는 메뉴 가시성에만 바인딩).

### 6. 용어 경계 — `organization` ≠ `rag_group`

리네임은 **access 도메인의 조직 계열에 한정**한다. 다음은 **절대 변경하지 않는다**: `rag_group`/`rag_group_config`, `ResourceType.RAG_GROUP`, rag 라우터 `/api/v1/rag/groups`, admin `rag-documents`의 지식 그룹 UI, `Permission.domain_group` 컬럼, 사이드바 `data-sidebar='group'`.

## Alternatives considered (대안)

| 대안 | 기각 사유 |
|------|-----------|
| **organization + parent_id 계층 + 조상 확장** (채택) | 테이블 1개 자기참조로 계층·상속 충족, 매칭 로직 무변경 |
| 평면 유지(ADR-0034 그대로) | 상위 조직 단위 접근 부여 불가 — 계층 요구 미충족 |
| 조직을 테넌트의 `parent_id`로 연결(테넌트도 트리 노드) | 테넌트는 플랫폼 스코프·수명주기가 다름(ADR-0037). 혼합 트리는 스코프 경계 붕괴 |
| 직속 멤버십만(상속 없음) | 상위 조직 grant가 무의미 → 계층 도입 이유 상실 |
| `group` 명칭 유지(라벨만 조직) | URL·subject·capability가 rag_group과 계속 혼동. 전면 리네임으로 용어 1:1 정리 |
| 외부 조직/HR 동기화 | 현 범위 밖(§후속) |

## Consequences (결과)

**긍정**
- 조직 트리로 실제 조직 구조 표현. 상위 조직 grant가 하위에 자동 상속(조상 확장) — 운영 상식과 일치, 소비 도메인 무변경.
- 테넌트 하위에 깔끔히 배치(`tenant_id` 스코프) — 교차 테넌트 격리 유지.
- `group`/`organization`/`rag_group` 용어가 1:1로 정리돼 혼동 제거.

**부정 / 리스크**
- **capability 리네임 누락 = 권한 구멍**: `group:manage`→`organization:manage` 치환을 메뉴 시드·카탈로그·admin 라우트에서 빠짐없이. (현재 백엔드엔 `require_permission(group:manage)` 호출 없음 — 메뉴 가시성만.)
- **grant subject 값 변경**: `subject_type='group'`을 쓰는 모든 생산/소비 지점(admin assistant grant 편집기, portal·admin 공유 다이얼로그)을 `organization`으로. dev 단계라 기존 데이터는 drop & recreate로 리셋.
- **조상 조회 비용**: 멤버십마다 조상 트리 순회 — 트리 깊이가 얕아 무시 가능, 필요 시 요청 스코프 캐시.
- **cascade 위험**: 상위 조직 삭제가 하위·멤버십·grant를 연쇄 삭제 — UI가 명시 경고.

**후속 작업 / 미결**
- 조직 자동 동기화(IdP/HR) — 현재 수동 CRUD.
- 조직 이동(대량 reparent) 시 grant 영향 가시화.
- 조직 "장(長)"·대표자 개념(현재 없음).

> **ADR-0034 대비**: §1(resource_grant)·§3(GrantService)·§5(소비 패턴)은 유지. §2(user_group)·§4(그룹 라우터)는 이 ADR이 대체(organization·계층·cascade·테넌트 하위).
