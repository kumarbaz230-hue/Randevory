CREATE OR REPLACE FUNCTION public.send_customer_chat_message(
  p_business_id uuid,
  p_customer_phone text,
  p_customer_name text,
  p_message text,
  p_appointment_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
  v_norm_phone TEXT := public.normalize_tr_phone(p_customer_phone);
  v_clean_msg TEXT := left(trim(coalesce(p_message, '')), 2000);
  v_clean_name TEXT := left(coalesce(nullif(trim(p_customer_name), ''), 'Müşteri'), 120);
  v_created public.chat_messages%ROWTYPE;
BEGIN
  IF length(v_norm_phone) <> 10 THEN
    RAISE EXCEPTION 'Geçerli bir 10 haneli telefon numarası gereklidir.';
  END IF;

  IF v_clean_msg = '' THEN
    RAISE EXCEPTION 'Mesaj boş olamaz.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.businesses
    WHERE id = p_business_id AND is_active = TRUE
  ) THEN
    RAISE EXCEPTION 'İşletme bulunamadı veya aktif değil.';
  END IF;

  INSERT INTO public.chat_messages (
    business_id,
    customer_phone,
    customer_name,
    sender_type,
    message,
    appointment_id,
    is_read
  )
  VALUES (
    p_business_id,
    v_norm_phone,
    v_clean_name,
    'customer',
    v_clean_msg,
    p_appointment_id,
    FALSE
  )
  RETURNING * INTO v_created;

  RETURN row_to_json(v_created)::jsonb;
END;
$$;

GRANT EXECUTE ON FUNCTION public.send_customer_chat_message(uuid, text, text, text, uuid) TO anon, authenticated;
