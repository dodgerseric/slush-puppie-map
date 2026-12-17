-- =====================================================================
-- Add-on: let visitors take back a "Still here?" vote (undo a misclick).
-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- Safe to run again. (setup.sql already includes this for new projects.)
-- =====================================================================
create or replace function public.unvote_spot(p_spot_key text, p_device text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  cfg   public.settings;
  ip_h  text := public._caller_hash();
  dev_h text;
begin
  select * into cfg from public.settings where id = 1;
  if p_device is null or p_device !~ '^[A-Za-z0-9-]{16,64}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  dev_h := encode(sha256(convert_to(cfg.salt || '|device|' || p_device, 'UTF8')), 'hex');

  -- Remove this person's vote on this spot (matched by browser or internet connection).
  delete from public.votes
   where spot_key = p_spot_key and (voter_ip = ip_h or voter_dev = dev_h);

  return jsonb_build_object('ok', true) || coalesce((
    select jsonb_build_object(
      'yes', count(*) filter (where still_there),
      'no',  count(*) filter (where not still_there),
      'last_yes', max(created_at) filter (where still_there))
    from public.votes
    where spot_key = p_spot_key
      and created_at > now() - make_interval(days => cfg.vote_window_days)), '{}'::jsonb);
end $$;

revoke all on function public.unvote_spot(text, text) from public;
grant execute on function public.unvote_spot(text, text) to anon, authenticated;
