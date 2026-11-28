-- ==============================================================================
-- 1. SCOPE AUTHENTICATED-ONLY POLICIES TO `authenticated` ROLE
-- ==============================================================================
ALTER POLICY "Members can view their business" ON public.businesses TO authenticated;
ALTER POLICY "Owners can update their business" ON public.businesses TO authenticated;
ALTER POLICY "Business members manage services" ON public.services TO authenticated;
ALTER POLICY "Business members manage staff" ON public.staff TO authenticated;
ALTER POLICY "Business members manage business hours" ON public.business_hours TO authenticated;
ALTER POLICY "Business members manage closures" ON public.business_closures TO authenticated;
ALTER POLICY "Business members manage appointments" ON public.appointments TO authenticated;
ALTER POLICY "Business members can manage chat messages" ON public.chat_messages TO authenticated;
ALTER POLICY "Business members view and manage their customers" ON public.customers TO authenticated;
ALTER POLICY "Owners can manage members" ON public.business_members TO authenticated;
ALTER POLICY "Authenticated users can update/delete reviews" ON public.business_reviews TO authenticated;
ALTER POLICY "Anyone can read support tickets" ON public.platform_support_tickets TO authenticated;
ALTER POLICY "Anyone can update support tickets" ON public.platform_support_tickets TO authenticated;
ALTER POLICY "Anyone can insert support tickets" ON public.platform_support_tickets TO authenticated;

-- ==============================================================================
-- 2. BUSINESS SLUG HISTORY & FLEXIBLE SLUG RESOLUTION
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.business_slug_history (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  old_slug TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_business_slug_history_old_slug
  ON public.business_slug_history (lower(old_slug));
CREATE INDEX IF NOT EXISTS idx_business_slug_history_business_id
  ON public.business_slug_history (business_id);

ALTER TABLE public.business_slug_history ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'business_slug_history'
      AND policyname = 'Public can view slug history for active businesses'
  ) THEN
    CREATE POLICY "Public can view slug history for active businesses"
      ON public.business_slug_history FOR SELECT
      TO anon, authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.businesses b
          WHERE b.id = business_slug_history.business_id
            AND b.is_active = TRUE
        )
      );
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.normalize_slug_tr(raw_text TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = 'public'
AS $$
  SELECT trim(
    both '-' from
    regexp_replace(
      regexp_replace(
        lower(
          translate(
            coalesce(raw_text, ''),
            'çÇğĞıİIöÖşŞüÜ',
            'ccggiiioossuu'
          )
        ),
        '[^a-z0-9-]+',
        '-',
        'g'
      ),
      '-+',
      '-',
      'g'
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.record_business_slug_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
  v_old_norm TEXT;
  v_new_norm TEXT;
BEGIN
  IF NEW.slug IS DISTINCT FROM OLD.slug AND coalesce(trim(OLD.slug), '') <> '' THEN
    v_old_norm := public.normalize_slug_tr(OLD.slug);
    v_new_norm := public.normalize_slug_tr(NEW.slug);

    IF v_old_norm <> '' AND v_old_norm <> v_new_norm THEN
      INSERT INTO public.business_slug_history (business_id, old_slug)
      VALUES (NEW.id, v_old_norm)
      ON CONFLICT (lower(old_slug))
      DO UPDATE SET business_id = EXCLUDED.business_id, created_at = NOW();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_record_business_slug_change') THEN
    CREATE TRIGGER trg_record_business_slug_change
      AFTER UPDATE OF slug ON public.businesses
      FOR EACH ROW
      EXECUTE FUNCTION public.record_business_slug_change();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.resolve_business_by_slug(p_slug TEXT)
RETURNS SETOF public.businesses
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
  v_norm TEXT := public.normalize_slug_tr(p_slug);
  v_compact TEXT := replace(v_norm, '-', '');
BEGIN
  IF v_norm = '' THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT b.*
  FROM public.businesses b
  WHERE b.is_active = TRUE
    AND (
      lower(b.slug) = lower(trim(p_slug))
      OR public.normalize_slug_tr(b.slug) = v_norm
    )
  LIMIT 1;
  IF FOUND THEN RETURN; END IF;

  RETURN QUERY
  SELECT b.*
  FROM public.business_slug_history h
  JOIN public.businesses b ON b.id = h.business_id
  WHERE b.is_active = TRUE
    AND (
      lower(h.old_slug) = v_norm
      OR replace(lower(h.old_slug), '-', '') = v_compact
    )
  ORDER BY h.created_at DESC
  LIMIT 1;
  IF FOUND THEN RETURN; END IF;

  RETURN QUERY
  SELECT b.*
  FROM public.businesses b
  WHERE b.is_active = TRUE
    AND (
      replace(public.normalize_slug_tr(b.slug), '-', '') = v_compact
      OR public.normalize_slug_tr(b.name) = v_norm
      OR replace(public.normalize_slug_tr(b.name), '-', '') = v_compact
    )
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.record_business_slug_change() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.normalize_slug_tr(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_business_by_slug(TEXT) TO anon, authenticated;
