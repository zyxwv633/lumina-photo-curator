from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import RedirectResponse

from ..config import FRONTEND_ORIGIN
from ..jobs import job_manager
from ..models import GoogleCredentialsInput
from ..services.picker_client import (
    build_auth_url,
    create_picker_session,
    disconnect_google,
    download_and_ingest_picker_session,
    exchange_code,
    get_google_status,
    get_valid_access_token,
    poll_picker_session,
    save_oauth_client,
)

router = APIRouter(prefix="/api/google", tags=["google-picker"])


@router.get("/status")
def google_status():
    return get_google_status()


@router.post("/credentials")
def set_google_credentials(payload: GoogleCredentialsInput):
    if not payload.client_id.strip() or not payload.client_secret.strip():
        raise HTTPException(status_code=400, detail="Both client_id and client_secret are required.")
    save_oauth_client(payload.client_id, payload.client_secret)
    return get_google_status()


@router.post("/disconnect")
def disconnect():
    disconnect_google()
    return get_google_status()


@router.get("/auth-url")
def get_auth_url():
    try:
        url = build_auth_url()
        return {"auth_url": url}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/callback")
async def oauth_callback(code: str = Query(...), state: str = Query(...)):
    try:
        await exchange_code(code, state)
        return RedirectResponse(url=f"{FRONTEND_ORIGIN}/?google_connected=1")
    except Exception as e:
        return RedirectResponse(url=f"{FRONTEND_ORIGIN}/?google_error={str(e)}")


@router.post("/sessions")
async def start_picker_session(max_items: int = Query(default=2000, ge=1, le=2000)):
    try:
        session = await create_picker_session(max_items=max_items)
        return session
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Google Photos Picker API error: {e}")


@router.get("/sessions/{session_id}/poll")
async def poll_session(session_id: str):
    try:
        return await poll_picker_session(session_id)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to poll Picker session: {e}")


@router.post("/sessions/{session_id}/import")
async def import_session(session_id: str):
    try:
        token = await get_valid_access_token()
    except ValueError as e:
        raise HTTPException(status_code=401, detail=str(e))

    job = job_manager.submit(
        kind=f"picker:{session_id}",
        label="Downloading Google Photos selection",
        fn=lambda job_id: download_and_ingest_picker_session(job_id, session_id, token),
    )
    return {"job": job.to_dict()}
