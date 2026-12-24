"""Validate the public API with the same discovery code used by Bifrost."""

import importlib
from pathlib import Path

from bifrost.solution_descriptor import load_descriptor
from bifrost.solution_sdk_metadata import build_sdk_metadata


def test_sdk_exports_are_importable_and_credentials_are_sensitive():
    root = Path(__file__).resolve().parents[1]
    descriptor = load_descriptor(root)
    assert descriptor.module_name == "bifrost_docs"
    metadata, _ = build_sdk_metadata(
        module_name=descriptor.module_name,
        exports=descriptor.exports,
        python_files={path: (root / path).read_text() for path in descriptor.exports.values()},
    )
    assert "upsert" in metadata["records"]
    assert set(metadata["passwords"]) == {"set_secret", "set_archived", "escrow"}
    assert metadata["passwords"]["set_secret"]["sensitive"] == ["password", "notes", "otp_secret"]
    assert metadata["passwords"]["escrow"]["sensitive"] == ["password", "notes", "otp_secret"]
    for namespace, functions in metadata.items():
        module = importlib.import_module(f"modules.api.{namespace}")
        assert functions
        for name, details in functions.items():
            assert details["description"]
            assert getattr(module, name).__module__ == module.__name__
