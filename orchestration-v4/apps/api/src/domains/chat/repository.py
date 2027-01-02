"""chat 도메인 영속 계층 (ADR-0008)."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import func, or_, text
from sqlalchemy.engine import Row
from sqlalchemy.orm import aliased
from sqlmodel import Session, select

from src.core.tenant import current_tenant_id
from src.domains.chat.model import (
    ApprovalStatus,
    ChatApproval,
    ChatAttachment,
    ChatMessage,
    ChatSession,
)
from src.domains.user.model import User


class ChatRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    # ── 세션 ──
    def create_session(
        self,
        user_id: int,
        title: str,
        project_id: str | None = None,
        assistant_id: str | None = None,
    ) -> ChatSession:
        s = ChatSession(
            user_id=user_id, title=title, project_id=project_id, assistant_id=assistant_id
        )
        self.session.add(s)
        self.session.commit()
        self.session.refresh(s)
        return s

    def get_session(self, session_id: int) -> ChatSession | None:
        return self.session.get(ChatSession, session_id)

    def get_session_by_public_id(self, public_id: str) -> ChatSession | None:
        # 외부 식별자(uuid) 진입 — 현재 테넌트 불일치면 None(교차 테넌트 IDOR 차단, ADR-0037 §A4).
        s = self.session.exec(
            select(ChatSession).where(ChatSession.public_id == public_id)
        ).first()
        if s is None or s.tenant_id != current_tenant_id():
            return None
        return s

    def list_sessions(self, user_id: int) -> list[ChatSession]:
        return list(
            self.session.exec(
                select(ChatSession)
                .where(ChatSession.user_id == user_id)
                .order_by(ChatSession.created_at.desc())
            ).all()
        )

    def rename_session(self, session: ChatSession, title: str) -> ChatSession:
        session.title = title
        session.updated_at = datetime.utcnow()
        self.session.add(session)
        self.session.commit()
        self.session.refresh(session)
        return session

    def delete_session(self, session: ChatSession) -> None:
        """세션 + 종속 메시지·승인·첨부 메타를 함께 제거(FK 없이 명시 정리). 파일 삭제는 service."""
        for m in self.list_messages(session.id):
            self.session.delete(m)
        approvals = self.session.exec(
            select(ChatApproval).where(ChatApproval.session_id == session.id)
        ).all()
        for a in approvals:
            self.session.delete(a)
        for att in self.list_session_attachments(session.id):
            self.session.delete(att)
        self.session.delete(session)
        self.session.commit()

    # ── 첨부 (ADR-0014) ──
    def add_attachment(
        self,
        *,
        message_id: int,
        session_id: int,
        filename: str,
        content_type: str,
        file_size: int,
        storage_path: str,
    ) -> ChatAttachment:
        a = ChatAttachment(
            message_id=message_id,
            session_id=session_id,
            filename=filename,
            content_type=content_type,
            file_size=file_size,
            storage_path=storage_path,
        )
        self.session.add(a)
        self.session.commit()
        self.session.refresh(a)
        return a

    def get_attachment(self, attachment_id: int) -> ChatAttachment | None:
        # by-id 진입 — 현재 테넌트 불일치면 None(교차 테넌트 IDOR 차단, ADR-0037 §A4).
        att = self.session.get(ChatAttachment, attachment_id)
        if att is None or att.tenant_id != current_tenant_id():
            return None
        return att

    def attachments_by_message_ids(self, message_ids: list[int]) -> dict[int, list[ChatAttachment]]:
        if not message_ids:
            return {}
        rows = self.session.exec(
            select(ChatAttachment).where(ChatAttachment.message_id.in_(message_ids))
        ).all()
        out: dict[int, list[ChatAttachment]] = {}
        for a in rows:
            out.setdefault(a.message_id, []).append(a)
        return out

    def list_session_attachments(self, session_id: int) -> list[ChatAttachment]:
        return list(
            self.session.exec(
                select(ChatAttachment).where(ChatAttachment.session_id == session_id)
            ).all()
        )

    # ── 메시지 ──
    def add_message(
        self,
        session_id: int,
        role: str,
        content: str,
        tool_calls: list[dict[str, Any]] | None = None,
        status: str = "complete",
    ) -> ChatMessage:
        m = ChatMessage(
            session_id=session_id, role=role, content=content, tool_calls=tool_calls, status=status
        )
        self.session.add(m)
        self.session.commit()
        self.session.refresh(m)
        return m

    def finalize_message(
        self,
        message_id: int,
        content: str,
        tool_calls: list[dict[str, Any]] | None,
        status: str,
    ) -> ChatMessage | None:
        """generating placeholder를 최종 content·status로 확정 (ADR-0044 §C)."""
        m = self.session.get(ChatMessage, message_id)
        if m is None:
            return None
        m.content = content
        m.tool_calls = tool_calls
        m.status = status
        self.session.add(m)
        self.session.commit()
        self.session.refresh(m)
        return m

    def delete_message_by_id(self, message_id: int) -> None:
        """id로 단건 삭제 (빈 placeholder 정리)."""
        m = self.session.get(ChatMessage, message_id)
        if m is not None:
            self.session.delete(m)
            self.session.commit()

    def abort_stale_generating(self) -> int:
        """기동 reaper — 재시작으로 고아가 된 generating 메시지 정리 (ADR-0044 §E).

        인메모리 생성 태스크는 재시작 후 재개 불가 → 빈 건은 삭제, 부분 응답은 aborted로 확정한다.
        전역(테넌트 무관) — 기동 시 1회 호출. 반환: 정리한 행 수.
        """
        rows = list(
            self.session.exec(
                select(ChatMessage).where(ChatMessage.status == "generating")
            ).all()
        )
        for m in rows:
            if m.content.strip():
                m.status = "aborted"
                self.session.add(m)
            else:
                self.session.delete(m)
        if rows:
            self.session.commit()
        return len(rows)

    def list_messages(self, session_id: int) -> list[ChatMessage]:
        return list(
            self.session.exec(
                select(ChatMessage)
                .where(ChatMessage.session_id == session_id)
                .order_by(ChatMessage.created_at.asc(), ChatMessage.id.asc())
            ).all()
        )

    def delete_messages(self, messages: list[ChatMessage]) -> None:
        """메시지 묶음 삭제 (재생성 시 직전 답변 턴 제거)."""
        for m in messages:
            self.session.delete(m)
        self.session.commit()

    def bump_thread_rev(self, session: ChatSession) -> ChatSession:
        """LangGraph 스레드 리비전 +1 — 체크포인터 브랜치 포크 (재생성)."""
        session.thread_rev = (session.thread_rev or 0) + 1
        self.session.add(session)
        self.session.commit()
        self.session.refresh(session)
        return session

    # ── 대화 이력(관리자 뷰) ──
    # 한 줄 = user 메시지(질문) + 같은 세션에서 그 뒤의 첫 assistant 메시지(답변).
    # 답변은 상관 서브쿼리로 뽑아 검색·표시에 함께 쓴다(별도 왕복 없음).
    def _answer_subquery(self):
        """각 user 메시지에 대한 답변(뒤이은 첫 assistant 메시지 content) — 상관 스칼라 서브쿼리."""
        a = aliased(ChatMessage)
        return (
            select(a.content)
            .where(
                a.session_id == ChatMessage.session_id,
                a.role == "assistant",
                a.id > ChatMessage.id,
            )
            .order_by(a.id.asc())
            .limit(1)
            .correlate(ChatMessage)
            .scalar_subquery()
        )

    @staticmethod
    def _search_filter(search: str, answer_subq):
        like = f"%{search}%"
        return or_(
            ChatMessage.content.ilike(like),
            ChatSession.title.ilike(like),
            User.email.ilike(like),
            answer_subq.ilike(like),
        )

    def list_history(self, limit: int, offset: int, search: str = "") -> list[Row]:
        answer_subq = self._answer_subquery()
        stmt = (
            select(
                ChatMessage.id.label("id"),
                ChatMessage.session_id.label("session_id"),
                ChatMessage.content.label("question"),
                ChatMessage.created_at.label("created_at"),
                ChatSession.title.label("session_name"),
                User.email.label("user_email"),
                answer_subq.label("answer"),
            )
            .join(ChatSession, ChatSession.id == ChatMessage.session_id)
            .join(User, User.id == ChatSession.user_id)
            # 관리자 이력은 현재 테넌트로 스코프 (ADR-0037 §A4 — 교차 테넌트 누수 차단).
            .where(ChatMessage.role == "user", ChatMessage.tenant_id == current_tenant_id())
        )
        if search:
            stmt = stmt.where(self._search_filter(search, answer_subq))
        stmt = (
            stmt.order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc())
            .offset(offset)
            .limit(limit)
        )
        return list(self.session.exec(stmt).all())

    def count_history(self, search: str = "") -> int:
        answer_subq = self._answer_subquery()
        stmt = (
            select(func.count())
            .select_from(ChatMessage)
            .join(ChatSession, ChatSession.id == ChatMessage.session_id)
            .join(User, User.id == ChatSession.user_id)
            # 관리자 이력은 현재 테넌트로 스코프 (ADR-0037 §A4 — 교차 테넌트 누수 차단).
            .where(ChatMessage.role == "user", ChatMessage.tenant_id == current_tenant_id())
        )
        if search:
            stmt = stmt.where(self._search_filter(search, answer_subq))
        return self.session.scalar(stmt) or 0

    def get_history_row(self, message_id: int) -> Row | None:
        answer_subq = self._answer_subquery()
        stmt = (
            select(
                ChatMessage.id.label("id"),
                ChatMessage.session_id.label("session_id"),
                ChatMessage.content.label("question"),
                ChatMessage.created_at.label("created_at"),
                ChatSession.title.label("session_name"),
                User.email.label("user_email"),
                answer_subq.label("answer"),
            )
            .join(ChatSession, ChatSession.id == ChatMessage.session_id)
            .join(User, User.id == ChatSession.user_id)
            .where(
                ChatMessage.id == message_id,
                ChatMessage.role == "user",
                ChatMessage.tenant_id == current_tenant_id(),  # 교차 테넌트 IDOR 차단(§A4)
            )
        )
        return self.session.exec(stmt).first()

    # ── 승인 ──
    def save_approvals(
        self,
        session_id: int,
        user_id: int,
        group_key: str,
        requests: list[dict[str, Any]],
        ttl_seconds: int,
    ) -> list[ChatApproval]:
        expires_at = datetime.utcnow() + timedelta(seconds=ttl_seconds)
        rows = [
            ChatApproval(
                session_id=session_id,
                user_id=user_id,
                group_key=group_key,
                tool_call_id=r["tool_call_id"],
                tool_name=r["name"],
                args=r.get("args", {}),
                tier=r.get("tier", "CONFIRM"),
                allow_edit=r.get("allow_edit", True),
                reason=r.get("reason"),
                expires_at=expires_at,
            )
            for r in requests
        ]
        self.session.add_all(rows)
        self.session.commit()
        for row in rows:
            self.session.refresh(row)
        return rows

    def pending_by_group(self, session_id: int, group_key: str) -> list[ChatApproval]:
        return list(
            self.session.exec(
                select(ChatApproval).where(
                    ChatApproval.session_id == session_id,
                    ChatApproval.group_key == group_key,
                    ChatApproval.status == ApprovalStatus.PENDING,
                )
            ).all()
        )

    def mark(
        self, row: ChatApproval, status: ApprovalStatus, decided_by: int | None
    ) -> ChatApproval:
        row.status = status
        row.decided_by = decided_by
        row.decided_at = datetime.utcnow()
        self.session.add(row)
        self.session.commit()
        self.session.refresh(row)
        return row

    def expire_pending_approvals(self, now: datetime) -> int:
        """만료시각이 지난 PENDING 승인을 EXPIRED로 마킹 (ADR-0029 §B / ADR-0008 fail-safe).

        재개 시에도 만료 검증을 하지만, 재개되지 않고 방치된 PENDING을 주기 스윕으로 정리한다.
        반환: 만료 처리한 행 수.
        """
        rows = list(
            self.session.exec(
                select(ChatApproval).where(
                    ChatApproval.status == ApprovalStatus.PENDING,
                    ChatApproval.expires_at.is_not(None),  # type: ignore[union-attr]
                    ChatApproval.expires_at < now,
                )
            ).all()
        )
        for r in rows:
            r.status = ApprovalStatus.EXPIRED
            r.decided_at = now  # 시스템 만료(decided_by=None 유지)
            self.session.add(r)
        if rows:
            self.session.commit()
        return len(rows)

    def checkpoint_sweep_candidates(self, now: datetime, retention_days: int) -> list[str]:
        """스윕 대상 체크포인트 thread_id 목록 (ADR-0029 §B① / ADR-0042 §A).

        - 고아: thread_id의 session id(prefix)가 chat_session에 없음(과거 삭제 잔재).
        - 비활성: 해당 세션의 COALESCE(updated_at, created_at) < now - retention_days(기본 30일).
        thread_id = f"{session_id}:{rev}". postgres 체크포인터 전용(checkpoints 테이블 존재 전제).
        유지보수 잡은 전역(고아·비활성은 테넌트 무관) — tenant 스코프 없음.
        """
        cutoff = now - timedelta(days=retention_days)
        rows = self.session.connection().execute(
            text(
                "SELECT DISTINCT c.thread_id AS tid "
                "FROM llmonl.checkpoints c "
                "LEFT JOIN llmonl.chat_session s "
                "  ON s.id = split_part(c.thread_id, ':', 1)::bigint "
                "WHERE s.id IS NULL "
                "   OR COALESCE(s.updated_at, s.created_at) < :cutoff"
            ),
            {"cutoff": cutoff},
        ).all()
        return [r.tid for r in rows]
