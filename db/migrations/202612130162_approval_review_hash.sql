-- Invoker reads cannot rely on USAGE on the pgcrypto schema. Preserve the
-- canonical JSON and the database encoding of digest(text, 'sha256').
create or replace function public.approval_review_token(p_request public.approval_requests) returns text
language sql immutable security invoker set search_path=pg_catalog as $$
  select encode(sha256(convert_to((
    (to_jsonb(p_request)-array['created_at','updated_at','expires_at','decided_at','executed_at'])
    || jsonb_build_object(
      'created_at',extract(epoch from p_request.created_at),
      'updated_at',extract(epoch from p_request.updated_at),
      'expires_at',extract(epoch from p_request.expires_at),
      'decided_at',extract(epoch from p_request.decided_at),
      'executed_at',extract(epoch from p_request.executed_at)
    )
  )::text,getdatabaseencoding())), 'hex');
$$;
