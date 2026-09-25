"""Bounded-memory IT Glue JSON:API client used by migration workflows."""

from __future__ import annotations

import asyncio
import hashlib
from collections.abc import AsyncIterator, Mapping
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx


class ITGlueError(RuntimeError):
    """Safe-to-report IT Glue error that never includes credentials or bodies."""

    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


@dataclass(frozen=True)
class ITGluePage:
    number: int
    records: list[dict[str, Any]]
    included: list[dict[str, Any]]
    total_pages: int | None
    total_count: int | None


def attributes(resource: Mapping[str, Any]) -> dict[str, Any]:
    """Return a normalized copy of a JSON:API resource's attributes."""
    raw = resource.get("attributes")
    if not isinstance(raw, Mapping):
        return {}
    return {str(key).replace("-", "_"): value for key, value in raw.items()}


def resource_id(resource: Mapping[str, Any]) -> str:
    value = resource.get("id")
    if value is None or str(value).strip() == "":
        raise ITGlueError("IT Glue returned a resource without an id")
    return str(value)


def scrub_secrets(value: Any) -> Any:
    """Remove password/TOTP-like values before data can enter tables or logs."""
    secret_keys = {
        "password",
        "password_value",
        "password-value",
        "otp_secret",
        "otp-secret",
        "totp_secret",
        "totp-secret",
        "download_url",
        "download-url",
        "original_src",
        "original-src",
    }
    if isinstance(value, Mapping):
        return {
            str(key): "[REDACTED]" if str(key).lower() in secret_keys else scrub_secrets(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [scrub_secrets(item) for item in value]
    return value


class ITGlueClient:
    """Async client with pagination, throttling retries, and streamed file copies."""

    def __init__(
        self,
        api_key: str,
        *,
        base_url: str = "https://api.itglue.com",
        timeout_seconds: float = 60.0,
        page_size: int = 1000,
        max_retries: int = 7,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        if not api_key:
            raise ValueError("api_key is required")
        if page_size < 1 or page_size > 1000:
            raise ValueError("page_size must be between 1 and 1000")
        self.base_url = base_url.rstrip("/") + "/"
        self.page_size = page_size
        self.max_retries = max_retries
        self._api_key = api_key
        self._owns_client = client is None
        self._client = client or httpx.AsyncClient(
            timeout=httpx.Timeout(timeout_seconds, connect=20.0),
            follow_redirects=False,
            headers={
                "x-api-key": api_key,
                "Accept": "application/vnd.api+json",
                "User-Agent": "Bifrost-Docs-Migration/0.1",
            },
        )

    async def __aenter__(self) -> "ITGlueClient":
        return self

    async def __aexit__(self, *_: object) -> None:
        if self._owns_client:
            await self._client.aclose()

    def _url(self, path_or_url: str) -> str:
        if path_or_url.startswith(("https://", "http://")):
            return path_or_url
        return urljoin(self.base_url, path_or_url.lstrip("/"))

    @staticmethod
    def _retry_delay(response: httpx.Response | None, attempt: int) -> float:
        if response is not None:
            raw = response.headers.get("Retry-After")
            if raw:
                try:
                    return max(0.0, min(float(raw), 120.0))
                except ValueError:
                    try:
                        parsed = parsedate_to_datetime(raw)
                        return max(0.0, min((parsed.timestamp() - __import__("time").time()), 120.0))
                    except (TypeError, ValueError, OverflowError):
                        pass
        return min(2**attempt, 60) + (attempt * 0.137)

    async def request(
        self,
        method: str,
        path_or_url: str,
        *,
        params: Mapping[str, Any] | None = None,
    ) -> httpx.Response:
        response: httpx.Response | None = None
        for attempt in range(self.max_retries + 1):
            try:
                response = await self._client.request(
                    method, self._url(path_or_url), params=params, follow_redirects=False
                )
            except httpx.TransportError as exc:
                if attempt >= self.max_retries:
                    raise ITGlueError(f"IT Glue transport failed after {attempt + 1} attempts") from exc
                await asyncio.sleep(self._retry_delay(None, attempt))
                continue

            if response.status_code not in {408, 425, 429, 500, 502, 503, 504}:
                break
            if attempt >= self.max_retries:
                break
            delay = self._retry_delay(response, attempt)
            await response.aclose()
            await asyncio.sleep(delay)

        if response is None:
            raise ITGlueError("IT Glue request failed without a response")
        if response.is_redirect:
            await response.aclose()
            raise ITGlueError("IT Glue API redirected the request")
        if response.is_error:
            request_id = response.headers.get("X-Request-Id") or response.headers.get("X-Trace-Id")
            suffix = f" (request {request_id})" if request_id else ""
            raise ITGlueError(
                f"IT Glue returned HTTP {response.status_code}{suffix}",
                status_code=response.status_code,
            )
        return response

    async def get_document(
        self,
        path: str,
        *,
        params: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        response = await self.request("GET", path, params=params)
        try:
            payload = response.json()
        except ValueError as exc:
            raise ITGlueError("IT Glue returned invalid JSON") from exc
        if not isinstance(payload, dict):
            raise ITGlueError("IT Glue returned an unexpected JSON document")
        return payload

    async def iter_pages(
        self,
        path: str,
        *,
        params: Mapping[str, Any] | None = None,
        start_page: int = 1,
    ) -> AsyncIterator[ITGluePage]:
        page_number = max(1, int(start_page))
        while True:
            page_params = dict(params or {})
            page_params["page[number]"] = page_number
            page_params["page[size]"] = self.page_size
            payload = await self.get_document(path, params=page_params)
            data = payload.get("data") or []
            if not isinstance(data, list):
                raise ITGlueError("IT Glue list endpoint returned non-list data")
            included = payload.get("included") or []
            if not isinstance(included, list):
                included = []
            meta = payload.get("meta") if isinstance(payload.get("meta"), Mapping) else {}
            total_pages = _as_int(meta.get("total-pages") or meta.get("total_pages"))
            total_count = _as_int(meta.get("total-count") or meta.get("total_count"))
            yield ITGluePage(page_number, data, included, total_pages, total_count)
            if not data or len(data) < self.page_size:
                break
            if total_pages is not None and page_number >= total_pages:
                break
            page_number += 1

    async def stream_to_signed_url(
        self,
        source_url: str,
        destination_url: str,
        *,
        content_type: str = "application/octet-stream",
        size_bytes: int | None = None,
        chunk_size: int = 1024 * 1024,
    ) -> tuple[int, str]:
        """Forward a source download to storage without buffering the file or using disk."""
        # Attachment URLs are commonly signed storage URLs. Never send the API
        # key to one, or carry it across a redirect from the API host.
        resolved_source = self._url(source_url)
        api_origin = urlparse(self.base_url)
        source_origin = urlparse(resolved_source)
        source_headers = (
            {"x-api-key": self._api_key}
            if (source_origin.scheme, source_origin.netloc) == (api_origin.scheme, api_origin.netloc) else {}
        )
        async with httpx.AsyncClient(timeout=None, follow_redirects=False) as source_client:
            for _ in range(5):
                request = source_client.build_request("GET", resolved_source, headers=source_headers)
                response = await source_client.send(request, stream=True)
                if response.status_code not in {301, 302, 303, 307, 308}:
                    break
                redirect = response.headers.get("Location")
                await response.aclose()
                if not redirect:
                    raise ITGlueError("IT Glue file download redirected without a location")
                resolved_source = urljoin(resolved_source, redirect)
                source_headers = (
                    {"x-api-key": self._api_key}
                    if (urlparse(resolved_source).scheme, urlparse(resolved_source).netloc)
                    == (api_origin.scheme, api_origin.netloc) else {}
                )
            else:
                raise ITGlueError("IT Glue file download redirected too many times")
            try:
                return await self._forward_file_response(
                    response, destination_url, content_type=content_type,
                    size_bytes=size_bytes, chunk_size=chunk_size,
                )
            finally:
                await response.aclose()

    async def _forward_file_response(
        self,
        source: httpx.Response,
        destination_url: str,
        *,
        content_type: str,
        size_bytes: int | None,
        chunk_size: int,
    ) -> tuple[int, str]:
        digest = hashlib.sha256()
        transferred = 0
        if not source.is_success:
            raise ITGlueError(
                f"IT Glue file download returned HTTP {source.status_code}",
                status_code=source.status_code,
            )
        async def chunks() -> AsyncIterator[bytes]:
            nonlocal transferred
            # Raw bytes preserve the source object's exact length and checksum.
            async for chunk in source.aiter_raw(chunk_size=chunk_size):
                if not chunk:
                    continue
                digest.update(chunk)
                transferred += len(chunk)
                yield chunk

        headers = {"Content-Type": content_type or "application/octet-stream"}
        actual_size = size_bytes if size_bytes is not None else _as_int(source.headers.get("Content-Length"))
        if actual_size is not None:
            headers["Content-Length"] = str(actual_size)
        async with httpx.AsyncClient(timeout=None, follow_redirects=False) as destination_client:
            response = await destination_client.put(destination_url, headers=headers, content=chunks())
            try:
                if not response.is_success:
                    raise ITGlueError(f"Managed-file upload returned HTTP {response.status_code}")
            finally:
                await response.aclose()
        if size_bytes is not None and transferred != size_bytes:
            raise ITGlueError(
                f"File transfer size mismatch: expected {size_bytes} bytes, received {transferred}"
            )
        return transferred, digest.hexdigest()


def _as_int(value: Any) -> int | None:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None
