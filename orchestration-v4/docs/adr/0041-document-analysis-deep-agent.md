# ADR-0041: 문서 분석 딥 에이전트 — LLM 주도 계획·컨텍스트 오프로드·서브에이전트 (domains/agent + engine)

- 상태: Proposed
- 날짜: 2027-01-01
- 결정자: sehoon
- 관련: [ADR-0005](0005-ai-engine-layer.md)(engine 경계)·[ADR-0008](0008-chat-human-approval.md)(HITL 3-티어)·[ADR-0010](0010-engine-llm-provider.md)(LlmConfig 주입·provider 추상화)·[ADR-0011](0011-chat-streaming-contract.md)(SSE 계약)·[ADR-0012](0012-engine-rag.md)(RAG)·[ADR-0013](0013-artifacts.md)(아티팩트)·[ADR-0016](0016-document-text-extraction.md)(추출)·[ADR-0017](0017-attachment-object-storage-minio.md)(객체 저장)·[ADR-0024](0024-skills-instruction-presets.md)(스킬)·[ADR-0022](0022-connectors-mcp.md)(커넥터)·[ADR-0028](0028-langgraph-postgres-checkpointer.md)(체크포인터)·[ADR-0037](0037-multi-tenancy.md)(멀티테넌시)·[ADR-0007](0007-llm-observability-langfuse.md)(관측)·[ADR-0019](0019-workflow-engine.md)(제거된 워크플로 — 본 ADR이 방향 계승)

## Context (맥락)

**유스케이스.** 사용자가 문서를 업로드하면 이를 분석하고, 필요한 스킬(ADR-0024)·커넥터(ADR-0022)·지식(RAG, ADR-0012)을 **동적으로 끌어와** 고품질 결과물(요약·추출·비교·보고서)을 만든다. 판단 기준은 기능 유무가 아니라 **"사용자가 더 나은 품질의 결과를 얻는가"** 하나다.

**워크플로 제거 교훈.** ADR-0019의 노드 그래프 워크플로는 **사용자가 DAG를 직접 그리는 방식이 어려워** 제거됐다. 실패한 것은 오케스트레이션 자체가 아니라 *수동* 오케스트레이션이었다. 그 대안은 **사람이 아니라 LLM이 스스로 계획을 세우는 에이전트**다.

**현행 한계.** `engine/graph/chat_graph.py`는 `agent → (tool_calls?) → gate → tools → agent` 단일 루프의 전형적 shallow agent다. 대화 턴에는 충분하나 ① 다단계 계획, ② 컨텍스트 오프로드, ③ 하위 작업 위임이 없다. 큰 문서·다면 분석에서 컨텍스트 팽창·truncation·드리프트로 품질이 떨어진다. `domains/agent`는 `__init__.py`뿐인 빈 골격이다.

**클라우드 제공 여부 확인.** Azure(ADR-0036에서 Responses API 사용 중)·Bedrock 같은 관리형 에이전트가 이 능력을 대체하는지 확인했다:
- Bedrock Agents(Classic) 멀티에이전트 협업은 **2026-07-30부터 유지보수 모드**(신규 계정 불가) — 독자 관리형 ReAct 경로는 동결.
- AWS **AgentCore**(GA 2025-10)·Azure **AI Foundry hosted agents**(GA 2026-07)는 모두 **프레임워크 무관 런타임**으로 피벗했고 **LangGraph를 1급 지원**한다.
- 결론: 품질을 만드는 **오케스트레이션 로직(계획·컨텍스트 엔지니어링·분해)은 클라우드가 드롭인으로 주지 않는다** — 자기네 서비스조차 프레임워크에 위임한다. 클라우드가 주는 건 *인프라*(메모리·런타임·게이트웨이)이며 이는 품질이 아니라 운영·락인 결정이다.

## Decision (결정)

### 1. LLM 주도 딥 에이전트를 `engine`에 네이티브 구현하고 `domains/agent`로 노출 — 수동 워크플로(ADR-0019)의 계승 방향

오케스트레이션은 **자체 백엔드(LangGraph)**가 소유한다. 관리형 에이전트에 위임하지 않는다. provider는 ADR-0010대로 **추론(모델)으로만** 쓴다(LiteLLM, provider-agnostic 유지). 이로써 두 클라우드의 hosted runtime(AgentCore/Foundry)로 *인프라만* 훗날 이식하는 선택지도 열린 채 남는다(락인 회피).

### 2. "딥 에이전트" 4기둥을 기존 엔진 위에 — deepagents는 **참조 설계**(런타임 의존성 아님)

LangChain `deepagents`가 정립한 4기둥을 **기존 자산 위에 네이티브로** 얹는다. 라이브러리 자체는 API churn이 크고, 이 레포의 3-티어 HITL(ADR-0008)이 deepagents의 정적 `interrupt_on`보다 풍부하므로 **런타임 의존성으로 넣지 않고 설계 레퍼런스로만** 쓴다(프롬프트·툴 설계 벤치마크).

```
engine/agent/            # 기존: policy·registry·mcp·tools (재사용)
├─ planning.py           # (신규) write_todos — 계획 상태·도구. 순수, 부수효과 없음(recitation)
├─ subagent.py           # (신규) subagent 정의·spawn — 컨텍스트 격리 위임
└─ files.py              # (신규) virtual FS 도구(ls/read/write/edit) + FileStore 포트(Protocol)
engine/graph/
├─ chat_graph.py         # 기존 — 유지(대화 저지연 루프). 건드리지 않음
└─ agent_graph.py        # (신규) 딥 루프: plan → (tools·subagent) → gate → … → artifact
domains/agent/           # (신규) 수직 슬라이스 — HTTP 경계·영속·트리거·포트 주입
├─ api service repository schema model
```

4기둥 매핑:
- **Planning(`write_todos`)** — 에이전트가 분석 계획을 쓰고 갱신. 진행 계획을 SSE(ADR-0011)로 흘려 UI "진행 패널"에 노출. 다면 분석의 단계 누락·드리프트 방지.
- **컨텍스트 오프로드(virtual FS)** — 추출 본문을 메시지에 통째로 쌓지 않고 **"파일"로 두고 섹션을 온디맨드로 읽는다**. 큰 문서의 truncation·lost-in-the-middle 완화(이 유스케이스 최대 레버). FS 백엔드는 **포트 주입**(아래 §4).
- **Subagent(컨텍스트 격리)** — 문서·측면별 전담 에이전트가 깊게 분석하고 **요약만** 메인에 반환. 다문서 비교·다측면 보고서에서 진가.
- **상세 시스템 프롬프트** — 위 도구 사용법을 가르치는 엔진 소유 프롬프트(`engine/prompts`).

### 3. HITL·테넌시·관측·스트리밍은 **기존 계약 재사용** — 자율 작업은 마일스톤 승인

- **HITL(ADR-0008)** — `engine/agent/policy.py`의 3-티어(AUTO/CONFIRM/BLOCK·escalate_when·role override)와 `interrupt()` 게이트를 그대로 재사용. 자율 장기 작업은 도구별 매 호출 대신 **마일스톤 단위 승인**(계획 승인 → 실행 → 결과 승인)을 기본으로 하되, 외부 부수효과 도구는 여전히 티어 판정을 거친다. 승인 payload 스키마는 chat_graph와 **동일**(`approval_required`/`clarification_required`)하게 유지해 프론트 승인 UI를 재사용한다.
- **테넌시(ADR-0037)** — `domains/agent` 테이블은 `tenant_id NOT NULL` + `before_flush` 자동 스탬프. **virtual FS·subagent 상태가 state 밖(Store/MinIO) 백엔드를 쓰면 키에 `tenant_id` 프리픽스 필수**(교차 테넌트 누수 차단).
- **관측(ADR-0007)** — RunnableConfig에 Langfuse 콜백 주입. subagent는 중첩 trace로 자연히 잡힘.
- **스트리밍(ADR-0011)** — 딥 그래프도 컴파일 LangGraph라 `stream_mode="messages"` 유효. planning·subagent 시작/완료를 커스텀 이벤트로 SSE에 추가.
- **체크포인터(ADR-0028)** — 장기 작업의 중단·재개는 Postgres 체크포인터 위에서. thread는 작업(task) 단위 격리.

### 4. 문서 분석 파이프라인 — 기존 엔진 조립 + FileStore 포트 주입

```
업로드 → engine/extraction(markitdown, ADR-0016) → core/storage(MinIO, ADR-0017) 저장
       → [큰 문서면 chunk/embed to engine/rag(ADR-0012)]
           │
           ▼
  agent_graph (engine, LangGraph)
   ├─ planning  : 분석 계획(todos)
   ├─ files     : 추출 본문을 파일로 읽기(FileStore 포트 → 도메인이 MinIO/artifact 구현 주입)
   ├─ tools     : 스킬·커넥터·RAG를 도구로 (domains/chat `_build_registry` 재사용 + load_skill)
   ├─ subagent  : 문서·측면별 전담 분석 → 요약 반환
   └─ 산출      : artifact(ADR-0013) 버전관리 + 공개 링크
```

`engine`은 저장소를 직접 import하지 않는다(ADR-0005). ADR-0019의 RAG 포트 주입 전례대로, `engine/agent/files.py`가 `FileStore` Protocol만 정의하고 `domains/agent.service`가 `core/storage`(MinIO) 또는 artifact 도메인 기반 구현을 주입한다.

### 5. 능력 동적 조립 — "필요한 스킬을 가져와 쓴다"

`domains/chat`의 per-request 레지스트리 조립(`_build_registry` — 커넥터·플러그인)을 **재사용**한다. 여기에 **스킬 선택**을 더한다: ① 검색 기반 선택(유스케이스에 맞는 프리셋 자동 매칭) 또는 ② 에이전트의 `load_skill` 도구(에이전트가 필요 시 프리셋을 끌어와 system prompt에 합성). 스킬·커넥터·RAG·plugin은 모두 도구/지침으로 노출되며 capability(ADR-0037)로 게이트한다.

### 6. 단계적 적용 — 매 단계 **eval 게이트** (품질이 유일 기준)

품질 이득은 작업 형태(문서 크기 × 분석 복잡도)에 조건부다. 한 번에 풀세트를 넣지 않고 기여가 큰 순서로 적용하며, **각 단계는 Langfuse eval에서 베이스라인을 유의미하게 이길 때만 채택**한다.

- **Phase P — 운영 전제조건 (선행, §8)**: 자율 엔진을 처음 켜기 전에 **먼저** 갖춘다 — ① 실행 프로세스 분리(§8 A), ② Postgres 체크포인터(§8 F, ADR-0028), ③ 동시성·fan-out·예산 상한(§8 B·C). 이게 없으면 뒤 Phase를 시작하지 않는다(서버 부하 안전의 기반).
- **Phase 0 — 토대 + 베이스라인**: 추출 품질 점검 + 컨텍스트 전략(작은 문서 통짜 / 큰 문서 map-reduce·온디맨드 / 결합 RAG) + 스킬 선택. 현행 chat 경로로 유스케이스 베이스라인 품질을 측정. (여기서 이미 상당 부분 개선)
- **Phase 1 — planning + 컨텍스트 오프로드**: 큰 문서·다면 분석에 계획·virtual FS 추가. 베이스라인 대비 eval 비교.
- **Phase 2 — subagent**: 다문서/다측면에서 격리 분석. 품질·비용 trade를 eval로 확인.

사분면 가이드(채택 판단 근거):

| | 단일 측면 분석 | 다면·다문서 분석 |
|---|---|---|
| 작은 문서 | 통짜 컨텍스트 + 스킬 + 강한 모델 1콜 (딥 에이전트 불필요) | planning |
| 큰/여러 문서 | 컨텍스트 오프로드(virtual FS) | subagent + planning + FS |

### 7. 영속 (`llmonl` 스키마, `deploy/postgres/init.sql`)

`domains/agent` 최소 테이블(테넌트 소유 — `tenant_id NOT NULL`):

| 테이블 | 용도 |
|--------|------|
| `agent_task` | 분석 작업 1건(입력 문서 참조·목표·상태·산출 artifact 참조) |
| `agent_task_step` | 작업 내 단계/서브에이전트 실행 기록(관측·재개 보조) |

LangGraph 상태/체크포인트는 ADR-0028 테이블을 재사용한다. `import-linter` 계약에 `engine.agent`·`engine.graph` 경계를 유지한다.

### 8. 서버 부하·운영 — 동시성·격리·예산 (전제조건 선행)

**부하의 성격.** 서버는 모델 추론을 직접 하지 않는다(LiteLLM이 Azure/Bedrock에 위임 — ADR-0010). 자율 작업이 도는 동안 서버는 **대부분 provider 응답을 기다리는 I/O 바운드 오케스트레이터**다. 따라서 부하는 CPU/GPU가 아니라 **동시성·메모리·DB 쓰기·스레드/커넥션 풀 관리**에 쏠린다 — 통제 가능한 성격이되, 아래 구조적 위험이 통제되어야 한다.

**현행 위험**: ① in-process 워커(ADR-0032)는 장기 작업이 대화 턴과 이벤트 루프/스레드풀을 경쟁, ② subagent fan-out은 작업 1건을 챗 턴의 수~수십 배로 증폭, ③ InMemory 체크포인터는 상태를 전부 RAM에 보유·재시작 유실, ④ superstep마다 state 영속 → virtual FS 본문이 state에 있으면 쓰기 증폭·DB bloat, ⑤ 장기 보유 동기 세션(ADR-0019 한계)은 커넥션 풀 고갈, ⑥ blocking 도구·markitdown(CPU 바운드)은 스레드풀 포화·GIL 경합, ⑦ 분 단위 작업의 SSE 장기 점유·provider rate limit(TPM/RPM).

**결정 — 아래 A·F·B·C는 자율 엔진 기동의 _전제조건_(Phase P, §6). 나머지는 결합 원칙:**

- **A. 실행 프로세스 분리 (전제조건)** — 자율 장기 작업은 **전용 워커 프로세스/풀**(out-of-process)에서 실행한다. ADR-0032 in-process 워커는 경량 잡에 한정하고, 딥 에이전트는 별도 서비스로 분리해 인터랙티브 챗 지연을 격리한다(deploy compose 스케일 단위).
- **F. Postgres 체크포인터 (전제조건, ADR-0028)** — 장기 작업에 InMemory는 부적합(RAM·내구성). **AsyncPostgresSaver가 자율 엔진의 전제조건**이다. ADR-0029(스윕·advisory lock)로 장기 작업 체크포인트를 정리한다.
- **B. 입장 제어 (전제조건)** — 전역 + **테넌트별 동시 작업 상한**(세마포어) + 큐잉. 멀티테넌트(ADR-0037)이므로 한 테넌트가 다른 테넌트를 굶기지 않도록 **테넌트 공정 큐**. capability/quota로 게이트.
- **C. fan-out·예산 상한 (전제조건)** — subagent 최대 깊이·동시 수, 작업당 총 step·tool-call 상한, wall-clock 타임아웃, 토큰 예산. 초과 시 중단. fan-out 증폭(위험 ②)을 묶는다.
- **D. virtual FS를 체크포인트 state 밖으로** — 본문은 MinIO/artifact, state에는 참조만(§4). 위험 ④·RAM 동시 완화.
- **E. 짧은 세션 + async DB** — 작업 내내 세션 보유 금지, step마다 짧은 트랜잭션. 자율 엔진에는 ADR-0027(async DB)을 선행 적용. 체크포인터는 자체 풀.
- **G. blocking/CPU 격리** — markitdown 추출은 업로드 시점에 선수행(에이전트 루프 밖). 동기 도구 스레드풀 크기 명시, provider 호출 동시성 리미터 + 백오프.
- **H. SSE와 실행 분리** — 작업은 백그라운드 워커에서 실행하고 진행은 이벤트/폴링으로 스트리밍(SSE 연결을 워커에 핀하지 않음). 재접속은 체크포인터 재개, 취소는 cancellable `ainvoke` 전파 재사용.
- **I. 부하 관측** — 동시 작업 수·큐 깊이·step/토큰·스레드풀/DB풀 사용률 메트릭(ADR-0031 + Langfuse) + 알람 임계치.

## Alternatives (대안)

- **deepagents 라이브러리 즉시 vendor(런타임 의존성)** — 4기둥을 빠르게 얻으나 ① 3-티어 HITL을 정적 interrupt로 퇴화, ② API churn을 핵심 실행 경로에 인입, ③ 테넌시·관측·per-request 모델에 어댑터 부담. → 참조 설계로만 채택. 단, Phase 1 스파이크에서 네이티브 구현 비용이 과대하면 **엔진 seam 뒤 격리 도입**을 재평가(옵션 유지).
- **Bedrock Agents / Azure 관리형 에이전트에 오케스트레이션 위임** — 락인 + Bedrock Classic 동결 경로 + HITL·테넌시 통제 상실 + provider-agnostic(ADR-0010) 위반. → 기각. (인프라 호스팅으로서 AgentCore/Foundry는 LangGraph를 지원하므로 *훗날 인프라 옵션*으로만 열어둠.)
- **수동 워크플로(ADR-0019) 부활** — 제거 사유(사용자가 DAG를 못 만듦)가 그대로 재현. → 기각. LLM 주도로 대체.
- **chat_graph 확장만** — 단일 루프에 계획/위임/오프로드를 욱여넣으면 저지연 대화 경로를 오염시키고 복잡도↑. → 별도 `agent_graph`로 분리(chat은 유지).
- **에이전트 스캐폴딩 없이 단발 강모델 콜** — 작은·단일 측면 문서에는 실제로 최적(사분면 참조). 큰·다면 작업에서 truncation·드리프트로 품질 저하. → 작업 형태별 선택(§6).

## Consequences (결과)

- **긍정**: 큰 문서·다면 분석에서 품질 향상 기대(컨텍스트 오프로드·계획·격리). 수동 워크플로 실패를 LLM 주도로 치환. HITL·테넌시·관측·provider-agnostic·스트리밍을 모두 재사용(재작업 최소). chat 저지연 경로 불변. LangGraph 기반이라 훗날 AgentCore/Foundry 인프라 이식 여지.
- **부정/비용**: 두 실행 경로(chat_graph·agent_graph) 유지. 도구 어댑터·승인 payload·스트리밍 포맷을 공유해 중복 최소화 필요. subagent 남용 시 토큰·지연·오류 복리 위험 → 깊이·호출 상한을 capability로 게이트. FileStore 포트 간접성 추가.
- **보안/테넌시**: virtual FS·subagent 상태의 tenant 스탬프 누락이 최대 리스크(엔진 밖이라 `before_flush` 수준 강제가 없음 — 수동 규율 + 테스트로 방어). 외부 부수효과 도구는 3-티어 유지.
- **품질 검증**: 본 ADR은 **eval 통과를 채택 조건으로 명시**한다. 단계별로 베이스라인을 못 이기면 해당 기둥은 채택하지 않는다(품질이 유일 기준).
- **운영 전제조건(선행)**: 본 결정은 §8 A·F·B·C(실행 프로세스 분리·Postgres 체크포인터·입장 제어·fan-out/예산 상한)를 **자율 엔진 기동 전 Phase P로 먼저 완료**할 것을 요구한다. 이것이 없으면 Phase 0 이후를 시작하지 않는다.
- **후속**: (a) Phase P 전제조건 구현(워커 분리·ADR-0028 체크포인터·동시성/예산 가드레일), (b) 구체 eval 데이터셋·지표 설계, (c) Phase 1 PoC(planning + FS + 스킬/RAG 도구), (d) subagent 깊이·비용 가드레일 튜닝, (e) AgentCore/Foundry 인프라 호스팅 평가(옵션).
