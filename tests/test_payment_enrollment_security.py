import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient

from backend.app import app, db
from backend.config import Config
from backend.db_adapter import DBAdapter


class PaymentAndEnrollmentSecurityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)
        cls.orig_admin_key = Config.ADMIN_API_KEY
        Config.ADMIN_API_KEY = "test_payment_admin_secret"

    @classmethod
    def tearDownClass(cls):
        Config.ADMIN_API_KEY = cls.orig_admin_key

    def test_01_enroll_free_requires_authentication(self):
        res = self.client.post("/api/courses/any_course/enroll-free")
        self.assertEqual(res.status_code, 401)

    def test_02_payment_submit_requires_authentication(self):
        res = self.client.post("/api/payments/submit", json={"course_id": "c1", "utr_number": "431298451209"})
        self.assertEqual(res.status_code, 401)

    def test_03_admin_payment_endpoints_require_admin_auth(self):
        r_list = self.client.get("/api/admin/payments")
        self.assertIn(r_list.status_code, [401, 403])

        r_approve = self.client.post("/api/admin/payments/pay_123/approve")
        self.assertIn(r_approve.status_code, [401, 403])

        r_upi = self.client.post("/api/admin/settings/upi", json={"upi_id": "hacker@upi"})
        self.assertIn(r_upi.status_code, [401, 403])

    def test_04_paid_course_blocks_free_enroll_and_duplicate_utr(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            orig_storage = db.storage_file
            orig_url = db.supabase_url
            orig_key = db.supabase_key
            try:
                db.storage_file = Path(tmpdir) / "test_store.json"
                db.supabase_url = ""
                db.supabase_key = ""
                db._init_local_store()

                paid_course = db.create_course(title="Paid System Design", price=499.0)
                cid = paid_course["id"]

                # Unpaid user cannot enroll in paid course via /enroll-free
                fake_student = {
                    "user_id": "stu_001",
                    "user": {"id": "stu_001", "email": "stu1@example.com", "user_metadata": {"full_name": "Student One"}},
                    "token": "tok1",
                }
                with patch("backend.app.verify_supabase_user_only", return_value=fake_student):
                    free_try = self.client.post(f"/api/courses/{cid}/enroll-free", headers={"Authorization": "Bearer tok1"})
                    self.assertEqual(free_try.status_code, 402)

                    # Invalid short UTR rejected
                    bad_utr = self.client.post(
                        "/api/payments/submit",
                        headers={"Authorization": "Bearer tok1"},
                        json={"course_id": cid, "utr_number": "123"},
                    )
                    self.assertEqual(bad_utr.status_code, 400)

                    # Valid UTR creates pending request
                    ok_sub = self.client.post(
                        "/api/payments/submit",
                        headers={"Authorization": "Bearer tok1"},
                        json={"course_id": cid, "utr_number": "431298451209"},
                    )
                    self.assertEqual(ok_sub.status_code, 200)
                    req_id = ok_sub.json()["request"]["id"]
                    self.assertEqual(ok_sub.json()["request"]["status"], "pending")
                    self.assertEqual(ok_sub.json()["request"]["amount"], 499.0)

                    # Student is still NOT enrolled before Admin approval
                    self.assertFalse(db.is_student_enrolled(cid, email="stu1@example.com", user_id="stu_001"))

                # Another student trying to reuse the SAME UTR must be blocked (400)
                fake_student2 = {
                    "user_id": "stu_002",
                    "user": {"id": "stu_002", "email": "stu2@example.com", "user_metadata": {"full_name": "Student Two"}},
                    "token": "tok2",
                }
                with patch("backend.app.verify_supabase_user_only", return_value=fake_student2):
                    dup_utr = self.client.post(
                        "/api/payments/submit",
                        headers={"Authorization": "Bearer tok2"},
                        json={"course_id": cid, "utr_number": "431298451209"},
                    )
                    self.assertEqual(dup_utr.status_code, 400)

                # Admin 1-Click Approve unlocks enrollment atomically
                app_res = self.client.post(
                    f"/api/admin/payments/{req_id}/approve",
                    headers={"X-Admin-Key": Config.ADMIN_API_KEY},
                )
                self.assertEqual(app_res.status_code, 200)
                self.assertEqual(app_res.json()["request"]["status"], "approved")
                self.assertTrue(db.is_student_enrolled(cid, email="stu1@example.com", user_id="stu_001"))
            finally:
                db.storage_file = orig_storage
                db.supabase_url = orig_url
                db.supabase_key = orig_key
                DBAdapter._init_local_store(db)

    def test_05_paid_course_blocks_video_stream_even_with_free_preview_flag(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            orig_storage = db.storage_file
            orig_url = db.supabase_url
            orig_key = db.supabase_key
            try:
                db.storage_file = Path(tmpdir) / "test_store2.json"
                db.supabase_url = ""
                db.supabase_key = ""
                db._init_local_store()

                paid_course = db.create_course(title="Paid Lock Test", price=500.0)
                cid = paid_course["id"]
                store = db._read_local_store()
                store["lessons"]["les_paid_1"] = {
                    "id": "les_paid_1",
                    "course_id": cid,
                    "title": "Locked Lecture",
                    "video_url": "/api/stream/drive/1AbCdEfGhIjKlMnOpQrStUvWxYz123456",
                    "is_free_preview": True,
                }
                db._write_local_store(store)

                tok_res = self.client.post("/api/lessons/les_paid_1/stream-token")
                self.assertEqual(tok_res.status_code, 401)

                drv_res = self.client.get(
                    "/api/stream/drive/1AbCdEfGhIjKlMnOpQrStUvWxYz123456",
                    headers={"User-Agent": "Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36"},
                )
                self.assertEqual(drv_res.status_code, 401)
            finally:
                db.storage_file = orig_storage
                db.supabase_url = orig_url
                db.supabase_key = orig_key
                DBAdapter._init_local_store(db)


if __name__ == "__main__":
    unittest.main()
