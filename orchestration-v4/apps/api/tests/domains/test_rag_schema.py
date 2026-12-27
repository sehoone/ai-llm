"""rag 스키마 검증 (ADR-0038 §E) — DB 불필요, 항상 실행.

rag_type enum이 natural_search를 거부하고 유효 타입만 통과하는지 확인한다(백엔드 유일 진실원).
"""

import pytest
from pydantic import ValidationError

from src.domains.rag.model import RagType
from src.domains.rag.schema import DocumentUploadRequest, KeyCreateRequest


def test_rag_type_enum_has_only_two_values() -> None:
    assert {t.value for t in RagType} == {"user_isolated", "chatbot_shared"}


def test_document_upload_rejects_natural_search() -> None:
    with pytest.raises(ValidationError):
        DocumentUploadRequest(
            rag_key="k", rag_group="g", rag_type="natural_search", filename="f", content="c"
        )


def test_key_create_rejects_natural_search() -> None:
    with pytest.raises(ValidationError):
        KeyCreateRequest(rag_key="k", rag_group="g", rag_type="natural_search")


@pytest.mark.parametrize("rag_type", ["user_isolated", "chatbot_shared"])
def test_document_upload_accepts_valid_types(rag_type: str) -> None:
    req = DocumentUploadRequest(
        rag_key="k", rag_group="g", rag_type=rag_type, filename="f", content="c"
    )
    assert req.rag_type == rag_type


def test_rag_type_is_optional() -> None:
    req = DocumentUploadRequest(rag_key="k", rag_group="g", filename="f", content="c")
    assert req.rag_type is None
