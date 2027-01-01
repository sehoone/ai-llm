"""pytest 공통 설정 (ADR-0042 §0).

체크포인터 기본값이 postgres로 승격됐으므로(ADR-0042), 테스트·CI는 DB 없이 결정적으로 돌도록
`CHAT_CHECKPOINTER=memory`를 **강제**한다. lifespan을 돌리는 테스트(`with TestClient(app)`)가 생겨도
postgres 풀 open을 시도하지 않는다. `core.config.Settings()`가 import 시점에 평가되므로, 이 설정은
어떤 `src.*` import보다 **먼저** 수행돼야 한다(conftest는 테스트 수집 전에 로드된다).
"""

import os

os.environ.setdefault("CHAT_CHECKPOINTER", "memory")
os.environ.setdefault("CHAT_MAINTENANCE_ENABLED", "false")
