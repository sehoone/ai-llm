# ADR-0039: RAG 그룹 식별자 정규화 — 이름 조인 → `rag_group_config.id` FK

- 상태: Accepted (A1~A4 구현 완료 — 이름 조인 폐기, group_id 일원화)
- 날짜: 2026-12-28
- 결정자: sehoone
- 관련: [ADR-0038](0038-rag-tenancy-and-permissions.md) (**본 ADR이 §G "owner-scope 채택·엄격 FK 보류" 결정을 대체** — FK를 실제 도입) · [ADR-0012](0012-engine-rag.md) (RAG 그룹·키·문서·pgvector) · [ADR-0021](0021-projects.md) (프로젝트 — 전용 `rag_group`/`rag_key` 프로비저닝) · [ADR-0033](0033-assistants.md) (어시스턴트 — `rag_group` 참조) · [ADR-0037](0037-multi-tenancy.md) (테넌트 격리·grant)

## Context (맥락)

ADR-0038 §G는 "문서↔그룹이 **이름 문자열**로 조인돼 같은 테넌트 내 동명 그룹이 뒤섞인다"는 문제에
**owner-scope**(이름 조회를 소유자+공유로 한정)라는 **스톱갭**을 적용하고, 근본 정규화(FK)는 보류했다.
보류 사유는 **config-less 그룹**: 프로젝트 지식이 `rag_group_config` 행 없이(`rag_group=project_<id>`)
생성돼, 모든 문서를 config 행에 매는 NOT NULL FK가 성립하지 않았다.

owner-scope의 잔여 한계(ADR-0038 §G·Consequences):
- `chatbot_shared`(`user_id NULL`) 문서의 동명 충돌 귀속 모호성이 남는다.
- 그룹 **이름 변경**이 사실상 불가(문서·임베딩·참조자가 이름으로 묶임).
- 스코프 판정이 "소유자+공유"라는 **간접 규칙**이라, 검색 grant 확장(ADR-0038 §F 보류분)이 이름 모호성에 막힌다.

감사 결과 **config-less 문서 생산자는 프로젝트 1곳뿐**이다(`domains/project/service.py`). 어시스턴트·챗은
그룹을 **이름으로 참조만** 하고 문서를 만들지 않는다(`assistant.rag_group`, `chat._prepare`). 따라서
**프로젝트를 config-backed로 전환**하면 모든 문서가 그룹 config 행을 갖게 되어 FK가 성립한다.

> 결정의 본질: **`rag_group_config.id`를 그룹의 유일한 1급 식별자로 삼고**, 문서·임베딩·참조자(프로젝트·
> 어시스턴트)를 **이름 대신 id로 묶는다**. 그룹을 만드는 경로를 rag 도메인 한 곳으로 수렴시켜
> config-less 그룹을 없앤다.

> **용어 주의 — "FK"는 논리적 참조 컬럼이다(DB 제약 아님).** 본 ADR의 `rag_group_id`는 값으로 id를
> 담는 **참조 컬럼**이며, **DB `FOREIGN KEY`/`REFERENCES` 제약은 두지 않는다**. 이 코드베이스는 전
> 테이블이 DB FK를 쓰지 않고 **앱에서 명시적으로 연쇄 정리·무결성을 유지**한다(ADR-0034 "FK·import 없이
> 느슨 결합", `assistant`/`chat` repo "FK 없이 명시 정리"). 컬럼 `NOT NULL`·인덱스는 사용하되(이건 FK가
> 아님), 무결성(존재·정합)은 서비스/리포가 책임진다.

## Decision (결정)

확정 설계 축:

| 축 | 선택 |
|---|---|
| 그룹 1급 엔티티 | **`rag_group_config`가 유일한 그룹 엔티티** — config-less 그룹 제거 |
| 프로젝트 지식 | **생성 시 `rag_group_config`+`rag_key_config` 프로비저닝**(`managed=false`로 admin 목록 제외) |
| 조인 키 | **`document.rag_group_id`·`rag_embedding.rag_group_id` 참조 컬럼 NOT NULL** — 이름은 비권위 라벨 |
| 참조자 | **`assistant.rag_group_id`·`project.rag_group_id` 참조 컬럼으로 이관** — 검색은 id 기준 |
| 스코프 판정 | **group_id 직접 매칭** — ADR-0038 §G owner-scope 규칙 제거(정밀 id가 대체). tenant·rag_type 분기는 유지 |
| 그랜트 | **무변경** — 이미 `resource_id=rag_group_config.id`(ADR-0038 §F). id 모델과 자연 정합 |
| 마이그레이션 | **dev: 스키마 재생성**(테이블 drop·recreate 허용). prod 경로: ADD COLUMN→백필→NOT NULL 승격(멱등) |

---

### A. 그룹을 유일 1급 엔티티로 — config-less 제거

- **모든 `document`/`rag_embedding`은 정확히 하나의 `rag_group_config` 행에 속한다.** 그룹을 만드는
  경로는 rag 도메인(`RagService.create_group`)과 **프로비저닝 헬퍼**(아래 §B)로 한정한다.
- `rag_group_config`에 **`managed: bool`**(기본 `true`) 추가:
  - `true` = admin `/rag-documents`에서 저작한 지식베이스. 그룹 목록·공유 UI 대상.
  - `false` = 시스템 프로비저닝(프로젝트 전용 그룹). admin 목록/트리에서 **제외**(`list_groups`가 `managed=true`만 반환). 공유·grant는 상위 리소스(프로젝트)가 소유.
- (선택) `origin_type`/`origin_id`로 프로비저닝 출처(예: `project:<id>`)를 기록해 역추적·정리 용이.

### B. 프로젝트 config-backed 전환

- `ProjectService.create`가 전용 그룹/키를 **config 행으로 프로비저닝**한다(기존엔 이름만 문자열로 보유):
  ```python
  grp = rag.provision_group(user, name=f"project_{pid}", managed=False, origin=f"project:{pid}")
  key = rag.provision_key(user, group=grp, rag_key=f"project_{uuid4().hex}", rag_type=USER_ISOLATED)
  project.rag_group_id = grp.id
  project.rag_key_id = key.id   # 또는 rag_key 라벨 유지
  ```
- `ProjectService.delete`가 프로비저닝 그룹/키/문서/임베딩/grant를 연쇄 정리(이미 문서 연쇄 삭제 존재 — group_id 기준으로 전환).
- `provision_group`/`provision_key`는 rag 도메인이 소유(도메인 간 호출 project→rag, ADR-0005 경계 위반 아님).

### C. 참조자(어시스턴트·프로젝트·챗)를 id로 이관

- `assistant.rag_group`(name, nullable) → **`assistant.rag_group_id`**(FK, nullable). admin 어시스턴트
  저작 UI는 그룹 **선택기**(managed 그룹 목록)로 전환 — 자유 문자열 입력 폐기.
- `project.rag_group`(name) → **`project.rag_group_id`**. §B에서 세팅.
- `chat._prepare`가 `assistant.rag_group_id`/`project.rag_group_id`를 retrieval에 전달(이름 아님).
- **이름 해석 경계 제거**: 더 이상 "이름으로 그룹 찾기"가 없다 → 동명 충돌 원천 소멸.

### D. 쿼리·스코프 재배선 (name → group_id)

- `list_documents`·`list_documents_owned_or_shared`·카운트·`delete_key` 연쇄를 **`rag_group_id` 매칭**으로 전환.
- **ADR-0038 §G owner-scope 규칙(`user_id==owner OR NULL`)은 제거** — group_id가 정밀하므로 불필요.
  `count_docs_in_group_owned`/`list_documents_owned_or_shared`는 `*_in_group(group_id)`로 단순화.
- **테넌트 스코프(`_scoped`)·단건 IDOR 검증(ADR-0038 §A·§C)은 유지.**
- `rag_key`는 그룹 내 하위 라벨로 유지(필요 시 후속에서 `rag_key_id`로 정규화 — 충돌 축이 아니라 우선순위 낮음).

### E. 검색 — group_id 기준 + rag_type 분기 유지

- `vector_search_group(rag_group=...)` → **`vector_search_group(group_id=...)`**. WHERE `re.rag_group_id = :gid AND re.tenant_id = :tid`.
- **`visible_to` rag_type 분기(ADR-0038 §B)는 그대로 유효**: `user_isolated`는 소유자, `chatbot_shared`는 그룹 전역.
- `rag_embedding`에 `rag_group_id` 추가(삽입 경로가 group_id 스탬프). 이름 컬럼은 디버그 라벨로만.
- **검색 grant 확장(ADR-0038 §F 보류분)이 이제 가능**: "접근 가능한 group_id 집합"으로 `IN (:gids)` 검색 — 이름 모호성이 없어 안전(별도 과제로 열어둠).

### F. 마이그레이션

- **dev(현 단계, 테이블 재생성 허용)**: `init.sql`을 목표형으로 재정의 + 스택 재생성. 복잡 백필 불요.
- **prod 경로(참고 — 멱등 블록)**:
  1. `ADD COLUMN rag_group_id`(nullable) on `document`·`rag_embedding`; `managed` on `rag_group_config`; `rag_group_id`/`rag_key_id` on `project`·`assistant`.
  2. 프로젝트 config 백필: 각 project의 `(tenant,name)`으로 `rag_group_config`(managed=false) 생성.
  3. 문서·임베딩 `rag_group_id` 백필: `(tenant_id, rag_group[, user_id])` → 매칭 config.id. 유일 매칭만; 모호(동명 충돌)는 리포트 후 수동 정리.
  4. 참조자 백필: `assistant.rag_group_id`/`project.rag_group_id`.
  5. `ALTER ... SET NOT NULL`(document·embedding) 승격 + **인덱스 생성**(`idx_document_rag_group_id` 등).
     **DB `FOREIGN KEY` 제약은 두지 않는다** — 존재·연쇄 정리는 앱(서비스/리포)이 책임(ADR-0034 관례).
- 이름 컬럼(`document.rag_group`·`rag_embedding.rag_group`)은 전환 후 **비권위 라벨**로 잔존(드롭은 후속).

### G. 그랜트·공유 — 무변경

- ADR-0038 §F는 이미 `resource_type=rag_group`, `resource_id=rag_group_config.id`로 **id 기반**. 변경 없음.
- `list_accessible_group_documents`가 group_id로 문서를 묶어 **owner-pinned 우회가 불필요**해짐(더 단순·정확).

---

## Alternatives (대안)

- **owner-scope 유지(ADR-0038 §G)**: 스키마 무변경이지만 `chatbot_shared` 충돌·이름 변경 불가·검색 grant 모호성이 남음. 근본 해결 아님 → 본 ADR이 대체.
- **nullable `rag_group_id`(프로젝트는 NULL 유지)**: 프로젝트 config-backed 전환을 피하지만, NULL 분기가 쿼리마다 남고 `chatbot_shared` 모호성도 잔존 → 두 경로를 영구 유지하는 부채. 기각.
- **이름 전역 UNIQUE 강제(`UNIQUE(tenant_id, name)`)**: 충돌은 막지만 사용자별 동명 그룹을 금지해 UX 저하 + 이름 변경 문제 잔존. 기각.

## Consequences (결과)

**긍정**
- 동명 충돌 **원천 제거** — 스코프·카운트·검색이 group_id로 정밀. owner-scope 간접 규칙 삭제로 코드 단순화.
- 그룹 **이름 변경 자유**(참조가 id). 검색 grant 확장(ADR-0038 §F 보류분)이 안전하게 열림.
- 그룹 생성 경로가 rag 도메인으로 **수렴** — config-less 특례 소멸.

**부정·비용**
- **다수 도메인 동시 변경**(rag·project·assistant·chat) + 스키마 변경 → blast radius 큼. 단일 PR 지양, 조율 필요.
- 어시스턴트 저작 UI가 자유 문자열 → **그룹 선택기**로 바뀜(UX 변경).
- prod 백필은 동명 충돌 모호 행 수동 정리 필요(dev는 재생성으로 회피).
- `managed` 필터 누락 시 프로젝트 그룹이 admin 목록에 노출될 위험 → 테스트로 가드.

**롤아웃 (Phase)**
- **A1 스키마·프로비저닝 (완료)**: `managed`·`rag_group_id` 컬럼 + 프로젝트 `provision_group/key` + rag_group_id 쓰기 스탬프. admin `list_groups`가 `managed=true`만.
- **A2 쿼리 재배선 (완료)**: group 객체를 가진 경로(doc 목록·카운트·`list_accessible_group_documents`·프로젝트 read-through)를 **group_id 기준**으로. `count_docs_in_group_id`·`list_documents_in_group` 도입, **owner-scope(ADR-0038 §G) 제거**. `vector_search_group`에 `group_id` 인자 추가(정밀 검색). ADR-0038 §B `visible_to`·테넌트·IDOR 유지.
  - **A2 범위 밖(→A3)**: `search`/`rag_context` 참여자는 아직 **이름**을 넘긴다(rag_context의 그룹은 `assistant.rag_group`/`project.rag_group` 이름). 이름→id 해석을 소유자 기준으로 하면 어시스턴트 공유 KB 검색이 깨지므로, 참여자가 `rag_group_id`를 넘기는 A3에서 전환한다. 현재 검색은 이름+테넌트+`visible_to`로 안전.
- **A3 참조자 이관 (완료)**: `assistant.rag_group`→`rag_group_id`, chat `_prepare`/`_augment_with_rag`/`rag_context`·`/search`(SearchRequest)·`ChatStreamRequest`를 group_id로. 포털 RAG 선택기·`streamMessage`가 group_id 전송, admin 어시스턴트 폼은 그룹 **id 선택기**. gen-types 재생성 완료.
- **A4 정리 (완료)**: `document`·`rag_embedding`·`project`의 `rag_group` 이름 컬럼 드롭 + `rag_key_config.group_id` 도입(이름 조인 완전 폐기). 입력 스키마(`DocumentUploadRequest`·`KeyCreate/Update`)·admin UI가 group_id 기준(표시는 groups 목록에서 이름 해석). 교차-그룹 검색(`vector_search_group(group_ids=…)` + `search_accessible`) — 소유 ∪ 공유 그룹 가로지름(소비 UI는 후속). (`rag_key_id` 정규화는 충돌 축이 아니라 미채택.)

**테스트**
- 프로젝트 생성이 `managed=false` config를 만들고 admin 그룹 목록에 **안 뜨는지**(§A·§B).
- 동명 그룹 2개(다른 group_id)의 문서·카운트·검색이 **완전 분리**되는지(§D·§E) — owner-scope 없이.
- 참조자 id 이관 후 챗 retrieval이 올바른 그룹에서만 끌어오는지(§C·§E).
- 프로젝트 삭제가 config·문서·임베딩·grant를 group_id로 연쇄 정리하는지(§B·§G).
- 기존 ADR-0038 테스트(테넌트 격리·IDOR·capability·grant·검색 가시성)가 group_id 전환 후에도 통과.
