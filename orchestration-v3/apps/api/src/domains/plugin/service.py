"""plugin 도메인 서비스 (ADR-0030). 패키징·배포·거버넌스 — 능력 재구현 없음(§1).

도메인 책임(ADR-0005): 카탈로그 저작·발행·설치·인가·영속. AI 연산 없음 — 번들된 원시의
실행은 기존 경로(커넥터 로드 ADR-0022 / 스킬 합성 ADR-0024 / RAG ADR-0012 / HITL ADR-0008)에
위임한다. 챗 합성은 `active_contributions()`가 제공하는 원시 참조를 소비한다(§4 seam).
"""

from __future__ import annotations

from fastapi import HTTPException
from sqlmodel import Session

from src.domains.plugin.model import Plugin, PluginCategory, PluginInstallation, PluginItem
from src.domains.plugin.repository import PluginRepository
from src.domains.plugin.schema import (
    CategoryCreateRequest,
    CategoryUpdateRequest,
    PluginCreateRequest,
    PluginItemInput,
    PluginUpdateRequest,
)
from src.domains.user.model import User, UserRole

_ADMIN_ROLES = (UserRole.ADMIN, UserRole.SUPERADMIN)


class PluginService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = PluginRepository(session)

    # ── category (admin) ──

    def create_category(self, req: CategoryCreateRequest) -> PluginCategory:
        return self.repo.create_category(
            PluginCategory(
                slug=req.slug,
                name=req.name,
                description=req.description,
                icon=req.icon,
                sort_order=req.sort_order,
            )
        )

    def list_categories(self) -> list[PluginCategory]:
        return self.repo.list_categories()

    def update_category(self, category_id: str, req: CategoryUpdateRequest) -> PluginCategory:
        c = self._get_category(category_id)
        for key, value in req.model_dump(exclude_unset=True).items():
            setattr(c, key, value)
        return self.repo.save_category(c)

    def delete_category(self, category_id: str) -> None:
        self.repo.delete_category(self._get_category(category_id))

    def _get_category(self, category_id: str) -> PluginCategory:
        c = self.repo.get_category(category_id)
        if c is None:
            raise HTTPException(status_code=404, detail="Category not found")
        return c

    # ── plugin catalog (admin) ──

    def create_plugin(self, author: User, req: PluginCreateRequest) -> Plugin:
        if req.category_id is not None:
            self._get_category(req.category_id)  # 존재 검증
        return self.repo.create_plugin(
            Plugin(
                name=req.name,
                description=req.description,
                category_id=req.category_id,
                icon=req.icon,
                color=req.color,
                version=req.version,
                visibility=req.visibility,
                sort_order=req.sort_order,
                author_id=author.id,
            )
        )

    def list_plugins(self) -> list[Plugin]:
        return self.repo.list_plugins()

    def update_plugin(self, plugin_id: str, req: PluginUpdateRequest) -> Plugin:
        p = self._get_plugin(plugin_id)
        data = req.model_dump(exclude_unset=True)
        if data.get("category_id") is not None:
            self._get_category(data["category_id"])
        for key, value in data.items():
            setattr(p, key, value)
        return self.repo.save_plugin(p)

    def delete_plugin(self, plugin_id: str) -> None:
        self.repo.delete_plugin(self._get_plugin(plugin_id))

    def set_items(self, plugin_id: str, items: list[PluginItemInput]) -> list[PluginItem]:
        self._get_plugin(plugin_id)
        rows = [
            PluginItem(
                plugin_id=plugin_id,
                item_type=it.item_type,
                ref_id=it.ref_id,
                config=it.config,
                sort=it.sort,
            )
            for it in items
        ]
        return self.repo.replace_items(plugin_id, rows)

    def publish(self, plugin_id: str) -> Plugin:
        p = self._get_plugin(plugin_id)
        p.status = "published"
        return self.repo.save_plugin(p)

    def items_of(self, plugin_id: str) -> list[PluginItem]:
        return self.repo.list_items(plugin_id)

    def _get_plugin(self, plugin_id: str) -> Plugin:
        p = self.repo.get_plugin(plugin_id)
        if p is None:
            raise HTTPException(status_code=404, detail="Plugin not found")
        return p

    # ── marketplace / detail (portal) ──

    def _visible_to(self, plugin: Plugin, user: User) -> bool:
        if user.role in _ADMIN_ROLES:
            return True
        return plugin.visibility == "all" or plugin.visibility == f"role:{user.role.value}"

    def marketplace(self, user: User) -> list[tuple[PluginCategory | None, list[Plugin]]]:
        """published + 역할 가시 플러그인을 카테고리 섹션으로 그룹핑(sort_order 순, 미분류 마지막)."""
        plugins = [p for p in self.repo.list_published() if self._visible_to(p, user)]
        categories = self.repo.list_categories()

        sections: list[tuple[PluginCategory | None, list[Plugin]]] = []
        for cat in categories:
            in_cat = [p for p in plugins if p.category_id == cat.id]
            if in_cat:
                sections.append((cat, in_cat))
        known_ids = {c.id for c in categories}
        uncategorized = [p for p in plugins if p.category_id not in known_ids]
        if uncategorized:
            sections.append((None, uncategorized))
        return sections

    def get_detail(self, plugin_id: str, user: User) -> tuple[Plugin, list[PluginItem]]:
        p = self._get_plugin(plugin_id)
        # 비관리자는 published + 가시 플러그인만 조회(IDOR/초안 누수 방지 — ADR-0030 §5).
        visible = p.status == "published" and self._visible_to(p, user)
        if user.role not in _ADMIN_ROLES and not visible:
            raise HTTPException(status_code=404, detail="Plugin not found")
        return p, self.repo.list_items(plugin_id)

    # ── installation (portal) ──

    def install(self, plugin_id: str, user: User) -> PluginInstallation:
        self.get_detail(plugin_id, user)  # 가시성 검증
        existing = self.repo.get_installation(plugin_id, user.id)
        if existing is not None:
            return existing
        return self.repo.save_installation(PluginInstallation(plugin_id=plugin_id, user_id=user.id))

    def uninstall(self, plugin_id: str, user: User) -> None:
        inst = self.repo.get_installation(plugin_id, user.id)
        if inst is not None:
            self.repo.delete_installation(inst)

    def toggle(self, plugin_id: str, user: User, enabled: bool) -> PluginInstallation:
        inst = self.repo.get_installation(plugin_id, user.id)
        if inst is None:
            raise HTTPException(status_code=404, detail="Plugin not installed")
        inst.enabled = enabled
        return self.repo.save_installation(inst)

    def list_installed(self, user: User) -> list[PluginInstallation]:
        return self.repo.list_installations_by_user(user.id)

    # ── chat 합성 seam (ADR-0030 §4) ──

    def active_contributions(self, user: User) -> dict[str, list]:
        """사용자의 설치·활성·published 플러그인이 기여하는 원시 참조를 수집한다.

        chat per-request 조립이 소비한다(커넥터 레지스트리 ∪ / 스킬 합성 + / RAG 검색 +).
        실행·주입은 기존 경로가 담당 — 여기선 참조 id·tool_policy config만 모은다(engine 무변경).
        반환: {"connector": [ref_id], "skill": [ref_id], "rag": [ref_id], "tool_policy": [config]}.
        """
        out: dict[str, list] = {"connector": [], "skill": [], "rag": [], "tool_policy": []}
        for inst in self.repo.list_installations_by_user(user.id):
            if not inst.enabled:
                continue
            p = self.repo.get_plugin(inst.plugin_id)
            if p is None or p.status != "published":
                continue
            for it in self.repo.list_items(inst.plugin_id):
                if it.item_type == "tool_policy":
                    out["tool_policy"].append(it.config)
                elif it.item_type in out and it.ref_id:
                    out[it.item_type].append(it.ref_id)
        return out
