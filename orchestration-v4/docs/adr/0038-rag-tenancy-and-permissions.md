# ADR-0038: RAG 테넌시·권한·공유 정합 — rag 도메인을 ADR-0037 격리 계약에 맞춤

- 상태: Accepted (§G는 ADR-0039로 개정 — owner-scope → group_id 정규화)
- 날짜: 2026-12-28
- 결정자: sehoone
- 관련: [ADR-0037](0037-multi-tenancy.md) (멀티테넌시·테넌트 RBAC·공유 — **본 ADR이 rag 도메인을 §A5 읽기 스코프·§B4 capability·§C 공유 계약에 정렬**) · [ADR-0012](0012-engine-rag.md) (RAG — 그룹·키·문서·pgvector 검색; **rag_type 의미와 검색 스코프를 본 ADR이 개정**) · [ADR-0034](0034-resource-grants-and-user-groups.md) (grant·user_group — `ResourceType.RAG_GROUP` 소비처를 본 ADR이 구현) · [ADR-0035](0035-role-model-and-assistant-access-scope.md) (역할·access_scope) · [ADR-0005](0005-ai-engine-layer.md) (도메인↔엔진 경계 — 테넌트/grant는 engine이 모른다)

## Context (맥락)

ADR-0037이 테넌트를 1급 격리 경계로 도입하고 `_scoped` 읽기 필터·`require_permission` capability 게이트·grant 기반 개인 공유를 **전 소유 도메인의 계약**으로 확정했다. `assistant`·`llm_resource`·`menu`·`tenant`·`access` 도메인은 이 계약으로 이관됐으나, **`rag` 도메인은 `tenant_id` 컬럼만 추가(§A5)되고 강제 로직이 누락**된 채 남았다. 감사 결과:

1. **읽기 스코프 부재 (§A5 위반)** — `rag/repository.py`의 `list_groups`·`list_keys`·`list_documents`가 `user_id`·`rag_group`·`rag_key`만 거르고 `tenant_id`를 거르지 않는다. `assistant`·`llm_resource`는 `_scoped()`로 테넌트 필터를 거는데 rag만 없다. 관리자 경로(`service.py` `scope = None if user.role.is_admin`)에서 **전 테넌트 문서가 조회**된다.

2. **벡터 검색 교차 누출** — `vector_search_group`의 WHERE가 `re.rag_group = :rag_group`뿐이다. `rag_embedding.tenant_id`를 수집 시 스탬프해 두고도 검색에서 쓰지 않아, **`rag_group` 이름만 같으면 타 테넌트 청크가 검색**된다. 이 경로는 `rag_context()`로 **chat 사전 주입에 흘러가는 런타임 교차 누출**이다.

3. **단건 조회 IDOR** — `_owned_group/_owned_key`·`delete_document`이 `repo.get_*()`로 PK 직접 조회 후 `assert_owner_or_admin`만 본다. `repo.get()`에 테넌트 체크가 없어(`llm_resource.get`은 `obj.tenant_id != tid`면 None 반환) **admin이 타 테넌트 id를 알면 접근·삭제** 가능하다.

4. **capability 미강제 (§B4 미이관)** — `Capability.RAG_MANAGE`(`rag:manage`)가 정의·메뉴 바인딩돼 있으나 `rag/api.py`는 전 엔드포인트가 `get_current_user`만 요구한다. 메뉴 노출은 UX 게이트일 뿐 API는 무방비다.

5. **`rag_type` 의미 불일치** — `{user_isolated, chatbot_shared, natural_search}` 중 유일한 분기는 수집 시 `user_isolated`일 때만 `user_id`를 박는 것이다. `natural_search`는 프론트 select·필터에만 있고 백엔드 분기가 없는 **죽은 enum**이다. 격리/공유 경계를 `rag_type` 문자열 + `user_id NULL` 관례로 표현해 ADR-0037 §C grant 모델과 **이원화**됐다.

6. **grant 미연결 (§C 선언만)** — `ResourceType.RAG_GROUP`이 grant 대상으로 정의됐으나 `access` 도메인 어디서도 참조되지 않고 rag 서비스도 grant를 조회하지 않는다. ADR-0037 §C4·"알려진 한계(멤버 지식 공유는 rag_group 스코프 조회 필요)"가 미구현이다.

> 결정의 본질: **rag 도메인을 다른 소유 도메인과 동일한 격리·권한·공유 계약으로 수렴**시킨다. 보안 결함(1~3)을 먼저 닫고, 권한·공유 모델(4~6)을 grant 중심으로 재정의한다.

## Decision (결정)

확정된 설계 축:

| 축 | 선택 |
|---|---|
| 읽기 격리 | **`RagRepository._scoped()` 전 read 적용** — `assistant`·`llm_resource`와 동형 (§A) |
| 검색 격리 | **벡터 검색에 `tenant_id` 필수 필터 + `rag_type` 가시성 분기** (§B) |
| 단건 조회 | **`get_*`에 테넌트 검증 내장** — fail-closed(타 테넌트는 None=404) (§C) |
| 액션 권한 | **관리 엔드포인트는 `require_permission(RAG_MANAGE)`**, 개인 지식은 소유 기반 분리 (§D) |
| rag_type | **`StrEnum`으로 승격 + 격리 의미 재정의**, `natural_search`는 **제거** (§E) |
| 개인 공유 | **`rag_group`을 grant 단위로 — `ResourceType.RAG_GROUP` 소비처 구현** (§F) |
| 조인·카운트 | **owner-scope 채택(스키마 무변경)** — 이름 조회를 소유자+공유로 한정. 엄격 FK는 config-less 그룹 때문에 보류 (§G) |
| 프론트 | **페이지 capability 가드 + rag_type 생성 타입 파생** (§H) |
| 롤아웃 | **Phase 1 보안 패치(§A~C) 선행, Phase 2 권한·공유(§D~F)** (§Consequences) |

---

### A. 읽기 테넌트 스코프 — `_scoped` 이식 (G1)

`RagRepository`에 참조 도메인과 동형의 `_scoped`를 도입하고 모든 read에 적용한다.

```python
from src.core.tenant import current_tenant_id_optional

def _scoped(self, stmt, model):
    """요청 테넌트 컨텍스트가 있으면 tenant_id로 필터(ADR-0037 §A5).
    워커·기동(컨텍스트 없음)은 무필터 — 요청 경로만 스코프."""
    tid = current_tenant_id_optional()
    return stmt.where(model.tenant_id == tid) if tid is not None else stmt
```

- `list_groups`·`list_keys`·`list_documents`의 `select(...)`를 `self._scoped(select(...), Model)`로 감싼다.
- 카운트 쿼리(`count_docs_in_group`·`count_docs_in_key`·`count_keys_in_group`)도 동일 적용 — 카운트가 스코프를 우회하면 누수성 수치가 노출된다(§G 연계).
- `rag_type` 가시성 분기는 §B·§E로 위임하고, 여기서는 **테넌트 경계만** 강제한다.

### B. 벡터 검색 — 테넌트 필수 + 타입 가시성 (G2)

`vector_search_group`에 `tenant_id`를 **fail-closed 필수 조건**으로 넣는다. 검색은 항상 요청 경로이므로 컨텍스트가 존재한다.

```python
where = "re.rag_group = :rag_group AND re.tenant_id = :tid"
params["tid"] = current_tenant_id()   # 미설정이면 예외 — 사고로 전역 검색하지 않음
```

- `rag_type` 가시성 분기(§E) — **구현됨**: `vector_search_group(visible_to=user.id)`가
  `(re.rag_type <> 'user_isolated' OR d.user_id = :visible_to)`를 WHERE에 추가.
  - `chatbot_shared` — 테넌트 전역 검색.
  - `user_isolated` — 소유자(`d.user_id = :visible_to`)만. `search`·`rag_context` 모두 `visible_to=user.id` 전달.
- `rag_context()`(chat 사전 주입)도 같은 경로를 쓰므로 자동 정합된다. 단 `rag_context`는 "RAG는 선택적 — 실패는 빈 문자열" 계약을 유지하되, **테넌트 컨텍스트 누락은 빈 결과가 아니라 예외**로 둬 스코프 누락을 삼키지 않는다.
- **알려진 한계(후속)**: 프로젝트 지식은 `user_isolated`(소유자=프로젝트 주인)라, 공유 멤버가 프로젝트 챗에서
  retrieval하면 owner-pin에 걸려 빈 컨텍스트가 된다. 현재 프로젝트 챗 세션은 소유자만 생성(get_owned)하므로
  영향 없음. 공유 멤버 챗이 열리면 `visible_to`를 "소유 ∪ §F 접근 그룹"으로 확장해야 한다(교차-그룹 grant 검색과 함께).

### C. 단건 조회 테넌트 검증 — IDOR 차단 (G3)

`get_group`·`get_key`·`get_document`에 `llm_resource.get` 패턴을 이식한다.

```python
def get_group(self, group_id: str) -> RagGroupConfig | None:
    obj = self.session.get(RagGroupConfig, group_id)
    tid = current_tenant_id_optional()
    if obj is None or (tid is not None and obj.tenant_id != tid):
        return None
    return obj
```

- 결과적으로 `_owned_group/_owned_key`·`delete_document`은 타 테넌트 리소스에 대해 404를 돌려주며, `assert_owner_or_admin`의 admin 분기가 **테넌트를 넘지 못한다**.
- `delete_document`의 `get_document`도 동일 — 공유 문서(`user_id NULL`)라도 테넌트 경계는 우선한다.

### D. capability 게이트 — 관리/개인 영역 분리 (G4)

`require_permission(Capability.RAG_MANAGE)`를 **관리 성격 엔드포인트**에 적용하되, 개인 지식 경로와 분리한다.

- **관리 영역 (`rag:manage` 필수)**: 그룹/키 CRUD, `chatbot_shared` 문서 업로드/삭제, 공유 문서(타인/`user_id NULL`) 조작 — admin·manager가 테넌트 지식베이스를 운영.
- **개인 영역 (소유 기반, capability 불요)**: 포털 사용자가 자기 `user_isolated` 문서를 업로드·조회·삭제. 소유권은 `assert_owner_or_admin`로 이미 강제되므로 capability 게이트를 걸지 않는다.
- 분기 기준은 요청의 `rag_type`/대상 소유자다. 라우트 레벨 단일 게이트로는 둘을 못 가르므로, **서비스 레이어에서 `rag_type`에 따라 `has_capability(RAG_MANAGE)`를 요구**하는 방식을 택한다(관리 영역 쓰기 시 capability 확인).
- admin 프론트 `/rag-documents`는 관리 영역이므로 라우트에 `require_permission` 적용이 안전하다. 포털의 개인 업로드 경로(있다면)는 별도.

### E. `rag_type` 재정의 — enum 승격 + 격리 의미 (G5)

`rag_type`을 백엔드 `StrEnum`으로 승격하고 생성 타입으로 프론트에 파생한다.

```python
class RagType(StrEnum):
    USER_ISOLATED = "user_isolated"      # 소유자 + §F grant 접근자만
    CHATBOT_SHARED = "chatbot_shared"    # 테넌트 전역 (기본)
```

- **`natural_search`는 제거한다** (결정 확정). 백엔드 분기가 없는 죽은 enum이므로, 프론트 select(`index.tsx`)·필터·DB 값까지 함께 걷어낸다. 기존 데이터에 `natural_search` 행이 있으면 `chatbot_shared`로 마이그레이션(Phase 3, §G와 함께). 향후 전문검색/하이브리드 모드가 필요하면 별도 ADR로 재도입한다.
- `user_id NULL = chatbot_shared` 관례를 **명시 `rag_type` 기준**으로 바꾼다 — 격리 판정을 컬럼 하나(`rag_type`)로 일원화하고 `user_id`는 소유자 기록 용도로만.

### F. `rag_group` grant 연결 — 개인 공유 구현 (G6)

ADR-0037 §C4·§279의 미구현 과제를 닫는다. `rag_group`을 공유 단위로 삼는다.

- `access` 도메인에 접근 그룹 해석 헬퍼 추가:
  ```python
  def accessible_rag_groups(user) -> set[str]:
      """소유 + grant(ResourceType.RAG_GROUP, AccessLevel.VIEW|EDIT) 그룹 id/name 집합."""
  ```
- rag 서비스가 이를 소비해 `list_documents`·검색 스코프를 `소유 OR grant 그룹`으로 확장. **도메인 간 호출**(rag→access)이므로 ADR-0005 경계(engine 격리) 위반 아님.
- grant 쓰기(공유 추가/해제)는 기존 `access` grant API 재사용 — `resource_type=rag_group`, `resource_id=rag_group_config.id`. rag는 소비만.
- 프로젝트 지식 read-through(§279)도 이 경로로 자연 해소: 프로젝트 멤버에게 해당 `rag_group` grant를 부여.

### G. 조인·카운트 정합 (G7) — **owner-scope 채택, 엄격 FK 보류 (Phase 3 결정)**

문서↔설정이 `rag_group`/`rag_key` **이름 문자열**로 조인돼, 같은 테넌트 내 동명 그룹이 뒤섞일 수 있다
(`rag_group_config` UNIQUE는 `(user_id, name)`뿐 → 테넌트 내 서로 다른 사용자가 동명 그룹 가능).

- **채택: owner-scope (스키마 무변경).** 이름-기반 조회를 **그룹 소유자 + 공유(user_id NULL)** 로 한정해
  타 사용자 동명 그룹의 사유 문서 혼입을 차단한다. 구현:
  - `RagRepository.list_documents_owned_or_shared(rag_group, owner_id)` — `rag_group==name AND (user_id==owner OR user_id IS NULL)`.
  - `group_counts`/`group_counts_for`가 `count_docs_in_group_owned(owner_id, name)`로 doc_count를 소유자 스코프 산정.
  - 공유 수신자 그룹 문서 열람 `list_accessible_group_documents`(§F owner-pinned, `GET /groups/{id}/documents`) — 접근 가드 후 소유자 문서만.
- **엄격 FK(`document.rag_group_id` NOT NULL) 보류 — 이유: config-less 그룹.** 프로젝트 지식은 `rag_group_config`
  행 없이(`rag_group=project_<id>`) 생성되고, `chatbot_shared` 문서는 `user_id NULL`이라 동명 충돌 시 그룹 귀속이
  모호하다. 따라서 모든 문서를 config 행에 매는 NOT NULL FK는 성립하지 않는다. 이름이 전역 고유한 프로젝트 그룹은
  충돌 위험이 없어 owner-scope로 충분하다.
- **후속 옵션(미채택):** 프로젝트를 config-backed로 전환(그룹당 `rag_group_config` 생성)하면 nullable `rag_group_id`
  도입이 가능해진다. 현재는 범위·위험 대비 이득이 낮아 보류 — 필요 시 별도 ADR.

### H. 프론트 정합 (G8)

- `/rag-documents` 페이지에 capability 가드: `useTenantStore().hasCapability('rag:manage')` 미보유 시 접근 차단/안내(서버 §D가 1차 강제, UI는 UX).
- rag_type `<select>` 옵션(`index.tsx`)을 하드코딩 리터럴 대신 **생성 타입(`Schemas` 파생 enum)**에서 생성 — 백엔드가 유일 진실원(ADR-0003). `natural_search` 제거 결정(§E) 시 옵션도 자동 제거.

### I. 위생 (G9·G10)

- `delete_key(delete_docs=True)`의 `list_documents(rag_key=...)`는 §A `_scoped` 적용 후에도 **소유·테넌트 조건을 명시 재확인**한다(연쇄 삭제가 경계를 넘지 않도록).
- `_embedding_config`가 테넌트 활성 embedding 리소스를 못 찾을 때는 **현행 400을 유지한다** (결정 확정) — 테넌트가 직접 embedding 리소스를 등록해야 하며, 공용 풀 부재 원칙(ADR-0037)과 정합. 플랫폼 공용 폴백은 두지 않는다. 폴백이 필요해지면 ADR-0037 "nullable 센티넬 공용 리소스" 후속 과제로 별도 결정한다. 단 `_scoped`(§A)가 `llm_resource` 조회에 적용되면 테넌트 리소스만 보이므로, 에러 메시지를 "이 테넌트에 활성 embedding 리소스가 없습니다"로 명확화한다.

---

## Alternatives (대안)

- **RLS로 격리 (앱 `_scoped` 생략)**: ADR-0037 §A4가 "Phase 1 앱 강제, RLS Phase 2 백스톱"으로 이미 결정. rag만 RLS 선행은 비정합 — 앱 강제 먼저.
- **capability를 라우트 단일 게이트로만**: 개인/관리 영역이 한 엔드포인트(`POST /documents`)에 공존해 라우트 레벨로는 못 가른다 → 서비스 레이어 분기 채택(§D).
- **공유를 `rag_type`에 새 값으로 표현** (`group_shared` 등): grant 모델과 또 이원화됨. ADR-0037 §C grant 단일화 원칙에 반해 기각 → `rag_group` grant(§F).
- **이름 조인 즉시 FK 정규화**: 마이그레이션·백필 비용이 보안 패치를 지연시킴 → Phase 분리(§G).
- **엄격 FK(`document.rag_group_id` NOT NULL)**: config-less 프로젝트 그룹·`chatbot_shared`(user_id NULL)의 귀속 모호성으로 성립 불가 → **owner-scope 채택**(§G). Phase 3 결정.

## Consequences (결과)

**긍정**
- rag가 타 소유 도메인과 동일한 격리·권한·공유 계약으로 수렴 — 교차 테넌트 누출 3건(§A~C) 폐쇄.
- 격리 판정이 `tenant_id` 한 축으로 일원화되고, 공유가 grant로 단일화돼 추론·감사 용이.

**부정·비용**
- 서비스 레이어 `rag_type` 분기(§D)가 생겨 라우트만 보던 권한 추론이 서비스까지 내려감 — 주석·테스트로 보완.
- §F grant 연결은 `access`↔`rag` 도메인 결합 증가(허용 범위 — engine 경계는 유지).
- §G owner-scope는 이름 충돌을 **소유자+공유 한정**으로 완화할 뿐 근본 정규화는 아님 — `chatbot_shared` 동명 충돌(관리자 실수)은 잔존. 전역 고유 이름 운영으로 회피.

**롤아웃 (Phase)**
- **Phase 1 (보안 패치, 단일 PR)**: §A `_scoped` · §B 검색 테넌트 필터 · §C get IDOR · §I delete_key 재확인. 코드 변경만, 스키마 불변. **완료.**
- **Phase 2 (권한·공유)**: §D capability 게이트 · §E rag_type enum화 · §F grant 연결 · §H 프론트. 생성 타입 재생성(`task gen-types`) 동반. **완료.**
- **Phase 3 (정합)**: §G owner-scope 카운트/조회 + §F owner-pinned 공유 문서 열람(`GET /groups/{id}/documents`) + `natural_search` 데이터 이관(init.sql 멱등 UPDATE). 엄격 FK는 보류(위 §G). **완료.**

**테스트**
- 교차 테넌트 격리: 테넌트 A 사용자/admin이 B의 그룹·키·문서·검색에 접근 불가(§A~C) — 각 read·get·search 경로별 케이스.
- capability: `rag:manage` 미보유가 관리 쓰기 403, 개인 `user_isolated` 쓰기는 통과(§D).
- 검색 가시성: `chatbot_shared`는 테넌트 전역, `user_isolated`는 소유자만(§B·§E). 교차-그룹 grant-스코프
  벡터 검색은 소비처(포털 UI) 부재로 미구현 — 그룹 단위 열람(아래)으로 대체.
- grant: `rag_group` 공유 부여 후 피공유자가 `GET /groups/{id}/documents`로 소유자 문서 열람(owner-pinned),
  해제 후 차단(§F·§G). 동명 타 그룹 문서는 비노출.
