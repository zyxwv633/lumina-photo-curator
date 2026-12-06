from __future__ import annotations

import base64
import hashlib
import json
import secrets
import time
import urllib.parse
from pathlib import Path
from typing import Any

import httpx

from ..config import (
    GOOGLE_PICKER_SCOPE,
    GOOGLE_REDIRECT_URI,
    OAUTH_CLIENT_PATH,
    PICKER_DIR,
    ensure_data_dirs,
)
from ..db import db_session
from ..jobs import job_manager, utc_now_iso
from .ingest import ingest_picker_downloads

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
PICKER_API_BASE = "https://photospicker.googleapis.com/v1"


def _kv_get(key: str) -> dict[str, Any] | None:
    with db_session() as conn:
        row = conn.execute("SELECT value_json FROM kv_store WHERE key = ?", (key,)).fetchone()
        return json.loads(row["value_json"]) if row else None


def _kv_set(key: str, value: dict[str, Any]) -> None:
    with db_session(write=True) as conn:
        conn.execute(
            """
            INSERT INTO kv_store (key, value_json, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
            """,
            (key, json.dumps(value), utc_now_iso()),
        )


def _kv_delete(key: str) -> None:
    with db_session(write=True) as conn:
        conn.execute("DELETE FROM kv_store WHERE key = ?", (key,))


def save_oauth_client(client_id: str, client_secret: str) -> None:
    ensure_data_dirs()
    OAUTH_CLIENT_PATH.write_text(
        json.dumps({"client_id": client_id.strip(), "client_secret": client_secret.strip()}, indent=2),
        encoding="utf-8",
    )


def load_oauth_client() -> dict[str, str] | None:
    if not OAUTH_CLIENT_PATH.exists():
        return None
    try:
        data = json.loads(OAUTH_CLIENT_PATH.read_text(encoding="utf-8"))
        # Support either raw {"client_id", "client_secret"} or Google Cloud downloaded client_secret.json
        if "web" in data:
            data = data["web"]
        elif "installed" in data:
            data = data["installed"]
        if data.get("client_id") and data.get("client_secret"):
            return {"client_id": data["client_id"], "client_secret": data["client_secret"]}
    except Exception:
        pass
    return None


def get_google_status() -> dict[str, Any]:
    client = load_oauth_client()
    tokens = _kv_get("google_oauth_tokens")
    return {
        "configured": client is not None,
        "connected": tokens is not None and bool(tokens.get("access_token") or tokens.get("refresh_token")),
        "client_id_preview": (client["client_id"][:14] + "...") if client else None,
        "redirect_uri": GOOGLE_REDIRECT_URI,
        "scope": GOOGLE_PICKER_SCOPE,
    }


def disconnect_google() -> None:
    _kv_delete("google_oauth_tokens")


def build_auth_url() -> str:
    client = load_oauth_client()
    if not client:
        raise ValueError("Google OAuth Client ID and Secret are not configured yet.")

    state = secrets.token_urlsafe(24)
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).rstrip(b"=").decode("ascii")

    _kv_set("google_oauth_pending", {"state": state, "verifier": verifier, "created_at": time.time()})

    params = {
        "client_id": client["client_id"],
        "redirect_uri": GOOGLE_REDIRECT_URI,
        "response_type": "code",
        "scope": GOOGLE_PICKER_SCOPE,
        "access_type": "offline",
        "prompt": "consent",
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    return f"{GOOGLE_AUTH_URL}?{urllib.parse.urlencode(params)}"


async def exchange_code(code: str, state: str) -> dict[str, Any]:
    client = load_oauth_client()
    pending = _kv_get("google_oauth_pending")
    if not client or not pending or pending.get("state") != state:
        raise ValueError("Invalid or expired OAuth state. Please start Google sign-in again.")

    async with httpx.AsyncClient(timeout=20.0) as http:
        resp = await http.post(
            GOOGLE_TOKEN_URL,
            data={
                "client_id": client["client_id"],
                "client_secret": client["client_secret"],
                "code": code,
                "code_verifier": pending["verifier"],
                "grant_type": "authorization_code",
                "redirect_uri": GOOGLE_REDIRECT_URI,
            },
        )
        resp.raise_for_status()
        tok = resp.json()

    tok["expires_at"] = time.time() + int(tok.get("expires_in", 3600)) - 60
    _kv_set("google_oauth_tokens", tok)
    _kv_delete("google_oauth_pending")
    return tok


async def get_valid_access_token() -> str:
    tokens = _kv_get("google_oauth_tokens")
    if not tokens:
        raise ValueError("Google Photos account is not connected.")

    if tokens.get("access_token") and time.time() < float(tokens.get("expires_at", 0)):
        return tokens["access_token"]

    refresh_token = tokens.get("refresh_token")
    client = load_oauth_client()
    if not refresh_token or not client:
        raise ValueError("Google OAuth session expired. Please reconnect your Google account.")

    async with httpx.AsyncClient(timeout=20.0) as http:
        resp = await http.post(
            GOOGLE_TOKEN_URL,
            data={
                "client_id": client["client_id"],
                "client_secret": client["client_secret"],
                "refresh_token": refresh_token,
                "grant_type": "refresh_token",
            },
        )
        resp.raise_for_status()
        refreshed = resp.json()

    tokens["access_token"] = refreshed["access_token"]
    tokens["expires_at"] = time.time() + int(refreshed.get("expires_in", 3600)) - 60
    if refreshed.get("refresh_token"):
        tokens["refresh_token"] = refreshed["refresh_token"]
    _kv_set("google_oauth_tokens", tokens)
    return tokens["access_token"]


async def create_picker_session(max_items: int = 2000) -> dict[str, Any]:
    token = await get_valid_access_token()
    clamped = max(1, min(2000, max_items))
    async with httpx.AsyncClient(timeout=20.0) as http:
        resp = await http.post(
            f"{PICKER_API_BASE}/sessions",
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            json={"pickingConfig": {"maxItemCount": clamped}},
        )
        resp.raise_for_status()
        session = resp.json()

    picker_uri = session.get("pickerUri", "")
    if picker_uri and not picker_uri.endswith("/autoclose"):
        session["pickerUriAutoclose"] = f"{picker_uri}/autoclose"
    else:
        session["pickerUriAutoclose"] = picker_uri
    return session


async def poll_picker_session(session_id: str) -> dict[str, Any]:
    token = await get_valid_access_token()
    async with httpx.AsyncClient(timeout=20.0) as http:
        resp = await http.get(
            f"{PICKER_API_BASE}/sessions/{session_id}",
            headers={"Authorization": f"Bearer {token}"},
        )
        resp.raise_for_status()
        return resp.json()


def _ensure_picker_source() -> str:
    source_id = "google_picker"
    with db_session(write=True) as conn:
        exists = conn.execute("SELECT id FROM sources WHERE id = ?", (source_id,)).fetchone()
        if not exists:
            conn.execute(
                """
                INSERT INTO sources (id, type, name, path, photo_count, created_at)
                VALUES (?, 'google_picker', 'Google Photos (Picker)', ?, 0, ?)
                """,
                (source_id, str(PICKER_DIR), utc_now_iso()),
            )
    return source_id


def download_and_ingest_picker_session(job_id: str, session_id: str, access_token: str) -> dict[str, Any]:
    """
    Runs in background worker thread:
    1. Paginates GET /v1/mediaItems?sessionId=...
    2. Downloads each full-res item locally with Authorization: Bearer header
       BEFORE the 60-minute baseUrl expires.
    3. Indexes into Lumina via ingest_picker_downloads.
    4. Cleans up remote session via DELETE /v1/sessions/{sessionId}.
    """
    ensure_data_dirs()
    source_id = _ensure_picker_source()
    dest_dir = PICKER_DIR / session_id
    dest_dir.mkdir(parents=True, exist_ok=True)
    headers = {"Authorization": f"Bearer {access_token}"}

    picked_items: list[dict[str, Any]] = []
    page_token: str | None = None

    job_manager.update(job_id, message="Listing picked Google Photos items...")
    with httpx.Client(timeout=45.0, follow_redirects=True) as http:
        while True:
            params: dict[str, Any] = {"sessionId": session_id, "pageSize": 100}
            if page_token:
                params["pageToken"] = page_token
            resp = http.get(f"{PICKER_API_BASE}/mediaItems", headers=headers, params=params)
            resp.raise_for_status()
            payload = resp.json()
            picked_items.extend(payload.get("mediaItems") or [])
            page_token = payload.get("nextPageToken")
            if not page_token:
                break

        total = len(picked_items)
        job_manager.update(job_id, total=total, processed=0, message=f"Downloading {total} items from Google Photos...")

        work_items: list[dict[str, Any]] = []
        for idx, item in enumerate(picked_items, start=1):
            media_file = item.get("mediaFile") or {}
            base_url = media_file.get("baseUrl")
            if not base_url:
                continue
            item_id = item.get("id") or f"gp_{idx}"
            item_type = (item.get("type") or "PHOTO").upper()
            orig_filename = media_file.get("filename") or f"{item_id}.jpg"
            safe_name = f"{item_id[:12]}_{Path(orig_filename).name}"
            out_path = dest_dir / safe_name

            dl_url = f"{base_url}=dv" if item_type == "VIDEO" else f"{base_url}=d"
            if not out_path.exists():
                with http.stream("GET", dl_url, headers=headers) as stream:
                    stream.raise_for_status()
                    with open(out_path, "wb") as f:
                        for chunk in stream.iter_bytes(chunk_size=1 << 17):
                            f.write(chunk)

            create_time = item.get("createTime")
            taken_at = create_time[:19] if isinstance(create_time, str) and len(create_time) >= 19 else None
            work_items.append({
                "source_id": source_id,
                "external_id": item_id,
                "file_path": str(out_path),
                "taken_at": taken_at,
                "title": Path(orig_filename).stem,
            })
            job_manager.update(job_id, processed=idx, total=total, message=f"Downloaded {idx}/{total} from Google Photos...")

        # Cleanup session on Google's side
        try:
            http.delete(f"{PICKER_API_BASE}/sessions/{session_id}", headers=headers)
        except Exception:
            pass

    return ingest_picker_downloads(job_id, source_id, work_items)
