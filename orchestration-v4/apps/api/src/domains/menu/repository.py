"""menu 도메인 영속 계층 (ADR-0037 §H). 공통 템플릿 — 플랫폼 전역(테넌트 스코프 아님)."""

from __future__ import annotations

from sqlmodel import Session, select

from src.domains.menu.model import Menu


class MenuRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def list_all(self) -> list[Menu]:
        return list(self.session.exec(select(Menu).order_by(Menu.sort_order)).all())

    def get(self, menu_id: str) -> Menu | None:
        return self.session.get(Menu, menu_id)

    def save(self, m: Menu) -> Menu:
        self.session.add(m)
        self.session.commit()
        self.session.refresh(m)
        return m

    def delete(self, m: Menu) -> None:
        self.session.delete(m)
        self.session.commit()
