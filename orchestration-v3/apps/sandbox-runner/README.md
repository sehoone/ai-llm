# sandbox-runner (ADR-0037)

챗 code interpreter의 **사내 격리 코드 실행** 서비스. api(`engine/sandbox` 클라이언트)가 내부
HTTP로 호출하면, 세션(=대화 thread)별 **격리 컨테이너 + Jupyter 커널**에서 Python을 실행하고
결과를 돌려준다. 데이터가 사외로 나가지 않고(egress 차단), 어떤 LLM provider든 동작한다.

> 상태: **Phase 1.** 풀 매니저(동적 증감·축출·backpressure)·HTTP 계약·`ContainerExecutor`
> (gVisor 컨테이너 + IPython 커널) 구현됨 — **Linux + docker(+gVisor)에서 검증 필요**(이 저장소는
> Windows라 CI/로컬 자동검증 불가). dev 스모크는 `SubprocessExecutor`(격리 없음, opt-in).

## 구조

```
src/
  main.py            # FastAPI — /healthz · POST /v1/sessions/{sid}/exec · DELETE /v1/sessions/{sid}
  pool.py            # ContainerPool — 세션↔런타임 매핑, acquire/warm/evict/cap/queue (ADR-0037 §5)
  executor.py        # Executor 추상화 + ContainerExecutor(gVisor+커널) + SubprocessExecutor(dev)
  schema.py          # ExecRequest/ExecResponse (engine/sandbox 클라이언트와 1:1)
  config.py          # RunnerSettings (RUNNER_* env, ADR-0018)
runtime/
  Dockerfile         # sandbox-runtime 이미지(ipykernel + numpy/pandas/matplotlib/scipy pre-baked)
  launch_kernel.py   # 컨테이너 엔트리포인트 — connection.json 작성 후 ipykernel 기동
```

## 격리 실행 모델 (ContainerExecutor)

세션마다 `sandbox-runtime` 컨테이너 1개를 **gVisor(runsc)** 에서 띄우고, 그 안에서 **IPython
커널 1개**를 돌린다. runner는 **internal 전용 docker 네트워크**(`sandbox-net`, `internal=true`)의
컨테이너 IP로 커널 ZMQ(TCP) 채널에 `jupyter_client`로 연결한다.

- **인터넷 egress 차단**: internal 네트워크는 NAT/게이트웨이가 없어 외부로 못 나간다(데이터 주권).
  runner↔커널 통신만 허용. (더 강한 `--network none` + ipc 소켓 변형은 후속 하드닝.)
- **상태 유지**: 커널이 살아 있는 동안 변수·import·파일(`/workspace`)이 호출 간 유지된다.
- **rich output**: matplotlib 플롯 등은 `display_data`(image/png base64)로 수집 → `displays[]`.
- **하드닝**: read-only rootfs · `cap_drop ALL` · `no-new-privileges` · non-root(uid 1000) ·
  tmpfs `/workspace`·`/tmp` · mem/cpu/pids cgroups 한도.
- **타임아웃**: 셀 실행이 `RUNNER_EXEC_TIMEOUT_S` 초과 시 커널에 SIGINT(KeyboardInterrupt) → timeout.
- runner는 네트워크에 붙기 위해 docker 소켓 접근 + `sandbox-net` 참여가 필요하다(compose).

## HTTP 계약

| 메서드 | 경로 | 바디 | 응답 |
|--------|------|------|------|
| POST | `/v1/sessions/{sid}/exec` | `{code}` | `{status, stdout, stderr, displays[]}` · 포화 시 503 |
| DELETE | `/v1/sessions/{sid}` | — | `{destroyed}` |
| GET | `/healthz` | — | `{status}` |

`sid` = 대화 thread_id(`"{session.id}:{thread_rev}"`). 세션 없으면 exec이 lazy 생성.

## 로컬 dev 스모크 (격리 없음 — 주의)

```bash
cd apps/sandbox-runner
uv sync --group dev
uv run poe dev       # :8900, subprocess executor (RUNNER_ALLOW_UNSAFE_SUBPROCESS=true)
```

```bash
curl -s localhost:8900/v1/sessions/demo:0/exec \
  -H 'content-type: application/json' \
  -d '{"code":"print(2**10)"}'
# {"status":"ok","stdout":"1024\n","stderr":"","displays":[]}
```

api 쪽은 `SANDBOX_BACKEND=local`, `SANDBOX_URL=http://127.0.0.1:8900`로 두면 어시스턴트의
code_interpreter 토글이 이 runner를 호출한다(ADR-0037 §2 wiring).

## 프로덕션 기동 (Linux + docker + gVisor)

```bash
# 1) gVisor(runsc) 설치 — https://gvisor.dev/docs/user_guide/install/  (docker runtime으로 등록)
#    /etc/docker/daemon.json 의 "runtimes"에 runsc 추가 후 docker 재시작.
# 2) 실행 런타임 이미지 빌드 (라이브러리 pre-bake — 런타임엔 네트워크 없음)
docker build -t sandbox-runtime:latest apps/sandbox-runner/runtime
# 3) runner 기동 (container executor 기본). 네트워크 sandbox-net은 runner가 없으면 생성.
cd apps/sandbox-runner
uv sync
RUNNER_EXECUTOR=container RUNNER_CONTAINER_RUNTIME=runsc uv run uvicorn src.main:app --port 8900
```

- Windows dev는 gVisor 불가 → `RUNNER_CONTAINER_RUNTIME=runc`(격리 약함) 또는 subprocess executor.
- 커널 상태 유지는 `ContainerExecutor`에서만 동작한다(subprocess는 exec마다 새 프로세스).

### 후속 하드닝 / TODO
- `--network none` + ZMQ `ipc://`(공유 볼륨) 변형으로 네트워크 완전 제거(현재는 internal 네트워크).
- ~~`displays[]`(플롯) → MinIO → 아티팩트 브리지~~ **구현됨(Phase 2, api측)** — runner는 `displays[]`
  (`{mime,data}`)를 반환하고, api `domains/chat`가 MinIO/텍스트 저장·아티팩트 영속·`code_execution` SSE를 담당.
- ~~per-tenant 동시 세션 쿼터~~ **구현됨** — `RUNNER_MAX_SESSIONS_PER_TENANT`, exec `tenant` 집계. (CPU-초 쿼터는 후속.)
- idle 축출 세션의 `/workspace` 스냅샷/복원(상태 소실 완화).
- 입력 첨부 → 세션 `/workspace` 주입(`POST /v1/sessions/{sid}/files` + docker put_archive — ADR-0037 Phase 3 설계).

## 설정 (RUNNER_* env)

| env | 기본 | 설명 |
|-----|------|------|
| `RUNNER_EXECUTOR` | `container` | `container`(prd) / `subprocess`(dev) |
| `RUNNER_ALLOW_UNSAFE_SUBPROCESS` | `false` | subprocess executor opt-in 가드 |
| `RUNNER_MAX_CONTAINERS` | `10` | 상한 K (active+warm) |
| `RUNNER_MAX_SESSIONS_PER_TENANT` | `0` | 테넌트(user)당 동시 세션 상한(0=무제한) |
| `RUNNER_WARM_TARGET` | `2` | 유휴 예비 수 |
| `RUNNER_IDLE_TTL_S` | `600` | 유휴 세션 축출 임계 |
| `RUNNER_QUEUE_TIMEOUT_S` | `10` | 포화 대기 상한 → 초과 503 |
| `RUNNER_EXEC_TIMEOUT_S` | `30` | 단일 실행 상한 |
