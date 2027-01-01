# 런북: LangGraph 체크포인터 스키마 업그레이드 (ADR-0042 §C)

`langgraph-checkpoint-postgres` 업그레이드 시 체크포인트 테이블 스키마가 바뀔 수 있다. 본 프로젝트는 DDL을
`deploy/postgres/init.sql`로만 관리하고 `setup()`(런타임 DDL)을 호출하지 않으므로(ADR-0028), 스키마 변경을
**수기로 반영**해야 한다.

> **prd는 볼륨 재생성 금지** — 데이터 소실. local/dev만 "볼륨 재생성"(`task deploy-down` → 재배포)으로 처리 가능.

## 언제

- `pyproject.toml`의 `langgraph-checkpoint-postgres` 버전 상한(`>=3.2,<4`)을 올릴 때.
- 패키지 릴리스 노트에 checkpoint 테이블 스키마/마이그레이션 변경이 있을 때.

## 절차

1. **현행 DDL 확인**: `init.sql`의 checkpoint 3-테이블(`checkpoints`·`checkpoint_blobs`·`checkpoint_writes`)
   블록과 인덱스를 기준선으로 둔다(현재 v3.2.1 기준).
2. **신규 스키마 추출**: 업그레이드 버전의 `AsyncPostgresSaver` 내장 마이그레이션 SQL(패키지 소스
   `langgraph.checkpoint.postgres` 의 `MIGRATIONS`/`setup()` 경로)을 읽어 3-테이블 + 인덱스 DDL을 확보한다.
3. **diff**: 기준선과 신규 DDL을 비교해 변경분(추가 컬럼·인덱스·타입)을 식별한다.
4. **마이그레이션 작성**:
   - local/dev: `init.sql` 3-테이블 블록을 신규 DDL로 재덤프 → **볼륨 재생성**(`task deploy-down ENV=<e>` → 재배포).
   - **stg/prd**: 데이터 보존이 필요하므로 **`ALTER TABLE ... ADD COLUMN IF NOT EXISTS ...`** 형태의 재실행-안전
     마이그레이션을 작성해 적용(init.sql의 `chat_session` ALTER 패턴과 동일). 적용 후 `init.sql`도 신규 DDL로
     동기화(새 볼륨 기동 정합).
5. **핀 갱신**: `pyproject.toml` 상한을 올리고 `uv lock`으로 `uv.lock` 재생성(uv 보유자).
6. **검증**: 새 스키마에서 clarify/approval 중단 → 재시작 → 재개 정상(ADR-0028 검증 시나리오) + 주기 스윕
   (`adelete_thread`) 정상.

## 참고

- 런타임(aput/aget/alist/adelete)은 3-테이블만 사용하고 `checkpoint_migrations`는 `setup()` 전용이라 두지 않는다
  (ADR-0028 §3).
- 스키마가 런타임 3-테이블을 넘어서는 구조 변경을 요구하면 ADR-0028/0042를 개정한다.
