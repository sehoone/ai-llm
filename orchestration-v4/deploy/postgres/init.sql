-- PostgreSQL 초기화 (볼륨이 비어있을 때 최초 1회 실행)
-- llmonl 스키마: V4 단일 backend가 소유 (ADR-0003)

CREATE SCHEMA IF NOT EXISTS llmonl;

-- pgvector 확장 (RAG 임베딩 — LLM 도메인 이식 시 사용)
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ─────────────────────────────────────────────────────────────
-- 플랫폼 도메인 테이블 (V2 platform-server 포팅)
-- 인증: 백엔드가 ID/PW를 직접 검증하고 JWT(HS256)를 발급 (ADR-0003 전환).
--   - users.hashed_password: bcrypt 해시(자체 인증)
--   - users.idp_subject: 비활성·보존(OIDC 복귀용). 자체 인증에서는 NULL → nullable.
--   - refresh_token 테이블 없음 (만료 시 재로그인)
-- ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS llmonl.users (
    id               BIGSERIAL    PRIMARY KEY,
    username         VARCHAR(255) NOT NULL UNIQUE,
    email            VARCHAR(255) NOT NULL UNIQUE,
    hashed_password  VARCHAR(255),                  -- bcrypt (API 키 전용 사용자는 NULL)
    role             VARCHAR(50)  NOT NULL DEFAULT 'USER',
    status           VARCHAR(50)  NOT NULL DEFAULT 'active',
    idp_subject      VARCHAR(255) UNIQUE,            -- (보존) OIDC sub 매핑 — 자체 인증 시 NULL
    created_at       TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_users_idp_subject ON llmonl.users (idp_subject);

-- 기존 볼륨(OIDC 스키마로 생성됨) 마이그레이션 — 멱등.
ALTER TABLE llmonl.users ADD COLUMN IF NOT EXISTS hashed_password VARCHAR(255);
ALTER TABLE llmonl.users ALTER COLUMN idp_subject DROP NOT NULL;

CREATE TABLE IF NOT EXISTS llmonl.api_key (
    id          BIGSERIAL    PRIMARY KEY,
    user_id     BIGINT       NOT NULL,
    key         VARCHAR(255) NOT NULL UNIQUE,
    name        VARCHAR(255) NOT NULL DEFAULT 'API Key',
    expires_at  TIMESTAMP,
    is_active   BOOLEAN      NOT NULL DEFAULT true,
    created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_api_key_user_id ON llmonl.api_key (user_id);

CREATE TABLE IF NOT EXISTS llmonl.llm_resource (
    id               BIGSERIAL    PRIMARY KEY,
    name             VARCHAR(255) NOT NULL,
    resource_type    VARCHAR(50)  NOT NULL DEFAULT 'chat',
    model_name       VARCHAR(255),
    provider         VARCHAR(255) NOT NULL,
    api_base         VARCHAR(255) NOT NULL,
    api_key          VARCHAR(255) NOT NULL,
    deployment_name  VARCHAR(255),
    api_version      VARCHAR(50),
    region           VARCHAR(100),
    priority         INT          NOT NULL DEFAULT 0,
    weight           INT          NOT NULL DEFAULT 1,
    is_active        BOOLEAN      NOT NULL DEFAULT true,
    created_at       TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMP
);

-- ─────────────────────────────────────────────────────────────
-- LLM 도메인 테이블 (chat·rag·agent·workflow·meeting)
-- 해당 도메인을 V2 orchestrator에서 포팅할 때 V2 deploy/postgres/init.sql의
-- orchestrator 섹션(session, document, rag_embedding, workflow*, meeting* 등)을
-- 여기에 추가한다.
-- ─────────────────────────────────────────────────────────────

-- chat 도메인 (ADR-0008): 대화 + 사용자 승인(HITL) 감사
CREATE TABLE IF NOT EXISTS llmonl.chat_session (
    id          BIGSERIAL    PRIMARY KEY,
    user_id     BIGINT       NOT NULL,
    title       VARCHAR(255) NOT NULL DEFAULT 'New chat',
    thread_rev  INTEGER      NOT NULL DEFAULT 0,   -- LangGraph 스레드 리비전 (재생성 포크, ADR-0020)
    created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_chat_session_user_id ON llmonl.chat_session (user_id);
-- 기존 배포(테이블 이미 존재) 대응: 컬럼 멱등 추가.
ALTER TABLE llmonl.chat_session ADD COLUMN IF NOT EXISTS thread_rev INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS llmonl.chat_message (
    id          BIGSERIAL    PRIMARY KEY,
    session_id  BIGINT       NOT NULL,
    role        VARCHAR(20)  NOT NULL,   -- user | assistant | tool
    content     TEXT         NOT NULL DEFAULT '',
    tool_calls  JSONB,
    status      VARCHAR(20)  NOT NULL DEFAULT 'complete',  -- complete | aborted (중단 부분응답, ADR-0025 §5)
    created_at  TIMESTAMP    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_chat_message_session_id ON llmonl.chat_message (session_id);
-- 기존 볼륨 멱등 ALTER (thread_rev와 동일 재실행-안전 패턴).
ALTER TABLE llmonl.chat_message ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'complete';

-- 승인 요청·결정 감사 (LangGraph 체크포인트와 분리 — 이력·재생방지·TTL·UI용)
CREATE TABLE IF NOT EXISTS llmonl.chat_approval (
    id            BIGSERIAL    PRIMARY KEY,
    session_id    BIGINT       NOT NULL,
    user_id       BIGINT       NOT NULL,
    group_key     VARCHAR(64)  NOT NULL,   -- 한 번의 interrupt로 묶인 요청 묶음
    tool_call_id  VARCHAR(255) NOT NULL,
    tool_name     VARCHAR(255) NOT NULL,
    args          JSONB        NOT NULL DEFAULT '{}'::jsonb,
    tier          VARCHAR(20)  NOT NULL DEFAULT 'CONFIRM',
    allow_edit    BOOLEAN      NOT NULL DEFAULT true,
    reason        TEXT,
    status        VARCHAR(20)  NOT NULL DEFAULT 'PENDING',  -- PENDING|APPROVED|REJECTED|EXPIRED
    decided_by    BIGINT,
    decided_at    TIMESTAMP,
    created_at    TIMESTAMP    NOT NULL DEFAULT NOW(),
    expires_at    TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_chat_approval_session_id ON llmonl.chat_approval (session_id);
CREATE INDEX IF NOT EXISTS idx_chat_approval_group_key ON llmonl.chat_approval (group_key);

-- rag 도메인 (ADR-0012): pgvector 임베딩 기반 검색 증강. 임베딩 차원 1536 고정.
CREATE TABLE IF NOT EXISTS llmonl.rag_group_config (
    id          TEXT         PRIMARY KEY,
    user_id     BIGINT       NOT NULL,
    name        TEXT         NOT NULL,
    description TEXT,
    color       TEXT         NOT NULL DEFAULT '#6366f1',
    created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP,
    CONSTRAINT uq_rag_group_user_name UNIQUE (user_id, name)
);
CREATE INDEX IF NOT EXISTS idx_rag_group_config_user_id ON llmonl.rag_group_config (user_id);

CREATE TABLE IF NOT EXISTS llmonl.rag_key_config (
    id          TEXT         PRIMARY KEY,
    user_id     BIGINT       NOT NULL,
    rag_key     TEXT         NOT NULL,
    rag_group   TEXT         NOT NULL,
    description TEXT,
    rag_type    TEXT         NOT NULL DEFAULT 'chatbot_shared',
    created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP,
    CONSTRAINT uq_rag_key_user UNIQUE (user_id, rag_key)
);
CREATE INDEX IF NOT EXISTS idx_rag_key_config_user_id ON llmonl.rag_key_config (user_id);
CREATE INDEX IF NOT EXISTS idx_rag_key_config_rag_group ON llmonl.rag_key_config (rag_group);

CREATE TABLE IF NOT EXISTS llmonl.document (
    id           BIGSERIAL   PRIMARY KEY,
    user_id      BIGINT,                 -- NULL = chatbot_shared
    rag_key      TEXT        NOT NULL,
    rag_group    TEXT        NOT NULL,
    rag_type     TEXT        NOT NULL,
    filename     TEXT        NOT NULL,
    content      TEXT        NOT NULL,
    doc_metadata TEXT,
    created_at   TIMESTAMP   NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMP   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_document_rag_key ON llmonl.document (rag_key);
CREATE INDEX IF NOT EXISTS idx_document_rag_group ON llmonl.document (rag_group);
CREATE INDEX IF NOT EXISTS idx_document_user_id ON llmonl.document (user_id);

CREATE TABLE IF NOT EXISTS llmonl.rag_embedding (
    id          BIGSERIAL    PRIMARY KEY,
    doc_id      BIGINT       NOT NULL,
    rag_key     TEXT         NOT NULL,
    rag_group   TEXT         NOT NULL,
    rag_type    TEXT         NOT NULL,
    chunk_index INTEGER      NOT NULL,
    content     TEXT         NOT NULL,
    embedding   vector(1536),
    created_at  TIMESTAMP    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rag_embedding_doc_id ON llmonl.rag_embedding (doc_id);
CREATE INDEX IF NOT EXISTS idx_rag_embedding_rag_group ON llmonl.rag_embedding (rag_group);
CREATE INDEX IF NOT EXISTS idx_rag_embedding_rag_key ON llmonl.rag_embedding (rag_key);

-- artifact 도메인 (ADR-0013): 스트리밍 산출물 + 버전관리 + 공개 링크.
-- FK 없음 — 연쇄 정리는 앱(세션 삭제 → delete_session_artifacts; 아티팩트 삭제 → version/data 정리).
CREATE TABLE IF NOT EXISTS llmonl.artifact (
    id              TEXT         PRIMARY KEY,           -- uuid
    session_id      BIGINT       NOT NULL,              -- chat_session.id
    user_id         BIGINT       NOT NULL,
    identifier      TEXT         NOT NULL,              -- LLM이 준 식별자(세션 내 고유)
    artifact_type   TEXT         NOT NULL,
    title           TEXT         NOT NULL DEFAULT '',
    current_version INT          NOT NULL DEFAULT 1,
    is_published    BOOLEAN      NOT NULL DEFAULT false,
    public_token    TEXT,
    created_at      TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMP    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_artifact_session_id   ON llmonl.artifact (session_id);
CREATE INDEX IF NOT EXISTS idx_artifact_user_id      ON llmonl.artifact (user_id);
CREATE INDEX IF NOT EXISTS idx_artifact_identifier   ON llmonl.artifact (identifier);
CREATE INDEX IF NOT EXISTS idx_artifact_public_token ON llmonl.artifact (public_token);

CREATE TABLE IF NOT EXISTS llmonl.artifact_version (
    id          BIGSERIAL    PRIMARY KEY,
    artifact_id TEXT         NOT NULL,
    version     INT          NOT NULL,
    content     TEXT         NOT NULL,
    message_id  BIGINT,                                 -- chat_message.id
    created_at  TIMESTAMP    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_artifact_version_artifact_id ON llmonl.artifact_version (artifact_id);
CREATE INDEX IF NOT EXISTS idx_artifact_version_message_id  ON llmonl.artifact_version (message_id);

CREATE TABLE IF NOT EXISTS llmonl.artifact_data (
    artifact_id TEXT      PRIMARY KEY,
    data        TEXT      NOT NULL DEFAULT '{}',
    updated_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

-- chat 첨부 (ADR-0014): 파일 바이트는 로컬 볼륨, 메타만 DB. FK 없음 — 앱이 정리.
CREATE TABLE IF NOT EXISTS llmonl.chat_attachment (
    id           BIGSERIAL  PRIMARY KEY,
    message_id   BIGINT     NOT NULL,
    session_id   BIGINT     NOT NULL,
    filename     TEXT       NOT NULL,
    content_type TEXT       NOT NULL,
    file_size    BIGINT     NOT NULL,
    storage_path TEXT       NOT NULL,
    created_at   TIMESTAMP  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_chat_attachment_message_id ON llmonl.chat_attachment (message_id);
CREATE INDEX IF NOT EXISTS idx_chat_attachment_session_id ON llmonl.chat_attachment (session_id);

-- meeting 도메인: 음성 회의록(업로드·전사·요약). 오디오 바이트는 객체 스토리지(core/storage),
-- 메타·전사·회의록만 DB. FK CASCADE 없음 — 회의 삭제 시 앱이 세그먼트·회의록·아티팩트를 정리.
CREATE TABLE IF NOT EXISTS llmonl.meeting (
    id                      TEXT         PRIMARY KEY,           -- uuid(hex)
    user_id                 BIGINT       NOT NULL,
    title                   TEXT         NOT NULL DEFAULT '',
    status                  VARCHAR(20)  NOT NULL DEFAULT 'UPLOADED',  -- UPLOADED|TRANSCRIBING|TRANSCRIBED|SUMMARIZING|COMPLETED|SAVED|FAILED
    audio_object_key        TEXT         NOT NULL,
    audio_filename          TEXT         NOT NULL DEFAULT '',
    audio_duration_sec      INTEGER,
    language                VARCHAR(20)  NOT NULL DEFAULT 'ko-KR',
    transcription_provider  VARCHAR(20),                        -- azure|whisper
    artifact_id             TEXT,
    public_token            TEXT,
    error_message           TEXT,
    created_at              TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMP    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_meeting_user_id      ON llmonl.meeting (user_id);
CREATE INDEX IF NOT EXISTS idx_meeting_status       ON llmonl.meeting (status);
CREATE INDEX IF NOT EXISTS idx_meeting_artifact_id  ON llmonl.meeting (artifact_id);
CREATE INDEX IF NOT EXISTS idx_meeting_public_token ON llmonl.meeting (public_token);

CREATE TABLE IF NOT EXISTS llmonl.meeting_segment (
    id            BIGSERIAL    PRIMARY KEY,
    meeting_id    TEXT         NOT NULL,
    seq           INTEGER      NOT NULL,
    speaker_label VARCHAR(50)  NOT NULL DEFAULT 'Speaker 1',  -- 공급자 할당 라벨
    speaker_name  VARCHAR(255),                               -- 사용자 매핑 실명
    start_ms      INTEGER      NOT NULL DEFAULT 0,
    end_ms        INTEGER      NOT NULL DEFAULT 0,
    text          TEXT         NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_meeting_segment_meeting_id ON llmonl.meeting_segment (meeting_id);

CREATE TABLE IF NOT EXISTS llmonl.meeting_minutes (
    id           BIGSERIAL   PRIMARY KEY,
    meeting_id   TEXT        NOT NULL,
    summary      TEXT        NOT NULL DEFAULT '',
    content_json TEXT        NOT NULL DEFAULT '{}',   -- 구조화 회의록(JSON 인코딩)
    model_used   VARCHAR(255) NOT NULL DEFAULT '',
    version      INT         NOT NULL DEFAULT 1,
    created_at   TIMESTAMP   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_meeting_minutes_meeting_id ON llmonl.meeting_minutes (meeting_id);

-- ─────────────────────────────────────────────────────────────
-- workflow 도메인 (ADR-0019): 노드 그래프 DAG 실행 엔진.
-- definition은 React Flow {nodes,edges} JSON. FK CASCADE 없음 — 앱(repository)이 연쇄 정리.
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS llmonl.workflow (
    id            TEXT         PRIMARY KEY,
    user_id       BIGINT       NOT NULL,
    name          VARCHAR(200) NOT NULL,
    description   TEXT         NOT NULL DEFAULT '',
    definition    JSONB        NOT NULL DEFAULT '{}'::jsonb,  -- {nodes:[...], edges:[...]}
    is_published  BOOLEAN      NOT NULL DEFAULT false,
    webhook_token TEXT,                                       -- NULL = 웹훅 비활성
    created_at    TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMP    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_workflow_user_id       ON llmonl.workflow (user_id);
CREATE INDEX IF NOT EXISTS idx_workflow_webhook_token ON llmonl.workflow (webhook_token);

CREATE TABLE IF NOT EXISTS llmonl.workflow_execution (
    id           TEXT        PRIMARY KEY,
    workflow_id  TEXT        NOT NULL,
    user_id      BIGINT      NOT NULL,
    status       VARCHAR(20) NOT NULL DEFAULT 'pending',  -- pending|running|completed|failed|skipped
    input_data   JSONB       NOT NULL DEFAULT '{}'::jsonb,
    output_data  JSONB,
    error        TEXT,
    created_at   TIMESTAMP   NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_workflow_execution_workflow_id ON llmonl.workflow_execution (workflow_id);
CREATE INDEX IF NOT EXISTS idx_workflow_execution_user_id     ON llmonl.workflow_execution (user_id);

CREATE TABLE IF NOT EXISTS llmonl.workflow_node_execution (
    id           TEXT        PRIMARY KEY,
    execution_id TEXT        NOT NULL,
    node_id      TEXT        NOT NULL,   -- 프론트 캔버스 node id
    node_type    TEXT        NOT NULL,
    status       VARCHAR(20) NOT NULL DEFAULT 'pending',
    input_data   JSONB       NOT NULL DEFAULT '{}'::jsonb,
    output_data  JSONB,
    error        TEXT,
    created_at   TIMESTAMP   NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_workflow_node_execution_execution_id ON llmonl.workflow_node_execution (execution_id);

CREATE TABLE IF NOT EXISTS llmonl.workflow_schedule (
    id           TEXT         PRIMARY KEY,   -- APScheduler job_id
    workflow_id  TEXT         NOT NULL,
    user_id      BIGINT       NOT NULL,
    label        VARCHAR(200) NOT NULL DEFAULT '',
    cron_expr    VARCHAR(100) NOT NULL,
    input_data   JSONB        NOT NULL DEFAULT '{}'::jsonb,
    is_active    BOOLEAN      NOT NULL DEFAULT true,
    created_at   TIMESTAMP    NOT NULL DEFAULT NOW(),
    next_run_at  TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_workflow_schedule_workflow_id ON llmonl.workflow_schedule (workflow_id);

CREATE TABLE IF NOT EXISTS llmonl.workflow_endpoint (
    id           TEXT         PRIMARY KEY,
    workflow_id  TEXT         NOT NULL,
    user_id      BIGINT       NOT NULL,
    path         VARCHAR(500) NOT NULL,   -- /api/v1/run/ 뒤 접미사
    method       VARCHAR(10)  NOT NULL DEFAULT 'POST',
    is_active    BOOLEAN      NOT NULL DEFAULT true,
    description  TEXT         NOT NULL DEFAULT '',
    created_at   TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMP    NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_endpoint_path_method UNIQUE (path, method)
);
CREATE INDEX IF NOT EXISTS idx_workflow_endpoint_workflow_id ON llmonl.workflow_endpoint (workflow_id);
CREATE INDEX IF NOT EXISTS idx_workflow_endpoint_path        ON llmonl.workflow_endpoint (path);

-- ─────────────────────────────────────────────────────────────
-- project 도메인 (ADR-0021): 대화·지침·지식을 묶는 작업공간.
-- 대화는 chat 스택 재사용(chat_session.project_id), 지식은 rag 전용 그룹 재사용.
-- FK CASCADE 없음 — 프로젝트 삭제 시 앱(repository)이 세션·지식 연쇄 정리.
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS llmonl.project (
    id            TEXT         PRIMARY KEY,                 -- uuid
    user_id       BIGINT       NOT NULL,
    name          TEXT         NOT NULL,
    description   TEXT,
    instructions  TEXT         NOT NULL DEFAULT '',         -- 공유 system prompt
    rag_key       TEXT         NOT NULL,                    -- 전용 지식베이스 키
    rag_group     TEXT         NOT NULL,                    -- rag_group_config.name (1:1)
    icon          TEXT         NOT NULL DEFAULT 'folder',
    color         TEXT         NOT NULL DEFAULT '#6366f1',
    created_at    TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_project_user_id ON llmonl.project (user_id);

-- chat_session에 소속 프로젝트 연결 (thread_rev와 동일한 재실행-안전 ALTER 패턴).
ALTER TABLE llmonl.chat_session ADD COLUMN IF NOT EXISTS project_id TEXT;  -- NULL = 일반 대화
CREATE INDEX IF NOT EXISTS idx_chat_session_project_id ON llmonl.chat_session (project_id);

-- ─────────────────────────────────────────────────────────────
-- connector 도메인 (ADR-0022): 챗 도구를 사내 MCP 서버로 확장.
-- 등록·인가는 domain, 도구 로드·위험도는 engine/agent. sk- 키는 참조로만 보관.
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS llmonl.connector (
    id             TEXT         PRIMARY KEY,                -- uuid
    user_id        BIGINT       NOT NULL,
    name           TEXT         NOT NULL,
    description    TEXT,
    mcp_url        TEXT         NOT NULL,                   -- spring-ai-mcp /mcp 좌표
    credential_ref TEXT,                                    -- sk- 키 참조(평문 금지)
    enabled        BOOLEAN      NOT NULL DEFAULT true,
    created_at     TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_connector_user_id ON llmonl.connector (user_id);

-- ─────────────────────────────────────────────────────────────
-- skill 도메인 (ADR-0024): 재사용 지침 프리셋. body를 system prompt에 합성.
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS llmonl.skill (
    id           TEXT         PRIMARY KEY,                  -- uuid
    user_id      BIGINT       NOT NULL,
    name         TEXT         NOT NULL,
    description  TEXT,
    body         TEXT         NOT NULL DEFAULT '',          -- 지침 본문
    icon         TEXT         NOT NULL DEFAULT 'sparkles',
    color        TEXT         NOT NULL DEFAULT '#6366f1',
    created_at   TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_skill_user_id ON llmonl.skill (user_id);

-- project ↔ skill 기본 활성 스킬 (ADR-0024 §4 · ADR-0021): 프로젝트 대화에 자동 적용.
-- FK 없음(도메인 관례) — 연쇄 정리는 앱이 수행. sort_order로 합성 순서(우선순위)를 보존.
CREATE TABLE IF NOT EXISTS llmonl.project_skill (
    project_id  TEXT     NOT NULL,
    skill_id    TEXT     NOT NULL,
    sort_order  INT      NOT NULL DEFAULT 0,
    PRIMARY KEY (project_id, skill_id)
);
CREATE INDEX IF NOT EXISTS idx_project_skill_project ON llmonl.project_skill (project_id);

-- ─────────────────────────────────────────────────────────────
-- LangGraph 체크포인터 (ADR-0028): HITL 승인·되묻기·중단 세션의 재개 상태 저장소.
-- 스키마는 langgraph-checkpoint-postgres가 소유하나, 본 프로젝트는 **DDL을 init.sql로만 관리**한다
-- (AsyncPostgresSaver.setup() 런타임 DDL 미사용 — ADR-0028 개정). 아래는 v3.2.1 런타임이 쓰는 테이블.
-- 개발 단계 정책: **migration 버전 관리 없음**(checkpoint_migrations·seed 제외). 런타임(aput/aget/alist/
-- adelete)은 아래 3개 테이블만 쓰고 checkpoint_migrations는 setup() 전용이라 불요. 스키마가 바뀌면
-- (langgraph 업그레이드 등) **DB 볼륨을 재생성**한다(task deploy-down ENV=<e> → 재배포). 즉 "지우고 다시 생성".
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS llmonl.checkpoints (
    thread_id            TEXT  NOT NULL,
    checkpoint_ns        TEXT  NOT NULL DEFAULT '',
    checkpoint_id        TEXT  NOT NULL,
    parent_checkpoint_id TEXT,
    type                 TEXT,
    checkpoint           JSONB NOT NULL,
    metadata             JSONB NOT NULL DEFAULT '{}',
    PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id)
);
CREATE INDEX IF NOT EXISTS checkpoints_thread_id_idx ON llmonl.checkpoints USING btree (thread_id);
CREATE TABLE IF NOT EXISTS llmonl.checkpoint_blobs (
    thread_id     TEXT  NOT NULL,
    checkpoint_ns TEXT  NOT NULL DEFAULT '',
    channel       TEXT  NOT NULL,
    version       TEXT  NOT NULL,
    type          TEXT  NOT NULL,
    blob          BYTEA,
    PRIMARY KEY (thread_id, checkpoint_ns, channel, version)
);
CREATE INDEX IF NOT EXISTS checkpoint_blobs_thread_id_idx ON llmonl.checkpoint_blobs USING btree (thread_id);
CREATE TABLE IF NOT EXISTS llmonl.checkpoint_writes (
    thread_id     TEXT    NOT NULL,
    checkpoint_ns TEXT    NOT NULL DEFAULT '',
    checkpoint_id TEXT    NOT NULL,
    task_id       TEXT    NOT NULL,
    idx           INTEGER NOT NULL,
    channel       TEXT    NOT NULL,
    type          TEXT,
    blob          BYTEA   NOT NULL,
    task_path     TEXT    NOT NULL DEFAULT '',
    PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id, task_id, idx)
);
CREATE INDEX IF NOT EXISTS checkpoint_writes_thread_id_idx ON llmonl.checkpoint_writes USING btree (thread_id);

-- ─────────────────────────────────────────────────────────────
-- 장기 메모리 collection (ADR-0015): mem0 pgvector 벡터 스토어.
-- mem0는 테이블이 **없을 때만** create_col()을 실행하므로(_ensure_collection: list_cols 확인 후 skip),
-- 여기서 **선재 생성**하면 앱(mem0)은 DDL을 전혀 실행하지 않는다(ADR-0028 "앱 테이블 생성 금지" 정책 일관).
-- 스키마·인덱스명은 mem0 create_col과 동일하게 맞춘다(hnsw=기본 on, diskann=off).
-- ⚠️ vector(1536)의 차원은 **임베더 모델 출력 차원**과 일치해야 한다 — `MEMORY_EMBEDDER_DIMS`(기본 1536 =
--    text-embedding-3-small)와 동일 값. 임베더를 다른 차원 모델로 바꾸면 이 숫자도 바꾸고 볼륨을 재생성한다.
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS llmonl.longterm_memory (
    id      UUID         PRIMARY KEY,
    vector  vector(1536),
    payload JSONB
);
CREATE INDEX IF NOT EXISTS longterm_memory_hnsw_idx
    ON llmonl.longterm_memory USING hnsw (vector vector_cosine_ops);
CREATE INDEX IF NOT EXISTS longterm_memory_text_lemmatized_idx
    ON llmonl.longterm_memory USING gin (to_tsvector('simple', payload->>'text_lemmatized'));

-- ─────────────────────────────────────────────────────────────
-- 작업 큐 (ADR-0032 Phase 2) — Postgres SELECT … FOR UPDATE SKIP LOCKED 기반.
-- meeting 전사·요약 등 장기 작업을 API 프로세스에서 분리(재시작 내구·재시도·레플리카 분산).
-- status: queued|running|done|failed. 크래시 복구는 visibility timeout(locked_at)으로 재큐잉.
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS llmonl.job_queue (
    id            BIGSERIAL    PRIMARY KEY,
    job_type      VARCHAR(100) NOT NULL,
    payload       JSONB        NOT NULL DEFAULT '{}'::jsonb,
    status        VARCHAR(20)  NOT NULL DEFAULT 'queued',
    attempts      INT          NOT NULL DEFAULT 0,
    max_attempts  INT          NOT NULL DEFAULT 3,
    run_after     TIMESTAMP    NOT NULL DEFAULT NOW(),
    locked_at     TIMESTAMP,
    last_error    TEXT,
    created_at    TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMP    NOT NULL DEFAULT NOW()
);
-- 클레임 조회(status='queued' AND run_after<=now, id 순) + 재큐잉 스캔(status='running')용.
CREATE INDEX IF NOT EXISTS idx_job_queue_claim ON llmonl.job_queue (status, run_after);

-- ─────────────────────────────────────────────────────────────
-- 폐기 토큰 블랙리스트 (ADR-0032 Phase 2) — 로그아웃 시 JWT jti를 등록해 만료 전 무효화.
-- get_current_user가 jti 조회로 차단. 만료분은 유지보수 스윕이 삭제(테이블 증가 방지).
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS llmonl.revoked_token (
    jti        VARCHAR(64) PRIMARY KEY,
    user_id    BIGINT      NOT NULL,
    expires_at TIMESTAMP   NOT NULL,
    revoked_at TIMESTAMP   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_revoked_token_expires ON llmonl.revoked_token (expires_at);

-- ─────────────────────────────────────────────────────────────
-- plugin 도메인 (ADR-0030): 설치형 능력 번들 + 카테고리 마켓플레이스.
-- 플러그인은 원시(connector·skill·rag·tool_policy)를 참조·합성만 한다(재구현 없음, engine 무변경).
-- 저작·발행은 admin(require_admin), 설치·활성은 portal 사용자. FK 없음(도메인 관례 — 앱이 연쇄 정리).
-- ─────────────────────────────────────────────────────────────

-- 관리형 분류 — 마켓플레이스 섹션 그룹핑(claude.ai/plugins 패리티).
CREATE TABLE IF NOT EXISTS llmonl.plugin_category (
    id          TEXT      PRIMARY KEY,                  -- uuid
    slug        TEXT      NOT NULL,
    name        TEXT      NOT NULL,
    description TEXT,
    icon        TEXT      NOT NULL DEFAULT 'puzzle',
    sort_order  INT       NOT NULL DEFAULT 0,           -- 섹션 노출 순서
    created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_plugin_category_slug ON llmonl.plugin_category (slug);

-- 카탈로그 엔트리(admin 저작). draft → published → deprecated.
CREATE TABLE IF NOT EXISTS llmonl.plugin (
    id          TEXT      PRIMARY KEY,                  -- uuid
    category_id TEXT,                                   -- → plugin_category.id (nullable, FK 없음)
    name        TEXT      NOT NULL,
    description TEXT,
    icon        TEXT      NOT NULL DEFAULT 'puzzle',
    color       TEXT      NOT NULL DEFAULT '#6366f1',
    version     TEXT      NOT NULL DEFAULT '0.1.0',
    status      TEXT      NOT NULL DEFAULT 'draft',     -- draft | published | deprecated
    visibility  TEXT      NOT NULL DEFAULT 'all',       -- all | role:<name>
    sort_order  INT       NOT NULL DEFAULT 0,
    author_id   BIGINT,                                 -- 저작 관리자
    created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_plugin_category_id ON llmonl.plugin (category_id);
CREATE INDEX IF NOT EXISTS idx_plugin_status ON llmonl.plugin (status);

-- 번들 구성 — 플러그인이 참조하는 원시(connector/skill/rag/tool_policy).
CREATE TABLE IF NOT EXISTS llmonl.plugin_item (
    id        TEXT  PRIMARY KEY,                        -- uuid
    plugin_id TEXT  NOT NULL,
    item_type TEXT  NOT NULL,                           -- connector | skill | rag | tool_policy
    ref_id    TEXT,                                     -- 참조 원시 id(tool_policy면 NULL)
    config    JSONB NOT NULL DEFAULT '{}',              -- tool_policy 등 부가 설정
    sort      INT   NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_plugin_item_plugin ON llmonl.plugin_item (plugin_id);

-- 사용자 설치(다대다). enabled 토글.
CREATE TABLE IF NOT EXISTS llmonl.plugin_installation (
    id           TEXT      PRIMARY KEY,                 -- uuid
    plugin_id    TEXT      NOT NULL,
    user_id      BIGINT    NOT NULL,
    enabled      BOOLEAN   NOT NULL DEFAULT true,
    installed_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMP,
    UNIQUE (plugin_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_plugin_installation_user ON llmonl.plugin_installation (user_id);

-- 카탈로그 스코프 마커 (ADR-0030 §3): 기존 능력 테이블에 nullable plugin_id를 더해 행 복제 없이
-- "카탈로그 스코프 원시"를 표시한다. NULL = 현행 사용자 소유(동작 불변), 설정됨 = 플러그인 소유.
ALTER TABLE llmonl.connector        ADD COLUMN IF NOT EXISTS plugin_id TEXT;
ALTER TABLE llmonl.skill            ADD COLUMN IF NOT EXISTS plugin_id TEXT;
ALTER TABLE llmonl.rag_group_config ADD COLUMN IF NOT EXISTS plugin_id TEXT;
CREATE INDEX IF NOT EXISTS idx_connector_plugin_id ON llmonl.connector (plugin_id);
CREATE INDEX IF NOT EXISTS idx_skill_plugin_id ON llmonl.skill (plugin_id);
CREATE INDEX IF NOT EXISTS idx_rag_group_plugin_id ON llmonl.rag_group_config (plugin_id);

-- ─────────────────────────────────────────────────────────────
-- access 도메인 (ADR-0034): 범용 리소스 grant + 사용자 그룹 (접근 제어 primitive).
-- 리소스 횡단 — 특정 도메인에 묶이지 않는다(resource_type 문자열로 느슨 결합). FK 없음.
-- ─────────────────────────────────────────────────────────────

-- 공용 그룹(부서·팀). users.role(단일값)과 직교하는 다대다.
CREATE TABLE IF NOT EXISTS llmonl.user_group (
    id          TEXT      PRIMARY KEY,                  -- uuid
    name        TEXT      NOT NULL,
    description TEXT,
    created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP
);

CREATE TABLE IF NOT EXISTS llmonl.user_group_member (
    id         TEXT      PRIMARY KEY,                   -- uuid
    group_id   TEXT      NOT NULL,
    user_id    BIGINT    NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    UNIQUE (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_user_group_member_group ON llmonl.user_group_member (group_id);
CREATE INDEX IF NOT EXISTS idx_user_group_member_user ON llmonl.user_group_member (user_id);

-- 범용 접근 부여 — (resource_type, resource_id) × (subject_type, subject_id). allow-only.
-- grant가 하나도 없으면 비노출(안전 기본값).
CREATE TABLE IF NOT EXISTS llmonl.resource_grant (
    id            TEXT      PRIMARY KEY,                -- uuid
    resource_type TEXT      NOT NULL,                   -- assistant | rag_group | plugin | …
    resource_id   TEXT      NOT NULL,
    subject_type  TEXT      NOT NULL,                   -- all | role | user | group
    subject_id    TEXT,                                 -- role명 | user.id | group.id | NULL(all)
    created_at    TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_resource_grant_resource ON llmonl.resource_grant (resource_type, resource_id);
CREATE INDEX IF NOT EXISTS idx_resource_grant_subject ON llmonl.resource_grant (subject_type, subject_id);

-- ─────────────────────────────────────────────────────────────
-- assistant 도메인 (ADR-0033): admin 저작 독립 챗 서비스(한정 이용).
-- 원시(skill·connector·tool_policy·llm_resource·rag)를 참조·합성만 한다(engine 무변경).
-- 가시성은 resource_grant(resource_type='assistant')에 위임. category_id는 plugin_category 재사용.
-- ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS llmonl.assistant (
    id              TEXT      PRIMARY KEY,              -- uuid
    category_id     TEXT,                               -- → plugin_category.id (nullable, FK 없음)
    name            TEXT      NOT NULL,
    description     TEXT,
    icon            TEXT      NOT NULL DEFAULT 'bot',
    color           TEXT      NOT NULL DEFAULT '#6366f1',
    instructions    TEXT      NOT NULL DEFAULT '',      -- 시스템 프롬프트(강제)
    llm_resource_id BIGINT,                             -- 강제 모델(nullable → chat 기본 폴백)
    rag_group       TEXT,                               -- 강제 지식
    status          TEXT      NOT NULL DEFAULT 'draft', -- draft | published | deprecated
    sort_order      INT       NOT NULL DEFAULT 0,
    author_id       BIGINT,                             -- 저작 관리자
    created_at      TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_assistant_category_id ON llmonl.assistant (category_id);
CREATE INDEX IF NOT EXISTS idx_assistant_status ON llmonl.assistant (status);

-- 번들 구성 — 어시스턴트가 참조하는 원시(connector/skill/tool_policy). plugin_item과 동형.
CREATE TABLE IF NOT EXISTS llmonl.assistant_item (
    id           TEXT  PRIMARY KEY,                     -- uuid
    assistant_id TEXT  NOT NULL,
    item_type    TEXT  NOT NULL,                        -- connector | skill | tool_policy
    ref_id       TEXT,                                  -- connector/skill id(tool_policy면 NULL)
    config       JSONB NOT NULL DEFAULT '{}',
    sort         INT   NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_assistant_item_assistant ON llmonl.assistant_item (assistant_id);

-- 세션↔어시스턴트 바인딩 (ADR-0033 §5). NULL = 일반/프로젝트 대화. project_id와 상호 배타.
ALTER TABLE llmonl.chat_session ADD COLUMN IF NOT EXISTS assistant_id TEXT;
CREATE INDEX IF NOT EXISTS idx_chat_session_assistant_id ON llmonl.chat_session (assistant_id);

-- ─────────────────────────────────────────────────────────────
-- 멀티테넌시 + 테넌트 RBAC (ADR-0037): 회사 단위 격리·커스텀 역할·권한·교차위임·메뉴·감사.
-- Phase 1(가산적): 신규 테이블 + 전 테넌트 소유 테이블 tenant_id(nullable) backfill + 시드.
-- tenant_id NOT NULL 승격·RLS는 Phase 2(§A4·§D). 멱등 — 유지 볼륨 재실행 안전.
-- ─────────────────────────────────────────────────────────────

-- 테넌트(회사). slug로 로그인·서브도메인 식별. deleted_at=소프트 삭제(§A6).
CREATE TABLE IF NOT EXISTS llmonl.tenant (
    id          TEXT         PRIMARY KEY,                  -- uuid
    slug        TEXT         NOT NULL UNIQUE,              -- 소문자 kebab, 불변 권장
    name        TEXT         NOT NULL,
    status      VARCHAR(50)  NOT NULL DEFAULT 'active',    -- active | suspended
    deleted_at  TIMESTAMP,                                 -- NULL=live. 설정 시 삭제 예정(유예 후 purge)
    created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP
);

-- 테넌트 커스텀 역할 (§B2). slug=sysadmin|manager|user|platform_admin|<custom>.
CREATE TABLE IF NOT EXISTS llmonl.tenant_role (
    id          TEXT         PRIMARY KEY,                  -- uuid
    tenant_id   TEXT         NOT NULL,
    slug        TEXT         NOT NULL,
    name        TEXT         NOT NULL,
    is_builtin  BOOLEAN      NOT NULL DEFAULT false,       -- 삭제·slug 변경 금지
    created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP,
    CONSTRAINT uq_tenant_role_tenant_slug UNIQUE (tenant_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_tenant_role_tenant ON llmonl.tenant_role (tenant_id);

-- 역할↔capability (§B2). PK(role_id, capability). tenant_id는 스코프·RLS 대비.
CREATE TABLE IF NOT EXISTS llmonl.tenant_role_permission (
    role_id     TEXT         NOT NULL,
    capability  TEXT         NOT NULL,                     -- Capability(§B1)
    tenant_id   TEXT,
    created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
    PRIMARY KEY (role_id, capability)
);
CREATE INDEX IF NOT EXISTS idx_tenant_role_permission_tenant ON llmonl.tenant_role_permission (tenant_id);

-- 교차 테넌트 위임 (§F1). tenant_scope '*'=전체, capability '*'=전체. 플랫폼 전역.
CREATE TABLE IF NOT EXISTS llmonl.platform_grant (
    id            TEXT       PRIMARY KEY,                  -- uuid
    user_id       BIGINT     NOT NULL,
    tenant_scope  TEXT       NOT NULL,                     -- '*' | tenant.id
    capability    TEXT       NOT NULL,                     -- '*' | Capability
    created_at    TIMESTAMP  NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_platform_grant UNIQUE (user_id, tenant_scope, capability)
);
CREATE INDEX IF NOT EXISTS idx_platform_grant_user ON llmonl.platform_grant (user_id);

-- 메뉴 공통 템플릿 (§H1). 플랫폼 전역(tenant_id 없음). required_capability→Capability.
CREATE TABLE IF NOT EXISTS llmonl.menu (
    id                  TEXT      PRIMARY KEY,             -- uuid
    parent_id           TEXT,                              -- 자기참조. NULL=최상위 그룹
    title               TEXT      NOT NULL,
    path                TEXT,                              -- 라우트 경로(그룹이면 NULL)
    icon                TEXT,                              -- lucide 아이콘 이름
    sort_order          INT       NOT NULL DEFAULT 0,
    required_capability TEXT,                              -- NULL=전원
    is_system           BOOLEAN   NOT NULL DEFAULT false,
    enabled             BOOLEAN   NOT NULL DEFAULT true,
    created_at          TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_menu_parent ON llmonl.menu (parent_id);

-- 권한 변경 감사 (§J). append-only. 플랫폼 전역(tenant_id=대상 표시용).
CREATE TABLE IF NOT EXISTS llmonl.audit_log (
    id               BIGSERIAL  PRIMARY KEY,
    tenant_id        TEXT,                                 -- 대상 테넌트(플랫폼 이벤트는 NULL)
    actor_user_id    BIGINT     NOT NULL,
    acting_as_tenant TEXT,                                 -- act-as 대상(§F)
    action           TEXT       NOT NULL,                  -- role.update | user.role_change | …
    target_type      TEXT,
    target_id        TEXT,
    before           JSONB,
    after            JSONB,
    request_id       TEXT,
    created_at       TIMESTAMP  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_log_tenant ON llmonl.audit_log (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_log_actor  ON llmonl.audit_log (actor_user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_log_action ON llmonl.audit_log (action);

-- 동적 권한 카탈로그 (§B1 개정). 플랫폼 공용(테넌트 스코프 아님). 내장(is_system)은 기동 시 시드.
-- 커스텀 권한은 PLATFORM_ADMIN이 CRUD. 역할 부여는 tenant_role_permission(이미 자유 TEXT).
CREATE TABLE IF NOT EXISTS llmonl.permission (
    code         TEXT      PRIMARY KEY,                -- 'assistant:author' | 'custom:report'
    label        TEXT      NOT NULL,
    description  TEXT,
    domain_group TEXT      NOT NULL DEFAULT 'custom',
    scope        TEXT      NOT NULL DEFAULT 'tenant',   -- tenant | platform
    is_system    BOOLEAN   NOT NULL DEFAULT false,      -- 내장(코드 참조) — 삭제·code 변경 금지
    sort_order   INT       NOT NULL DEFAULT 0,
    created_at   TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMP
);

-- ── 시드: 시스템·기본 테넌트 + builtin 역할 + manager 기본 권한 ──
INSERT INTO llmonl.tenant (id, slug, name, status) VALUES
    (gen_random_uuid(), 'platform', 'Platform', 'active'),
    (gen_random_uuid(), 'default',  'Default',  'active')
ON CONFLICT (slug) DO NOTHING;

-- builtin 역할: 전 테넌트에 sysadmin/manager/user, 시스템 테넌트엔 platform_admin 추가.
INSERT INTO llmonl.tenant_role (id, tenant_id, slug, name, is_builtin)
SELECT gen_random_uuid(), t.id, r.slug, r.name, true
FROM llmonl.tenant t
CROSS JOIN (VALUES ('sysadmin','System Admin'), ('manager','Manager'), ('user','User')) AS r(slug, name)
ON CONFLICT (tenant_id, slug) DO NOTHING;

INSERT INTO llmonl.tenant_role (id, tenant_id, slug, name, is_builtin)
SELECT gen_random_uuid(), t.id, 'platform_admin', 'Platform Admin', true
FROM llmonl.tenant t WHERE t.slug = 'platform'
ON CONFLICT (tenant_id, slug) DO NOTHING;

-- manager 기본 capability(편집 가능): 어시스턴트 저작·지식·스킬.
INSERT INTO llmonl.tenant_role_permission (role_id, capability, tenant_id)
SELECT r.id, c.capability, r.tenant_id
FROM llmonl.tenant_role r
CROSS JOIN (VALUES ('assistant:author'), ('rag:manage'), ('skill:manage')) AS c(capability)
WHERE r.slug = 'manager'
ON CONFLICT (role_id, capability) DO NOTHING;

-- ── 시드: 메뉴 템플릿 (§G1·§H4) — 비어있을 때만 ──
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM llmonl.menu) THEN
    INSERT INTO llmonl.menu (id, parent_id, title, path, icon, sort_order, required_capability, is_system, enabled) VALUES
      -- General
      ('a0000000-0000-0000-0000-000000000001', NULL, 'Dashboard', '/', 'LayoutDashboard', 10, NULL, true, true),
      -- Workspace 그룹
      ('b0000000-0000-0000-0000-000000000000', NULL, 'Workspace', NULL, NULL, 20, NULL, true, true),
      ('b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000000', 'Assistants', '/assistants', 'Bot', 21, 'assistant:author', true, true),
      ('b0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000000', 'Plugins', '/plugins', 'Puzzle', 22, 'plugin:author', true, true),
      ('b0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000000', 'RAG Documents', '/rag-documents', 'FileText', 23, 'rag:manage', true, true),
      ('b0000000-0000-0000-0000-000000000004', 'b0000000-0000-0000-0000-000000000000', 'Workflows', '/workflows', 'Zap', 24, 'workflow:manage', true, true),
      ('b0000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000000', 'Chat History', '/chat-history', 'ListTodo', 25, 'user:manage', true, true),
      -- Access 그룹(인가)
      ('c0000000-0000-0000-0000-000000000000', NULL, 'Access', NULL, NULL, 30, NULL, true, true),
      ('c0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000000', 'User Management', '/users', 'Users', 31, 'user:manage', true, true),
      ('c0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000000', 'User Groups', '/groups', 'UsersRound', 32, 'group:manage', true, true),
      ('c0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000000', 'Roles & Permissions', '/roles', 'ShieldCheck', 33, 'role:manage', true, true),
      -- Configuration 그룹
      ('d0000000-0000-0000-0000-000000000000', NULL, 'Configuration', NULL, NULL, 40, NULL, true, true),
      ('d0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000000', 'LLM Resources', '/llm-resources', 'Settings', 41, 'llm_resource:manage', true, true),
      ('d0000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000000', 'Auth Keys', '/api-keys', 'Key', 42, 'user:manage', true, true),
      -- Platform 그룹(교차·플랫폼 스코프)
      ('e0000000-0000-0000-0000-000000000000', NULL, 'Platform', NULL, NULL, 50, NULL, true, true),
      ('e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000000', 'Tenants', '/tenants', 'Building2', 51, 'tenant:manage', true, true),
      ('e0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000000', 'Cross-tenant Grants', '/platform/grants', 'KeyRound', 52, 'tenant:provision', true, true),
      ('e0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000000', 'Menus', '/menus', 'Menu', 53, 'menu:manage', true, true),
      ('e0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000000', 'Permissions', '/permissions', 'ShieldCheck', 54, 'permission:manage', true, true);
  END IF;
END $$;

-- ── 전 테넌트 소유 테이블에 tenant_id + backfill(기본 테넌트) + NOT NULL (최종형) ──
-- 멱등: ADD COLUMN IF NOT EXISTS → 기본 테넌트로 backfill(NULL만) → SET NOT NULL.
-- 쓰기 경로는 모두 테넌트 컨텍스트에서 스탬프된다: 요청 경로=get_current_user(§A4), 워커·스케줄러·
-- 웹훅=ensure_tenant_context(meeting/workflow 행의 tenant_id로 복원, §Consequences). 따라서 NOT NULL 안전.
-- (audit_log는 제외 — 플랫폼 이벤트가 의도적 NULL. tenant_role_permission은 seed·set_permissions가 항상 채움.)
DO $$
DECLARE
  t   TEXT;
  did TEXT := (SELECT id FROM llmonl.tenant WHERE slug = 'default');
  tables TEXT[] := ARRAY[
    'users','api_key','llm_resource',
    'chat_session','chat_message','chat_approval','chat_attachment',
    'rag_group_config','rag_key_config','document','rag_embedding',
    'artifact','artifact_version','artifact_data',
    'meeting','meeting_segment','meeting_minutes',
    'workflow','workflow_execution','workflow_node_execution','workflow_schedule','workflow_endpoint',
    'project','project_skill','connector','skill',
    'plugin','plugin_category','plugin_item','plugin_installation',
    'assistant','assistant_item',
    'user_group','user_group_member','resource_grant'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE llmonl.%I ADD COLUMN IF NOT EXISTS tenant_id TEXT', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_%I_tenant ON llmonl.%I (tenant_id)', t, t);
    EXECUTE format('UPDATE llmonl.%I SET tenant_id = %L WHERE tenant_id IS NULL', t, did);
    EXECUTE format('ALTER TABLE llmonl.%I ALTER COLUMN tenant_id SET NOT NULL', t);
  END LOOP;
END $$;

-- resource_grant.access_level (§C2) — 가시성 grant는 view, 개인 공유는 view|edit.
ALTER TABLE llmonl.resource_grant ADD COLUMN IF NOT EXISTS access_level TEXT NOT NULL DEFAULT 'view';

-- users.role_id (§B2) + 현재 role 문자열 → 동(同)테넌트 builtin 역할 매핑 backfill.
ALTER TABLE llmonl.users ADD COLUMN IF NOT EXISTS role_id TEXT;
UPDATE llmonl.users u
SET role_id = r.id
FROM llmonl.tenant_role r
WHERE r.tenant_id = u.tenant_id
  AND r.slug = lower(u.role)
  AND u.role_id IS NULL;

-- users 전역 UNIQUE → 테넌트 스코프 UNIQUE (§A2). 멱등(제약 존재 확인).
DO $$
BEGIN
  ALTER TABLE llmonl.users DROP CONSTRAINT IF EXISTS users_username_key;
  ALTER TABLE llmonl.users DROP CONSTRAINT IF EXISTS users_email_key;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_users_tenant_username') THEN
    ALTER TABLE llmonl.users ADD CONSTRAINT uq_users_tenant_username UNIQUE (tenant_id, username);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_users_tenant_email') THEN
    ALTER TABLE llmonl.users ADD CONSTRAINT uq_users_tenant_email UNIQUE (tenant_id, email);
  END IF;
END $$;
