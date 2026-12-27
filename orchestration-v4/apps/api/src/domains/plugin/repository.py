"""plugin 도메인 영속 계층 (ADR-0030). category·plugin·item·installation CRUD (llmonl).

FK 없음(도메인 관례) — 플러그인/카테고리 삭제 시 연쇄 정리를 여기서 수행한다.
"""

from __future__ import annotations

from sqlmodel import Session, select

from src.core.tenant import current_tenant_id_optional
from src.domains.plugin.model import Plugin, PluginCategory, PluginInstallation, PluginItem


class PluginRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def _scope_plugin(self, stmt):
        """카탈로그 교차 노출 차단 (ADR-0037 §A5) — 요청 컨텍스트 있을 때만."""
        tid = current_tenant_id_optional()
        return stmt.where(Plugin.tenant_id == tid) if tid is not None else stmt

    def _scope_category(self, stmt):
        tid = current_tenant_id_optional()
        return stmt.where(PluginCategory.tenant_id == tid) if tid is not None else stmt

    # ── category ──

    def create_category(self, c: PluginCategory) -> PluginCategory:
        self.session.add(c)
        self.session.commit()
        self.session.refresh(c)
        return c

    def get_category(self, category_id: str) -> PluginCategory | None:
        c = self.session.get(PluginCategory, category_id)
        tid = current_tenant_id_optional()
        if c is None or (tid is not None and c.tenant_id != tid):
            return None
        return c

    def list_categories(self) -> list[PluginCategory]:
        stmt = self._scope_category(select(PluginCategory)).order_by(
            PluginCategory.sort_order, PluginCategory.created_at
        )
        return list(self.session.exec(stmt).all())

    def save_category(self, c: PluginCategory) -> PluginCategory:
        self.session.add(c)
        self.session.commit()
        self.session.refresh(c)
        return c

    def delete_category(self, c: PluginCategory) -> None:
        # 소속 플러그인은 삭제하지 않고 미분류로 분리(category_id=NULL).
        for p in self.session.exec(select(Plugin).where(Plugin.category_id == c.id)).all():
            p.category_id = None
            self.session.add(p)
        self.session.delete(c)
        self.session.commit()

    # ── plugin ──

    def create_plugin(self, p: Plugin) -> Plugin:
        self.session.add(p)
        self.session.commit()
        self.session.refresh(p)
        return p

    def get_plugin(self, plugin_id: str) -> Plugin | None:
        p = self.session.get(Plugin, plugin_id)
        tid = current_tenant_id_optional()
        if p is None or (tid is not None and p.tenant_id != tid):
            return None
        return p

    def list_plugins(self) -> list[Plugin]:
        stmt = self._scope_plugin(select(Plugin)).order_by(
            Plugin.sort_order, Plugin.created_at.desc()
        )
        return list(self.session.exec(stmt).all())

    def list_published(self) -> list[Plugin]:
        stmt = self._scope_plugin(select(Plugin).where(Plugin.status == "published")).order_by(
            Plugin.sort_order, Plugin.created_at.desc()
        )
        return list(self.session.exec(stmt).all())

    def save_plugin(self, p: Plugin) -> Plugin:
        self.session.add(p)
        self.session.commit()
        self.session.refresh(p)
        return p

    def delete_plugin(self, p: Plugin) -> None:
        # 연쇄 정리: item·installation.
        for it in self.session.exec(select(PluginItem).where(PluginItem.plugin_id == p.id)).all():
            self.session.delete(it)
        for inst in self.session.exec(
            select(PluginInstallation).where(PluginInstallation.plugin_id == p.id)
        ).all():
            self.session.delete(inst)
        self.session.delete(p)
        self.session.commit()

    # ── plugin item ──

    def list_items(self, plugin_id: str) -> list[PluginItem]:
        stmt = select(PluginItem).where(PluginItem.plugin_id == plugin_id).order_by(PluginItem.sort)
        return list(self.session.exec(stmt).all())

    def replace_items(self, plugin_id: str, items: list[PluginItem]) -> list[PluginItem]:
        for it in self.list_items(plugin_id):
            self.session.delete(it)
        for it in items:
            self.session.add(it)
        self.session.commit()
        return self.list_items(plugin_id)

    # ── installation ──

    def get_installation(self, plugin_id: str, user_id: int) -> PluginInstallation | None:
        stmt = select(PluginInstallation).where(
            PluginInstallation.plugin_id == plugin_id,
            PluginInstallation.user_id == user_id,
        )
        return self.session.exec(stmt).first()

    def list_installations_by_user(self, user_id: int) -> list[PluginInstallation]:
        stmt = select(PluginInstallation).where(PluginInstallation.user_id == user_id)
        return list(self.session.exec(stmt).all())

    def save_installation(self, i: PluginInstallation) -> PluginInstallation:
        self.session.add(i)
        self.session.commit()
        self.session.refresh(i)
        return i

    def delete_installation(self, i: PluginInstallation) -> None:
        self.session.delete(i)
        self.session.commit()
