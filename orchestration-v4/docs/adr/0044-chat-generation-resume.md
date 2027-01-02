# ADR-0044: chat 생성 분리 + 새로고침 재접속 (생성-연결 디커플링)

- 상태: Accepted (Phase 1 구현)
- 날짜: 2027-01-02
- 결정자: sehoon
- 관련: [ADR-0008](0008-chat-human-approval.md)(chat 도메인·HITL), [ADR-0011](0011-chat-streaming-contract.md)(스트리밍 계약), [ADR-0026](0026-chat-async-streaming.md)(async 스트리밍), [ADR-0028](0028-langgraph-postgres-checkpointer.md)·[ADR-0042](0042-postgres-checkpointer-default.md)(체크포인터), [ADR-0032](0032-production-readiness.md)(작업 큐 워커), [ADR-0043](0043-chat-session-public-identifier.md)(세션 public_id)

## Context (맥락)

현재 챗 생성은 **SSE HTTP 요청 수명에 묶여** 있다. 클라이언트가 새로고침하거나 탭을 닫으면 브라우저가
연결을 끊고 → Starlette가 응답 태스크를 취소 → 취소가 `astream` await를 통해 모델까지 전파돼 **생성 자체가
멈춘다**(의도된 동작 — `apps/api/src/domains/chat/api.py` `_sse_response` 주석, `service.py::_run`의
`except (asyncio.CancelledError, GeneratorExit)` 핸들러). 연결 끊김 = 생성 중단(abort)으로 설계돼 있다.

이 때문에 **"질문만 보내고 답변을 아직 못 받은 상태"에서 새로고침하면**:

1. 답변 토큰이 일부라도 흘렀으면 → 거기까지만 `status="aborted"`로 저장 → **잘린 답변**이 보인다.
2. 아직 토큰 전(`uploading`/`extracting`/`thinking` 단계)이면 → `display_parts`가 비어 **아무것도 저장되지 않고**
   생성도 취소됨 → 질문만 남고 **답변이 영영 오지 않는다**.

새로고침 복원(ADR-0043)은 **저장된 메시지 재조회**일 뿐이라, 진행 중이던 생성에 **재접속하는 경로가 없다**.

목표: claude.ai식 동작 — 전송 후 새로고침/탭 닫기를 해도 **생성은 서버에서 계속**되고, 다시 열면 생성 중이면
**토큰이 live로 이어서** 보이고 끝났으면 완성 답변이 보인다. "중단"은 연결 끊김이 아니라 **명시적 동작**으로만.

## Decision (결정)

**"생성을 HTTP 연결에서 분리하고(백그라운드 태스크), 새로고침 후 복원은 `getMessages` 폴링으로 한다(폴링 방식)."**
연결 끊김은 **소비 중단**일 뿐 생성을 멈추지 않는다 — producer가 끝까지 돌아 답변을 영속한다. 새로고침하면
클라이언트는 **라이브 스트림에 재접속하지 않고** 저장 메시지를 주기적으로 읽어 완료를 감지한다("생성 중"을 표시).
중단은 전용 `cancel` 엔드포인트로만.

**라이브 재접속(브로드캐스트) 대신 폴링을 택한 이유**: 요구사항("새로고침해도 답변을 받는다")은 폴링으로 충분하고,
브로드캐스트(프레임 재생 버퍼 + 다중 구독자 + 별도 `GET /stream` SSE)는 복잡도가 크다. 유일한 트레이드오프는
**새로고침 후 토큰이 live로 흐르지 않고(잠깐 "생성 중" 뒤 완성본이 표시됨)** — 최초 전송 연결에서는 스트리밍 유지.

본 ADR은 **Phase 1(단일 인스턴스)** 범위를 확정한다. 멀티 레플리카는 Phase 2 후속(아래 §F).

### A. RunHub — 인프로세스 생성 런 레지스트리 (`domains/chat/runhub.py` 신규)

세션 스레드(`thread_id = f"{session_id}:{rev}"`)당 **활성 Run 1개**를 프로세스 전역 레지스트리로 관리한다.

```
Run:
  thread_id          # 스레드당 활성 Run 1개 (재생성 rev 포함)
  queue: Queue       # producer가 낸 프레임을 단일 소비자(최초 전송 연결)에 넘김
  task: asyncio.Task # 생성 코루틴을 감싼 태스크 — 요청과 독립
  done: asyncio.Event
```

- `publish(frame)`: 큐에 넣는다(소비자가 없어도 쌓일 뿐 생성은 계속).
- `stream() -> AsyncIterator[str]`: 큐를 드레인해 yield(최초 전송 연결 **단일 소비자**). **제너레이터가
  취소(연결 끊김)돼도 Run.task는 건드리지 않는다**(디커플링의 핵심). 재생 버퍼·다중 구독자 없음.
- `cancel(thread_id)`: `run.task.cancel()` → astream까지 전파 → 부분응답 aborted.
- 레지스트리: `dict[thread_id, Run]`. Run 종료 후 grace(30s) 뒤 reap(메모리 회수).

RunHub는 도메인 특화 런타임 상태라 `domains/chat`에 둔다(engine은 domains·FastAPI 비의존이라 부적합).
순수 asyncio 원시만 쓰고 DB·engine을 import하지 않는다.

### B. 생성 producer 리팩터 (`service.py`)

현 `_run`의 astream 루프 본문을 `yield` 대신 `run.publish(_sse(...))`로 바꾸고, `stream_message`의 사전작업
(첨부 저장·RAG·추출·메모리)까지 **통째로 producer 코루틴**에 넣는다. → "업로딩/추출" 단계에서 새로고침해도 계속된다.

producer는 `asyncio.create_task`로 기동돼 **요청 태스크와 독립**한다. 요청 수명을 벗어나므로 **두 가지를 반드시
태스크 내부에서 재수립**한다:

- **DB 세션**: `Depends(get_session)`은 요청 종료 시 닫힌다. producer는 `with Session(engine)`로 **자체 세션**을
  태스크 안에서 연다(현 abort 핸들러가 `Session(engine)`을 쓰는 패턴과 동일). 요청 스코프 세션은 producer로
  넘기지 않는다.
- **테넌트 컨텍스트**: `core/tenant` contextvar(`tenant_id`·capabilities)는 요청 스코프다. POST 핸들러에서 값을
  포착해 producer 태스크 안에서 **재설정**해야 리포의 테넌트 스코프/`before_flush` 스탬프가 올바로 동작한다.

### C. 메시지 lifecycle + 복원 판단

- Run 시작 시(`_run`) assistant 메시지를 `status="generating"`으로 **선생성**(placeholder).
- 정상 종료 시 노드 완료에서 최종 content + `status="complete"`로 **갱신**(lifecycle을 "선생성 → 갱신"으로 전환).
  중단/오류는 `aborted`/`error`. 빈 placeholder는 삭제.
- `chat_message.status` enum에 **`"generating"`** 값 추가(컬럼은 이미 존재 — 값만 확장).
- 프론트 복원 판정(§D):
  - 마지막이 `user`(답변 전) 또는 assistant `generating` → **폴링 시작**(아래).
  - `complete`/`aborted`/`error` → 그대로 표시(폴링 불필요).
  - 폴링은 `generating`이 끝날 때까지 "생성 중"을 표시하고, 완료/중단/오류로 바뀌면 최종 반영 후 종료.
    서버 재시작 고아(§E)는 reaper가 `aborted`로 만들어 폴링이 즉시 종료된다.

### D. 엔드포인트 + 프론트

신규·변경 엔드포인트:

| 메서드 | 경로 | 역할 |
|--------|------|------|
| POST | `/sessions/{public_id}/messages` | Run 시작 + 큐 스트림(`run.stream()`) 반환 (기존 경로, **내부 동작만 변경**) |
| **POST** | `/sessions/{public_id}/cancel` | **신규** — `run.task.cancel()` → 부분 응답 `aborted` 저장. idempotent |

regenerate도 동일한 "Run 시작" 패턴(이미 `_run` 공유). approvals/clarify 재개는 Phase 1에선 요청 수명 직결 유지.
(라이브 재접속용 `GET /stream`은 폴링 방식이라 **두지 않는다**.)

프론트(`portal`):

- `hooks/use-chat.ts`
  - `selectSession`: 메시지 로드 후 마지막이 `user`/`generating`이면 `resume(id)`(폴링) 호출.
  - `resume(id)`: `resuming=true` 설정 → `getMessages`를 ~1.5s 간격 폴링 → 마지막 assistant가 `generating`이
    아니게 되면 최종 반영·종료. `user`(placeholder 미커밋) 레이스는 짧은 grace로 흡수, 3분 안전 타임아웃, 세션
    이동 시 중단.
  - `stop()`: fetch abort + **`chatApi.cancel(id)` 호출**(연결만 끊으면 이제 생성이 안 멈추므로).
- **"생성 중" 표기**: `chat-store`에 `resuming` 상태 추가. `ChatMessages`가 마지막 assistant 버블에 타이핑
  인디케이터 + "생성 중…" 캡션(`message-bubble`)을 표시하고, `Composer`는 `resuming`도 "작업 중"으로 취급해
  전송 잠금 + 중단 버튼을 노출한다.

### E. 재시작 내구성 — 고아 reaper

백그라운드 태스크는 API 재시작 시 사라진다. 그 순간 `generating` 메시지 행이 고아가 된다.
**기동 시(lifespan) reaper**가 `generating` 상태로 남은 행을 `aborted`로 마킹한다(worker의 `requeue_stuck`
사상과 동일 — 단 인메모리 태스크는 재개 불가라 재큐잉이 아니라 aborted 확정). Run 종료 후 레지스트리 항목은
grace 기간(예: 30s) 유지 후 reap해 "끝나자마자 새로고침" 재접속 여유를 준다.

### F. 멀티 레플리카 (Phase 2 — 본 ADR 범위 밖, 명시만)

생성 런(큐)은 **그 프로세스 안**에 있다. 단, 폴링 복원은 **DB만** 보므로 재접속 자체는 레플리카에 무관하다.
제약은 **cancel·최초 전송 live 스트림**이 생성 중인 그 프로세스로 가야 한다는 것. 현재 기본 배포가 단일 인스턴스
(`WORKER_IN_PROCESS`, bare-metal)라 Phase 1은 충분하다. 레플리카 확장 시:

- **sticky 라우팅**(nginx가 세션 기반 consistent hash로 같은 세션을 같은 api로) — 신규 인프라 없음, 1순위.
- **worker 이관 + 증분 DB 영속** — 재시작-재개까지 얻지만 가장 무겁다.

Phase 1은 생성을 **API 프로세스 내 백그라운드 asyncio 태스크**로 돌린다. 기존 job-queue 워커(ADR-0032)는 그대로 둔다.

## Alternatives considered (대안)

| 대안 | 채택/기각 |
|------|-----------|
| **폴링 복원 (채택)** | 백그라운드 생성 + `getMessages` 폴링. 브로드캐스트 대비 단순(재생 버퍼·다중 구독자·`GET /stream` 불필요). 트레이드오프: 새로고침 후 토큰 live 미표시(잠깐 "생성 중" 뒤 완성본). 요구 충족 + 최소 복잡도라 채택. |
| **인프로세스 브로드캐스트 + `GET /stream` 재접속** | 새로고침 후에도 토큰 live로 이어짐(claude식). 다중 구독자·프레임 재생 버퍼·추가 SSE 엔드포인트로 복잡. 1차 구현했으나 요구 대비 과하다고 판단해 폴링으로 단순화. |
| **처음부터 공유 버스(Redis)** | 멀티 레플리카를 바로 얻지만 스택에 없는 인프라 + 범위 과대. |
| **worker로 생성 이관(Phase 1부터)** | 재시작-재개 내구까지 얻지만 live 스트림에 공유 버스 필수 → 복잡도 급증. |
| **현행 유지(연결 끊김=중단)** | 원래 문제(새로고침 시 답변 유실) 미해결. |

## Consequences (결과)

**긍정**
- 새로고침/탭 닫기/기기 전환에도 생성이 유지되고 완료 시 답변을 받는다(본 변경의 동기).
- 생성이 연결과 분리돼 네트워크 일시 단절에 강건. 복원이 **DB 폴링**이라 레플리카에 무관(§F).
- 브로드캐스트 대비 **구현 단순**(단일 큐, `GET /stream`·재생 버퍼 없음). 기존 체크포인터(ADR-0028/0042)·public_id(ADR-0043) 경계 재사용.

**부정 / 리스크**
- **새로고침 후 토큰 live 미표시**: 폴링이라 "생성 중" 뒤 완성본이 한 번에 뜬다(최초 전송 연결은 스트리밍 유지).
- **중단 의미 변경**: 연결 끊김이 더는 생성을 멈추지 않는다 → 창을 닫아도 토큰이 계속 생성·과금. 명시적 `cancel` +
  서버측 상한(최대 실행 시간/토큰)으로 폭주를 막아야 한다(후속).
- **재시작 시 진행 중 생성 유실**: 고아는 `aborted`로 정리되나 재개는 안 된다(Phase 2+ 과제).
- 메시지 lifecycle이 "완료 시 insert" → "선생성 + 갱신"으로 바뀜 — 관리자 이력·제목생성 등 완료 시점 가정 코드 점검 필요.
- 폴링 주기(~1.5s)만큼 완료 표시에 지연. 서버 부하는 세션당 1.5s마다 가벼운 조회 1건.

## 적용 (개발 단계)

- `chat_message.status`는 기존 컬럼이라 **스키마 변경 없음**(값 `"generating"` 추가는 앱 레벨). init.sql 무변경.
- 계약(신규 `/cancel` 엔드포인트) 추가 시 `task gen-types`로 admin·portal 타입 재생성(생성물은 gitignore).
- 배포 문서(`deploy`/런북)에 **Phase 1 단일 인스턴스 가정 + cancel 의미**를 명시.

## 검증 (완료 — 로컬 스택, 느린 mock LLM)

1. ✅ 전송 후 4s에 연결 끊음(새로고침 모사) → 끊긴 뒤 `getMessages` 폴링이 `generating`("생성 중" 표기)을
   몇 회 보이다 `complete`로 전이, **full 텍스트** 영속(생성이 끊겨도 완주 — 디커플링).
2. ✅ 최초 전송 연결에서는 토큰이 live로 스트리밍.
3. ✅ **중단**: `POST /cancel` → ~240ms 내 종료, 부분응답 `aborted` 저장, 이후 조회 일관.
4. ✅ 생성 중 API 재시작 → 기동 reaper가 `generating` 고아를 `aborted`로 정리(빈 건 삭제).
5. ✅ 타 테넌트/없는 public_id로 `/cancel` → 404(IDOR 차단, ADR-0037 §A4).
6. ✅ backend `pytest`(32 passed)·portal `tsc` 통과.

> 참고: 기본 postgres 체크포인터가 bare-metal(Windows)에서 async psycopg `PoolTimeout`(본 변경과 무관)이라
> 검증은 메모리 체크포인터로 진행. RunHub/폴링/cancel 로직은 체크포인터 백엔드와 무관.
