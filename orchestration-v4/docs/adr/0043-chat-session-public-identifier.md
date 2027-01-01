# ADR-0043: chat 세션 외부 식별자 불투명화 (public_id)

- 상태: Accepted
- 날짜: 2027-01-01
- 결정자: sehoon
- 관련: [ADR-0008](0008-chat-human-approval.md)(chat 도메인), [ADR-0011](0011-chat-streaming-contract.md)(스트리밍 계약), [ADR-0013](0013-artifacts.md)(아티팩트), [ADR-0021](0021-projects.md)(프로젝트), [ADR-0020](0020-user-portal-frontend.md)(포털), [ADR-0037](0037-multi-tenancy.md)(테넌트 격리·IDOR)

## Context (맥락)

포털 chat 화면은 새로고침 시 활성 대화가 유지되지 않았다. 원인은 활성 세션이 in-memory zustand(`activeId`)에만 있고
URL(`/chat`)에 식별자가 없어 콜드 로드에서 복원 키가 없던 것. 1차로 URL에 세션 식별자를 실어 해결하면서
`/chat/<id>` 경로 방식으로 전환했다.

이때 노출되는 식별자가 `chat_session.id`(순차 `BIGSERIAL`)라는 점이 문제가 됐다:

1. **열거 가능(enumeration)** — `/chat/5` 같은 순번은 추측·순회가 쉽다. 테넌트·소유자 인가(ADR-0037 §A4)로
   타 대화 열람은 막히지만, **존재 여부·대화 총량이 URL로 새어나간다**.
2. **컨벤션 불일치** — `project`·`assistant`·`skill`·`tenant`는 이미 UUID 문자열 PK(`default_factory=uuid4`)를
   쓴다. chat 세션만 정수 PK라 오히려 예외다. claude.ai류(`/chat/<uuid>`)의 불투명 URL이 업계 관행이기도 하다.

목표: chat 세션 URL을 불투명 UUID로 만들되(claude.ai식), 내부 식별 체계 변경은 최소화한다.

## Decision (결정)

**"외부 식별자는 public_id(uuid), 내부 식별자는 정수 id 유지"** — 이중 식별 경계(internal PK vs external id)를
도입한다. PK·FK 타입은 그대로 두고 **경계(URL·API 경로·응답 식별자)만** public_id로 노출한다.

대안이었던 PK 자체를 UUID로 교체(A안)는 FK 3개(`chat_message`·`chat_attachment`·`chat_approval`.`session_id`)와
LangGraph `thread_id = f"{id}:{rev}"`·체크포인트 스윕 쿼리(`split_part(...)::bigint`)까지 연쇄 변경이라 리스크가
크다. 현재 DB는 **FK 제약을 쓰지 않으므로**(앱이 연쇄 정리) 타입 충돌은 없지만, 그래도 변경면을 줄이는 B안을 택한다.

### A. 스키마 (`deploy/postgres/init.sql` — create_all 아님, ADR-0012)

현재 **개발 단계**라 DB는 신규 볼륨으로 재생성한다 — `CREATE TABLE` 정의에 직접 반영하고 ALTER 마이그레이션은 두지
않는다(ADR 정식 운영 승격 시 마이그레이션 절차 별도).

- `chat_session.public_id TEXT NOT NULL UNIQUE`를 **CREATE 정의**에 추가. 내부 PK `id BIGSERIAL`은 유지.
  앱이 삽입 시 `default_factory=uuid4`로 채운다.
- `artifact.session_id`를 `TEXT`로 **CREATE 정의**에 반영(이전 `BIGINT`). 아티팩트는 세션의 **public_id**로 묶는다(아래 C).

### B. 백엔드 — 경계에서만 public_id

- `ChatSession.public_id: str = Field(default_factory=uuid4, index=True, unique=True)`. 삽입 시 앱이 채운다.
- repo `get_session_by_public_id(public_id)` — 테넌트 스코프 불일치·부재는 None(ADR-0037 §A4 IDOR 차단).
- service `resolve_session_id(public_id) -> int` — 부재 시 404. 인가(소유/공유)는 기존 `get_session_owned/accessible`가
  **정수 id로** 그대로 수행(방어 심층). **내부는 전부 정수 id 유지** — `thread_id`·메시지·승인·공유 grant 키·
  체크포인트 스윕 **무변경**.
- `SessionResponse.id = public_id`(int id는 비노출), chat api 경로 파라미터 `{session_id}` → `{public_id}`.
- SSE `done` 이벤트의 `session_id`도 public_id(외부 이벤트 일관).

### C. 아티팩트·프로젝트 (교차 참조)

- 아티팩트는 생성 시 세션의 **public_id**를 `session_id`에 저장(chat 스트림이 `session.public_id` 전달). 프론트가
  같은 키로 세션별 아티팩트를 조회하고 "원본 대화 열기" URL(`/chat/<public_id>`)을 만든다. standalone(세션 미소속)
  센티넬은 `""`(기존 정수 `0`에서 변경). `ArtifactSummary.session_id`는 이전부터 문자열 노출이라 계약 영향 없음.
- `ProjectSessionResponse.id = public_id`(프로젝트 소속 대화 목록).

### D. 프론트 (public_id로 통일)

- 세션 식별자 타입 `number → string` 전파: `chat-store.activeId`, `use-chat`(selectSession/drive/rename/remove/
  loadArtifacts), `api/chat.ts`·`api/artifacts.ts` 시그니처, 네비게이션(app-shell·artifacts·projects),
  컴포넌트 prop(chat-sidebar·conversation-item).
- 라우트는 옵셔널 catch-all 단일 라우트 `chat/[[...id]]`로 `/chat`·`/chat/<public_id>`를 함께 서빙한다 —
  id가 바뀌어도 리마운트되지 않아 **첫 전송 중 URL 갱신에도 스트리밍·중단(stop) 핸들이 유지**된다. 세션 미생성
  "새 대화" 컨텍스트는 쿼리(어시스턴트 `?a=`·프로젝트 `?p=`)로 표현(우선순위: 경로 id > a > p).

## Alternatives considered (대안)

| 대안 | 기각/비고 |
|------|-----------|
| **A안: PK를 UUID로 교체** | 가장 일관적이나 FK 3개 + `thread_id`·체크포인트 스윕까지 연쇄 변경. 변경면·리스크 큼. |
| **정수 id를 URL에 그대로 노출** | 열거 가능·대화 총량 유출. 컨벤션(타 도메인 uuid)과도 불일치. |
| **public_id를 URL 별칭으로만(내부·API는 정수)** | 프론트가 이중 id 보유 + 역방향 매핑(아티팩트 int→public) 산재. 경계 일원화가 더 단순. |
| **경로 대신 쿼리(`?c=<id>`) 유지** | 1차 구현안. 링크 공유·가독성에서 경로가 우수(claude.ai식 요구). |

## Consequences (결과)

**긍정**
- chat URL이 불투명 UUID(`/chat/<uuid>`) — 열거·총량 유출 차단, 타 도메인과 컨벤션 일치.
- 내부 정수 PK·FK·`thread_id`·체크포인터 **무변경** — 변경면이 chat 경계 + 아티팩트/프로젝트 투영에 국한.
- 새로고침·링크 공유로 대화 복원(본 변경의 원래 동기).

**부정 / 리스크**
- chat 세션당 컬럼 1개(public_id) 추가 + 조회 1홉(resolve). identity map 캐시로 실질 왕복은 무시 가능.
- 아티팩트 `session_id` 의미 변경(정수 id → public_id) — 기존 아티팩트 행은 새 public_id와 매칭 안 됨(아래 마이그레이션).
- 관리자 대화 이력(`ChatHistoryItem.session_id`)은 내부 정수 id를 그대로 노출한다(URL 아님·관리자 전용이라 범위 밖).

## 적용 (개발 단계 — 볼륨 재생성)

현재 개발 단계라 **init.sql CREATE 정의로만 반영**하고 ALTER 마이그레이션은 두지 않는다. `init.sql`은 새 postgres
볼륨 초기화 시 실행되므로, 기존 로컬/개발 DB는 **볼륨을 재생성**한다(예: `task deploy-down` 후 볼륨 삭제 → `task deploy`).
스키마·데이터가 깨끗이 재생성돼 public_id·artifact.session_id(TEXT)가 일관되게 선다.

계약이 바뀌었으므로 `task gen-types`로 admin·portal 타입을 재생성한다(생성물은 gitignore).

> 정식 운영(prd 상시 데이터) 승격 시에는 ALTER 기반 마이그레이션 절차를 별도로 마련한다(ADR-0042 런북 방식 준용).

## 검증 (구현 시)

1. 대화 진입 시 주소창이 `/chat/<uuid>`로 바뀌고, 새로고침해도 메시지가 복원된다.
2. 전송 전 어시스턴트/프로젝트 컨텍스트는 `?a=`/`?p=`로 유지, 첫 전송 후 `/chat/<uuid>`로 전환.
3. 타 테넌트 public_id로 진입 → 404(IDOR 차단). 존재하지 않는 public_id → 404.
4. 아티팩트 "원본 대화 열기"가 public_id 경로로 이동, 세션별 아티팩트 로드 정상.
5. backend `pytest`·portal `tsc`/`build`·admin `tsc` 통과.
