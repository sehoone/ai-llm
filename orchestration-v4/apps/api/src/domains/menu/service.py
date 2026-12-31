"""menu 도메인 서비스 (ADR-0037 §H2·§H3).

- `resolved_tree`: enabled ∧ capability로 필터한 사용자별 트리(§H2). 빈 그룹 제거.
- 관리 CRUD: require 'menu:manage'. `is_system`은 삭제·path 변경 금지.
"""

from __future__ import annotations

from fastapi import HTTPException
from sqlmodel import Session

from src.core.tenant import has_capability
from src.domains.menu.model import Menu
from src.domains.menu.repository import MenuRepository
from src.domains.menu.schema import MenuCreateRequest, MenuNode, MenuUpdateRequest


class MenuService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = MenuRepository(session)

    def _visible(self, m: Menu) -> bool:
        return m.enabled and (
            not m.required_capability or has_capability(m.required_capability)
        )

    def resolved_tree(self) -> list[MenuNode]:
        """현재 사용자에게 보이는 메뉴 트리 (§H2). capabilities_var 기반 필터."""
        rows = [m for m in self.repo.list_all() if self._visible(m)]
        children: dict[str | None, list[Menu]] = {}
        for m in rows:
            children.setdefault(m.parent_id, []).append(m)

        def build(parent_id: str | None) -> list[MenuNode]:
            out: list[MenuNode] = []
            for m in children.get(parent_id, []):
                kids = build(m.id)
                # 그룹(헤더, path 없음)인데 보이는 자식이 없으면 제외.
                if m.path is None and not kids:
                    continue
                out.append(
                    MenuNode(
                        id=m.id, title=m.title, description=m.description,
                        path=m.path, icon=m.icon, children=kids,
                    )
                )
            return out

        return build(None)

    # ── 관리 (menu:manage) ──

    def list_all(self) -> list[Menu]:
        return self.repo.list_all()

    def get(self, menu_id: str) -> Menu:
        m = self.repo.get(menu_id)
        if m is None:
            raise HTTPException(status_code=404, detail="Menu not found")
        return m

    def create(self, req: MenuCreateRequest) -> Menu:
        return self.repo.save(
            Menu(
                parent_id=req.parent_id, title=req.title, description=req.description,
                path=req.path, icon=req.icon,
                sort_order=req.sort_order, required_capability=req.required_capability,
                enabled=req.enabled, is_system=False,
            )
        )

    def update(self, menu_id: str, req: MenuUpdateRequest) -> Menu:
        m = self.get(menu_id)
        data = req.model_dump(exclude_unset=True)
        if m.is_system and "path" in data and data["path"] != m.path:
            raise HTTPException(status_code=400, detail="시스템 메뉴의 경로는 변경할 수 없습니다.")
        for key, value in data.items():
            setattr(m, key, value)
        return self.repo.save(m)

    def delete(self, menu_id: str) -> None:
        m = self.get(menu_id)
        if m.is_system:
            raise HTTPException(status_code=400, detail="시스템 메뉴는 삭제할 수 없습니다.")
        self.repo.delete(m)
