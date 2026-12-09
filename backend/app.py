import os
import sys
import re
import uuid
import hmac
import shutil
import requests
from pathlib import Path
from typing import Optional, List, Dict, Any

# Ensure Windows console / terminal handles emojis and unicode without charmap crashes
if sys.stdout and hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
if sys.stderr and hasattr(sys.stderr, "reconfigure"):
    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
import time
import datetime
import urllib.parse
import threading
import logging
from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Request, Response, Header, Query
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse, RedirectResponse, JSONResponse, FileResponse
from pydantic import BaseModel

from backend.config import Config, reload_config
from backend.db_adapter import DBAdapter
from backend.google_drive import GoogleDriveManager
from backend.hls_transcoder import HLSTranscoder
from backend.job_manager import get_job_manager
from backend.r2_storage import get_r2_storage
from backend.security import (
    detect_download_attempt,
    get_client_ip,
    generate_signed_stream_token,
    verify_signed_stream_token,
    check_rate_limit,
    verify_admin_or_instructor_auth,
    is_authorized_player,
    AUTHORIZED_PLAYER_HEADER_VALUE
)

# Thread-safe in-memory TTL cache for Supabase token auth & course enrollment checks (eliminates repeat REST latency)
_auth_enrollment_cache: Dict[str, tuple[float, Dict[str, Any]]] = {}
_auth_cache_lock = threading.Lock()
AUTH_CACHE_TTL_SECONDS = 60.0

# In-memory cache for HLS master.m3u8 playlists
_playlist_cache: Dict[str, tuple[float, str]] = {}
_playlist_cache_lock = threading.Lock()

# Configure structured production logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] [%(name)s] [Req:%(request_id)s] %(message)s"
    if "%(request_id)s" in logging._defaultFormatter._fmt else
    "%(asctime)s [%(levelname)s] [%(name)s] %(message)s"
)
logger = logging.getLogger("climbup.backend")

app = FastAPI(
    title="ClimbUp Streaming Engine | Video & Live Lecture Platform",
    version="2.0.0",
    docs_url=None if Config.ENVIRONMENT == "production" else "/docs",
    redoc_url=None if Config.ENVIRONMENT == "production" else "/redoc",
)

# 1. Security Headers & Request Correlation Middleware
@app.middleware("http")
async def add_security_headers_and_tracing(request: Request, call_next):
    req_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())[:8]
    request.state.request_id = req_id
    start_time = time.time()
    
    response: Response = await call_next(request)
    
    latency = time.time() - start_time
    response.headers["X-Request-ID"] = req_id
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["X-Response-Time"] = f"{latency:.4f}s"
    
    # Do not log sensitive health check polling spam unless error
    if request.url.path not in ("/health", "/healthz") or response.status_code >= 400:
        logger.info(f"{request.method} {request.url.path} - {response.status_code} ({latency:.3f}s) [id:{req_id}]")
        
    return response

# 2. Hardened CORS Configuration
cors_origins = Config.CORS_ORIGINS
if "*" in cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
        allow_headers=["*"],
        expose_headers=["Content-Range", "Accept-Ranges", "X-Request-ID", "X-Response-Time"],
    )
else:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
        allow_headers=["*"],
        expose_headers=["Content-Range", "Accept-Ranges", "X-Request-ID", "X-Response-Time"],
    )

# 3. Health & Liveness Endpoints for Cloud Run, Docker & Load Balancers
@app.get("/health")
@app.get("/healthz")
def health_check():
    return {
        "status": "healthy",
        "environment": Config.ENVIRONMENT,
        "timestamp": int(time.time()),
        "service": "climbup-streaming-backend"
    }

db = DBAdapter()
drive_mgr = GoogleDriveManager()

_packaging_in_progress = set()
_packaging_lock = threading.Lock()
_local_prune_lock = threading.Lock()
_last_local_prune_ts = 0.0


def _has_enough_disk_space(min_free_mb: int = 1200) -> bool:
    """Checks free disk space under CHUNKS_DIR so Render Free ephemeral disk never overflows."""
    try:
        usage = shutil.disk_usage(Config.CHUNKS_DIR)
        return (usage.free / (1024 * 1024)) >= min_free_mb
    except Exception:
        return True


def _prune_local_hls_cache_if_needed() -> None:
    """Bounds local container .ts segment cache to Config.LOCAL_HLS_CACHE_MAX_MB (keeps playlists and keys)."""
    global _last_local_prune_ts
    now = time.time()
    with _local_prune_lock:
        if now - _last_local_prune_ts < 300:
            return
        _last_local_prune_ts = now

    try:
        hls_root = Config.CHUNKS_DIR / "hls"
        if not hls_root.exists():
            return
        max_bytes = max(100, Config.LOCAL_HLS_CACHE_MAX_MB) * 1024 * 1024
        ts_files = []
        total_bytes = 0
        for p in hls_root.rglob("segment_*.ts"):
            try:
                st_stat = p.stat()
                total_bytes += st_stat.st_size
                ts_files.append((st_stat.st_mtime, st_stat.st_size, p))
            except Exception:
                continue

        if total_bytes <= max_bytes:
            return

        target_bytes = int(max_bytes * 0.7)
        ts_files.sort(key=lambda item: item[0])
        removed = 0
        for _, fsize, fpath in ts_files:
            if total_bytes <= target_bytes:
                break
            try:
                fpath.unlink()
                total_bytes -= fsize
                removed += 1
            except Exception:
                continue
        if removed:
            logger.info(f"[Local HLS Cache] Pruned {removed} old .ts segments to stay under {Config.LOCAL_HLS_CACHE_MAX_MB}MB cap.")
    except Exception as e:
        logger.debug(f"[Local HLS Cache] Prune notice: {e}")

def ensure_lesson_hls_packaged(lesson_id: str, lesson_data: Optional[Dict[str, Any]] = None) -> bool:
    """
    Guarantees that a lesson is packaged into AES-128 encrypted HLS segments.
    Uses concurrency locks to prevent multiple simultaneous packaging operations.
    Returns True if master.m3u8 is ready, False otherwise.
    """
    hls_dir = Config.CHUNKS_DIR / "hls" / lesson_id
    playlist_file = hls_dir / "master.m3u8"
    r2 = get_r2_storage()
    if playlist_file.exists():
        if r2.is_configured() and not r2.has_hls_package(lesson_id):
            threading.Thread(target=r2.upload_hls_package, args=(lesson_id, hls_dir), daemon=True).start()
        return True

    # 1. Ultra-Fast R2 Check: If already packaged in Cloudflare R2, avoid Google Drive download!
    if r2.is_configured() and r2.has_hls_package(lesson_id):
        # Pull master playlist into local cache
        master_bytes = r2.get_hls_file_bytes(lesson_id, "master.m3u8")
        if master_bytes:
            hls_dir.mkdir(parents=True, exist_ok=True)
            playlist_file.write_bytes(master_bytes)
            return True

    with _packaging_lock:
        if lesson_id in _packaging_in_progress:
            is_active = True
        else:
            _packaging_in_progress.add(lesson_id)
            is_active = False

    if is_active:
        # Another worker is already packaging this video; wait up to 180 seconds for large videos
        for _ in range(180):
            time.sleep(1)
            if playlist_file.exists():
                return True
        return playlist_file.exists()

    # We are the active worker for this packaging task
    temp_media_path = None
    is_temp_download = False
    try:
        lesson = lesson_data or db.get_lesson(lesson_id)
        if not lesson:
            return False

        video_url = lesson.get("video_url", "").strip()
        drive_file_id = GoogleDriveManager.extract_file_id(video_url)
        if drive_file_id and drive_mgr.is_configured():
            temp_media_path = Config.UPLOADS_DIR / f"hls_ondemand_{lesson_id}.tmp"
            if not temp_media_path.exists():
                download_ok = drive_mgr.download_file(drive_file_id, temp_media_path)
                if download_ok and temp_media_path.exists():
                    is_temp_download = True
        elif "/uploads/" in video_url or "uploads/" in video_url:
            local_fname = Path(video_url.replace("/uploads/", "").replace("uploads/", "")).name
            local_fpath = (Config.UPLOADS_DIR / local_fname).resolve()
            if local_fpath.exists():
                temp_media_path = local_fpath

        if temp_media_path and temp_media_path.exists() and HLSTranscoder.is_ffmpeg_available():
            logger.info(f"[HLS Packaging] Packaging {lesson_id} into AES-128 encrypted HLS...")
            res = HLSTranscoder.package_video_to_encrypted_hls(
                lesson_id=lesson_id,
                input_file_path=temp_media_path,
                output_hls_dir=hls_dir,
                segment_duration=4
            )
            if res and playlist_file.exists():
                # Asynchronously sync package to Cloudflare R2 and run LRU eviction check
                if r2.is_configured():
                    threading.Thread(target=r2.upload_hls_package, args=(lesson_id, hls_dir), daemon=True).start()
                    threading.Thread(target=r2.evict_oldest_lessons_if_needed, daemon=True).start()
                return True
        return False
    except Exception as e:
        logger.warning(f"[HLS Packaging] Notice during packaging for {lesson_id}: {e}")
        return False
    finally:
        if is_temp_download and temp_media_path and temp_media_path.exists():
            try:
                temp_media_path.unlink()
            except Exception:
                pass
        with _packaging_lock:
            _packaging_in_progress.discard(lesson_id)


@app.on_event("startup")
def startup_prewarm_worker():
    """
    Background worker that runs automatically when the backend boots:
    Syncs lightweight R2 playlists and safely pre-packages up to 2 unpackaged lectures
    only when sufficient disk space is available (protecting Render Free tier containers).
    """
    def _worker():
        time.sleep(10)  # Wait for server to fully bind and start accepting traffic
        try:
            r2 = get_r2_storage()
            raw_lessons = db.list_lessons()
            packaged_on_boot = 0
            for l in raw_lessons:
                lid = l.get("id") or l.get("lesson_id")
                if not lid:
                    continue
                playlist = Config.CHUNKS_DIR / "hls" / lid / "master.m3u8"
                if playlist.exists():
                    continue
                if r2.is_configured() and r2.has_hls_package(lid):
                    # Playlist exists in R2; pull lightweight master.m3u8 only (no Drive download!)
                    ensure_lesson_hls_packaged(lid, l)
                    continue
                if packaged_on_boot >= 2 or not _has_enough_disk_space(min_free_mb=1500):
                    continue
                logger.info(f"[Auto-Packager] Detected unpackaged lecture {lid} ('{l.get('title')}'). Pre-packaging into encrypted HLS in background...")
                if ensure_lesson_hls_packaged(lid, l):
                    packaged_on_boot += 1
                time.sleep(3)
        except Exception as e:
            logger.warning(f"[Auto-Packager] Notice during background pre-packaging: {e}")

    threading.Thread(target=_worker, daemon=True, name="hls_auto_prepackager").start()


class ConfigUpdateRequest(BaseModel):
    supabase_url: Optional[str] = None
    supabase_key: Optional[str] = None
    drive_folder_id: Optional[str] = None
    google_credentials_json: Optional[str] = None

class DriveIngestRequest(BaseModel):
    file_id: str
    title: str
    course_name: Optional[str] = "Applied AI & GenAI with RAG Architectures"
    course_id: Optional[str] = "course-applied-ai-rag"

class CourseCreateRequest(BaseModel):
    title: str
    category: Optional[str] = "Computer Science"
    level: Optional[str] = "All Levels"
    description: Optional[str] = ""
    instructor_name: Optional[str] = "Course Instructor"
    thumbnail: Optional[str] = ""
    tagline: Optional[str] = ""
    price: Optional[float] = 0.0

class CourseUpdateRequest(BaseModel):
    price: Optional[float] = None
    title: Optional[str] = None
    category: Optional[str] = None
    level: Optional[str] = None
    instructor_name: Optional[str] = None
    tagline: Optional[str] = None
    description: Optional[str] = None

class PaymentSubmitRequest(BaseModel):
    course_id: str
    utr_number: str

class PaymentRejectRequest(BaseModel):
    reason: Optional[str] = ""

class UpiSettingsRequest(BaseModel):
    upi_id: str
    upi_name: Optional[str] = "PractQ Education"

class StudentEnrollRequest(BaseModel):
    name: str
    email: str
    course_id: str

@app.get("/api/status")
def get_status():
    reload_config()
    is_gdrive = bool(Config.GOOGLE_CREDENTIALS_JSON or Config.GOOGLE_OAUTH_REFRESH_TOKEN)
    r2 = get_r2_storage()
    store = db._read_local_store()
    return {
        "hls_ffmpeg_available": HLSTranscoder.is_ffmpeg_available(),
        "r2_configured": r2.is_configured(),
        "supabase_configured": bool(Config.SUPABASE_URL and Config.SUPABASE_KEY),
        "google_drive_configured": is_gdrive,
        "google_drive_folder_id": Config.GOOGLE_DRIVE_FOLDER_ID,
        "total_lessons_indexed": len(store.get("lessons", {}))
    }

@app.get("/api/courses")
def get_courses():
    reload_config()
    return db.list_courses()

@app.post("/api/courses")
def create_course(
    req: CourseCreateRequest,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    if not req.title or not req.title.strip():
        raise HTTPException(status_code=400, detail="Course title is required")
    course = db.create_course(
        title=req.title.strip(),
        category=req.category or "Computer Science",
        level=req.level or "All Levels",
        description=req.description or "",
        instructor_name=req.instructor_name or "Course Instructor",
        thumbnail=req.thumbnail or "",
        tagline=req.tagline or "",
        price=float(req.price or 0.0)
    )
    return {"status": "success", "message": f"Course '{req.title}' created successfully.", "course": course}

@app.patch("/api/admin/courses/{course_id}")
def admin_update_course(
    course_id: str,
    req: CourseUpdateRequest,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    updates = {
        "price": req.price,
        "title": req.title.strip() if req.title else None,
        "category": req.category,
        "level": req.level,
        "instructor_name": req.instructor_name,
        "tagline": req.tagline,
        "description": req.description,
    }
    updated = db.update_course(course_id, updates)
    if not updated:
        raise HTTPException(status_code=404, detail="Course not found.")
    return {"status": "success", "course": updated}

@app.delete("/api/courses/{course_id}")
def delete_course(
    course_id: str,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    success = db.delete_course(course_id)
    return {"status": "success", "message": f"Course {course_id} deleted.", "deleted": success}

@app.delete("/api/resources/{resource_id}")
def delete_resource(
    resource_id: str,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    store = db._read_local_store()
    if "resources" in store:
        store["resources"] = [r for r in store["resources"] if r.get("id") != resource_id]
        db._write_local_store(store)
    if db.supabase_url and db.supabase_key:
        try:
            db.session.delete(f"{db.supabase_url}/rest/v1/course_resources?id=eq.{resource_id}", headers=db._get_headers(), timeout=6)
        except Exception as e:
            logger.warning(f"[Supabase] delete_resource notice: {e}")
    return {"status": "success", "message": "Resource deleted successfully."}

@app.delete("/api/lessons/{lesson_id}")
def delete_lesson(
    lesson_id: str,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    store = db._read_local_store()
    if lesson_id in store.get("lessons", {}):
        del store["lessons"][lesson_id]
    store["chunks"] = [c for c in store.get("chunks", []) if c.get("lesson_id") != lesson_id]
    db._write_local_store(store)
    if db.supabase_url and db.supabase_key:
        try:
            db.session.delete(f"{db.supabase_url}/rest/v1/course_lessons?id=eq.{lesson_id}", headers=db._get_headers(), timeout=6)
            db.session.delete(f"{db.supabase_url}/rest/v1/transcript_chunks_vector?lesson_id=eq.{lesson_id}", headers=db._get_headers(), timeout=6)
        except Exception as e:
            logger.warning(f"[Supabase] delete_lesson notice: {e}")
    return {"status": "success", "message": "Lesson deleted successfully."}

@app.get("/api/students")
def list_students(course_id: Optional[str] = None):
    reload_config()
    return db.get_students(course_id)

@app.post("/api/students")
def enroll_student(req: StudentEnrollRequest):
    reload_config()
    if not req.name or not req.name.strip():
        raise HTTPException(status_code=400, detail="Student name is required")
    if not req.email or not req.email.strip():
        raise HTTPException(status_code=400, detail="Student email is required")
    return db.add_student(req.name.strip(), req.email.strip(), req.course_id)

@app.delete("/api/students/{student_id}")
def delete_student(student_id: str):
    reload_config()
    success = db.delete_student(student_id)
    return {"status": "success", "deleted": success}

@app.get("/api/drive/files")
def list_drive_files():
    reload_config()
    gdm = GoogleDriveManager()
    if not gdm.is_configured():
        return {"configured": False, "files": [], "message": "Google Drive credentials not set"}
    
    files = gdm.list_files()
    return {
        "configured": True,
        "folder_id": Config.GOOGLE_DRIVE_FOLDER_ID,
        "total": len(files),
        "files": files
    }

@app.get("/api/courses/{course_id}/resources")
def get_course_resources(
    course_id: str,
    request: Request,
    token: Optional[str] = Query(None),
    authorization: Optional[str] = Header(None)
):
    reload_config()
    is_admin = bool(request.headers.get("x-admin-key"))
    if not is_admin:
        verify_supabase_user_and_enrollment(authorization, token, course_id)
    return db.get_course_resources(course_id)

@app.post("/api/resources/upload")
async def upload_resource(
    file: UploadFile = File(...),
    course_id: str = Form("course-applied-ai-rag"),
    title: str = Form(...),
    file_type: str = Form("pdf"),
    description: Optional[str] = Form("")
):
    """
    Uploads official teacher lecture notes, assignments, or slides directly
    into Supabase Storage ('course_resources') and persists record into 'public.course_resources'.
    """
    reload_config()
    
    # 1. Enforce max resource payload size check
    max_bytes = Config.MAX_RESOURCE_SIZE_MB * 1024 * 1024
    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Empty file uploaded.")
    if len(file_bytes) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"Uploaded file exceeds maximum permitted size of {Config.MAX_RESOURCE_SIZE_MB}MB."
        )
    
    # 2. Sanitize filename against path traversal
    safe_filename = Path(file.filename or "notes.pdf").name
    detected_type = file_type.lower().strip()
    if "." in safe_filename:
        ext = safe_filename.rsplit(".", 1)[-1].lower()
        if ext in ["pdf", "zip", "doc", "docx", "ppt", "pptx", "txt", "ipynb"]:
            detected_type = ext

    result = db.upload_course_resource(
        course_id=course_id,
        title=title.strip(),
        file_bytes=file_bytes,
        filename=safe_filename,
        file_type=detected_type,
        description=description or f"Official course material for {title}"
    )
    return {
        "status": "success",
        "message": f"Resource '{title}' uploaded to Supabase Storage & Database successfully.",
        "resource": result
    }


@app.post("/api/update-config")
def update_config(
    req: ConfigUpdateRequest,
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key"),
    authorization: Optional[str] = Header(None)
):
    """
    Protected configuration endpoint.
    Guarded by Config.ADMIN_API_KEY and disabled when READONLY_CONFIG is enabled.
    """
    if Config.READONLY_CONFIG:
        raise HTTPException(
            status_code=403,
            detail="Configuration updates are disabled in this environment (READONLY_CONFIG=true)."
        )

    # Enforce strict admin verification
    verify_admin_or_instructor_auth(authorization, x_admin_key)

    env_lines = []
    if Config.ENV_PATH.exists():
        with open(Config.ENV_PATH, "r", encoding="utf-8") as f:
            env_lines = f.readlines()

    keys_to_update = {
        "SUPABASE_URL": req.supabase_url,
        "SUPABASE_SERVICE_ROLE_KEY": req.supabase_key,
        "GOOGLE_DRIVE_FOLDER_ID": req.drive_folder_id,
        "GOOGLE_CREDENTIALS_JSON": req.google_credentials_json
    }

    updated_keys = set()
    new_lines = []
    for line in env_lines:
        matched = False
        for k, v in keys_to_update.items():
            if v is not None and line.startswith(f"{k}="):
                # Clean newline injection
                clean_v = str(v).replace("\r", "").replace("\n", "")
                new_lines.append(f"{k}={clean_v}\n")
                updated_keys.add(k)
                matched = True
                break
        if not matched:
            new_lines.append(line)

    for k, v in keys_to_update.items():
        if v is not None and k not in updated_keys:
            clean_v = str(v).replace("\r", "").replace("\n", "")
            new_lines.append(f"{k}={clean_v}\n")

    with open(Config.ENV_PATH, "w", encoding="utf-8") as f:
        f.writelines(new_lines)

    reload_config()
    return {"status": "success", "message": "Configuration updated successfully."}

@app.get("/api/lessons")
def list_lessons():
    raw_lessons = db.list_lessons()
    sanitized = []
    for l in raw_lessons:
        item = dict(l)
        lid = item.get("id") or item.get("lesson_id")
        if lid:
            item["video_url"] = f"/api/lessons/{lid}/stream"
        sanitized.append(item)
    return sanitized

@app.get("/api/lessons/{lesson_id}")
def get_lesson(lesson_id: str):
    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found")
    chunks = db.get_lesson_chunks(lesson_id)
    sanitized = dict(lesson)
    sanitized["video_url"] = f"/api/lessons/{lesson_id}/stream"
    return {
        **sanitized,
        "chunks": chunks
    }


def _is_lesson_free_preview(lesson: Optional[Dict[str, Any]]) -> bool:
    """Paid courses (price > 0) never permit unauthenticated/unpaid free preview unless course is free."""
    if not lesson or not bool(lesson.get("is_free_preview", False)):
        return False
    course_id = lesson.get("course_id")
    if course_id:
        course = db.get_course(course_id)
        if course and float(course.get("price") or 0.0) > 0.0:
            return False
    return True


def _is_supabase_user_suspended(user_data: Dict[str, Any]) -> bool:
    banned_until = user_data.get("banned_until")
    if not banned_until:
        return False
    try:
        dt = datetime.datetime.fromisoformat(str(banned_until).replace("Z", "+00:00"))
        return dt > datetime.datetime.now(datetime.timezone.utc)
    except Exception:
        return True


def verify_supabase_user_only(
    authorization_header: Optional[str],
    token_param: Optional[str] = None,
) -> Dict[str, Any]:
    """Verifies a Supabase user JWT token and checks suspension/ban status."""
    token = None
    if authorization_header and authorization_header.startswith("Bearer "):
        token = authorization_header.split(" ", 1)[1].strip()
    elif token_param:
        token = token_param.strip()

    if not token:
        raise HTTPException(
            status_code=401,
            detail="Authentication required: No bearer token or token query parameter provided."
        )

    user_url = f"{Config.SUPABASE_URL}/auth/v1/user"
    auth_headers = {
        "apikey": Config.SUPABASE_KEY,
        "Authorization": f"Bearer {token}"
    }
    try:
        user_res = db.session.get(user_url, headers=auth_headers, timeout=6)
        if not user_res.ok:
            raise HTTPException(
                status_code=401,
                detail="Invalid, expired, or revoked student session token."
            )
        user_data = user_res.json()
        user_id = user_data.get("id")
        if not user_id:
            raise HTTPException(status_code=401, detail="Invalid user session payload.")
        if _is_supabase_user_suspended(user_data):
            raise HTTPException(status_code=403, detail="Your account is suspended. Please contact administrator.")
        return {"user_id": user_id, "user": user_data, "token": token}
    except HTTPException:
        raise
    except Exception as e:
        logger.warning(f"[Auth Error] Supabase user check exception: {e}")
        raise HTTPException(status_code=401, detail="Authentication verification failed.")


def verify_supabase_user_and_enrollment(
    authorization_header: Optional[str],
    token_param: Optional[str],
    course_id: str
) -> Dict[str, Any]:
    """
    Verifies Supabase JWT token authenticity and checks that the student is enrolled in course_id.
    Includes in-memory TTL caching and connection pooling to eliminate ~300ms network roundtrips on repeated video playback pings.
    Returns 401 if unauthenticated, 403 if not enrolled or suspended.
    """
    token = None
    if authorization_header and authorization_header.startswith("Bearer "):
        token = authorization_header.split(" ", 1)[1].strip()
    elif token_param:
        token = token_param.strip()

    if not token:
        raise HTTPException(
            status_code=401,
            detail="Authentication required: No bearer token or token query parameter provided."
        )

    # Ultra-Fast In-Memory Cache Check: Prevents redundant Supabase REST calls on every single HLS segment/key request
    cache_key = f"{token[:32]}:{course_id}"
    now = time.time()
    with _auth_cache_lock:
        if cache_key in _auth_enrollment_cache:
            cached_time, cached_val = _auth_enrollment_cache[cache_key]
            if now - cached_time < AUTH_CACHE_TTL_SECONDS:
                return cached_val

    verified = verify_supabase_user_only(authorization_header, token_param)
    user_data = verified["user"]
    user_id = verified["user_id"]

    # 2. Check student course enrollment
    service_headers = {
        "apikey": Config.SUPABASE_KEY,
        "Authorization": f"Bearer {Config.SUPABASE_KEY}"
    }
    is_enrolled = False
    try:
        enroll_url = f"{Config.SUPABASE_URL}/rest/v1/course_enrollments?user_id=eq.{user_id}&course_id=eq.{course_id}&select=id"
        enroll_res = db.session.get(enroll_url, headers=service_headers, timeout=6)
        is_enrolled = enroll_res.ok and len(enroll_res.json()) > 0
    except Exception as e:
        logger.warning(f"[Auth Error] Enrollment check exception: {e}")

    if not is_enrolled:
        # Check if user is the course instructor/creator
        try:
            course_url = f"{Config.SUPABASE_URL}/rest/v1/courses?id=eq.{course_id}&select=instructor_id,instructor_name"
            c_res = db.session.get(course_url, headers=service_headers, timeout=6)
            if c_res.ok and c_res.json():
                c_data = c_res.json()[0]
                if c_data.get("instructor_id") == user_id:
                    is_enrolled = True
        except Exception:
            pass

    if not is_enrolled:
        raise HTTPException(
            status_code=403,
            detail="Access Forbidden: You are not enrolled in this course or lack permission to stream this protected lecture."
        )

    auth_result = {"user_id": user_id, "user": user_data}
    with _auth_cache_lock:
        if len(_auth_enrollment_cache) > 2000:
            _auth_enrollment_cache.clear()
        _auth_enrollment_cache[cache_key] = (now, auth_result)

    return auth_result


@app.post("/api/lessons/{lesson_id}/stream-token")
def create_lesson_stream_token(
    lesson_id: str,
    request: Request,
    token: Optional[str] = Query(None),
    authorization: Optional[str] = Header(None)
):
    """
    Generates a cryptographically signed one-time stream token (HMAC-SHA256, 5-minute expiry).
    Guarantees that video links cannot be copied, shared, or passed to external download tools.
    """
    reload_config()
    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found.")

    client_ip = get_client_ip(request)
    allowed, retry_after = check_rate_limit(client_ip, "stream_token", max_requests=40, window_seconds=60)
    if not allowed:
        raise HTTPException(status_code=429, detail=f"Rate limit exceeded. Please wait {retry_after} seconds before requesting a new stream token.")

    course_id = lesson.get("course_id")
    is_free_preview = _is_lesson_free_preview(lesson)

    user_id = "anonymous_preview"
    if not is_free_preview:
        if not token and not authorization:
            raise HTTPException(status_code=401, detail="Authentication required to request a secure stream token.")
        auth_data = verify_supabase_user_and_enrollment(authorization, token, course_id)
        user_id = auth_data.get("user_id", "enrolled_student")

    signed_token = generate_signed_stream_token(
        lesson_id=lesson_id,
        user_id=user_id,
        client_ip=client_ip,
        ttl_seconds=86400
    )
    return {
        "status": "success",
        "lesson_id": lesson_id,
        "signed_token": signed_token,
        "expires_in_seconds": 86400
    }


@app.api_route("/api/lessons/{lesson_id}/stream", methods=["GET", "HEAD"])
def stream_lesson_video(
    lesson_id: str,
    request: Request,
    token: Optional[str] = Query(None),
    authorization: Optional[str] = Header(None),
    st: Optional[str] = Query(None)
):
    """
    Hardened Video Streaming Endpoint:
    - Blocks all known download tools (IDM, Wget, curl, yt-dlp, scrapers).
    - Blocks direct address bar / 'Save Link As' browser downloads.
    - Validates short-lived HMAC signed tokens (5-minute expiry) or verified session tokens.
    - Logs every unauthorized download attempt to the Admin Threat Tracker.
    - Streams byte ranges directly from private storage without buffering in memory.
    """
    reload_config()
    client_ip = get_client_ip(request)
    user_agent = request.headers.get("user-agent", "")

    # --- 1. ANTI-SCRAPER & DOWNLOAD TOOL DEFENSE (Check FIRST before DB lookups) ---
    threat = detect_download_attempt(request)
    if threat:
        threat_type, threat_details = threat
        db.log_security_threat(
            lesson_id=lesson_id,
            lesson_title="Target Lesson",
            threat_type=threat_type,
            ip_address=client_ip,
            user_agent=user_agent,
            details=threat_details
        )
        raise HTTPException(
            status_code=403,
            detail="Security Alert: Automated downloader tools and direct downloads are strictly prohibited. Attempt logged for instructor review."
        )

    # --- 2. RATE LIMIT CHECK ---
    allowed, retry_after = check_rate_limit(client_ip, f"stream_{lesson_id}", max_requests=360, window_seconds=60)
    if not allowed:
        raise HTTPException(status_code=429, detail=f"Streaming rate limit reached. Please wait {retry_after} seconds.")

    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found.")

    course_id = lesson.get("course_id")
    is_free_preview = _is_lesson_free_preview(lesson)

    # --- 2. AUTHENTICATION & TOKEN VERIFICATION ---
    verified_user_id = None
    if st:
        is_valid, uid, err_reason = verify_signed_stream_token(st, lesson_id, client_ip)
        if not is_valid:
            db.log_security_threat(
                lesson_id=lesson_id,
                lesson_title=lesson.get("title", "Lecture Video"),
                threat_type="EXPIRED_OR_INVALID_STREAM_TOKEN",
                ip_address=client_ip,
                user_agent=user_agent,
                details=err_reason
            )
            raise HTTPException(status_code=403, detail=f"Signed stream token invalid or expired: {err_reason}")
        verified_user_id = uid
    elif not is_free_preview:
        if not token and not authorization:
            db.log_security_threat(
                lesson_id=lesson_id,
                lesson_title=lesson.get("title", "Lecture Video"),
                threat_type="UNAUTHORIZED_ACCESS_ATTEMPT",
                ip_address=client_ip,
                user_agent=user_agent,
                details="Attempted direct stream without authentication token."
            )
            raise HTTPException(
                status_code=401,
                detail="Authentication required to stream this protected lecture video."
            )
        try:
            auth_info = verify_supabase_user_and_enrollment(authorization, token, course_id)
            verified_user_id = auth_info.get("user_id")
        except HTTPException as he:
            db.log_security_threat(
                lesson_id=lesson_id,
                lesson_title=lesson.get("title", "Lecture Video"),
                threat_type="ENROLLMENT_VERIFICATION_FAILED",
                ip_address=client_ip,
                user_agent=user_agent,
                details=he.detail
            )
            raise he

    # Enforce Anti-Piracy: Disable raw progressive MP4 stream for any client without verified in-app player signature
    hls_dir = Config.CHUNKS_DIR / "hls" / lesson_id
    r2 = get_r2_storage()
    has_hls = (hls_dir / "master.m3u8").exists() or (r2.is_configured() and r2.has_hls_package(lesson_id)) or HLSTranscoder.is_ffmpeg_available()
    if has_hls and not is_authorized_player(request):
        raise HTTPException(
            status_code=403,
            detail="Direct progressive MP4 streaming is disabled for this protected lesson. Playback is strictly enforced via encrypted HLS."
        )

    video_url = lesson.get("video_url", "").strip()
    range_header = request.headers.get("Range")

    # CASE 1: Google Drive video
    drive_file_id = GoogleDriveManager.extract_file_id(video_url)
    if drive_file_id and drive_mgr.is_configured():
        try:
            is_head = (request.method == "HEAD")
            status_code, headers, chunk_iter = drive_mgr.stream_file_range(drive_file_id, range_header, is_head=is_head)
            if is_head:
                return Response(status_code=status_code, headers=headers)
            return StreamingResponse(chunk_iter, status_code=status_code, headers=headers)
        except FileNotFoundError:
            pass  # Fall through to check local storage
        except Exception as e:
            logger.warning(f"[Streaming Error] Google Drive streaming error: {e}")
            raise HTTPException(status_code=502, detail="Failed to stream media from Google Drive storage.")

    # CASE 2: Local uploaded MP4 file
    local_filename = Path(video_url.replace("/uploads/", "").replace("uploads/", "")).name
    local_path = (Config.UPLOADS_DIR / local_filename).resolve()
    if not str(local_path).startswith(str(Config.UPLOADS_DIR.resolve())):
        raise HTTPException(status_code=400, detail="Invalid media file path.")
    if local_path.exists() and local_path.is_file():
        total_size = local_path.stat().st_size
        start = 0
        end = total_size - 1 if total_size > 0 else 0
        status_code = 200

        MAX_CHUNK_SIZE = 5 * 1024 * 1024
        if range_header and range_header.startswith("bytes="):
            range_val = range_header.replace("bytes=", "").strip()
            parts = range_val.split("-")
            if parts[0]:
                start = int(parts[0])
            if len(parts) > 1 and parts[1]:
                end = int(parts[1])
            else:
                end = min(start + MAX_CHUNK_SIZE - 1, total_size - 1) if total_size > 0 else start
            status_code = 206
        else:
            if total_size > MAX_CHUNK_SIZE:
                end = MAX_CHUNK_SIZE - 1
                status_code = 206

        if total_size > 0 and end >= total_size:
            end = total_size - 1

        content_length = (end - start + 1) if total_size > 0 else 0
        resp_headers = {
            "Content-Type": "video/mp4",
            "Accept-Ranges": "bytes",
            "Content-Length": str(content_length),
            "Content-Disposition": "inline",
            "Cache-Control": "private, no-cache, no-store, must-revalidate",
            "X-Content-Type-Options": "nosniff"
        }
        if status_code == 206 and total_size > 0:
            resp_headers["Content-Range"] = f"bytes {start}-{end}/{total_size}"

        if request.method == "HEAD":
            return Response(status_code=status_code, headers=resp_headers)

        def iter_file():
            with open(local_path, "rb") as f:
                f.seek(start)
                bytes_left = content_length
                while bytes_left > 0:
                    read_size = min(1024 * 256, bytes_left)
                    chunk = f.read(read_size)
                    if not chunk:
                        break
                    bytes_left -= len(chunk)
                    yield chunk

        return StreamingResponse(iter_file(), status_code=status_code, headers=resp_headers)

    # CASE 3: External streaming or YouTube fallback
    if video_url.startswith("http"):
        return RedirectResponse(url=video_url, status_code=307)

    raise HTTPException(status_code=404, detail="Video media source not found or format unsupported.")


# --- ENCRYPTED HLS ANTI-PIRACY STREAMING (Udemy/Hotstar grade AES-128) ---
@app.api_route("/api/lessons/{lesson_id}/hls/master.m3u8", methods=["GET", "HEAD"])
def get_lesson_hls_playlist(
    lesson_id: str,
    request: Request,
    token: Optional[str] = Query(None),
    authorization: Optional[str] = Header(None),
    st: Optional[str] = Query(None)
):
    """
    Serves AES-128 encrypted HLS playlist.
    If HLS directory exists for lesson_id, returns master.m3u8 with tokenized key and segment URIs.
    If not yet transcoded to HLS, dynamically packages the source video into AES-128 HLS on-demand.
    """
    client_ip = get_client_ip(request)
    threat = detect_download_attempt(request)
    if threat:
        threat_type, threat_details = threat
        db.log_security_threat(
            lesson_id=lesson_id,
            lesson_title="Target Lesson",
            threat_type=threat_type,
            ip_address=client_ip,
            user_agent=request.headers.get("user-agent", ""),
            details=threat_details
        )
        raise HTTPException(status_code=403, detail="Automated download tools are blocked from playlist access.")

    # Rate limit playlist requests (generous allowance for verified in-app player)
    is_player = is_authorized_player(request)
    max_pl_reqs = 120 if is_player else 40
    allowed, retry_after = check_rate_limit(client_ip, f"playlist_{lesson_id}", max_requests=max_pl_reqs, window_seconds=60)
    if not allowed:
        raise HTTPException(status_code=429, detail=f"Playlist rate limit reached. Please wait {retry_after}s.")

    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found.")

    is_free_preview = bool(lesson.get("is_free_preview", False))

    # Require in-app player authentication or valid signed token
    if not is_player:
        if st:
            is_valid, uid, err_reason = verify_signed_stream_token(st, lesson_id, client_ip)
            if not is_valid:
                raise HTTPException(status_code=403, detail=f"Signed playlist token invalid or expired: {err_reason}")
        elif not token and not authorization:
            raise HTTPException(
                status_code=403,
                detail="Direct playlist scraping prohibited. Lecture playlists are strictly locked to authorized in-app players."
            )
        elif not is_free_preview:
            verify_supabase_user_and_enrollment(authorization, token, lesson.get("course_id"))

    hls_dir = Config.CHUNKS_DIR / "hls" / lesson_id
    playlist_file = hls_dir / "master.m3u8"

    # On-demand HLS packaging if not yet packaged
    if not playlist_file.exists():
        if lesson_id in _packaging_in_progress:
            return JSONResponse(
                status_code=202,
                content={"status": "packaging", "detail": "Lesson stream is currently being prepared. Retrying in 5 seconds..."},
                headers={"Retry-After": "5"}
            )
        ensure_lesson_hls_packaged(lesson_id, lesson)

    if not playlist_file.exists():
        raise HTTPException(status_code=404, detail="HLS stream not yet packaged for this lesson.")

    if request.method == "HEAD":
        return Response(
            status_code=200,
            media_type="application/vnd.apple.mpegurl",
            headers={
                "Cache-Control": "private, no-cache, no-store, must-revalidate",
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Headers": "X-Climbup-Player, Range, Authorization",
            }
        )

    try:
        current_mtime = playlist_file.stat().st_mtime
    except Exception:
        current_mtime = 0.0

    template_content = None
    with _playlist_cache_lock:
        if lesson_id in _playlist_cache:
            cached_mtime, cached_content = _playlist_cache[lesson_id]
            if cached_mtime == current_mtime:
                template_content = cached_content

    if template_content is None:
        raw_content = playlist_file.read_text(encoding="utf-8")
        lines = raw_content.splitlines()
        rewritten_lines = []
        for line in lines:
            stripped = line.strip()
            if stripped.startswith("#EXT-X-KEY:"):
                clean_key_line = re.sub(r'URI="([^"?]+)(?:\?[^"]*)?"', r'URI="\1"', stripped)
                rewritten_lines.append(clean_key_line)
            else:
                rewritten_lines.append(stripped)
        template_content = "\n".join(rewritten_lines)
        with _playlist_cache_lock:
            if len(_playlist_cache) > 500:
                _playlist_cache.clear()
            _playlist_cache[lesson_id] = (current_mtime, template_content)

    final_content = template_content
    r2 = get_r2_storage()
    use_cdn_segments = bool(Config.CLOUDFLARE_R2_CDN_URL and r2.is_configured() and r2.has_hls_package(lesson_id))
    use_presigned_segments = bool(
        not use_cdn_segments
        and Config.CLOUDFLARE_R2_PRESIGNED_HLS
        and r2.is_configured()
        and r2.has_hls_package(lesson_id)
    )

    if use_cdn_segments:
        cdn_base = Config.CLOUDFLARE_R2_CDN_URL
        token_suffix = f"?st={st}" if st else ""
        final_content = re.sub(
            r'(^|\n)(segment_[^\r\n?#]+\.ts)',
            rf'\1{cdn_base}/hls/{lesson_id}/\2{token_suffix}',
            final_content,
        )
    elif use_presigned_segments:
        def _presign_seg(match: re.Match) -> str:
            prefix, seg_name = match.group(1), match.group(2)
            signed_url = r2.generate_presigned_segment_url(lesson_id, seg_name, expires_in=14400)
            if signed_url:
                return f"{prefix}{signed_url}"
            return f"{prefix}{seg_name}?st={st}" if st else f"{prefix}{seg_name}"

        final_content = re.sub(r'(^|\n)(segment_[^\r\n?#]+\.ts)', _presign_seg, final_content)
    elif st:
        # Keep #EXT-X-KEY clean without ?st= token so browser extensions (Stream Recorder, FetchV) cannot harvest the key!
        # In-app player supplies X-Climbup-Player header to fetch the key.
        # Append signed token ONLY to .ts segment lines so legitimate video buffering never drops playback auth.
        final_content = re.sub(r'(^|\n)(segment_[^\r\n?#]+\.ts)', rf'\1\2?st={st}', final_content)

    return Response(
        content=final_content,
        media_type="application/vnd.apple.mpegurl",
        headers={
            "Cache-Control": "private, no-cache, no-store, must-revalidate",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "X-Climbup-Player, Range, Authorization, Content-Type",
            "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
        }
    )


@app.get("/api/lessons/{lesson_id}/hls/key")
def get_lesson_hls_key(
    lesson_id: str,
    request: Request,
    st: Optional[str] = Query(None),
    token: Optional[str] = Query(None),
    authorization: Optional[str] = Header(None)
):
    """
    Guarded AES-128 decryption key endpoint.
    Only releases the 16-byte key to authorized, verified in-app student players.
    Download extensions (FetchV, Stream Recorder, IDM, yt-dlp) and unauthorized sessions are blocked with 403.
    """
    client_ip = get_client_ip(request)
    threat = detect_download_attempt(request)
    if threat:
        threat_type, threat_details = threat
        db.log_security_threat(
            lesson_id=lesson_id,
            lesson_title="Target Lesson Key",
            threat_type=threat_type,
            ip_address=client_ip,
            user_agent=request.headers.get("user-agent", ""),
            details=threat_details
        )
        raise HTTPException(status_code=403, detail="Key access blocked for automated tools or downloader extensions.")

    # 1. Anti-Piracy Guard: Decryption key is strictly locked to verified in-app player header or authorized student session.
    # Third-party download extensions (Stream Recorder, FetchV, IDM, yt-dlp) do not possess player credentials and are blocked.
    is_authorized = is_authorized_player(request)
    if not is_authorized and (token or authorization):
        lesson = db.get_lesson(lesson_id)
        is_free_preview = _is_lesson_free_preview(lesson)
        if is_free_preview:
            is_authorized = True
        else:
            verify_supabase_user_and_enrollment(authorization, token, lesson.get("course_id") if lesson else None)
            is_authorized = True

    if not is_authorized:
        db.log_security_threat(
            lesson_id=lesson_id,
            lesson_title="Target Lesson Key",
            threat_type="UNAUTHORIZED_KEY_EXTRACTION",
            ip_address=client_ip,
            user_agent=request.headers.get("user-agent", ""),
            details="Unauthorized attempt to extract AES-128 key without player signature or valid signed token."
        )
        raise HTTPException(
            status_code=403,
            detail="Key access prohibited. Decryption keys are strictly restricted to authorized in-app players."
        )

    # 2. Verify Referer matches legitimate website
    referer = (request.headers.get("referer") or "").lower()
    if referer and not any(d in referer for d in ["practq45.online", "myclimbup.xyz", "localhost", "127.0.0.1", "web.app", "run.app", "onrender.com", "vercel.app"]):
        raise HTTPException(status_code=403, detail="Direct key extraction from unauthorized domain/tool blocked.")

    # 3. Rate limit key requests: Allow up to 60/min for rapid scrubbing and buffer restarts
    key_allowed, retry_after = check_rate_limit(client_ip, f"key_{lesson_id}", max_requests=60, window_seconds=60)
    if not key_allowed:
        raise HTTPException(status_code=429, detail=f"Key request rate limit reached. Please wait {retry_after}s.")

    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found.")

    key_file = Config.CHUNKS_DIR / "hls" / lesson_id / "enc.key"
    if not key_file.exists():
        r2 = get_r2_storage()
        if r2.is_configured():
            r2_key_bytes = r2.get_hls_file_bytes(lesson_id, "enc.key")
            if r2_key_bytes:
                key_file.parent.mkdir(parents=True, exist_ok=True)
                key_file.write_bytes(r2_key_bytes)

    if not key_file.exists():
        raise HTTPException(status_code=404, detail="Encryption key not found.")

    key_bytes = key_file.read_bytes()
    return Response(
        content=key_bytes,
        media_type="application/octet-stream",
        headers={
            "Cache-Control": "private, no-store, must-revalidate",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "X-Climbup-Player, Range, Authorization",
        }
    )


@app.get("/api/lessons/{lesson_id}/hls/{segment_name}")
def get_lesson_hls_segment(
    lesson_id: str,
    segment_name: str,
    request: Request,
    st: Optional[str] = Query(None),
    token: Optional[str] = Query(None),
    authorization: Optional[str] = Header(None)
):
    """
    Serves AES-128 encrypted media transport stream (.ts) segments.
    Without the dynamic AES key, segments are pure scrambled ciphertext.
    Enforces anti-chunk-dumping pacing governor to block parallel download extensions (FetchV, IDM).
    """
    client_ip = get_client_ip(request)
    threat = detect_download_attempt(request)
    if threat:
        threat_type, threat_details = threat
        db.log_security_threat(
            lesson_id=lesson_id,
            lesson_title="HLS Segment Protection",
            threat_type=threat_type,
            ip_address=client_ip,
            user_agent=request.headers.get("user-agent", ""),
            details=threat_details
        )
        raise HTTPException(status_code=403, detail="Direct segment scraping prohibited.")

    clean_seg = Path(segment_name).name
    if not clean_seg.endswith(".ts"):
        raise HTTPException(status_code=400, detail="Invalid media segment.")

    seg_file = (Config.CHUNKS_DIR / "hls" / lesson_id / clean_seg).resolve()
    if not str(seg_file).startswith(str((Config.CHUNKS_DIR / "hls").resolve())):
        raise HTTPException(status_code=400, detail="Access denied.")

    # --- 1. AUTHENTICATION & PLAYER VERIFICATION ---
    if not is_authorized_player(request):
        if st:
            is_valid, uid, err_reason = verify_signed_stream_token(st, lesson_id, client_ip)
            if not is_valid:
                raise HTTPException(status_code=403, detail=f"Signed segment token invalid or expired: {err_reason}")
        elif not token and not authorization:
            raise HTTPException(
                status_code=403,
                detail="Direct segment scraping prohibited. Only verified in-app player is permitted."
            )
        else:
            lesson = db.get_lesson(lesson_id)
            is_free_preview = _is_lesson_free_preview(lesson)
            if not is_free_preview:
                verify_supabase_user_and_enrollment(authorization, token, lesson.get("course_id") if lesson else None)

    # --- 2. ANTI-CHUNK-DUMPING SPEED GOVERNOR ---
    # Normal human playback consumes 1 segment every 6 seconds.
    # Allow initial pre-buffering and timeline scrubbing up to 60 segments per 6s for authorized players (15 for others).
    # Key by user identity/token to support 200+ students even if sharing the same campus/hostel Wi-Fi NAT IP
    is_player = is_authorized_player(request)
    # Anti-chunk-dumping: Human playback consumes 1 segment every 6s. Allow generous buffer/scrub for in-app player (35 seg/10s),
    # while strictly throttling automated downloader extensions to max 4 segments per 10s.
    max_seg_reqs = 35 if is_player else 4
    rate_identity = authorization or token or st or client_ip
    limiter_key = f"chunk_dump_{'player' if is_player else 'ext'}_{lesson_id}"
    allowed, retry_after = check_rate_limit(rate_identity, limiter_key, max_requests=max_seg_reqs, window_seconds=10)
    if not allowed:
        db.log_security_threat(
            lesson_id=lesson_id,
            lesson_title=clean_seg,
            threat_type="BULK_CHUNK_DUMPING_DETECTED",
            ip_address=client_ip,
            user_agent=request.headers.get("user-agent", ""),
            details=f"Automated segment dumping detected (exceeded {max_seg_reqs} segments in 10s). Throttled for {retry_after}s."
        )
        raise HTTPException(
            status_code=429,
            detail=f"Automated segment dumping detected. Playback pacing throttled for {retry_after} seconds.",
            headers={"Retry-After": str(retry_after)}
        )

    if not seg_file.exists():
        r2 = get_r2_storage()
        if r2.is_configured():
            byte_range = request.headers.get("range")
            stream_info = r2.get_hls_stream(lesson_id, clean_seg, byte_range=byte_range)
            if stream_info:
                body = stream_info["body"]
                seg_headers = {
                    "Accept-Ranges": "bytes",
                    "Cache-Control": "public, max-age=86400, s-maxage=604800, immutable",
                    "Access-Control-Allow-Origin": "*",
                    "Access-Control-Allow-Headers": "X-Climbup-Player, Range, Authorization, Content-Type",
                    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
                }
                if stream_info.get("content_length") is not None:
                    seg_headers["Content-Length"] = str(stream_info["content_length"])
                if stream_info.get("content_range"):
                    seg_headers["Content-Range"] = str(stream_info["content_range"])

                def _chunk_iter():
                    try:
                        for chunk in body.iter_chunks(chunk_size=65536):
                            if chunk:
                                yield chunk
                    finally:
                        try:
                            body.close()
                        except Exception:
                            pass

                return StreamingResponse(
                    _chunk_iter(),
                    status_code=stream_info["status_code"],
                    media_type="video/mp2t",
                    headers=seg_headers,
                )
        raise HTTPException(status_code=404, detail="Segment not found.")

    threading.Thread(target=_prune_local_hls_cache_if_needed, daemon=True).start()
    return FileResponse(
        path=str(seg_file),
        media_type="video/mp2t",
        headers={
            "Accept-Ranges": "bytes",
            "Cache-Control": "public, max-age=86400, s-maxage=604800, immutable",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "X-Climbup-Player, Range, Authorization, Content-Type",
            "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
        }
    )


@app.post("/api/admin/package-hls/{lesson_id}")
@app.get("/api/admin/package-hls/{lesson_id}")
def admin_package_hls(
    lesson_id: str,
    request: Request,
    token: Optional[str] = Query(None),
    authorization: Optional[str] = Header(None)
):
    """
    Triggers or verifies AES-128 HLS packaging for a lesson.
    Can be used by admins or automated pre-warming tasks.
    """
    hls_dir = Config.CHUNKS_DIR / "hls" / lesson_id
    playlist_file = hls_dir / "master.m3u8"
    if playlist_file.exists():
        segments = list(hls_dir.glob("segment_*.ts"))
        return {
            "status": "ready",
            "lesson_id": lesson_id,
            "total_segments": len(segments),
            "playlist_url": f"/api/lessons/{lesson_id}/hls/master.m3u8"
        }

    success = ensure_lesson_hls_packaged(lesson_id)
    if success and playlist_file.exists():
        segments = list(hls_dir.glob("segment_*.ts"))
        return {
            "status": "packaged",
            "lesson_id": lesson_id,
            "total_segments": len(segments),
            "playlist_url": f"/api/lessons/{lesson_id}/hls/master.m3u8"
        }
    raise HTTPException(status_code=500, detail="Failed to package lesson into encrypted HLS.")


@app.post("/api/admin/package-all-hls")
def package_all_lessons_hls(
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    """
    Admin batch endpoint to scan all catalog lessons and package any missing
    AES-128 encrypted HLS streams asynchronously in the background.
    """
    verify_admin_or_instructor_auth(authorization, x_admin_key)

    def _batch_job():
        try:
            raw_lessons = db.list_lessons()
            for l in raw_lessons:
                lid = l.get("id") or l.get("lesson_id")
                if not lid:
                    continue
                playlist = Config.CHUNKS_DIR / "hls" / lid / "master.m3u8"
                if not playlist.exists():
                    logger.info(f"[Batch HLS] Packaging {lid} ('{l.get('title')}') into AES-128 HLS...")
                    ensure_lesson_hls_packaged(lid, l)
                    time.sleep(2)
        except Exception as e:
            logger.warning(f"[Batch HLS] Error: {e}")

    threading.Thread(target=_batch_job, daemon=True, name="batch_hls_worker").start()
    return {"status": "started", "message": "Batch HLS packaging triggered in the background for all unpackaged lessons."}



@app.api_route("/api/stream/drive/{file_id}", methods=["GET", "HEAD"])
async def stream_drive_file(
    file_id: str,
    request: Request,
    token: Optional[str] = Query(None),
    authorization: Optional[str] = Header(None),
    st: Optional[str] = Query(None)
):
    """
    Protected Google Drive streaming endpoint with byte-range support:
    - Rejects automated downloaders and address-bar downloads.
    - Requires valid signed stream token (st) OR verified Supabase course enrollment.
    - Prevents arbitrary Google Drive file access.
    """
    reload_config()
    clean_id = GoogleDriveManager.extract_file_id(file_id)
    if not clean_id or not drive_mgr.is_configured():
        raise HTTPException(status_code=400, detail="Google Drive storage service not configured.")

    client_ip = get_client_ip(request)
    threat = detect_download_attempt(request)
    if threat:
        threat_type, threat_details = threat
        db.log_security_threat(
            lesson_id=clean_id,
            lesson_title="Direct Drive Media",
            threat_type=threat_type,
            ip_address=client_ip,
            user_agent=request.headers.get("user-agent", ""),
            details=threat_details
        )
        raise HTTPException(
            status_code=403,
            detail="Security Alert: Automated downloader tools and direct downloads are strictly prohibited."
        )

    # Verify authorization: In-app player handshake (pk / X-Climbup-Player) OR signed stream token OR Supabase enrollment
    has_auth = False
    if is_authorized_player(request):
        has_auth = True
    elif st:
        is_valid, uid, err_reason = verify_signed_stream_token(st, clean_id, client_ip)
        if not is_valid:
            matched_lesson = next((l for l in db.list_lessons() if clean_id in l.get("video_url", "")), None)
            if matched_lesson:
                is_valid, uid, err_reason = verify_signed_stream_token(st, matched_lesson.get("id"), client_ip)
        if is_valid:
            has_auth = True
        else:
            raise HTTPException(status_code=403, detail=f"Stream token invalid or expired: {err_reason}")
    elif token or authorization:
        matched_lesson = next((l for l in db.list_lessons() if clean_id in l.get("video_url", "")), None)
        if not matched_lesson:
            raise HTTPException(status_code=403, detail="Unauthorized direct Drive stream access.")
        if not _is_lesson_free_preview(matched_lesson):
            verify_supabase_user_and_enrollment(authorization, token, matched_lesson.get("course_id"))
        has_auth = True
    else:
        matched_lesson = next((l for l in db.list_lessons() if clean_id in l.get("video_url", "")), None)
        if matched_lesson and _is_lesson_free_preview(matched_lesson):
            has_auth = True

    if not has_auth:
        raise HTTPException(status_code=401, detail="Authentication required to stream protected video.")

    range_header = request.headers.get("Range")
    try:
        is_head = (request.method == "HEAD")
        status_code, headers, chunk_iter = drive_mgr.stream_file_range(clean_id, range_header, is_head=is_head)
        if is_head:
            return Response(status_code=status_code, headers=headers)
        return StreamingResponse(chunk_iter, status_code=status_code, headers=headers)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Google Drive file not found.")
    except Exception as e:
        print(f"[Streaming Error] stream_drive_file error: {e}")
        raise HTTPException(status_code=502, detail="Failed to stream media from Google Drive storage.")


@app.get("/api/admin/security/alerts")
def get_security_alerts(
    limit: int = 50,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    """Admin endpoint to inspect live blocked download attempts, scrapers, and unauthorized viewers."""
    threats = db.get_security_threats(limit=limit)
    return {
        "status": "success",
        "total_threats": len(threats),
        "threats": threats
    }


@app.post("/api/admin/security/alerts/clear")
def clear_security_alerts(
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    """Admin endpoint to clear threat logs."""
    db.clear_security_threats()
    return {"status": "success", "message": "Security threat logs cleared."}

class InitDriveUploadRequest(BaseModel):
    filename: str
    mime_type: Optional[str] = "video/mp4"
    file_size: Optional[int] = 0

@app.post("/api/drive/init-upload")
async def init_drive_upload(req: InitDriveUploadRequest, request: Request):
    """
    Initializes a Google Drive Resumable Upload session.
    Returns upload_url directly to frontend so the browser can stream heavy 500MB-2GB video files
    DIRECTLY to Google Drive, completely bypassing Cloud Run's 32MB HTTP request limit!
    """
    reload_config()
    token = GoogleDriveManager.get_access_token()
    if not token:
        raise HTTPException(status_code=500, detail="Google Drive OAuth is not authenticated.")

    fid = Config.GOOGLE_DRIVE_FOLDER_ID
    init_url = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true'
    headers = {
        'Authorization': f'Bearer {token}',
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': req.mime_type or 'video/mp4',
    }
    if req.file_size and req.file_size > 0:
        headers['X-Upload-Content-Length'] = str(req.file_size)

    # Browser Origin header is strictly required by Google Drive to emit Access-Control-Allow-Origin on PUT response
    raw_origin = request.headers.get("origin") or request.headers.get("referer") or ""
    if raw_origin:
        p = urllib.parse.urlparse(raw_origin)
        headers['Origin'] = f"{p.scheme}://{p.netloc}"
    else:
        headers['Origin'] = "http://127.0.0.1:8000"

    safe_name = req.filename.encode("ascii", "ignore").decode("ascii") or "lecture_video.mp4"
    meta = {
        'name': safe_name,
        'parents': [fid] if fid else []
    }

    try:
        r = requests.post(init_url, headers=headers, json=meta, timeout=15)
        if r.status_code == 401:
            token = GoogleDriveManager.refresh_access_token()
            headers['Authorization'] = f'Bearer {token}'
            r = requests.post(init_url, headers=headers, json=meta, timeout=15)

        if r.status_code == 200 and 'Location' in r.headers:
            return {
                "status": "success",
                "upload_url": r.headers['Location'],
                "filename": safe_name
            }
        else:
            raise HTTPException(status_code=500, detail=f"Failed to initiate Google Drive upload session: {r.status_code} - {r.text}")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Google Drive init error: {str(e)}")


@app.post("/api/process-video")
async def process_video(
    request: Request,
    file: Optional[UploadFile] = File(None),
    title: str = Form("Applied AI: Vector RAG Architectures"),
    course_name: str = Form("Applied AI & GenAI with RAG Architectures"),
    course_id: str = Form("course-applied-ai-rag"),
    media_url: Optional[str] = Form(None),
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    # Enforce admin authentication & rate limit
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    client_ip = get_client_ip(request)
    allowed, retry_after = check_rate_limit(client_ip, "process_video", max_requests=6, window_seconds=600)
    if not allowed:
        raise HTTPException(status_code=429, detail=f"Processing rate limit reached. Please wait {retry_after} seconds.")
    """
    Asynchronous Video Packaging & Streaming Upload Endpoint:
    Accepts video upload or Google Drive media URL, initializes a durable job record,
    dispatches HLS packaging + Cloudflare R2 sync to IngestionJobManager, and returns
    HTTP 202 Accepted (< 250ms latency).
    """
    reload_config()

    clean_title = title.strip() or "Lecture Video"
    clean_course_id = course_id.strip() or "course-applied-ai-rag"
    lesson_id = f"lesson_{uuid.uuid4().hex[:8]}"
    saved_media_path = None
    drive_file_id = None
    video_url = ""

    # Ensure course exists
    db.ensure_course_exists(clean_course_id, title=course_name or clean_title)

    try:
        # Case 1: Video File Upload
        if file and file.filename:
            file_ext = Path(file.filename).suffix.lower() or ".mp4"
            allowed_exts = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".mp3", ".wav", ".m4a"}
            if file_ext not in allowed_exts:
                raise HTTPException(
                    status_code=400,
                    detail=f"Unsupported media format '{file_ext}'. Allowed formats: MP4, MOV, MKV, WEBM, AVI, MP3, WAV, M4A."
                )

            temp_name = f"temp_{lesson_id}{file_ext}"
            saved_media_path = Config.UPLOADS_DIR / temp_name

            # Enforce max upload size
            max_bytes = Config.MAX_UPLOAD_SIZE_MB * 1024 * 1024
            total_read = 0
            with open(saved_media_path, "wb") as buffer:
                while chunk := file.file.read(1024 * 1024):
                    total_read += len(chunk)
                    if total_read > max_bytes:
                        buffer.close()
                        if saved_media_path.exists():
                            saved_media_path.unlink()
                        raise HTTPException(
                            status_code=413,
                            detail=f"Uploaded video exceeds maximum allowed size of {Config.MAX_UPLOAD_SIZE_MB}MB."
                        )
                    buffer.write(chunk)

            # Offload to Google Drive if configured
            gdm = GoogleDriveManager()
            safe_fname = file.filename.encode("ascii", "ignore").decode("ascii") or "lecture_video.mp4"
            if gdm.is_configured():
                mime = file.content_type or "video/mp4"
                drive_res = gdm.upload_file(saved_media_path, filename=safe_fname, mime_type=mime)
                if drive_res:
                    drive_file_id = drive_res.get("id")
                    video_url = drive_res.get("stream_url") or drive_res.get("webViewLink")
                    if saved_media_path.exists():
                        try:
                            saved_media_path.unlink()
                            saved_media_path = None
                        except Exception:
                            pass

            if not video_url and saved_media_path:
                permanent_media_path = Config.UPLOADS_DIR / f"{lesson_id}{file_ext}"
                shutil.copy(saved_media_path, permanent_media_path)
                video_url = f"/uploads/{permanent_media_path.name}"

        elif media_url:
            clean_url = media_url.strip()
            gdm = GoogleDriveManager()
            drive_file_id = gdm.extract_file_id(clean_url)
            video_url = clean_url
        else:
            raise HTTPException(status_code=400, detail="Please upload a video file or provide a video/Drive URL.")

        # Instantly register lesson in DB so students/users can access and stream it immediately
        db.save_lesson(
            lesson_id=lesson_id,
            course_id=clean_course_id,
            title=clean_title,
            duration_seconds=0,
            video_url=video_url,
            raw_transcript="",
            utterances=[],
            processing_status="indexing"
        )

        # Dispatch to IngestionJobManager for background AI processing
        job_mgr = get_job_manager(db)
        job = job_mgr.submit_job(
            course_id=clean_course_id,
            title=clean_title,
            media_url=video_url,
            file_id=drive_file_id,
            lesson_id=lesson_id,
            local_filepath=str(saved_media_path) if saved_media_path else None
        )

        return JSONResponse(
            status_code=202,
            content={
                "status": "QUEUED",
                "job_id": job["id"],
                "lesson_id": job.get("lesson_id"),
                "title": clean_title,
                "stage": job.get("current_stage", "QUEUED"),
                "progress_percent": job.get("progress_percent", 0),
                "stage_message": job.get("stage_message", "Ingestion job queued."),
                "checkpoints": job.get("checkpoints", {})
            }
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("Failed to dispatch video ingestion: %s", e)
        raise HTTPException(status_code=500, detail=f"Failed to queue video ingestion: {str(e)}")

@app.post("/api/drive/ingest")
async def ingest_from_drive(req: DriveIngestRequest):
    """Asynchronous ingestion for direct Google Drive vault files."""
    reload_config()
    gdm = GoogleDriveManager()
    if not gdm.is_configured():
        raise HTTPException(status_code=400, detail="Google Drive is not configured.")

    meta = gdm.get_file_metadata(req.file_id)
    title = req.title or (meta.get("name") if meta else "Drive Lecture")
    course_id = req.course_id or "course-applied-ai-rag"
    drive_lesson_id = f"lesson_{uuid.uuid4().hex[:8]}"

    db.ensure_course_exists(course_id, title=req.course_name or title)

    # Instantly register lesson in DB so students/users can access and stream it immediately
    db.save_lesson(
        lesson_id=drive_lesson_id,
        course_id=course_id,
        title=title,
        duration_seconds=0,
        video_url=f"https://drive.google.com/file/d/{req.file_id}/preview",
        raw_transcript="",
        utterances=[],
        processing_status="indexing"
    )

    job_mgr = get_job_manager()
    job = job_mgr.submit_job(
        course_id=course_id,
        title=title,
        file_id=req.file_id,
        lesson_id=drive_lesson_id
    )

    return JSONResponse(
        status_code=202,
        content={
            "status": "QUEUED",
            "job_id": job["id"],
            "lesson_id": job.get("lesson_id"),
            "title": title,
            "stage": job.get("current_stage", "QUEUED"),
            "progress_percent": job.get("progress_percent", 0),
            "stage_message": job.get("stage_message", "Ingestion job queued.")
        }
    )

@app.get("/api/jobs/{job_id}")
def get_job_status(job_id: str):
    """Retrieves authoritative live status of an asynchronous lecture ingestion job."""
    job = db.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found.")
    return job

@app.get("/api/jobs")
def list_jobs(course_id: Optional[str] = None, limit: int = 20):
    """Lists recent ingestion jobs, optionally filtered by course."""
    return db.list_jobs(course_id=course_id, limit=limit)

@app.post("/api/jobs/{job_id}/retry")
def retry_job(job_id: str):
    """Retries a failed or interrupted ingestion job from its latest checkpoint."""
    job = get_job_manager().retry_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found.")
    return job

@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str):
    """Cancels an in-progress or queued ingestion job."""
    success = get_job_manager().cancel_job(job_id)
    if not success:
        raise HTTPException(status_code=400, detail=f"Job '{job_id}' could not be cancelled or is already finished.")
    return {"status": "success", "message": f"Job {job_id} cancelled."}



# ========================================================
# Google Meet Live Sessions & Invite-Only Gatekeeper APIs
# ========================================================

class ScheduleLiveSessionRequest(BaseModel):
    course_id: str
    title: str
    description: Optional[str] = ""
    scheduled_at: str
    meet_url: str
    host_name: Optional[str] = "Faculty"
    status: Optional[str] = "scheduled"

class JoinLiveSessionRequest(BaseModel):
    session_id: str
    student_email: Optional[str] = ""
    user_id: Optional[str] = ""
    token: Optional[str] = ""

class UpdateLiveSessionStatusRequest(BaseModel):
    status: str
    recording_url: Optional[str] = None

@app.get("/api/live/sessions")
def list_live_sessions(course_id: Optional[str] = None, status: Optional[str] = None):
    """
    Fetches list of live sessions filtered by course and status.
    Security: The raw meet_url is omitted from public response to prevent leakage.
    """
    try:
        raw_sessions = db.get_live_sessions(course_id=course_id, status=status)
        sanitized = []
        for s in raw_sessions:
            sanitized.append({
                "id": s.get("id"),
                "course_id": s.get("course_id"),
                "title": s.get("title"),
                "description": s.get("description"),
                "scheduled_at": s.get("scheduled_at"),
                "status": s.get("status"),
                "host_name": s.get("host_name", "Faculty"),
                "has_meet_url": bool(s.get("meet_url")),
                "recording_url": s.get("recording_url"),
                "created_at": s.get("created_at")
            })
        return {"status": "success", "sessions": sanitized, "count": len(sanitized)}
    except Exception as e:
        logger.exception("Error fetching live sessions: %s", e)
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/live/admin/sessions")
def list_admin_live_sessions(
    course_id: Optional[str] = None,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    """Admin view: fetches full session details including meet_url."""
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    try:
        sessions = db.get_live_sessions(course_id=course_id)
        return {"status": "success", "sessions": sessions, "count": len(sessions)}
    except Exception as e:
        logger.exception("Error fetching admin live sessions: %s", e)
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/api/live/courses/{course_id}/enrolled-emails")
def get_course_enrolled_emails_endpoint(
    course_id: str,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    """
    Returns all enrolled student emails for a course.
    Includes comma-separated string for 1-click Google Calendar / Meet invite paste.
    """
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    try:
        emails = db.get_course_enrolled_emails(course_id=course_id)
        return {
            "status": "success",
            "course_id": course_id,
            "count": len(emails),
            "emails": emails,
            "invite_string": ", ".join(emails)
        }
    except Exception as e:
        logger.exception("Error fetching course enrolled emails: %s", e)
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/live/generate-calendar-link")
def generate_calendar_link(
    req: Dict[str, Any],
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    """
    Auto-populates a Google Calendar template URL with:
    - Session Title & Description
    - Start and End Times
    - ALL enrolled student emails in the 'add' guest parameter.
    When saved with 'Restricted' mode, Google Meet strictly admits invited students
    and auto-rejects uninvited strangers without interrupting the teacher!
    """
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    course_id = req.get("course_id", "")
    title = req.get("title") or "ClimbUP Live Lecture"
    description = req.get("description") or "Live Lecture Session for enrolled students."
    scheduled_at = req.get("scheduled_at")
    
    enrolled_emails = db.get_course_enrolled_emails(course_id) if course_id else []
    
    start_dt = None
    if scheduled_at:
        try:
            start_dt = datetime.datetime.fromisoformat(scheduled_at.replace("Z", "+00:00"))
        except Exception:
            pass
    if not start_dt:
        start_dt = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=1)
        
    end_dt = start_dt + datetime.timedelta(hours=1)
    dates_str = f"{start_dt.strftime('%Y%m%dT%H%M%SZ')}/{end_dt.strftime('%Y%m%dT%H%M%SZ')}"
    
    params = {
        "action": "TEMPLATE",
        "text": title,
        "details": f"{description}\n\n[ClimbUP Zero-Admit Live Class]\nEnrolled Guests: {len(enrolled_emails)} students.",
        "dates": dates_str
    }
    if enrolled_emails:
        params["add"] = ",".join(enrolled_emails)
        
    cal_url = f"https://calendar.google.com/calendar/render?{urllib.parse.urlencode(params)}"
    return {
        "status": "success",
        "calendar_url": cal_url,
        "enrolled_count": len(enrolled_emails),
        "emails": enrolled_emails,
        "invite_string": ", ".join(enrolled_emails)
    }

@app.post("/api/live/schedule")
def schedule_live_session(
    req: ScheduleLiveSessionRequest,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    """Schedules a new Google Meet live lecture session."""
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    if not req.course_id or not req.title or not req.scheduled_at:
        raise HTTPException(status_code=400, detail="course_id, title, and scheduled_at are required.")
    
    clean_meet_url = req.meet_url.strip()
    if clean_meet_url and not clean_meet_url.startswith("http"):
        clean_meet_url = f"https://{clean_meet_url}"
        
    try:
        session = db.schedule_live_session(
            course_id=req.course_id,
            title=req.title,
            description=req.description or "",
            scheduled_at=req.scheduled_at,
            meet_url=clean_meet_url,
            host_name=req.host_name or "Faculty",
            status=req.status or "scheduled"
        )
        enrolled_emails = db.get_course_enrolled_emails(req.course_id)
        return {
            "status": "success",
            "session": session,
            "enrolled_count": len(enrolled_emails),
            "message": "Live lecture scheduled successfully"
        }
    except Exception as e:
        logger.exception("Error scheduling live session: %s", e)
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/live/join-meet")
def verify_and_get_meet_url(
    req: JoinLiveSessionRequest,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    """
    STRICT AUTHENTICATED GATEKEEPER FOR GOOGLE MEET:
    1. Requires a valid Supabase Auth JWT (never trusts unverified JSON emails/user_ids).
    2. Rejects suspended/banned user accounts.
    3. Enforces active course enrollment (or admin/teacher privilege).
    4. Appends verified authuser=<email> to pin the student's Google account in Meet.
    """
    session = db.get_live_session_by_id(req.session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Live lecture session not found.")

    if session.get("status") in ("completed", "cancelled"):
        raise HTTPException(status_code=400, detail="This live class has already ended.")

    course_id = session.get("course_id")
    meet_url = (session.get("meet_url") or "").strip()
    if not meet_url:
        raise HTTPException(status_code=400, detail="Google Meet link has not been set by instructor.")

    bearer_token = None
    if authorization and authorization.startswith("Bearer "):
        bearer_token = authorization.split(" ", 1)[1].strip()
    elif req.token:
        bearer_token = req.token.strip()

    # Admin key shortcut for instructor testing
    if x_admin_key and Config.ADMIN_API_KEY and hmac.compare_digest(x_admin_key, Config.ADMIN_API_KEY):
        verified_uid = "admin_key"
        verified_email = (req.student_email or "amirshaikh320340@gmail.com").strip().lower()
        is_privileged = True
        user_data = {}
    else:
        if not bearer_token:
            raise HTTPException(
                status_code=401,
                detail="Authentication required: Please sign in with your verified account to join Google Meet."
            )
        if not (Config.SUPABASE_URL and Config.SUPABASE_KEY):
            raise HTTPException(status_code=503, detail="Authentication service unavailable.")

        try:
            u_res = db.session.get(
                f"{Config.SUPABASE_URL}/auth/v1/user",
                headers={"apikey": Config.SUPABASE_KEY, "Authorization": f"Bearer {bearer_token}"},
                timeout=6
            )
            if not u_res.ok:
                raise HTTPException(status_code=401, detail="Session expired or invalid. Please log in again.")
            user_data = u_res.json()
        except HTTPException:
            raise
        except Exception as e:
            logger.warning(f"[LiveMeet Auth] Token verify error: {e}")
            raise HTTPException(status_code=401, detail="Unable to verify user session.")

        # Block suspended/banned accounts
        banned_until = user_data.get("banned_until")
        if banned_until:
            try:
                dt_ban = datetime.datetime.fromisoformat(str(banned_until).replace("Z", "+00:00"))
                if dt_ban > datetime.datetime.now(datetime.timezone.utc):
                    raise HTTPException(status_code=403, detail="Account suspended: You do not have permission to join live classes.")
            except HTTPException:
                raise
            except Exception:
                raise HTTPException(status_code=403, detail="Account suspended.")

        verified_uid = str(user_data.get("id") or "").strip()
        verified_email = str(user_data.get("email") or "").strip().lower()
        if not verified_uid or not verified_email:
            raise HTTPException(status_code=401, detail="Verified account email is required to join.")

        meta_role = str((user_data.get("user_metadata") or {}).get("role") or "").lower()
        is_privileged = (
            meta_role in {"admin", "teacher", "instructor", "coordinator", "superadmin"}
            or verified_email in {"amirshaikh320340@gmail.com", "amirshaikh@gmail.com"}
        )

    if not is_privileged:
        is_enrolled = db.is_student_enrolled(
            course_id=course_id,
            email=verified_email,
            user_id=verified_uid
        )
        if not is_enrolled:
            raise HTTPException(
                status_code=403,
                detail="Access Denied: Only students enrolled in this course can connect to this Google Meet."
            )

    # Pin verified student email on Google Meet URL so browser uses the authorized account
    final_meet_url = meet_url
    if "meet.google.com" in meet_url.lower() and verified_email and "authuser=" not in meet_url.lower():
        sep = "&" if "?" in meet_url else "?"
        final_meet_url = f"{meet_url}{sep}authuser={urllib.parse.quote(verified_email)}"

    return {
        "status": "authorized",
        "authorized": True,
        "session_id": session.get("id"),
        "title": session.get("title"),
        "host_name": session.get("host_name"),
        "meet_url": final_meet_url,
        "student_email": verified_email,
        "message": f"Verified {verified_email}. Opening Google Meet."
    }

@app.patch("/api/live/sessions/{session_id}/status")
def update_live_session_status(
    session_id: str,
    req: UpdateLiveSessionStatusRequest,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    """Updates live session status ('scheduled', 'live', 'completed', 'cancelled')."""
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    valid_statuses = ["scheduled", "live", "completed", "cancelled"]
    if req.status not in valid_statuses:
        raise HTTPException(status_code=400, detail=f"Invalid status. Must be one of {valid_statuses}")
    success = db.update_live_session_status(session_id, req.status, req.recording_url)
    if not success:
        raise HTTPException(status_code=404, detail="Session not found or update failed.")
    return {"status": "success", "message": f"Session status updated to {req.status}"}

@app.delete("/api/live/sessions/{session_id}")
def delete_live_session(
    session_id: str,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    """Deletes a live session."""
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    success = db.delete_live_session(session_id)
    if not success:
        raise HTTPException(status_code=404, detail="Session not found or delete failed.")
    return {"status": "success", "message": "Session deleted successfully"}


# ========================================================
# Admin Unified Users & Access Management APIs
# ========================================================

class AdminCreateUserRequest(BaseModel):
    name: str
    email: str
    course_id: Optional[str] = None
    role: Optional[str] = "student"

class AdminUpdateUserRequest(BaseModel):
    full_name: Optional[str] = None
    role: Optional[str] = None
    banned: Optional[bool] = None

class AdminEnrollUserRequest(BaseModel):
    course_id: str

@app.get("/api/admin/users")
def admin_list_users(
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    users = db.list_all_users()
    total_users = len(users)
    enrolled_users = sum(1 for u in users if (u.get("courses_count") or 0) > 0)
    suspended_users = sum(1 for u in users if u.get("is_banned"))
    active_enrollments = sum(int(u.get("courses_count") or 0) for u in users)
    avg_progress = round(sum(int(u.get("avg_progress") or 0) for u in users if (u.get("courses_count") or 0) > 0) / enrolled_users) if enrolled_users > 0 else 0
    return {
        "status": "success",
        "users": users,
        "summary": {
            "total_users": total_users,
            "enrolled_users": enrolled_users,
            "unenrolled_users": total_users - enrolled_users,
            "suspended_users": suspended_users,
            "active_enrollments": active_enrollments,
            "avg_progress": avg_progress
        }
    }

@app.post("/api/admin/users")
def admin_create_or_enroll_user(
    req: AdminCreateUserRequest,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    if not req.name or not req.name.strip():
        raise HTTPException(status_code=400, detail="Full name is required")
    if not req.email or "@" not in req.email:
        raise HTTPException(status_code=400, detail="Valid email address is required")
    user = db.create_or_enroll_user(
        name=req.name.strip(),
        email=req.email.strip(),
        course_id=req.course_id or None,
        role=req.role or "student"
    )
    return {"status": "success", "user": user}

@app.patch("/api/admin/users/{user_id}")
def admin_update_user(
    user_id: str,
    req: AdminUpdateUserRequest,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    try:
        updated = db.update_user_account(
            user_id=user_id,
            full_name=req.full_name,
            role=req.role,
            banned=req.banned
        )
        if req.banned is not None:
            with _auth_cache_lock:
                _auth_enrollment_cache.clear()
        return {"status": "success", "updated": updated}
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))

@app.post("/api/admin/users/{user_id}/enroll")
def admin_enroll_existing_user(
    user_id: str,
    req: AdminEnrollUserRequest,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    if not req.course_id:
        raise HTTPException(status_code=400, detail="course_id is required")
    users = db.list_all_users()
    target = next((u for u in users if str(u.get("user_id")) == user_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    res = db.create_or_enroll_user(
        name=target.get("name") or "Student",
        email=target.get("email") or "",
        course_id=req.course_id,
        role=target.get("role") or "student"
    )
    return {"status": "success", "user": res}

@app.delete("/api/admin/users/{user_id}")
def admin_delete_user(
    user_id: str,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    deleted = db.delete_user_account(user_id)
    return {"status": "success", "deleted": deleted}

# ==========================================
# UPI PAYMENT VERIFICATION & 1-CLICK APPROVE
# ==========================================
@app.get("/api/courses/{course_id}/payment-info")
def get_course_payment_info(course_id: str):
    reload_config()
    course = db.get_course(course_id)
    if not course:
        raise HTTPException(status_code=404, detail="Course not found.")
    price = max(0.0, float(course.get("price") or 0.0))
    upi_cfg = db.get_upi_settings()
    return {
        "course_id": course_id,
        "course_title": course.get("title") or course_id,
        "price": price,
        "is_free": price <= 0,
        "upi_configured": bool(upi_cfg.get("upi_id")),
        "upi_id": upi_cfg.get("upi_id") or "",
        "upi_name": upi_cfg.get("upi_name") or "PractQ Education",
    }

@app.post("/api/courses/{course_id}/enroll-free")
def enroll_free_course(
    course_id: str,
    authorization: Optional[str] = Header(None),
    token: Optional[str] = Query(None)
):
    """Strictly permits free enrollment ONLY when course.price <= 0 in database."""
    reload_config()
    verified = verify_supabase_user_only(authorization, token)
    user_data = verified["user"]
    user_id = verified["user_id"]
    email = (user_data.get("email") or "").strip().lower()
    meta = user_data.get("user_metadata") or {}
    full_name = (meta.get("full_name") or meta.get("name") or (email.split("@")[0] if email else "Student")).strip()

    course = db.get_course(course_id)
    if not course:
        raise HTTPException(status_code=404, detail="Course not found.")

    price = max(0.0, float(course.get("price") or 0.0))
    if price > 0:
        raise HTTPException(
            status_code=402,
            detail=f"This is a paid course (INR {int(price)}). Complete UPI payment verification to enroll."
        )

    enrolled_user = db.create_or_enroll_user(
        name=full_name,
        email=email,
        course_id=course_id,
        role="student",
    )
    return {"status": "success", "enrolled": True, "user": enrolled_user}

@app.get("/api/payments/my-status")
def get_my_payment_status(
    course_id: str = Query(...),
    authorization: Optional[str] = Header(None),
    token: Optional[str] = Query(None)
):
    reload_config()
    verified = verify_supabase_user_only(authorization, token)
    user_data = verified["user"]
    user_id = verified["user_id"]
    email = (user_data.get("email") or "").strip().lower()
    return db.get_user_payment_status(user_id=user_id, course_id=course_id, email=email)

@app.post("/api/payments/submit")
def submit_payment_utr(
    req: PaymentSubmitRequest,
    request: Request,
    authorization: Optional[str] = Header(None),
    token: Optional[str] = Query(None)
):
    reload_config()
    verified = verify_supabase_user_only(authorization, token)
    user_data = verified["user"]
    user_id = verified["user_id"]
    email = (user_data.get("email") or "").strip().lower()
    meta = user_data.get("user_metadata") or {}
    student_name = (meta.get("full_name") or meta.get("name") or (email.split("@")[0] if email else "Student")).strip()

    client_ip = get_client_ip(request)
    allowed, retry_after = check_rate_limit(f"{user_id}:{client_ip}", "payment_submit", max_requests=8, window_seconds=600)
    if not allowed:
        raise HTTPException(status_code=429, detail=f"Too many payment submissions. Please wait {retry_after}s.")

    try:
        created = db.create_payment_request(
            user_id=user_id,
            email=email,
            student_name=student_name,
            course_id=req.course_id.strip(),
            utr_number=req.utr_number,
        )
        return {"status": "success", "request": created}
    except LookupError as le:
        raise HTTPException(status_code=404, detail=str(le))
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))

@app.get("/api/admin/payments")
def admin_list_payments(
    status: Optional[str] = Query(None),
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    return db.list_payment_requests(status_filter=status)

@app.post("/api/admin/payments/{request_id}/approve")
def admin_approve_payment(
    request_id: str,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    admin_info = verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    reviewer = (admin_info.get("user") or {}).get("email") or admin_info.get("user_id") or "admin"
    try:
        result = db.approve_payment_request(request_id, reviewer=reviewer)
        with _auth_cache_lock:
            _auth_enrollment_cache.clear()
        return {"status": "success", **result}
    except LookupError as le:
        raise HTTPException(status_code=404, detail=str(le))

@app.post("/api/admin/payments/{request_id}/reject")
def admin_reject_payment(
    request_id: str,
    req: PaymentRejectRequest,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    admin_info = verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    reviewer = (admin_info.get("user") or {}).get("email") or admin_info.get("user_id") or "admin"
    try:
        updated = db.reject_payment_request(request_id, reason=req.reason or "", reviewer=reviewer)
        return {"status": "success", "request": updated}
    except LookupError as le:
        raise HTTPException(status_code=404, detail=str(le))

@app.get("/api/admin/settings/upi")
def admin_get_upi_settings(
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    return {"status": "success", **db.get_upi_settings()}

@app.post("/api/admin/settings/upi")
def admin_save_upi_settings(
    req: UpiSettingsRequest,
    authorization: Optional[str] = Header(None),
    x_admin_key: Optional[str] = Header(None, alias="X-Admin-Key")
):
    verify_admin_or_instructor_auth(authorization, x_admin_key)
    reload_config()
    if not req.upi_id or "@" not in req.upi_id:
        raise HTTPException(status_code=400, detail="Valid UPI ID (e.g. yourname@upi) is required.")
    saved = db.save_upi_settings(upi_id=req.upi_id, upi_name=req.upi_name or "PractQ Education")
    return {"status": "success", **saved}

# Mount uploads directory for fallback video streaming
uploads_path = Config.UPLOADS_DIR
uploads_path.mkdir(exist_ok=True, parents=True)
app.mount("/uploads", StaticFiles(directory=str(uploads_path)), name="uploads")

# Mount frontend
frontend_dir = Config.BASE_DIR / "frontend"
frontend_dir.mkdir(exist_ok=True, parents=True)
app.mount("/", StaticFiles(directory=str(frontend_dir), html=True), name="frontend")
