"""
Azure OpenAI Code Interpreter 동작 확인 (Responses API, v1 엔드포인트)

설치:
    pip install -U openai

환경 변수:
    AZURE_OPENAI_ENDPOINT    예) https://<리소스명>.openai.azure.com
    AZURE_OPENAI_API_KEY
    AZURE_OPENAI_DEPLOYMENT  모델 이름이 아니라 배포(deployment) 이름

실행:
    python test_code_interpreter.py
"""
import os
import sys

from openai import OpenAI, APIStatusError

QUESTION = (
    "파이썬을 실행해서 sys.version, platform.platform(), 현재 작업 디렉터리, "
    "현재 시각, uuid4() 값을 출력해줘."
)


def main() -> int:
    endpoint = os.environ["AZURE_OPENAI_ENDPOINT"].rstrip("/")
    client = OpenAI(
        base_url=f"{endpoint}/openai/v1/",
        api_key=os.environ["AZURE_OPENAI_API_KEY"],
    )

    try:
        response = client.responses.create(
            model=os.environ["AZURE_OPENAI_DEPLOYMENT"],
            input=QUESTION,
            tools=[{"type": "code_interpreter", "container": {"type": "auto"}}],
            # 반드시 도구를 호출하게 해서, 모델이 답을 지어내는 경우를 배제
            tool_choice="required",
            # 실행 결과(stdout)를 응답에 포함
            include=["code_interpreter_call.outputs"],
        )
    except APIStatusError as e:
        print(f"[실패] HTTP {e.status_code}: {e.message}")
        return 1

    calls = [item for item in response.output if item.type == "code_interpreter_call"]
    has_logs = False

    for i, call in enumerate(calls, 1):
        print(f"\n===== 실행 #{i} (status={call.status}, container={call.container_id}) =====")
        print("--- 실행한 코드 ---")
        print(call.code)
        print("--- 실행 결과 ---")
        for output in call.outputs or []:
            if output.type == "logs":
                has_logs = True
                print(output.logs)
            else:
                print(output)

    print("\n===== 모델 답변 =====")
    print(response.output_text)

    print("\n===== 판정 =====")
    if has_logs and any(call.status == "completed" for call in calls):
        print("[성공] code interpreter가 코드를 실행했습니다.")
        return 0

    print("[확인 필요] 실행 기록이나 실행 결과가 없습니다. 전체 응답:")
    print(response.model_dump_json(indent=2))
    return 1


if __name__ == "__main__":
    sys.exit(main())