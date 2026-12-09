import gc
import re
import uuid
import logging
import threading
from pathlib import Path
from typing import Dict, Any, Optional, Set
from concurrent.futures import ThreadPoolExecutor

from backend.config import Config, reload_config
from backend.db_adapter import DBAdapter
from backend.google_drive import GoogleDriveManager
from backend.hls_transcoder import HLSTranscoder

logger = logging.getLogger("climbup.job_manager")


def _extract_duration_from_m3u8(playlist_path: Path) -> int:
    """Computes exact media duration in seconds from HLS #EXTINF tags without spawning extra processes."""
    try:
        if not playlist_path.exists():
            return 0
        text = playlist_path.read_text(encoding="utf-8", errors="ignore")
        durations = [float(x) for x in re.findall(r"#EXTINF:([0-9]+(?:\.[0-9]+)?)", text)]
        return int(round(sum(durations)))
    except Exception:
        return 0


class IngestionJobManager:
    """
    Durable Background Video Packaging & Streaming Engine.
    Handles video verification, Google Drive retrieval, AES-128 encrypted HLS packaging,
    Cloudflare R2 edge sync, and lesson catalog persistence with bounded concurrency.
    """

    def __init__(self, db_adapter: Optional[DBAdapter] = None, max_workers: int = 2):
        self.db = db_adapter or DBAdapter()
        self.max_workers = max_workers
        self.executor = ThreadPoolExecutor(max_workers=self.max_workers, thread_name_prefix="video_ingest_worker")
        self.aux_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="video_aux_worker")
        self._ffmpeg_semaphore = threading.Semaphore(1)
        logger.info(f"IngestionJobManager initialized with {self.max_workers} worker threads and auxiliary pool.")

    def submit_job(
        self,
        course_id: str,
        title: str,
        media_url: str = "",
        file_id: Optional[str] = None,
        lesson_id: Optional[str] = None,
        user_id: Optional[str] = None,
        local_filepath: Optional[str] = None,
        force_restart: bool = False
    ) -> Dict[str, Any]:
        """
        Submits a lecture video packaging job idempotently.
        Returns the existing active job if duplicate, or dispatches a new background job.
        """
        reload_config()
        clean_fid = file_id or (GoogleDriveManager.extract_file_id(media_url) if media_url else None)
        idempotency_key = f"{course_id}::{clean_fid or media_url or title}::{title.strip().lower()}"

        # 1. Idempotency check
        if not force_restart:
            existing = self.db.find_job_by_idempotency_key(idempotency_key)
            if existing:
                status = existing.get("status")
                if status in ("QUEUED", "IN_PROGRESS"):
                    logger.info(f"Duplicate job request for key '{idempotency_key}'. Returning existing active job {existing.get('id')}.")
                    return existing
                elif status == "COMPLETED":
                    logger.info(f"Job for key '{idempotency_key}' is already COMPLETED. Returning completed job {existing.get('id')}.")
                    return existing

        # 2. Create durable job record
        job = self.db.create_job(
            course_id=course_id,
            title=title,
            media_url=media_url,
            file_id=clean_fid,
            lesson_id=lesson_id,
            user_id=user_id,
            idempotency_key=idempotency_key
        )
        job_id = job["id"]

        # 3. Dispatch to bounded thread pool
        self.executor.submit(self._execute_pipeline, job_id, local_filepath)
        logger.info(f"Dispatched background video packaging job {job_id} for '{title}' (course: {course_id}).")
        return job

    def retry_job(self, job_id: str) -> Optional[Dict[str, Any]]:
        """Retries a FAILED or interrupted job from its last verified checkpoint."""
        job = self.db.get_job(job_id)
        if not job:
            return None

        if job.get("status") == "IN_PROGRESS":
            return job

        self.db.update_job_stage(
            job_id=job_id,
            stage="QUEUED",
            status="QUEUED",
            progress_percent=10,
            stage_message="Job queued for retry recovery."
        )
        self.executor.submit(self._execute_pipeline, job_id, None)
        return self.db.get_job(job_id)

    def cancel_job(self, job_id: str) -> bool:
        """Cancels an ongoing or queued job."""
        return self.db.cancel_job(job_id)

    def _is_cancelled(self, job_id: str) -> bool:
        job = self.db.get_job(job_id)
        return bool(job and job.get("status") == "CANCELLED")

    def _execute_pipeline(self, job_id: str, local_filepath: Optional[str] = None):
        """Executes video verification, HLS encryption packaging, R2 edge sync, and lesson save."""
        job = self.db.get_job(job_id)
        if not job:
            logger.error(f"Cannot execute pipeline: job {job_id} not found.")
            return

        lesson_id = job.get("lesson_id") or f"lesson_{uuid.uuid4().hex[:8]}"
        course_id = job.get("course_id", "course-applied-ai-rag")
        title = job.get("title", "Lecture")
        media_url = job.get("media_url", "")
        file_id = job.get("file_id")
        checkpoints = job.get("checkpoints", {}) or {}

        temp_media_path = None
        video_url = checkpoints.get("video_url", "")
        duration_seconds = int(checkpoints.get("duration_seconds", 0) or 0)
        temp_files_to_clean: Set[Path] = set()

        try:
            # -----------------------------------------------------------------
            # STAGE 1: VERIFYING_SOURCE (15%)
            # -----------------------------------------------------------------
            if self._is_cancelled(job_id):
                return
            self.db.update_job_stage(
                job_id,
                stage="VERIFYING_SOURCE",
                status="IN_PROGRESS",
                progress_percent=15,
                stage_message="Verifying lecture video source and permissions..."
            )

            gdm = GoogleDriveManager()
            if not file_id and media_url:
                file_id = gdm.extract_file_id(media_url)
            elif file_id:
                file_id = gdm.extract_file_id(file_id)

            if file_id:
                if not video_url:
                    video_url = f"https://drive.google.com/file/d/{file_id}/preview"
                    if gdm.is_configured():
                        try:
                            gdm.make_file_public_readable(file_id)
                        except Exception:
                            pass
            elif local_filepath and Path(local_filepath).exists():
                temp_media_path = Path(local_filepath)
                if not video_url:
                    video_url = f"/uploads/{temp_media_path.name}"
            elif media_url:
                video_url = media_url

            self.db.update_job_stage(
                job_id,
                stage="VERIFYING_SOURCE",
                progress_percent=30,
                stage_message="Source validated successfully.",
                checkpoint_data={"video_url": video_url, "file_id": file_id}
            )

            # -----------------------------------------------------------------
            # STAGE 2: MEDIA_PREPARATION & HLS PACKAGING (65%)
            # -----------------------------------------------------------------
            if self._is_cancelled(job_id):
                return

            hls_output_dir = Config.CHUNKS_DIR / "hls" / lesson_id
            playlist_file = hls_output_dir / "master.m3u8"
            hls_packaged = playlist_file.exists()

            if not hls_packaged:
                self.db.update_job_stage(
                    job_id,
                    stage="HLS_PACKAGING",
                    progress_percent=45,
                    stage_message="Preparing media and packaging AES-128 encrypted HLS stream..."
                )

                if file_id and not temp_media_path:
                    temp_media_path = Config.UPLOADS_DIR / f"temp_stream_{lesson_id}.tmp"
                    temp_files_to_clean.add(temp_media_path)
                    logger.info(f"Downloading Google Drive file {file_id} to {temp_media_path}...")
                    success = gdm.download_file(file_id, temp_media_path)
                    if not success or not temp_media_path.exists():
                        raise RuntimeError(f"Could not retrieve video from Google Drive (ID: {file_id}). Check permissions.")

                if temp_media_path and temp_media_path.exists() and HLSTranscoder.is_ffmpeg_available():
                    logger.info(f"[HLS Ingestion] Packaging {lesson_id} into AES-128 encrypted HLS segments...")
                    with self._ffmpeg_semaphore:
                        res = HLSTranscoder.package_video_to_encrypted_hls(
                            lesson_id=lesson_id,
                            input_file_path=temp_media_path,
                            output_hls_dir=hls_output_dir,
                            segment_duration=6
                        )
                    hls_packaged = bool(res and res.get("total_segments", 0) > 0)

                # Purge temporary downloaded file immediately after packaging
                if temp_media_path and temp_media_path.exists() and "temp_stream_" in temp_media_path.name:
                    try:
                        temp_media_path.unlink()
                        temp_files_to_clean.discard(temp_media_path)
                        logger.info(f"Purged temporary media {temp_media_path} to conserve container memory.")
                    except Exception as e:
                        logger.warning(f"Notice on deleting temp video: {e}")

                gc.collect()

            if not duration_seconds and playlist_file.exists():
                duration_seconds = _extract_duration_from_m3u8(playlist_file)

            # -----------------------------------------------------------------
            # STAGE 3: CLOUDFLARE R2 EDGE SYNC (85%)
            # -----------------------------------------------------------------
            if self._is_cancelled(job_id):
                return

            if hls_packaged:
                self.db.update_job_stage(
                    job_id,
                    stage="R2_SYNC",
                    progress_percent=80,
                    stage_message="Syncing encrypted HLS segments to Cloudflare R2 CDN...",
                    checkpoint_data={"hls_enabled": True, "duration_seconds": duration_seconds}
                )
                try:
                    from backend.r2_storage import get_r2_storage
                    r2 = get_r2_storage()
                    if r2.is_configured():
                        r2.upload_hls_package(lesson_id, hls_output_dir)
                        self.aux_executor.submit(r2.evict_oldest_lessons_if_needed)
                except Exception as r2_e:
                    logger.warning(f"[HLS Ingestion] Notice on R2 sync: {r2_e}")

            # -----------------------------------------------------------------
            # STAGE 4: CATALOG_SYNC & COMPLETION (100%)
            # -----------------------------------------------------------------
            if self._is_cancelled(job_id):
                return

            self.db.update_job_stage(
                job_id,
                stage="CATALOG_SYNC",
                progress_percent=95,
                stage_message="Finalizing lecture stream metadata in catalog..."
            )

            self.db.save_lesson(
                lesson_id=lesson_id,
                course_id=course_id,
                title=title,
                duration_seconds=duration_seconds,
                video_url=video_url,
                raw_transcript="",
                utterances=[],
                processing_status="ready"
            )

            self.db.complete_job(
                job_id=job_id,
                lesson_id=lesson_id,
                duration_seconds=duration_seconds,
                total_chunks=0,
                stage_message=f"Lecture '{title}' packaged and ready for encrypted HLS streaming."
            )
            logger.info(f"Job {job_id} for lecture '{title}' COMPLETED successfully in background!")

            try:
                from backend.email_notifier import EmailNotifier
                course_name = "Course"
                if hasattr(self.db, "list_courses"):
                    all_crs = self.db.list_courses()
                    matching = next((c.get("title") for c in all_crs if c.get("id") == course_id), None)
                    if matching:
                        course_name = matching

                self.aux_executor.submit(
                    EmailNotifier.notify_mentors_async,
                    db=self.db,
                    lesson_id=lesson_id,
                    title=title,
                    course_name=course_name,
                    duration_seconds=duration_seconds,
                    total_chunks=0
                )
            except Exception as notify_err:
                logger.warning(f"[pracTQ Mentor Studio] Could not dispatch mentor notification: {notify_err}")

        except Exception as e:
            logger.exception(f"Job {job_id} failed during execution: {e}")
            self.db.fail_job(job_id, error_message=str(e))

        finally:
            for temp_f in temp_files_to_clean:
                try:
                    p = Path(temp_f)
                    if p.exists() and p.is_file():
                        p.unlink()
                except Exception:
                    pass
            gc.collect()


_job_manager_instance: Optional[IngestionJobManager] = None
_job_init_lock = threading.Lock()


def get_job_manager(db_adapter: Optional[DBAdapter] = None) -> IngestionJobManager:
    global _job_manager_instance
    if _job_manager_instance is None:
        with _job_init_lock:
            if _job_manager_instance is None:
                _job_manager_instance = IngestionJobManager(db_adapter=db_adapter)
    return _job_manager_instance
