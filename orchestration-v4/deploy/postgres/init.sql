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
-- LLM 도메인 테이블 (chat·rag·agent)
-- 해당 도메인을 V2 orchestrator에서 포팅할 때 V2 deploy/postgres/init.sql의
-- orchestrator 섹션(session, document, rag_embedding 등)을
-- 여기에 추가한다.
-- ─────────────────────────────────────────────────────────────

-- chat 도메인 (ADR-0008): 대화 + 사용자 승인(HITL) 감사
CREATE TABLE IF NOT EXISTS llmonl.chat_session (
    id          BIGSERIAL    PRIMARY KEY,
    public_id   TEXT         NOT NULL UNIQUE,      -- 외부 노출 식별자(uuid) — URL `/chat/<public_id>`·API 경계용(B안, ADR-0043). 내부 FK는 id(BIGINT).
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

-- rag_type 'natural_search' 제거 (ADR-0038 §E) — 레거시 행을 chatbot_shared로 이관. 멱등.
UPDATE llmonl.document      SET rag_type = 'chatbot_shared' WHERE rag_type = 'natural_search';
UPDATE llmonl.rag_embedding SET rag_type = 'chatbot_shared' WHERE rag_type = 'natural_search';
UPDATE llmonl.rag_key_config SET rag_type = 'chatbot_shared' WHERE rag_type = 'natural_search';

-- ADR-0039(그룹 식별자 정규화)는 project·assistant CREATE와 tenant_id backfill에 의존하므로
-- 파일 끝으로 이동했다(from-scratch one-pass 보장). 아래 "ADR-0039 정규화" 블록 참조.

-- artifact 도메인 (ADR-0013): 스트리밍 산출물 + 버전관리 + 공개 링크.
-- FK 없음 — 연쇄 정리는 앱(세션 삭제 → delete_session_artifacts; 아티팩트 삭제 → version/data 정리).
CREATE TABLE IF NOT EXISTS llmonl.artifact (
    id              TEXT         PRIMARY KEY,           -- uuid
    session_id      TEXT         NOT NULL,              -- chat_session.public_id ('' = standalone, 세션 미소속)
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
-- **migration 버전 관리 없음**(checkpoint_migrations·seed 제외). 런타임(aput/aget/alist/adelete)은 아래
-- 3개 테이블만 쓰고 checkpoint_migrations는 setup() 전용이라 불요. 스키마가 바뀌면(langgraph 업그레이드 등):
--   • local/dev: **DB 볼륨을 재생성**(task deploy-down ENV=<e> → 재배포). 즉 "지우고 다시 생성".
--   • stg/prd(데이터 보존): **볼륨 재생성 금지** — ALTER 마이그레이션(ADR-0042 §C, 런북 docs/runbooks/checkpointer-upgrade.md).
-- 기동 시 3-테이블 선재를 checkpointer.open_postgres_checkpointer가 probe(부재 시 기동 실패 — ADR-0042 §B).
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
-- 장기 작업을 API 프로세스에서 분리(재시작 내구·재시도·레플리카 분산).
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
-- access 도메인 (ADR-0034·0040): 범용 리소스 grant + 조직(계층형) (접근 제어 primitive).
-- 리소스 횡단 — 특정 도메인에 묶이지 않는다(resource_type 문자열로 느슨 결합). FK 없음.
-- ─────────────────────────────────────────────────────────────

-- 조직(계층형 — 본부>부서>팀). users.role(단일값)과 직교하는 다대다 멤버십. (ADR-0040)
-- 테넌트 하위: tenant_id로 테넌트 직속. parent_id=NULL=테넌트 직속 루트(조직↔조직 자기참조, FK 없음).
CREATE TABLE IF NOT EXISTS llmonl.organization (
    id          TEXT      PRIMARY KEY,                  -- uuid
    parent_id   TEXT,                                   -- 상위 조직(NULL=테넌트 직속 루트)
    name        TEXT      NOT NULL,
    description TEXT,
    created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_organization_parent ON llmonl.organization (parent_id);

CREATE TABLE IF NOT EXISTS llmonl.organization_member (
    id         TEXT      PRIMARY KEY,                   -- uuid
    org_id     TEXT      NOT NULL,
    user_id    BIGINT    NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    UNIQUE (org_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_org_member_org  ON llmonl.organization_member (org_id);
CREATE INDEX IF NOT EXISTS idx_org_member_user ON llmonl.organization_member (user_id);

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
-- Phase 1(가산적): 신규 테이블 + 전 테넌트 소유 테이블 tenant_id backfill + **NOT NULL 승격**(§D DO 블록) + 시드.
-- RLS(심층 방어 백스톱)는 Phase 2(§A4(c)). 멱등 — 유지 볼륨 재실행 안전.
-- ─────────────────────────────────────────────────────────────

-- 테넌트(회사). slug=내부 불변 식별자, path=`/t/<path>` 진입 주소(편집가능). deleted_at=소프트 삭제(§A6).
CREATE TABLE IF NOT EXISTS llmonl.tenant (
    id          TEXT         PRIMARY KEY,                  -- uuid
    slug        TEXT         UNIQUE,                       -- 잘 알려진 이름. 시스템/기본 테넌트만 보유, 일반은 NULL(§A1)
    path        TEXT         UNIQUE,                       -- `/t/<path>` 주소(§A3 개정). NULL=path 접근 불가
    name        TEXT         NOT NULL,
    status      VARCHAR(50)  NOT NULL DEFAULT 'active',    -- active | suspended
    deleted_at  TIMESTAMP,                                 -- NULL=live. 설정 시 삭제 예정(유예 후 purge)
    created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP
);
-- 유지 볼륨(기존 tenant 테이블) 대비 멱등 보정 — CREATE TABLE IF NOT EXISTS는 기존 테이블을 바꾸지 않는다.
ALTER TABLE llmonl.tenant ADD COLUMN IF NOT EXISTS path TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_path ON llmonl.tenant (path);
ALTER TABLE llmonl.tenant ALTER COLUMN slug DROP NOT NULL;  -- 일반 테넌트 slug 비움 허용(§A1 단순화)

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
    description         TEXT,                              -- 메뉴 용도 설명(페이지 진입 시 ⓘ tooltip, §H3)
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
-- 기존 DB 호환: 컬럼이 없던 시절에 생성된 menu에도 description 보강(멱등).
ALTER TABLE llmonl.menu ADD COLUMN IF NOT EXISTS description TEXT;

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
    INSERT INTO llmonl.menu (id, parent_id, title, description, path, icon, sort_order, required_capability, is_system, enabled) VALUES
      -- General
      ('a0000000-0000-0000-0000-000000000001', NULL, '대시보드', '전체 사용 현황과 지표 요약', '/', 'LayoutDashboard', 10, NULL, true, true),
      -- 워크스페이스 그룹
      ('b0000000-0000-0000-0000-000000000000', NULL, '워크스페이스', '챗·지식 작업 공간', NULL, NULL, 20, NULL, true, true),
      ('b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000000', '어시스턴트', '챗 어시스턴트 생성·편집', '/assistants', 'Bot', 21, 'assistant:author', true, true),
      ('b0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000000', '플러그인', '도구 플러그인 저작·관리', '/plugins', 'Puzzle', 22, 'plugin:author', true, true),
      ('b0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000000', 'RAG 문서', '지식베이스 문서 업로드·색인', '/rag-documents', 'FileText', 23, 'rag:manage', true, true),
      ('b0000000-0000-0000-0000-000000000005', 'b0000000-0000-0000-0000-000000000000', '대화 기록', '사용자 대화 이력 조회', '/chat-history', 'ListTodo', 25, 'user:manage', true, true),
      -- 접근 제어 그룹(인가)
      ('c0000000-0000-0000-0000-000000000000', NULL, '접근 제어', '사용자·역할·조직 권한 관리', NULL, NULL, 30, NULL, true, true),
      ('c0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000000', '사용자 관리', '사용자 계정·역할 관리', '/users', 'Users', 31, 'user:manage', true, true),
      ('c0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000000', '조직관리', '계층형 조직(본부·부서·팀) 관리', '/organizations', 'Building2', 32, 'organization:manage', true, true),
      ('c0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000000', '역할·권한', '역할별 기능 권한(capability) 부여', '/roles', 'ShieldCheck', 33, 'role:manage', true, true),
      -- 환경 설정 그룹
      ('d0000000-0000-0000-0000-000000000000', NULL, '환경 설정', '리소스·키 등 시스템 구성', NULL, NULL, 40, NULL, true, true),
      ('d0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000000', 'LLM 리소스', 'LLM 공급자·엔드포인트 설정', '/llm-resources', 'Settings', 41, 'llm_resource:manage', true, true),
      ('d0000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000000', '인증 키', 'API 키 발급·관리', '/api-keys', 'Key', 42, 'user:manage', true, true),
      -- 플랫폼 그룹(교차·플랫폼 스코프)
      ('e0000000-0000-0000-0000-000000000000', NULL, '플랫폼', '테넌트·메뉴·권한 등 플랫폼 운영', NULL, NULL, 50, NULL, true, true),
      ('e0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000000', '테넌트', '테넌트(회사) 생성·관리', '/tenants', 'Building2', 51, 'tenant:manage', true, true),
      ('e0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000000', '교차 테넌트 위임', '다른 테넌트 접근 권한 위임', '/platform/grants', 'KeyRound', 52, 'tenant:provision', true, true),
      ('e0000000-0000-0000-0000-000000000003', 'e0000000-0000-0000-0000-000000000000', '메뉴 관리', '사이드바 메뉴 구성·노출 권한', '/menus', 'Menu', 53, 'menu:manage', true, true),
      ('e0000000-0000-0000-0000-000000000004', 'e0000000-0000-0000-0000-000000000000', '권한 카탈로그', 'capability 어휘 정의·관리', '/permissions', 'ShieldCheck', 54, 'permission:manage', true, true);
  END IF;
END $$;

-- 기존 DB 마이그레이션: builtin 메뉴(시드 UUID)를 한국어 라벨 + 설명으로 갱신(멱등).
-- 사용자가 편집한 커스텀 메뉴는 대상이 아님(시드 id만 매칭). 재실행해도 동일 값으로 수렴.
UPDATE llmonl.menu AS m SET title = v.title, description = v.description
FROM (VALUES
  ('a0000000-0000-0000-0000-000000000001', '대시보드', '전체 사용 현황과 지표 요약'),
  ('b0000000-0000-0000-0000-000000000000', '워크스페이스', '챗·지식 작업 공간'),
  ('b0000000-0000-0000-0000-000000000001', '어시스턴트', '챗 어시스턴트 생성·편집'),
  ('b0000000-0000-0000-0000-000000000002', '플러그인', '도구 플러그인 저작·관리'),
  ('b0000000-0000-0000-0000-000000000003', 'RAG 문서', '지식베이스 문서 업로드·색인'),
  ('b0000000-0000-0000-0000-000000000005', '대화 기록', '사용자 대화 이력 조회'),
  ('c0000000-0000-0000-0000-000000000000', '접근 제어', '사용자·역할·조직 권한 관리'),
  ('c0000000-0000-0000-0000-000000000001', '사용자 관리', '사용자 계정·역할 관리'),
  ('c0000000-0000-0000-0000-000000000002', '조직관리', '계층형 조직(본부·부서·팀) 관리'),
  ('c0000000-0000-0000-0000-000000000003', '역할·권한', '역할별 기능 권한(capability) 부여'),
  ('d0000000-0000-0000-0000-000000000000', '환경 설정', '리소스·키 등 시스템 구성'),
  ('d0000000-0000-0000-0000-000000000001', 'LLM 리소스', 'LLM 공급자·엔드포인트 설정'),
  ('d0000000-0000-0000-0000-000000000002', '인증 키', 'API 키 발급·관리'),
  ('e0000000-0000-0000-0000-000000000000', '플랫폼', '테넌트·메뉴·권한 등 플랫폼 운영'),
  ('e0000000-0000-0000-0000-000000000001', '테넌트', '테넌트(회사) 생성·관리'),
  ('e0000000-0000-0000-0000-000000000002', '교차 테넌트 위임', '다른 테넌트 접근 권한 위임'),
  ('e0000000-0000-0000-0000-000000000003', '메뉴 관리', '사이드바 메뉴 구성·노출 권한'),
  ('e0000000-0000-0000-0000-000000000004', '권한 카탈로그', 'capability 어휘 정의·관리')
) AS v(id, title, description)
WHERE m.id = v.id AND m.is_system = true;

-- ── 전 테넌트 소유 테이블에 tenant_id + backfill(기본 테넌트) + NOT NULL (최종형) ──
-- 멱등: ADD COLUMN IF NOT EXISTS → 기본 테넌트로 backfill(NULL만) → SET NOT NULL.
-- 쓰기 경로는 모두 테넌트 컨텍스트에서 스탬프된다: 요청 경로=get_current_user(§A4), 워커·스케줄러
-- =ensure_tenant_context(삽입 대상 행의 tenant_id로 복원, §Consequences). 따라서 NOT NULL 안전.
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
    'project','project_skill','connector','skill',
    'plugin','plugin_category','plugin_item','plugin_installation',
    'assistant','assistant_item',
    'organization','organization_member','resource_grant'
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

-- ─────────────────────────────────────────────────────────────
-- ADR-0039 정규화 — RAG 그룹 식별을 이름→group_id로.
-- project·assistant CREATE와 tenant_id backfill(위)에 의존하므로 파일 끝에 배치한다
-- (누적 마이그레이션이지만 from-scratch one-pass로도 깨끗이 적용되도록 순서 보장).
-- ─────────────────────────────────────────────────────────────

-- A1: group_id 참조 컬럼(논리 FK, DB FOREIGN KEY 제약 없음 — ADR-0034 느슨 결합) + managed 플래그.
-- managed=false는 시스템 프로비저닝(프로젝트 전용 그룹) → admin 목록 제외.
ALTER TABLE llmonl.rag_group_config ADD COLUMN IF NOT EXISTS managed BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE llmonl.document         ADD COLUMN IF NOT EXISTS rag_group_id TEXT;
ALTER TABLE llmonl.rag_embedding    ADD COLUMN IF NOT EXISTS rag_group_id TEXT;
ALTER TABLE llmonl.project          ADD COLUMN IF NOT EXISTS rag_group_id TEXT;
CREATE INDEX IF NOT EXISTS idx_document_rag_group_id ON llmonl.document (rag_group_id);
CREATE INDEX IF NOT EXISTS idx_rag_embedding_rag_group_id ON llmonl.rag_embedding (rag_group_id);
-- A3: 어시스턴트가 강제 지식 그룹을 id로 참조. A4에서 레거시 rag_group 이름 컬럼 드롭.
ALTER TABLE llmonl.assistant ADD COLUMN IF NOT EXISTS rag_group_id TEXT;
ALTER TABLE llmonl.assistant DROP COLUMN IF EXISTS rag_group;

-- A4: 이름 조인 폐기 — rag_key_config.group_id 도입 + document/embedding/project/key의 rag_group
-- 이름 컬럼 드롭. 그룹 식별은 전부 group_id. 백필 후 드롭(멱등). 이름 인덱스는 컬럼 드롭 시 함께 사라짐.
ALTER TABLE llmonl.rag_key_config ADD COLUMN IF NOT EXISTS group_id TEXT;
UPDATE llmonl.rag_key_config k SET group_id = g.id
  FROM llmonl.rag_group_config g
  WHERE k.group_id IS NULL AND g.tenant_id = k.tenant_id AND g.user_id = k.user_id AND g.name = k.rag_group;
UPDATE llmonl.document d SET rag_group_id = g.id
  FROM llmonl.rag_group_config g
  WHERE d.rag_group_id IS NULL AND g.tenant_id = d.tenant_id AND g.name = d.rag_group
    AND (g.user_id = d.user_id OR d.user_id IS NULL);
UPDATE llmonl.rag_embedding e SET rag_group_id = d.rag_group_id
  FROM llmonl.document d WHERE e.rag_group_id IS NULL AND e.doc_id = d.id;
CREATE INDEX IF NOT EXISTS idx_rag_key_config_group_id ON llmonl.rag_key_config (group_id);
ALTER TABLE llmonl.rag_key_config DROP COLUMN IF EXISTS rag_group;
ALTER TABLE llmonl.document        DROP COLUMN IF EXISTS rag_group;
ALTER TABLE llmonl.rag_embedding   DROP COLUMN IF EXISTS rag_group;
ALTER TABLE llmonl.project         DROP COLUMN IF EXISTS rag_group;
