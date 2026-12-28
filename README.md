# ai-llm

LLM 오케스트레이션 플랫폼과 관련 학습 코드를 담은 모노레포.
현역 프로젝트는 [`orchestration-v4`](orchestration-v4/)이며, 나머지 `learn-*` 디렉터리는 학습용 참고 코드다.

## 현역 프로젝트 — orchestration-v4

**단일 Python 백엔드(FastAPI) + Next.js 프론트엔드(admin·portal)** 구성의 LLM 오케스트레이션 플랫폼.
설계 결정은 [`orchestration-v4/docs/adr/`](orchestration-v4/docs/adr/)에 기록되어 있다.

```
orchestration-v4/
├─ apps/
│  ├─ api/       FastAPI 단일 백엔드 (uv) — LLM + 플랫폼 도메인 + 작업 큐 워커
│  ├─ admin/     Next.js (TS) — 관리자 UI
│  └─ portal/    Next.js (TS) — 사용자 UI
├─ packages/
│  └─ contracts/ api OpenAPI → admin·portal TS 타입 (단방향 생성물)
├─ deploy/       Docker Compose · Nginx · 관측 스택
├─ tools/        OpenAPI export 등 유틸
├─ docs/adr/     아키텍처 결정 기록
└─ Taskfile.yml  루트 태스크 러너 (go-task)
```

### 시작하기

```bash
cd orchestration-v4

# 전제: uv, pnpm, go-task 설치
task dev          # api(:8000) + admin(:3000) + portal(:3100) 동시 기동
task lint
task test
task gen-types    # api OpenAPI → admin·portal TS 타입 재생성
```

자세한 로컬 구동 절차와 설계 배경은 [`orchestration-v4/README.md`](orchestration-v4/README.md)를 참고한다.

## 학습용 디렉터리 (참고)

이전 학습·실험 흔적으로, 현역 플랫폼과는 분리되어 있다.

| 디렉터리 | 내용 |
|---|---|
| `learn-langchain` | LangChain 실습 (챗봇·벡터DB·RAG 등) |
| `learn-python` | 파이썬 기초 (uv 기반, 디렉터리별 독립 실행) |
| `transformer` | Transformers 모델 API 실습 |
| `custom-model-train` | 데이터셋 전처리·학습 실습 |
| `retrieval-argmented-generation` | RAG 학습 메모 |

### `transformer` · `custom-model-train` 실행 환경

루트 `requirements.txt`(numpy·torch·transformers·flask)는 위 두 디렉터리의 학습 코드용이다.

```sh
python -m venv venv
.\venv\Scripts\activate   # Windows
pip install -r requirements.txt
```

`learn-python`은 디렉터리별 `pyproject.toml`/`uv.lock`을 사용하므로 `uv`로 실행한다.
