-- Migration: 002_payment_requests_and_rls.sql
-- Description: Secure UPI payment verification requests, dynamic platform settings (UPI config),
--              and strict RLS on course_enrollments so paid courses cannot be bypassed from client JS.

CREATE TABLE IF NOT EXISTS public.payment_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    email TEXT NOT NULL,
    student_name TEXT DEFAULT 'Student',
    course_id TEXT NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
    course_title TEXT DEFAULT '',
    amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
    utr_number TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    rejection_reason TEXT DEFAULT '',
    reviewed_by TEXT DEFAULT '',
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_requests_status ON public.payment_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_requests_user_course ON public.payment_requests(user_id, course_id);

-- Prevent duplicate active pending/approved submissions for the same user & course while permitting retry after rejection
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_requests_active_user_course
    ON public.payment_requests(user_id, course_id)
    WHERE status IN ('pending', 'approved');

ALTER TABLE public.payment_requests ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies WHERE tablename = 'payment_requests' AND policyname = 'service_role_all_payment_requests'
    ) THEN
        CREATE POLICY service_role_all_payment_requests ON public.payment_requests
            FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies WHERE tablename = 'payment_requests' AND policyname = 'users_read_own_payment_requests'
    ) THEN
        CREATE POLICY users_read_own_payment_requests ON public.payment_requests
            FOR SELECT TO authenticated USING (auth.uid()::text = user_id);
    END IF;
END $$;

-- Platform settings table for dynamic Admin configuration (e.g. UPI receiver details)
CREATE TABLE IF NOT EXISTS public.platform_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies WHERE tablename = 'platform_settings' AND policyname = 'service_role_all_platform_settings'
    ) THEN
        CREATE POLICY service_role_all_platform_settings ON public.platform_settings
            FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;
END $$;

-- Lock down course_enrollments client-side direct INSERT/UPDATE so paid courses require backend verification
ALTER TABLE public.course_enrollments ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT policyname FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'course_enrollments' AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
    LOOP
        IF pol.policyname <> 'service_role_all_course_enrollments' THEN
            EXECUTE format('DROP POLICY IF EXISTS %I ON public.course_enrollments', pol.policyname);
        END IF;
    END LOOP;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies WHERE tablename = 'course_enrollments' AND policyname = 'service_role_all_course_enrollments'
    ) THEN
        CREATE POLICY service_role_all_course_enrollments ON public.course_enrollments
            FOR ALL TO service_role USING (true) WITH CHECK (true);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies WHERE tablename = 'course_enrollments' AND policyname = 'users_read_own_enrollments'
    ) THEN
        CREATE POLICY users_read_own_enrollments ON public.course_enrollments
            FOR SELECT TO authenticated USING (auth.uid()::text = user_id);
    END IF;
END $$;
