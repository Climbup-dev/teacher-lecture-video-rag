import os
import json
from pathlib import Path
from dotenv import load_dotenv

# Base Directory
BASE_DIR = Path(__file__).resolve().parent.parent
ENV_PATH = BASE_DIR / ".env"

load_dotenv(ENV_PATH)

class Config:
    BASE_DIR = BASE_DIR
    ENV_PATH = ENV_PATH
    
    # Core Infrastructure Keys (Supabase, Google Drive, Cloudflare R2, Agora)
    
    # Supabase (PostgreSQL + pgvector)
    SUPABASE_URL = os.getenv("SUPABASE_URL", "")
    SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv("SUPABASE_KEY", "")
    
    # Google Drive Integration
    GOOGLE_CREDENTIALS_JSON = os.getenv("GOOGLE_CREDENTIALS_JSON", "")
    if not GOOGLE_CREDENTIALS_JSON and (BASE_DIR / "service_account.json").exists():
        try:
            GOOGLE_CREDENTIALS_JSON = (BASE_DIR / "service_account.json").read_text(encoding="utf-8")
        except Exception:
            pass
    GOOGLE_DRIVE_FOLDER_ID = os.getenv("GOOGLE_DRIVE_FOLDER_ID", "1VDrNYA5GE6l9h21D2Co0HuuuD87Ain6d")
    GOOGLE_OAUTH_ACCESS_TOKEN = os.getenv("GOOGLE_OAUTH_ACCESS_TOKEN", "")
    GOOGLE_OAUTH_REFRESH_TOKEN = os.getenv("GOOGLE_OAUTH_REFRESH_TOKEN", "") or os.getenv("GOOGLE_ADMIN_REFRESH_TOKEN", "")
    GOOGLE_OAUTH_CLIENT_ID = os.getenv("GOOGLE_OAUTH_CLIENT_ID", "") or os.getenv("GOOGLE_ADMIN_CLIENT_ID", "")
    GOOGLE_OAUTH_CLIENT_SECRET = os.getenv("GOOGLE_OAUTH_CLIENT_SECRET", "") or os.getenv("GOOGLE_ADMIN_CLIENT_SECRET", "")
    
    # Cloudflare R2 Object Storage (High-Speed Video Streaming CDN)
    CLOUDFLARE_R2_ACCOUNT_ID = os.getenv("CLOUDFLARE_R2_ACCOUNT_ID", "")
    CLOUDFLARE_R2_ACCESS_KEY_ID = os.getenv("CLOUDFLARE_R2_ACCESS_KEY_ID", "")
    CLOUDFLARE_R2_SECRET_ACCESS_KEY = os.getenv("CLOUDFLARE_R2_SECRET_ACCESS_KEY", "")
    CLOUDFLARE_R2_BUCKET_NAME = os.getenv("CLOUDFLARE_R2_BUCKET_NAME", "practq45")
    CLOUDFLARE_R2_ENDPOINT = os.getenv("CLOUDFLARE_R2_ENDPOINT", "")
    CLOUDFLARE_R2_CDN_URL = os.getenv("CLOUDFLARE_R2_CDN_URL", "").strip().rstrip("/")
    CLOUDFLARE_R2_PRESIGNED_HLS = os.getenv("CLOUDFLARE_R2_PRESIGNED_HLS", "false").lower() in ("true", "1", "yes")
    LOCAL_HLS_CACHE_MAX_MB = int(os.getenv("LOCAL_HLS_CACHE_MAX_MB", "600"))

    # Agora Live Streaming Configuration
    AGORA_APP_ID = os.getenv("AGORA_APP_ID", "")
    AGORA_APP_CERTIFICATE = os.getenv("AGORA_APP_CERTIFICATE", "")

    # Production & Security Controls
    ENVIRONMENT = os.getenv("ENVIRONMENT", "development").lower()
    ADMIN_API_KEY = os.getenv("ADMIN_API_KEY", "")
    READONLY_CONFIG = os.getenv("READONLY_CONFIG", "false").lower() in ("true", "1", "yes")
    CORS_ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip()]
    MAX_UPLOAD_SIZE_MB = int(os.getenv("MAX_UPLOAD_SIZE_MB", "2500"))
    MAX_RESOURCE_SIZE_MB = int(os.getenv("MAX_RESOURCE_SIZE_MB", "100"))
    ADMIN_UPI_ID = os.getenv("ADMIN_UPI_ID", "").strip()
    ADMIN_UPI_NAME = os.getenv("ADMIN_UPI_NAME", "PractQ Education").strip()

    # pracTQ Mentor Studio Email Notification Config
    SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com")
    SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
    SMTP_USER = os.getenv("SMTP_USER", "")
    SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
    SMTP_FROM = os.getenv("SMTP_FROM", "pracTQ Mentor Studio <notifications@practq.com>")
    MENTOR_EMAILS = [e.strip() for e in os.getenv("MENTOR_EMAILS", "amirshaikh320340@gmail.com").split(",") if e.strip()]

    # Networking
    HOST = os.getenv("HOST", "0.0.0.0")
    PORT = int(os.getenv("PORT", "8000"))
    
    # Storage Paths
    DATA_DIR = BASE_DIR / "data"
    UPLOADS_DIR = DATA_DIR / "uploads"
    CHUNKS_DIR = DATA_DIR / "chunks"

Config.DATA_DIR.mkdir(exist_ok=True, parents=True)
Config.UPLOADS_DIR.mkdir(exist_ok=True, parents=True)
Config.CHUNKS_DIR.mkdir(exist_ok=True, parents=True)

_last_env_mtime = 0.0
_last_sa_mtime = 0.0

def reload_config(force: bool = False):
    global _last_env_mtime, _last_sa_mtime
    try:
        current_env_mtime = ENV_PATH.stat().st_mtime if ENV_PATH.exists() else 0.0
    except Exception:
        current_env_mtime = 0.0

    sa_path = BASE_DIR / "service_account.json"
    try:
        current_sa_mtime = sa_path.stat().st_mtime if sa_path.exists() else 0.0
    except Exception:
        current_sa_mtime = 0.0

    if not force and _last_env_mtime > 0 and current_env_mtime == _last_env_mtime and current_sa_mtime == _last_sa_mtime:
        return

    _last_env_mtime = current_env_mtime
    _last_sa_mtime = current_sa_mtime

    load_dotenv(ENV_PATH, override=True)
    Config.SUPABASE_URL = os.getenv("SUPABASE_URL", "")
    Config.SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv("SUPABASE_KEY", "")
    Config.GOOGLE_CREDENTIALS_JSON = os.getenv("GOOGLE_CREDENTIALS_JSON", "")
    Config.GOOGLE_DRIVE_FOLDER_ID = os.getenv("GOOGLE_DRIVE_FOLDER_ID", "1VDrNYA5GE6l9h21D2Co0HuuuD87Ain6d")
    Config.GOOGLE_OAUTH_ACCESS_TOKEN = os.getenv("GOOGLE_OAUTH_ACCESS_TOKEN", "")
    Config.GOOGLE_OAUTH_REFRESH_TOKEN = os.getenv("GOOGLE_OAUTH_REFRESH_TOKEN", "") or os.getenv("GOOGLE_ADMIN_REFRESH_TOKEN", "")
    Config.GOOGLE_OAUTH_CLIENT_ID = os.getenv("GOOGLE_OAUTH_CLIENT_ID", "") or os.getenv("GOOGLE_ADMIN_CLIENT_ID", "")
    Config.GOOGLE_OAUTH_CLIENT_SECRET = os.getenv("GOOGLE_OAUTH_CLIENT_SECRET", "") or os.getenv("GOOGLE_ADMIN_CLIENT_SECRET", "")
    Config.CLOUDFLARE_R2_ACCOUNT_ID = os.getenv("CLOUDFLARE_R2_ACCOUNT_ID", "")
    Config.CLOUDFLARE_R2_ACCESS_KEY_ID = os.getenv("CLOUDFLARE_R2_ACCESS_KEY_ID", "")
    Config.CLOUDFLARE_R2_SECRET_ACCESS_KEY = os.getenv("CLOUDFLARE_R2_SECRET_ACCESS_KEY", "")
    Config.CLOUDFLARE_R2_BUCKET_NAME = os.getenv("CLOUDFLARE_R2_BUCKET_NAME", "practq45")
    Config.CLOUDFLARE_R2_ENDPOINT = os.getenv("CLOUDFLARE_R2_ENDPOINT", "")
    Config.CLOUDFLARE_R2_CDN_URL = os.getenv("CLOUDFLARE_R2_CDN_URL", "").strip().rstrip("/")
    Config.CLOUDFLARE_R2_PRESIGNED_HLS = os.getenv("CLOUDFLARE_R2_PRESIGNED_HLS", "false").lower() in ("true", "1", "yes")
    Config.LOCAL_HLS_CACHE_MAX_MB = int(os.getenv("LOCAL_HLS_CACHE_MAX_MB", "600"))
    Config.AGORA_APP_ID = os.getenv("AGORA_APP_ID", "")
    Config.AGORA_APP_CERTIFICATE = os.getenv("AGORA_APP_CERTIFICATE", "")
    Config.ENVIRONMENT = os.getenv("ENVIRONMENT", "development").lower()
    Config.ADMIN_API_KEY = os.getenv("ADMIN_API_KEY", "")
    Config.READONLY_CONFIG = os.getenv("READONLY_CONFIG", "false").lower() in ("true", "1", "yes")
    Config.CORS_ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip()]
    Config.MAX_UPLOAD_SIZE_MB = int(os.getenv("MAX_UPLOAD_SIZE_MB", "2500"))
    Config.MAX_RESOURCE_SIZE_MB = int(os.getenv("MAX_RESOURCE_SIZE_MB", "100"))
    Config.ADMIN_UPI_ID = os.getenv("ADMIN_UPI_ID", "").strip()
    Config.ADMIN_UPI_NAME = os.getenv("ADMIN_UPI_NAME", "PractQ Education").strip()
    
    # pracTQ Mentor Studio Email Notification Config
    Config.SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com")
    Config.SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
    Config.SMTP_USER = os.getenv("SMTP_USER", "")
    Config.SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
    Config.SMTP_FROM = os.getenv("SMTP_FROM", "pracTQ Mentor Studio <notifications@practq.com>")
    Config.MENTOR_EMAILS = [e.strip() for e in os.getenv("MENTOR_EMAILS", "amirshaikh320340@gmail.com").split(",") if e.strip()]
    if not Config.GOOGLE_CREDENTIALS_JSON and sa_path.exists():
        try:
            Config.GOOGLE_CREDENTIALS_JSON = sa_path.read_text(encoding="utf-8")
        except Exception:
            pass
