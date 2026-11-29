-- gpts 도메인 제거: project와 기능 중복(지침+대화 컨테이너)이고 접근 경로 없는 고아 상태라 폐기.
-- custom_gpt·gpt_session·gpt_chat_message 삭제. FK 없음 — 순서 무관. 전부 멱등(IF EXISTS).
-- 기존 postgres 볼륨(init.sql 재실행 안 됨)에 수동 적용용.
--   docker exec -i orchestration-v3-stg-db-1 psql -U postgres -d mydb -v ON_ERROR_STOP=1 \
--     < deploy/postgres/migrations/0004_drop_gpts.sql
-- 주의: 데이터 영구 삭제. 공개 봇 공유(is_public)는 미이전 — project 후속 이슈 참고.

DROP TABLE IF EXISTS llmonl.gpt_chat_message;
DROP TABLE IF EXISTS llmonl.gpt_session;
DROP TABLE IF EXISTS llmonl.custom_gpt;
