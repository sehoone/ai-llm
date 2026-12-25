# ADR-0037: 챗 code interpreter — 사내 격리 샌드박스 + 로컬 도구 (provider-agnostic)

- 상태: Proposed
- 날짜: 2026-12-25
- 결정자: sehoone
- supersedes: [ADR-0036](0036-chat-code-interpreter.md)(Azure 호스티드 code interpreter — 본 ADR이 사내 자체 호스팅 샌드박스로 전환. 활성화 wiring은 승계)
- 관련: [ADR-0008](0008-chat-human-approval.md)(HITL 3-티어 — 본 ADR이 code interpreter를 **승인 게이트 안으로 복귀**) · [ADR-0010](0010-engine-llm-provider.md)(engine/llm — 본 ADR이 azure 전용 Responses 분기를 제거, ChatLiteLLM 함수호출 경로로 통일) · [ADR-0005](0005-ai-engine-layer.md)(engine 경계 — 샌드박스 좌표 값 주입) · [ADR-0033](0033-assistants.md)(어시스턴트 번들 — 활성화 범위) · [ADR-0013](0013-artifacts.md)(아티팩트 — 플롯·파일 산출물) · [ADR-0014](0014-attachments-multimodal.md)·[ADR-0017](0017-attachment-object-storage-minio.md)(첨부·MinIO — 입출력 브리지) · [ADR-0011](0011-chat-streaming-contract.md)(스트리밍 — `code_execution` 이벤트 승계) · [ADR-0028](0028-langgraph-postgres-checkpointer.md)(체크포인터 — 세션 키=thread_id) · [ADR-0018](0018-env-config-layout.md)(env — 샌드박스 좌표) · [ADR-0007](0007-llm-observability-langfuse.md)(관측)
- 참조: [gVisor](https://gvisor.dev/)(runsc — 시스콜 가로채기 격리) · [e2b](https://e2b.dev/)(self-host 가능 Firecracker 샌드박스 — 강화 경로) · [Jupyter kernel protocol](https://jupyter-client.readthedocs.io/)(세션 내 상태 유지 실행)

## Context (맥락)

ADR-0036은 챗의 "실제 Python 실행"을 **Azure Responses API의 호스티드 code interpreter**로 구현했다(구현 완료, 1·2단계). 동작하지만 두 가지 구조적 제약이 드러났다:

1. **데이터 주권/보안** — 프롬프트·첨부·생성 코드가 **Azure 샌드박스로 전송돼** 실행된다. 민감정보가 사외로 나간다.
2. **프로바이더 종속** — `build_chat_model`이 `provider == "azure"` 일 때만 `AzureChatOpenAI(use_responses_api=True)`로 분기한다. openai·anthropic·사내 vLLM 등 다른 provider에서는 code interpreter가 **아예 동작하지 않는다**.

부수적으로 ADR-0036은 호스티드 실행이 `agent` 노드 내부에서 끝나므로 code interpreter를 **HITL(ADR-0008) 범위 밖**으로 규정했다 — 임의 코드 실행이 3-티어 승인·감사를 받지 못한다.

사용자 결정(2026-12-25): **1순위 동기는 프로바이더 독립 + 데이터 주권**, **실행 위치는 사내 자체 호스팅**. 이는 ADR-0036이 §Alternatives에서 기각했던 "로컬 engine 도구 + 자체 샌드박스" 를 채택하는 전환이다.

제약·전제:
- **레이어 경계**(ADR-0005): `engine`은 `domains`·DB·FastAPI를 모른다. 샌드박스 좌표(URL·타임아웃·한도)는 **값(`SandboxConfig`)으로 주입**받는다. runner는 import하지 않고 **HTTP로만** 대화한다.
- **격리는 사내 인프라에서**: 코드 실행은 **api 프로세스와 분리된 별도 컨테이너**에서 한다(자체 샌드박스 운영 수용 — ADR-0036이 회피했던 운영 부담이 돌아온다).
- **활성화 범위**: ADR-0036·ADR-0033의 per-assistant `builtin_tool` 토글을 **그대로 승계**한다(DB 스키마 변경 없음). 전역·일반 챗에는 켜지 않는다.
- **Windows 개발 환경**: 이 모노레포는 Windows 기준이나 gVisor/Firecracker는 **Linux + KVM 전용**이다 → dev는 plain `runc` 폴백, stg/prd(Linux)만 `runsc`.

## Decision (결정)

### 1. code interpreter를 "로컬 함수 도구"로 되돌린다 — provider 독립 + HITL 복귀

azure 전용 Responses 분기를 제거하고, code interpreter를 `engine/agent` 레지스트리의 일반 `ToolSpec`으로 등록한다. 모델은 `code_interpreter(code=...)` tool_call을 뱉고, **어떤 provider든 ChatLiteLLM 함수호출**로 동작한다(ADR-0010 경로 복귀 — azure 분기 삭제). tool_call이 기존 `approval_gate`/`tools` 노드를 통과하므로 **ADR-0008 HITL이 자동 적용**된다.

```
engine/sandbox/            # (신규)
  client.py   # SandboxConfig(값 주입) + SandboxClient.exec() → runner HTTP
  tool.py     # build_code_interpreter_tool(client, *, thread_id) -> ToolSpec
engine/llm/
  model.py    # build_chat_model 상단의 azure Responses 가드 제거 (ChatLiteLLM 단일 경로)
  config.py   # LlmConfig.builtin_tools 제거 (ADR-0036 추가분 롤백)
  responses.py# 삭제 (azure Responses 어댑터 — ADR-0036 산물)
```

`code_interpreter` `ToolSpec`:

| 필드 | 값 | 근거 |
|------|-----|------|
| `risk` | `CONFIRM` | 임의 코드 = 부수효과 → 기본 승인. 신뢰 어시스턴트는 `PolicyContext.auto_approve_tools`로 AUTO 면제 |
| `allow_edit` | `False` | 실행 전 코드 수정 비허용(정책 선택 — 승인/거부만) |
| `parameters` | `{code: string}` | bind_tools용 OpenAI function 스키마 |
| `handler` | thread_id 클로저 | 아래 §2 |

### 2. 세션 식별 — per-request 레지스트리 조립 시 thread_id 클로저 캡처

`tools` 노드는 `spec.handler(**args)`를 `{code: ...}`로만 호출한다(세션 정보 없음). **레지스트리를 per-request로 조립할 때** 대화 `thread_id`(LangGraph 체크포인터 키 — ADR-0028)를 핸들러 클로저로 캡처한다. `domains/chat`의 레지스트리 조립 지점이 `thread_id`를 알고 있으므로 깔끔하다.

```python
# domains/chat/service.py — 레지스트리 per-request 조립 (register_or_skip 기존)
if assistant and "code_interpreter" in self._assistant_builtin_tools(assistant):
    client = SandboxClient(SandboxConfig(base_url=settings.SANDBOX_URL))  # 값 주입(ADR-0005)
    reg.register_or_skip(build_code_interpreter_tool(client, thread_id=thread_id))
```

`_assistant_builtin_tools()`(어시스턴트 토글 수집)·`assistant_item.builtin_tool`은 **무변경 재사용** — ADR-0036에서 바뀌는 건 **소비처 한 곳**(azure config 주입 → 레지스트리 등록)뿐. `tools` 노드(`chat_graph.py`)·`ApprovalPolicy`·`approval_gate`는 **전부 불변**.

### 3. sandbox-runner — 별도 배포 단위, 세션별 격리 컨테이너

`apps/sandbox-runner`(신규)는 api와 분리된 컨테이너로, 내부 전용 HTTP를 노출한다:

- `POST /v1/sessions/{sid}/exec` `{code}` → `{status, stdout, stderr, displays[]}` (세션 없으면 lazy 생성)
- `DELETE /v1/sessions/{sid}` → teardown

**세션 = 대화(thread_id) 단위.** 세션당 **격리 컨테이너 1개 안에 Jupyter/IPython 커널 1개**를 띄워, ① 호출 간 변수 상태 유지(진짜 code interpreter UX) ② 플롯을 `display_data`(PNG)로 네이티브 수집. 세션 간 완전 병렬·격리, 세션 내 직렬(커널은 한 셀씩 → per-session 락).

### 4. 격리·보안 (데이터 주권의 실체)

심층 방어 — `_spawn()`이 거는 제약:

- **런타임 격리**: `runsc`(gVisor, prd) — 시스콜 가로채기·커널 격리. 강화 경로는 self-host e2b(Firecracker microVM). dev는 `runc` 폴백(Windows).
- **네트워크 egress 차단**(`network_disabled=True`) — **데이터 주권의 핵심 보장**. pip 설치 필요 시에만 allowlist 프록시.
- **Ephemeral**: 세션당 컨테이너 1개, idle 축출/종료 시 파기.
- **cgroups 한도**: `mem_limit`·`nano_cpus`·`pids_limit`·wall-clock 타임아웃·출력 크기 상한.
- **non-root + read-only rootfs + writable tmpfs(`/workspace`) + cap_drop ALL + seccomp**.
- **pre-baked 이미지**: numpy·pandas·matplotlib·scipy 핀 고정 → 런타임 네트워크 불필요.
- **per-tenant 쿼터**: 동시 세션·총 CPU-초 상한(비용 통제 + 다수 유저 보호).

### 5. 동적 스케일 & 부하 동작 — 풀 매니저

컨테이너 수는 메트릭 오토스케일러가 아니라 **수요 이벤트(`acquire`)에 반응하는 on-demand** 방식으로 증감한다.

- **증가**: `acquire(sid)` = `재사용(기존 세션) → warm pool에서 꺼냄 → 신규 spawn → 대기`. warm을 소비하면 백그라운드로 목표치까지 리필.
- **감소**: `evict_loop`가 `idle_ttl_s` 초과 **유휴 세션만** 파기(실행 중 세션은 절대 축출 안 함).
- **상한 K**: `active + warm ≤ K`(노드 메모리 기준). 무한 증식 방지.
- 컨테이너 수는 `min(동시 활성 세션 + warm_target, K)`로 수렴.

**포화(K 도달) 시 사용자 동작** — code interpreter는 일반 도구이므로 포화는 **500이 아니라 ToolMessage로 degrade**된다:

| 상황 | 내부 | 사용자 체감 |
|------|------|-------------|
| 금방 자리남(대부분) | 바운디드 FIFO 큐에서 수 초 대기 → 슬롯 획득 | "실행 대기 중…" 후 정상 결과 |
| `queue_timeout_s` 초과 | `SandboxBusy` → 핸들러가 `[busy]` 결과 반환 | 어시스턴트가 대화로 "혼잡, 잠시 후 재시도" 또는 코드 없이 best-effort |
| 테넌트 쿼터 초과 | 전역 K 소비 전 그 유저만 거절 | 그 유저만 degrade, **다른 유저 영향 0** |

원칙: 실행 중 세션 비축출 · FIFO(기아 방지) · 떠 있는 컨테이너는 풀스피드(포화는 신규 대기로만 흡수) · **일반 챗/다른 유저 무영향**(샌드박스 포화는 code_interpreter 호출에만 걸림). 노브: `K`·`warm_target`·`idle_ttl_s`·`queue_timeout_s`·`max_queue_depth`·per-tenant 쿼터.

확장: Phase 1은 단일 runner 노드 + 상한 K(Docker API로 직접 `docker run`). 수요가 단일 노드 K를 실제로 넘기면 Phase 3에서 Kubernetes(세션=Pod + cluster-autoscaler 노드 증설 + 세션 affinity)로 전환.

### 6. 첨부·아티팩트·스트리밍 (기존 계약 재사용)

- 입력: 챗 첨부(ADR-0014)를 세션 워크디렉터리로 복사.
- 출력: 생성 파일·플롯(`displays`) → MinIO(ADR-0017) 업로드 → **아티팩트(ADR-0013)** 로 노출.
- 스트리밍: ADR-0036 2단계의 `event: code_execution`(`{id, code, status}`)·portal `CodeExecutionPanel` **그대로 승계**. 소스만 변경 — 코드는 tool_call args, 결과는 ToolMessage. status에 `queued|running|done|busy` 추가(§5 포화 가시화). ToolMessage는 체크포인터에 남으므로 **새로고침해도 유지**(ADR-0036 미결사항 해소).

### 7. 설정 (ADR-0018)

- **백엔드 선택 = `SANDBOX_BACKEND` 환경변수**(단일 제어점). 타입은 `SandboxBackend` StrEnum
  (`core/config.py`) — `azure_hosted`(API 사용, ADR-0036·기본) · `local`(내부 sandbox, ADR-0037) ·
  `disabled`(미노출). enum이라 **무효값은 기동 시 거부**(pydantic validation → 조용한 비활성 degrade 제거).
- **결정 단일 소스**: 소비처는 문자열 비교 대신 `settings.code_interpreter_via_api`/`code_interpreter_via_sandbox`
  프로퍼티만 본다(`_resolve_llm_config`=azure 주입, `_build_registry`=로컬 ToolSpec 등록). 도메인은 "어떤
  백엔드"를 모르고 의미만 소비 — 값 추가/정책 변경이 config 한 곳.
- **기동 가시화/검증**: lifespan(`main.py`)이 선택된 백엔드를 로깅하고, `local`인데 `SANDBOX_URL`이 비면 경고.
- 신규 설정 `SANDBOX_URL`·`SANDBOX_HOSTED_FALLBACK`(+ 풀 노브)을 `api.env.example`에 추가(bare-metal localhost 기준) + docker는 compose가 runner 네트워크 좌표 override.
- 의존성: `langchain-openai` **유지**(호스티드 Responses 경로 — azure `AzureChatOpenAI` + openai `ChatOpenAI`, §8). runner는 별도 `apps/sandbox-runner` 의존성 트리(jupyter_client 등).

### 8. provider 제약 제거 — 호스티드 확장 + 자동 폴백 (ADR-0036 ④ 보완)

ADR-0036의 호스티드 경로는 `provider == "azure"` 전용이라, 비-azure 어시스턴트에서 code interpreter 토글을
켜도 **조용히 무시**됐다(footgun). 이를 두 축으로 제거한다:

- **(A) 호스티드 provider 확장**: `azure` → `{azure, openai}`. 둘 다 Responses API 호스티드 `code_interpreter`를
  제공한다. `build_chat_model` 가드가 `provider in _HOSTED_PROVIDERS`로, `build_responses_model`이 provider별
  `AzureChatOpenAI`/`ChatOpenAI`를 조립한다(상시 적용, 부작용 없음).
- **(B) 자동 폴백**(`SANDBOX_HOSTED_FALLBACK`, opt-in): `azure_hosted`인데 provider가 호스티드 미지원이면
  **내부 sandbox로 폴백** → 모든 provider에서 code interpreter 동작(제약 완전 제거). 기본 `false` — 켜면
  azure_hosted 배포도 runner가 필요해지므로(`deploy.py`가 `--profile sandbox` 자동) opt-in.

**단일 결정 소스**: `Settings.resolve_code_interpreter_mode(provider) -> CodeInterpreterMode{API,SANDBOX,NONE}`.
소비처는 문자열/백엔드 비교 대신 이 모드만 본다 — `_resolve_llm_config`(API면 builtin_tools 주입),
`_build_registry`(SANDBOX면 로컬 ToolSpec 등록, provider 주입받음). `disabled`·미지원+폴백off는 `NONE`(명시).

**트레이드오프**: 폴백을 켜면 같은 어시스턴트 토글이 provider에 따라 **사내(sandbox)/사외(openai hosted)로 갈린다**
— 실행 위치를 관측·저작 가이드에 노출해야 한다(데이터 주권). openai 호스티드 실동작은 azure처럼 spike 검증 전제.

## Alternatives considered (대안)

| 대안 | 장점 | 기각 사유 |
|------|------|-----------|
| **사내 격리 샌드박스 + 로컬 도구** (채택) | 데이터 사내 체류, provider 독립, HITL 복귀, 세션별 격리 | 샌드박스 인프라 자체 운영(ADR-0036이 회피한 부담). Windows dev 격리 제약 |
| Azure 호스티드 유지 (ADR-0036) | 샌드박스 운영 0, 추가 인프라 0 | **데이터가 Azure로 유출 + azure 전용** — 두 1순위 동기 모두 위배 |
| LiteLLM 프록시 + e2b 인터셉트 | ChatLiteLLM 어댑터 유지 | LiteLLM 게이트웨이 추가 운영 + 도구가 레지스트리 밖(HITL 재적용 불가) |
| 유저 다수를 한 컨테이너에 합침(격리 완화) | 컨테이너 수↓ | 유저 간 상태·데이터 혼입 — 데이터 주권 위배 |
| 세션=유저 단위(대화 무관) | 세션 수↓ | 대화 간 변수 혼입 + 상태 모델 불명확 |
| 메트릭 기반 오토스케일(CPU%) | 익숙한 패턴 | 샌드박스는 버스티·상태유지 → 수요 이벤트 기반 풀이 정합 |

## Consequences (결과)

**긍정**
- **데이터 주권**: 프롬프트·첨부·코드가 사내에만 체류(egress 차단). 민감정보 사외 유출 제거.
- **프로바이더 독립**: azure 분기 삭제 → openai·anthropic·사내 vLLM 등 **모든 provider**에서 code interpreter 동작.
- **HITL 복귀**(ADR-0008): 임의 코드 실행이 3-티어 승인·감사 안으로. per-assistant auto_approve로 "전부/전무"보다 세밀한 통제.
- 기존 도구 파이프라인(bind_tools → agent → 승인 게이트 → tools 노드) **그대로 재사용** — `tools` 노드·정책·게이트 무변경.
- `assistant_item`·활성화 토글·`code_execution` SSE·`CodeExecutionPanel` **승계** — DB 스키마·UI 변경 최소.
- ToolMessage 영속으로 실행 코드 새로고침 유지(ADR-0036 미결 해소).

**부정 / 리스크**
- **(최상위) 운영 부담**: 샌드박스 인프라(runner·컨테이너 풀·격리 런타임)를 **직접 운영**. ADR-0036이 Azure에 위임했던 비용이 돌아온다 — 이 전환의 최대 트레이드.
- **Windows dev 격리 공백**: gVisor/Firecracker가 Windows Docker Desktop에서 안 뜰 수 있어 dev는 `runc`(격리 약함). prd와 런타임이 갈린다 → 환경별 검증 필요.
- **격리 ↔ 속도**: gVisor 시스콜 오버헤드(IO 무거운 코드에서 체감, 수치 연산은 near-native). 의도된 비용.
- **콜드 스타트**: 신규 세션 첫 실행 지연 → warm pool·세션 재사용으로 완화하되 0은 아님.
- **network egress 차단**: 동적 pip 설치 불가 → 라이브러리 pre-bake 필요. 누락 라이브러리는 UX 마찰.
- **상태 소실**: idle 축출된 세션 재호출 시 변수 소실(수용 또는 MinIO 워크디렉터리 스냅샷 복원 — 후속).

## Validation plan (검증 계획 — Proposed)

- **0단계 spike**: 단일 격리 컨테이너 + 커널로 exec round-trip·상태 유지·플롯 수집·타임아웃·egress 차단 실동작 검증(Linux). gVisor(`runsc`) 기동·오버헤드 측정.
- **부하 검증**: K·warm_target·idle_ttl 기본값으로 동시 N세션 → 콜드스타트·경합·포화 degrade(큐→`[busy]`) 측정, 노드 사이징 표 산출.
- **HTTP E2E**: 어시스턴트 챗에서 provider 2종(azure·openai) 모두 code_interpreter tool_call → HITL 승인 → 사내 실행 → `code_execution` SSE 방출 확인.

## 후속 작업 / 미결
- **Phase 2 출력측(구현됨)**: 샌드박스 `displays`(이미지/플롯) → MinIO(ADR-0017) → 아티팩트(ADR-0013) 영속
  + `GET /artifacts/{id}/versions/{v}/raw` 바이너리 서빙 + 로컬 경로 `code_execution`(status=completed) SSE.
  도구→도메인은 `display_sink`(값) 주입(engine 청정). 규약: artifact_type=`image/*`면 content=MinIO 키.
  **포털 렌더(구현됨)**: `ArtifactRenderer` image/* 분기가 raw를 Bearer blob→object URL로 `<img>` 렌더,
  `artifact_end`가 `artifact_id`를 실어 즉시 표시(코드는 `CodeExecutionPanel`, 플롯은 아티팩트 캔버스 자동 오픈).
  이미지 다운로드(raw blob)·공개 링크 렌더(미인증 `GET /public/artifacts/{token}/raw` + `<img src>` 직접)도 구현됨.
  **비이미지 display(구현됨)**: `text/html`(pandas 표·plotly 등)은 content=HTML 텍스트로 아티팩트 저장 +
  `artifact_delta`로 실어 포털 SANDBOXED iframe 즉시 렌더(MinIO 불필요). image/*·text/html 외 mime는 후속.
- **Phase 3 per-tenant 쿼터(구현됨)**: runner 풀이 `tenant`(=user id)별 동시 세션 수를
  `RUNNER_MAX_SESSIONS_PER_TENANT`로 제한(0=무제한). 신규 세션에만 적용(재사용 무관), 초과 시 503→`[busy]`
  degrade. api가 `exec` 요청에 `tenant`를 실어 보냄(`client.exec`·`build_code_interpreter_tool(tenant_id=)`).
- Phase 2 잔여: `code_execution` status `queued|running`(runner→api 실시간 스트리밍 필요 — 현재 `completed`만).

### Phase 3 설계 (미구현 — 인프라/크로스서비스, 별도 작업)
- **입력 첨부→워크디렉터리**: 분석 대상 파일을 세션 컨테이너 `/workspace`에 주입. 설계: runner에
  `POST /v1/sessions/{sid}/files`(filename·base64) 추가 → `docker put_archive`로 컨테이너에 기록;
  api가 턴 첨부를 MinIO에서 읽어(세션 lazy 생성 후) 선업로드 + system prompt에 가용 파일 목록 주입.
  타임아웃: 첫 exec 전에 파일이 있어야 하므로 code_interpreter+첨부 동시 존재 시 세션 선생성.
- **격리 강화**: gVisor(runsc) → Firecracker microVM(self-host e2b). `_spawn`의 runtime·이미지만 교체,
  풀/계약 불변(Executor 추상화 덕).
- **멀티노드 스케일**: k8s로 세션=Pod, cluster-autoscaler가 Pod 미배치 시 노드 증설. **세션 affinity**
  필수(세션 컨테이너는 한 노드 고정 — 상태 유지) → consistent-hash 라우터 또는 중앙 스케줄러. 단일 노드 K가
  실제 한계일 때 도입.
- **워크디렉터리 스냅샷/복원**: idle 축출 세션의 `/workspace`를 MinIO로 스냅샷, 재호출 시 복원(상태 소실 완화).
- **egress allowlist 프록시**: 동적 pip 설치가 필요하면 internal 네트워크에 allowlist 프록시만 노출.
- **사용량·과금 대시보드**: code interpreter 실행 수·CPU-초·컨테이너 시간을 집계(dashboard 도메인 연계),
  Langfuse 트레이스 메타에 실행 기록(ADR-0007).
- 호스티드 도구 일반화 롤백 영향: web search·file search 등은 별도 설계(ADR-0036의 일반화 메모는 azure 종속이라 재검토).
