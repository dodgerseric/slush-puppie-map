-- =====================================================================
-- SoCal Slush Puppie Map: database setup for Supabase
--
-- What this creates:
--   settings     one row of knobs you can change (like how many people
--                must confirm a spot before it counts as crowd verified)
--   submissions  spots that visitors send in with the "Send us a spot" form
--   votes        "Still here?" answers, one per person per spot
--   3 functions  the ONLY things the public website is allowed to call
--   spot-photos  a private photo bucket (only you can see the photos)
--
-- How to run it: Supabase dashboard > SQL Editor > New query > paste this
-- whole file > Run. It is safe to run again later; it won't erase data.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Settings (edit these in Table Editor > settings)
-- ---------------------------------------------------------------------
create table if not exists public.settings (
  id                      int primary key default 1 check (id = 1),  -- only ever one row
  verify_threshold        int not null default 3,    -- "still here" votes needed to be Crowd verified
  gone_threshold          int not null default 3,    -- "it's gone" votes needed to show Reported gone
  vote_window_days        int not null default 180,  -- votes older than this stop counting
  auto_publish            boolean not null default true,  -- new submissions show on the map right away
  max_submissions_per_day int not null default 5,    -- per person (internet connection)
  max_votes_per_day       int not null default 40,   -- per person (internet connection)
  salt                    text not null default gen_random_uuid()::text  -- secret used to scramble IPs
);
insert into public.settings (id) values (1) on conflict (id) do nothing;


-- ---------------------------------------------------------------------
-- 2. Submissions from the "Send us a spot" form
--    To hide a spam or bad submission: Table Editor > submissions >
--    untick show_on_map for that row.
-- ---------------------------------------------------------------------
create table if not exists public.submissions (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  name        text not null check (char_length(name) between 2 and 80),
  type        text check (char_length(type) <= 40),
  address     text check (char_length(address) <= 160),
  city        text not null check (char_length(city) between 2 and 60),
  county      text check (char_length(county) <= 40),
  notes       text check (char_length(notes) <= 500),
  source_url  text check (source_url is null or (source_url ~ '^https://' and char_length(source_url) <= 300)),
  photo_path  text check (photo_path is null or photo_path ~ '^uploads/[A-Za-z0-9-]{8,64}\.jpg$'),
  lat         double precision not null check (lat between 32.5 and 35.8),     -- Southern California only
  lng         double precision not null check (lng between -121.0 and -114.0),
  show_on_map boolean not null default true,
  submitter   text not null   -- scrambled (hashed) internet address, used for spam limits only
);
create index if not exists submissions_submitter_idx on public.submissions (submitter, created_at);


-- ---------------------------------------------------------------------
-- 3. "Still here?" votes
--    spot_key is "csv:<name-city>" for spots in spots.csv and
--    "sub:<id>" for spots sent in through the form.
--    One vote per spot per internet connection AND per browser.
--    Voting again replaces your old answer.
-- ---------------------------------------------------------------------
create table if not exists public.votes (
  spot_key    text not null check (spot_key ~ '^(csv:[a-z0-9-]{1,100}|sub:[0-9]{1,12})$'),
  voter_ip    text not null,   -- scrambled internet address
  voter_dev   text not null,   -- scrambled browser id
  still_there boolean not null,
  created_at  timestamptz not null default now(),
  primary key (spot_key, voter_ip),
  unique (spot_key, voter_dev)
);
create index if not exists votes_ip_time_idx on public.votes (voter_ip, created_at);


-- ---------------------------------------------------------------------
-- 4. Lock the tables. Row Level Security with no policies means the
--    public key can't read or change them directly; the website has to go
--    through the functions below. (You still see everything in the
--    dashboard.)
-- ---------------------------------------------------------------------
alter table public.settings    enable row level security;
alter table public.submissions enable row level security;
alter table public.votes       enable row level security;
revoke all on public.settings, public.submissions, public.votes from anon, authenticated;


-- ---------------------------------------------------------------------
-- 5. Helper: who is calling? Returns a scrambled (one-way hashed)
--    version of the visitor's internet address, so we never store the
--    real one.
-- ---------------------------------------------------------------------
create or replace function public._caller_hash()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  h  json := nullif(current_setting('request.headers', true), '')::json;
  ip text := coalesce(
    h ->> 'cf-connecting-ip',
    h ->> 'x-real-ip',
    trim(split_part(h ->> 'x-forwarded-for', ',', 1)),
    'unknown');
  s  text := (select salt from public.settings where id = 1);
begin
  return encode(sha256(convert_to(s || '|ip|' || ip, 'UTF8')), 'hex');
end $$;
revoke all on function public._caller_hash() from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 6. submit_spot: called by the "Send us a spot" form
-- ---------------------------------------------------------------------
create or replace function public.submit_spot(
  p_name text, p_city text, p_lat double precision, p_lng double precision,
  p_type text default null, p_address text default null, p_county text default null,
  p_notes text default null, p_source_url text default null, p_photo_path text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  cfg    public.settings;
  who    text := public._caller_hash();
  recent int;
  dup    public.submissions;
  new_id bigint;
begin
  select * into cfg from public.settings where id = 1;

  -- Spam limit: a few submissions per day per internet connection.
  select count(*) into recent from public.submissions
   where submitter = who and created_at > now() - interval '1 day';
  if recent >= cfg.max_submissions_per_day then
    return jsonb_build_object('ok', false, 'reason', 'too_many');
  end if;

  -- Duplicate check: another submission within about 75 meters.
  select * into dup from public.submissions s
   where s.show_on_map
     and 111320 * sqrt(power(s.lat - p_lat, 2) + power((s.lng - p_lng) * cos(radians(p_lat)), 2)) < 75
   order by s.created_at limit 1;
  if found then
    return jsonb_build_object('ok', false, 'reason', 'duplicate',
                              'spot_key', 'sub:' || dup.id, 'name', dup.name);
  end if;

  insert into public.submissions
    (name, type, address, city, county, notes, source_url, photo_path, lat, lng, show_on_map, submitter)
  values
    (trim(p_name), nullif(trim(p_type), ''), nullif(trim(p_address), ''), trim(p_city),
     nullif(trim(p_county), ''), nullif(trim(p_notes), ''), nullif(trim(p_source_url), ''),
     nullif(p_photo_path, ''), p_lat, p_lng, cfg.auto_publish, who)
  returning id into new_id;

  return jsonb_build_object('ok', true, 'spot_key', 'sub:' || new_id, 'published', cfg.auto_publish);
exception
  when check_violation or not_null_violation then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
end $$;


-- ---------------------------------------------------------------------
-- 7. vote_spot: called by the "Still here?" buttons
-- ---------------------------------------------------------------------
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


-- ---------------------------------------------------------------------
-- 8. get_crowd_data: the website calls this on every page load to get
--    the visitor-sent spots and the vote counts. It never returns the
--    scrambled addresses or photo paths.
-- ---------------------------------------------------------------------
create or replace function public.get_crowd_data()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with cfg as (select * from public.settings where id = 1)
  select jsonb_build_object(
    'verify_threshold', (select verify_threshold from cfg),
    'gone_threshold',   (select gone_threshold from cfg),
    'submissions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', 'sub:' || s.id, 'name', s.name, 'type', s.type, 'address', s.address,
        'city', s.city, 'county', s.county, 'notes', s.notes, 'source', s.source_url,
        'lat', s.lat, 'lng', s.lng, 'created_at', s.created_at,
        'has_photo', s.photo_path is not null) order by s.created_at)
      from public.submissions s where s.show_on_map), '[]'::jsonb),
    'votes', coalesce((
      select jsonb_object_agg(v.spot_key, jsonb_build_object(
        'yes', v.yes, 'no', v.no, 'last_yes', v.last_yes))
      from (
        select spot_key,
               count(*) filter (where still_there)     as yes,
               count(*) filter (where not still_there) as no,
               max(created_at) filter (where still_there) as last_yes
        from public.votes
        where created_at > now() - make_interval(days => (select vote_window_days from cfg))
        group by spot_key) v), '{}'::jsonb));
$$;

-- Only these three functions are open to the public website.
revoke all on function public.submit_spot(text, text, double precision, double precision, text, text, text, text, text, text) from public;
revoke all on function public.vote_spot(text, boolean, text) from public;
revoke all on function public.get_crowd_data() from public;
grant execute on function public.submit_spot(text, text, double precision, double precision, text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.vote_spot(text, boolean, text) to anon, authenticated;
grant execute on function public.get_crowd_data() to anon, authenticated;


-- ---------------------------------------------------------------------
-- 9. Photo bucket. Private: visitors can upload a photo (max 5 MB, images
--    only) but nobody can view them except you, in Storage > spot-photos.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('spot-photos', 'spot-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg'];

drop policy if exists "Visitors can upload spot photos" on storage.objects;
create policy "Visitors can upload spot photos"
  on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'spot-photos' and name ~ '^uploads/[A-Za-z0-9-]{8,64}\.jpg$');


-- ---------------------------------------------------------------------
-- 10. unvote_spot: take back a "Still here?" vote (undo a misclick)
-- ---------------------------------------------------------------------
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
