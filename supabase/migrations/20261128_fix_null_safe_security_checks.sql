-- ==============================================================================
-- FIX NULL-SAFE & SECURITY DEFINER CALLER CHECKS (FAIL-CLOSED BY DEFAULT)
-- ==============================================================================

CREATE OR REPLACE FUNCTION private.is_system_or_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, private
AS $$
  SELECT
    coalesce(auth.role(), '') = 'service_role'
    OR (
      auth.role() IS NULL
      AND session_user IN ('postgres', 'supabase_admin')
      AND coalesce(current_setting('role', true), '') NOT IN ('anon', 'authenticated')
    )
    OR coalesce(public.is_current_user_platform_admin(), false);
$$;

REVOKE ALL ON FUNCTION private.is_system_or_admin() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.prevent_profile_role_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF NOT private.is_system_or_admin() THEN
      RAISE EXCEPTION 'Yetkisiz işlem: Kullanıcı rolü değiştirilemez.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_business_privileged_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  IF (NEW.subscription_plan IS DISTINCT FROM OLD.subscription_plan)
     OR (NEW.is_active IS DISTINCT FROM OLD.is_active)
     OR (NEW.ban_reason IS DISTINCT FROM OLD.ban_reason) THEN
    IF NOT (
      private.is_system_or_admin()
      OR coalesce(current_setting('app.privileged_business_update', true), '') = 'true'
    ) THEN
      RAISE EXCEPTION 'Yetkisiz işlem: Paket, aktiflik veya yasak bilgileri doğrudan değiştirilemez.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_subscriptions_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  IF NOT (
    private.is_system_or_admin()
    OR coalesce(current_setting('app.privileged_subscription_write', true), '') = 'true'
  ) THEN
    RAISE EXCEPTION 'Yetkisiz işlem: Abonelik kayıtları doğrudan değiştirilemez.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_unauthorized_business_member_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  IF private.is_system_or_admin()
     OR coalesce(current_setting('app.allow_business_member_insert', true), '') = 'true' THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.business_members bm
    WHERE bm.business_id = NEW.business_id
      AND bm.user_id = auth.uid()
      AND bm.is_owner = TRUE
  ) THEN
    RAISE EXCEPTION 'Yetkisiz işlem: Bu işletmeye üye ekleme yetkiniz yok.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.check_and_expire_subscriptions()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  IF NOT private.is_system_or_admin() THEN
    RAISE EXCEPTION 'Yetkisiz işlem.';
  END IF;

  PERFORM set_config('app.privileged_business_update', 'true', true);
  PERFORM set_config('app.privileged_subscription_write', 'true', true);

  UPDATE public.subscriptions
  SET status = 'past_due'::public.subscription_status,
      updated_at = now()
  WHERE status = 'active'::public.subscription_status
    AND current_period_end < now();

  UPDATE public.businesses b
  SET subscription_plan = 'free'::public.subscription_tier
  WHERE b.subscription_plan <> 'free'::public.subscription_tier
    AND NOT EXISTS (
      SELECT 1 FROM public.subscriptions s
      WHERE s.business_id = b.id
        AND s.status = 'active'::public.subscription_status
        AND s.current_period_end >= now()
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.activate_business_license_admin(
  p_business_id uuid,
  p_tier text,
  p_billing_cycle text DEFAULT 'monthly',
  p_order_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  IF NOT (
    coalesce(auth.role(), '') = 'service_role'
    OR coalesce(public.is_current_user_platform_admin(), false)
  ) THEN
    RAISE EXCEPTION 'Yetkisiz lisans aktivasyon isteği.';
  END IF;
  RETURN public.activate_business_license_admin(p_business_id, p_tier, p_billing_cycle, p_order_id, NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.activate_business_license_admin(
  p_business_id uuid,
  p_tier text,
  p_billing_cycle text,
  p_order_id text,
  p_webhook_secret text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
  v_plan_id UUID;
  v_period_end TIMESTAMPTZ;
  v_sub_id UUID;
  v_clean_order_id TEXT := NULLIF(trim(coalesce(p_order_id, '')), '');
BEGIN
  IF NOT (
    coalesce(auth.role(), '') = 'service_role'
    OR coalesce(public.is_current_user_platform_admin(), false)
    OR coalesce(private.verify_shopier_secret(p_webhook_secret), false)
  ) THEN
    RAISE EXCEPTION 'Yetkisiz lisans aktivasyon isteği.';
  END IF;

  IF v_clean_order_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM private.shopier_processed_orders WHERE order_id = v_clean_order_id) THEN
      RETURN jsonb_build_object('success', true, 'already_processed', true, 'order_id', v_clean_order_id);
    END IF;
  END IF;

  SELECT id INTO v_plan_id
  FROM public.subscription_plans
  WHERE tier = lower(p_tier)::public.subscription_tier
  LIMIT 1;

  IF v_plan_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Plan not found: ' || p_tier);
  END IF;

  IF p_billing_cycle = 'yearly' THEN
    v_period_end := now() + INTERVAL '1 year';
  ELSE
    v_period_end := now() + INTERVAL '1 month';
  END IF;

  PERFORM set_config('app.privileged_business_update', 'true', true);
  PERFORM set_config('app.privileged_subscription_write', 'true', true);

  UPDATE public.businesses
  SET subscription_plan = lower(p_tier)::public.subscription_tier,
      updated_at = now()
  WHERE id = p_business_id;

  SELECT id INTO v_sub_id
  FROM public.subscriptions
  WHERE business_id = p_business_id
  LIMIT 1;

  IF v_sub_id IS NOT NULL THEN
    UPDATE public.subscriptions
    SET plan_id = v_plan_id,
        status = 'active'::public.subscription_status,
        current_period_start = now(),
        current_period_end = v_period_end,
        cancel_at_period_end = false,
        updated_at = now()
    WHERE id = v_sub_id;
  ELSE
    INSERT INTO public.subscriptions (
      business_id, plan_id, status, current_period_start, current_period_end,
      cancel_at_period_end, created_at, updated_at
    ) VALUES (
      p_business_id, v_plan_id, 'active'::public.subscription_status, now(), v_period_end,
      false, now(), now()
    );
  END IF;

  IF v_clean_order_id IS NOT NULL THEN
    INSERT INTO private.shopier_processed_orders (order_id, business_id, tier)
    VALUES (v_clean_order_id, p_business_id, lower(p_tier))
    ON CONFLICT (order_id) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'business_id', p_business_id,
    'tier', lower(p_tier),
    'period_end', v_period_end
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.find_business_by_contact(
  p_email text,
  p_phone text
)
RETURNS TABLE(business_id uuid, business_name text, current_plan public.subscription_tier)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  IF NOT (
    coalesce(auth.role(), '') = 'service_role'
    OR coalesce(public.is_current_user_platform_admin(), false)
  ) THEN
    RAISE EXCEPTION 'Yetkisiz sorgu.';
  END IF;
  RETURN QUERY SELECT * FROM public.find_business_by_contact(p_email, p_phone, NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.find_business_by_contact(
  p_email text,
  p_phone text,
  p_webhook_secret text
)
RETURNS TABLE(business_id uuid, business_name text, current_plan public.subscription_tier)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  IF NOT (
    coalesce(auth.role(), '') = 'service_role'
    OR coalesce(public.is_current_user_platform_admin(), false)
    OR coalesce(private.verify_shopier_secret(p_webhook_secret), false)
  ) THEN
    RAISE EXCEPTION 'Yetkisiz sorgu.';
  END IF;

  IF p_email IS NOT NULL AND length(trim(p_email)) > 0 THEN
    RETURN QUERY
    SELECT b.id, b.name, b.subscription_plan
    FROM public.businesses b
    WHERE lower(trim(b.email)) = lower(trim(p_email))
    LIMIT 1;
    IF FOUND THEN RETURN; END IF;

    RETURN QUERY
    SELECT b.id, b.name, b.subscription_plan
    FROM public.businesses b
    JOIN public.business_members bm ON bm.business_id = b.id
    JOIN auth.users u ON u.id = bm.user_id
    WHERE lower(trim(u.email)) = lower(trim(p_email))
    ORDER BY bm.created_at DESC
    LIMIT 1;
    IF FOUND THEN RETURN; END IF;
  END IF;

  IF p_phone IS NOT NULL AND length(trim(p_phone)) >= 10 THEN
    RETURN QUERY
    SELECT b.id, b.name, b.subscription_plan
    FROM public.businesses b
    WHERE right(regexp_replace(b.phone, '\D', '', 'g'), 10) = right(regexp_replace(p_phone, '\D', '', 'g'), 10)
    LIMIT 1;
  END IF;
END;
$$;
