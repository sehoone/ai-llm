# ADR-0042: Postgres 체크포인터 기본화 + 운영 숙제 마감

- 상태: Accepted
- 날짜: 2027-01-01
- 결정자: sehoon
- 관련: [ADR-0028](0028-langgraph-postgres-checkpointer.md)(Postgres 체크포인터), [ADR-0029](0029-chat-checkpointer-operations.md)(운영 — 정리·관측), [ADR-0032](0032-production-readiness.md)(운영 준비), [ADR-0018](0018-env-config-layout.md)(env)

## Context (맥락)

ADR-0028로 `AsyncPostgresSaver`가 구현·stg 실증까지 끝났고, stg/prd 환경은 이미 `CHAT_CHECKPOINTER=postgres`로
토글돼 있다. 그러나 **기본값은 여전히 `memory`**이고, ADR-0029가 남긴 운영 숙제(주기 보존 스윕·관측)가 미완이라
"memory는 예외(테스트), postgres가 표준"이라는 실제 운영 자세와 코드·기본값이 어긋나 있다.

postgres를 **기본 방향**으로 승격하려면 단순 플래그 뒤집기로는 부족하고, 다음을 함께 닫아야 한다:

1. **무한 증가** — 체크포인트는 세션 삭제 시점에만 정리된다(`cleanup_session_threads`). 삭제되지 않은 오래된
   세션의 체크포인트가 `checkpoints`·`checkpoint_blobs`·`checkpoint_writes`에 무한 누적된다. ADR-0029 §B①
   (고아·비활성 thread 주기 스윕)이 미구현.
2. **늦은 실패** — `setup()` 미호출(ADR-0028) 정책이라 init.sql이 미적용이면 **기동은 성공하고 첫 체크포인트
   쓰기(첫 채팅)에서야** 실패한다. "조용한 폴백 금지" 원칙과 맞추려면 기동 단계에서 드러나야 한다.
3. **기본값 승격의 숨은 함정** — config 기본값만 바꾸면 두 곳에서 조용히 memory로 되돌아간다:
   `docker-compose.yml`의 `CHAT_CHECKPOINTER=${CHAT_CHECKPOINTER:-memory}`(미지정 시 memory를 명시 주입),
   그리고 lifespan을 돌리는 테스트(현재는 `with TestClient` 미사용이라 우연히 안전).
4. **버전 커플링** — init.sql DDL은 `langgraph-checkpoint-postgres` 3.2.1 기준으로 고정. pyproject는 `>=2.0`
   으로 느슨해 예기치 않은 스키마 변경 가능. prd 상시 운영이면 ADR-0028의 "스키마 변경 시 볼륨 재생성"은
   **데이터 소실**이라 더는 허용되지 않는다.
5. **풀·관측 부재** — 풀이 기본 size로 열리고(부하 시 포화 가시성 없음), ADR-0029 §C(풀 통계) 미구현.

## Decision (결정)

`CHAT_CHECKPOINTER`의 **기본값을 `postgres`로 승격**하고, 위 숙제를 A~D로 닫는다. `memory`는 **테스트·CI 전용
예외**(결정성·DB 비의존)로 남긴다.

### 0. 기본값 승격 (+ 함정 2개 차단)

- `core/config.py`: `chat_checkpointer` 기본값 `"memory"` → `"postgres"`.
- `deploy/docker-compose.yml`: `CHAT_CHECKPOINTER=${CHAT_CHECKPOINTER:-postgres}` — 미지정 시에도 postgres.
- `tests/conftest.py`(신규): `CHAT_CHECKPOINTER=memory`를 **강제** — lifespan을 돌리는 테스트가 생겨도
  DB 없이 결정적으로 동작(ADR 의도: 테스트는 항상 memory). retention 등도 고정.
- local/dev env(`api.env`·`compose.env.example`)에 `CHAT_CHECKPOINTER=postgres` 명시. bare-metal 로컬은
  스택 DB가 선행돼야 한다(기존 주석 규칙).

### A. 주기 보존 스윕 (ADR-0029 §B① 마감)

유지보수 잡(`domains/chat/maintenance.py run_maintenance`)에 체크포인트 보존 스윕을 추가한다(postgres일 때만):

- 후보 산출(SQL, 리포): `checkpoints`의 DISTINCT `thread_id` ↔ `chat_session` LEFT JOIN
  (`split_part(thread_id,':',1)::bigint = chat_session.id`).
  - **고아**: join 대상 세션 없음(`chat_session.id IS NULL`) — 과거 삭제 잔재.
  - **비활성**: `COALESCE(updated_at, created_at) < now - retention_days`(기본 30일).
- 삭제: 활성 saver의 공식 `adelete_thread(thread_id)`(3개 테이블 일괄). 체크포인트 테이블엔 timestamp가
  없으므로 **`chat_session` 생명주기**에 연동한다(ADR-0029 제약 준수).
- 설정: `chat_checkpoint_retention_days: int = 30`(`CHAT_CHECKPOINT_RETENTION_DAYS`).
- memory 모드면 스윕 skip(승인 만료·토큰 정리는 유지). advisory xact lock(기존)으로 다중 인스턴스 1회만.

### B. 기동 시 테이블 probe (늦은 실패 → 기동 실패)

`engine/graph/checkpointer.open_postgres_checkpointer`가 `pool.open()` 직후 3-테이블
(`checkpoints`·`checkpoint_blobs`·`checkpoint_writes`)을 `to_regclass('llmonl.<t>')`로 확인하고, 하나라도
없으면 **명확한 `RuntimeError`**(init.sql 미적용 안내)로 **기동을 실패**시킨다. `setup()` 미호출 정책은 유지
(런타임 DDL 없음) — 단지 부재를 기동 단계로 앞당긴다. 조용한 memory 폴백 금지(ADR-0028)와 정합.

### C. 버전 핀 + 마이그레이션 (prd 데이터 보존)

- `pyproject.toml`: `langgraph-checkpoint-postgres>=3.2,<4` — 고정 DDL(v3.2.1)과 정합, 예기치 않은 메이저
  스키마 변경 차단. uv.lock 재생성 필요(uv 보유자).
- **업그레이드 런북**([`docs/runbooks/checkpointer-upgrade.md`](../runbooks/checkpointer-upgrade.md)): 라이브러리 bump 시
  saver 내장 MigrationSQL과 init.sql 3-테이블 DDL을 diff → ALTER 마이그레이션을 수기 작성·검증한 뒤 배포.
  **prd는 볼륨 재생성 금지**(ADR-0028 §3의 "지우고 다시 생성"은 local/dev 한정으로 격하).

### D. 풀 사이징 + 관측 (ADR-0029 §C 마감)

- 설정: `chat_checkpointer_pool_min: int = 1`, `chat_checkpointer_pool_max: int = 10`
  (`CHAT_CHECKPOINTER_POOL_MIN`/`_MAX`) → `AsyncConnectionPool(min_size=, max_size=)`. 엔진은 값만 받는다
  (도메인이 settings에서 주입 — ADR-0005 경계).
- 관측(경량): 유지보수 잡에서 `pool.get_stats()`(대기·사용 커넥션)를 구조적 로그로 남긴다. Prometheus 게이지
  전면화와 memory vs postgres 부하 비교 스크립트는 후속(섣부른 최적화 금지 — 측정 가드만).

## Alternatives considered (대안)

| 대안 | 기각/비고 |
|------|-----------|
| **기본값 memory 유지(stg/prd만 토글)** | 코드·문서가 "postgres 표준"과 계속 어긋남. 로컬에서 postgres 경로가 거의 안 밟혀 회귀 탐지 지연. |
| **주기 스윕 없이 승격** | 체크포인트 무한 증가 → 디스크·쿼리 저하. 상시 운영 선결 조건이라 필수. |
| **시각 TTL로 체크포인트 일괄 삭제** | 테이블에 timestamp 없음 + 활성 장기 대화 재개 능력 상실. `chat_session` 연동이 정확(ADR-0029). |
| **`setup()` 런타임 DDL로 테이블 보장** | 프로젝트 수동 init.sql 관례·다중 인스턴스 DDL 경쟁(ADR-0028 기각). probe는 읽기 전용이라 경쟁 없음. |
| **볼륨 재생성 유지(prd 포함)** | prd 데이터 소실. 개발 단계 한정 정책을 운영 승격 시 마이그레이션 런북으로 대체. |

## Consequences (결과)

**긍정**
- postgres가 **기본** — 재시작·다중 인스턴스 내구성이 기본 동작. 로컬도 같은 경로를 밟아 회귀를 일찍 탐지.
- 체크포인트 **무한 증가 차단**(주기 스윕). init.sql 미적용이 **기동 단계에서** 드러남(probe).
- 버전 핀·런북으로 **prd 데이터 보존** 경로 확보. 풀 사이징·통계로 부하 가시성.

**부정 / 리스크**
- 로컬·CI에서 DB가 없으면 lifespan 기동 실패 → 테스트는 `conftest.py`가 memory를 강제해 회피. 로컬 bare-metal은
  스택 DB 선행 필요(기존 규칙).
- 비활성 스윕은 **비가역 삭제** — `retention_days`가 너무 짧으면 장기 대화 재개창 상실. 기본 30일, 삭제 로그 남김.
- 라이브러리 업그레이드가 수기 마이그레이션 부담을 만든다(런북으로 절차화).

## 검증 (구현 시)

1. 기본값만으로(env 미지정) docker 배포 → api가 postgres 체크포인터로 기동, healthy. init.sql 테이블 사용.
2. init.sql 미적용 스키마로 기동 → **기동 단계에서** probe RuntimeError(첫 채팅까지 안 감).
3. 비활성(updated_at 과거) 세션 + 고아 thread 주입 → 스윕 후 `adelete_thread`로 제거, 활성 세션 미영향.
4. `CHAT_CHECKPOINTER=memory`(conftest/로컬) → 기동 시 postgres 미접속, 스윕은 승인 만료만 수행.
5. 유지보수 로그에 `chat_checkpointer_pool_stats`(대기·사용 커넥션) 기록.
