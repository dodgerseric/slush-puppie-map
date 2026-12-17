-- =====================================================================
-- Add-on: tapping the same vote button twice takes the vote back.
-- "Yes, I saw it" then "Yes, I saw it" again = no vote.
-- "No, it's gone" then "No, it's gone" again = no vote.
-- Tapping the other button still switches the vote.
-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- Safe to run again. (setup.sql already includes this for new projects.)
-- =====================================================================
create or replace function public.vote_spot(p_spot_key text, p_still_there boolean, p_device text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  cfg     public.settings;
  ip_h    text := public._caller_hash();
  -- Browser id is scrambled on its own (not mixed with the internet address),
  -- so the same phone on wifi and on cell data still counts once.
  dev_h   text := encode(sha256(convert_to(
               (select salt from public.settings where id = 1) || '|device|' || coalesce(p_device, ''), 'UTF8')), 'hex');
  recent  int;
  removed boolean := false;
begin
  select * into cfg from public.settings where id = 1;

  if p_device is null or p_device !~ '^[A-Za-z0-9-]{16,64}$' or p_still_there is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  -- Votes only for real spots: form spots must exist and be on the map.
  if p_spot_key like 'sub:%' and not exists (
       select 1 from public.submissions
        where p_spot_key ~ '^sub:[0-9]{1,12}$'
          and id = substring(p_spot_key from 5)::bigint and show_on_map) then
    return jsonb_build_object('ok', false, 'reason', 'unknown_spot');
  end if;

  if exists (select 1 from public.votes
              where spot_key = p_spot_key and (voter_ip = ip_h or voter_dev = dev_h)
                and still_there = p_still_there) then
    -- Same button as last time: this tap takes the vote back (toggle off).
    delete from public.votes
     where spot_key = p_spot_key and (voter_ip = ip_h or voter_dev = dev_h);
    removed := true;
  else
    select count(*) into recent from public.votes
     where voter_ip = ip_h and created_at > now() - interval '1 day';
    if recent >= cfg.max_votes_per_day then
      return jsonb_build_object('ok', false, 'reason', 'too_many');
    end if;

    -- One vote per person per spot: drop their old answer, then save the new one.
    delete from public.votes
     where spot_key = p_spot_key and (voter_ip = ip_h or voter_dev = dev_h);
    insert into public.votes (spot_key, voter_ip, voter_dev, still_there)
    values (p_spot_key, ip_h, dev_h, p_still_there);
  end if;

  return jsonb_build_object('ok', true, 'removed', removed) || coalesce((
    select jsonb_build_object(
      'yes', count(*) filter (where still_there),
      'no',  count(*) filter (where not still_there),
      'last_yes', max(created_at) filter (where still_there))
    from public.votes
    where spot_key = p_spot_key
      and created_at > now() - make_interval(days => cfg.vote_window_days)), '{}'::jsonb);
exception
  when check_violation then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
end $$;
