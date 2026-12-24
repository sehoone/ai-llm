# Code Interpreter 단독 테스트 (Azure OpenAI Responses API)

`test_code_interpreter.py`는 Azure OpenAI의 **Code Interpreter** 도구가 실제로
파이썬 코드를 실행하는지(= 모델이 답을 지어내는 게 아니라 샌드박스에서 코드를 돌리는지)
검증하는 단독 스크립트다. Responses API의 v1 엔드포인트(`/openai/v1/`)를 사용한다.

이 디렉터리는 모노레포 본체(`apps/api`)와 **독립된 단독 테스트용**이다. 아래 절차는
Windows / PowerShell 기준.

## 1. 사전 요구

- Python 3.10 이상
- Azure OpenAI 리소스 + **Responses API / code_interpreter를 지원하는 모델이 배포(deployment)** 되어 있어야 함
- 다음 세 가지 값:
  - 엔드포인트 URL (`https://<리소스명>.openai.azure.com`)
  - API 키
  - **배포(deployment) 이름** — 모델 이름이 아니라 Azure에서 지정한 배포 이름

## 2. 환경변수 설정 (PowerShell)

현재 세션에만 적용되는 방식:

```powershell
$env:AZURE_OPENAI_ENDPOINT   = "https://<리소스명>.openai.azure.com"
$env:AZURE_OPENAI_API_KEY    = "<API 키>"
$env:AZURE_OPENAI_DEPLOYMENT = "<배포 이름>"   # 모델명 아님에 주의
```

> 값에 특수문자가 있으면 큰따옴표로 감싼다. 새 터미널을 열면 다시 설정해야 한다.

## 3. 실행

아래 둘 중 하나를 선택한다. 둘 다 이 디렉터리(`docs/samlple`)에서 실행.

### A. uv 사용 (권장)

`pyproject.toml`이 의존성(`openai`)을 선언하고 있어 별도 설치 없이 바로 실행된다.

```powershell
uv run python test_code_interpreter.py
```

> uv가 없다면: `pip install uv` 또는 [uv 설치 문서](https://docs.astral.sh/uv/) 참고.

### B. venv + pip 사용

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -U openai
python test_code_interpreter.py
```

## 4. 예상 출력

정상 실행 시 대략 다음 순서로 출력된다.

```
===== 실행 #1 (status=completed, container=...) =====
--- 실행한 코드 ---
import sys, platform, os, datetime, uuid
...
--- 실행 결과 ---
3.11.x ...
...
===== 모델 답변 =====
(모델이 정리한 자연어 답변)

===== 판정 =====
[성공] code interpreter가 코드를 실행했습니다.
```

- **종료 코드 0**: `[성공]` — code interpreter가 실제로 코드를 실행함
- **종료 코드 1**: `[실패]`(HTTP 오류) 또는 `[확인 필요]`(실행 기록 없음 → 전체 응답 JSON 덤프)

종료 코드 확인:

```powershell
echo $LASTEXITCODE
```

## 5. 트러블슈팅

| 증상 | 원인 / 해결 |
|------|-------------|
| `[실패] HTTP 401` | API 키 또는 엔드포인트가 잘못됨. `$env:AZURE_OPENAI_*` 값 재확인 |
| `[실패] HTTP 404` | **배포 이름**이 틀림(모델명을 넣지 않았는지 확인), 또는 엔드포인트 URL 오타 |
| `[실패] HTTP 400` / code_interpreter 미지원 | 해당 모델/리전이 Responses API·code_interpreter를 지원하지 않음. 지원 모델로 배포 |
| `KeyError: 'AZURE_OPENAI_...'` | 환경변수 미설정. 2번 단계 다시 수행 |
| `Activate.ps1 ... 실행할 수 없습니다` | PowerShell 실행정책 차단. `Set-ExecutionPolicy -Scope Process RemoteSigned` 후 재시도 |
| `[확인 필요]` + JSON 덤프 | 모델이 도구를 호출하지 않았거나 실행 로그가 비어 있음. 덤프의 `output`을 확인 |

## 6. 참고 문서

### Azure OpenAI
- [Use the Azure OpenAI Responses API (how-to)](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/responses) — Responses API 사용법 + **Code Interpreter 도구 섹션**(container 설정·요금·언어별 예제)
- [Azure OpenAI Responses REST API reference](https://learn.microsoft.com/en-us/rest/api/microsoft-foundry/azureopenai/responses) — 요청/응답 스키마 레퍼런스

### OpenAI (SDK·도구 레퍼런스)
- [Code Interpreter tool guide](https://platform.openai.com/docs/guides/tools-code-interpreter) — code_interpreter 도구 개념·사용 패턴
- [Responses API reference](https://platform.openai.com/docs/api-reference/responses) — `responses.create` 파라미터(`tools`·`tool_choice`·`include`) 레퍼런스
- [openai-python SDK](https://github.com/openai/openai-python) — 이 스크립트가 쓰는 Python SDK

> 참고: Code Interpreter는 토큰 요금과 별도로 **추가 과금**이 발생하며, container는 미사용 시 약 20분 후 만료된다.
