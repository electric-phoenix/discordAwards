-- Year-end awards schema. Paste the whole file into Supabase > SQL Editor and run it once.

create table settings (
  id int primary key default 1 check (id = 1),
  phase text not null default 'closed' check (phase in ('closed','nominate','vote','results')),
  year int not null default 2026
);
insert into settings default values;

create table admins (user_id uuid primary key references auth.users on delete cascade);

create table categories (
  id text primary key,
  name text not null,
  sort int not null default 0,
  image_url text,
  subtitle text,
  kind text not null default 'text' check (kind in ('text','gif')),
  source text not null default 'none'
);
insert into categories (id, name, sort, source) values
  ('game','Game of the Year',1,'game'), ('movie','Movie of the Year',2,'movie'), ('tv','Series of the Year',3,'tv'),
  ('anime','Anime of the Year',4,'anime'), ('album','Album of the Year',5,'album'), ('manga','Manga of the Year',6,'manga');
insert into categories (id, name, sort, kind, subtitle) values ('gif','GIF of the Year',7,'gif','The reaction that defined the server');

-- No column records who nominated an entry.
create table entries (
  id bigint generated always as identity primary key,
  category_id text not null references categories on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 80),
  hidden boolean not null default false,
  merged_into bigint references entries on delete set null,
  media_url text check (media_url is null or media_url ~* '^https://(media[0-9]*\.tenor\.com|media[0-9]*\.giphy\.com|i\.giphy\.com|i\.imgur\.com|[a-z0-9-]+\.klipy\.com)/'),
  image_url text check (image_url is null or image_url ~ '^https://'),
  audio_url text check (audio_url is null or audio_url ~ '^https://')
);
create unique index entries_unique_title on entries (category_id, lower(trim(title)));
create unique index entries_unique_media on entries (category_id, media_url) where media_url is not null;

-- Who has voted. Deliberately has no link to ballots and no timestamp.
create table voters (user_id uuid primary key references auth.users on delete cascade);

-- Ballots. Deliberately have no user id and no timestamp.
create table ballots (
  id uuid primary key default gen_random_uuid(),
  results jsonb not null  -- [{"w": winner_entry_id, "l": loser_entry_id}, ...]
);

create function is_admin() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from admins where user_id = auth.uid()) $$;

create function phase() returns text language sql stable security definer set search_path = public as
$$ select phase from settings where id = 1 $$;

alter table settings enable row level security;
alter table admins enable row level security;
alter table categories enable row level security;
alter table entries enable row level security;
alter table voters enable row level security;
alter table ballots enable row level security;

create policy "read settings" on settings for select using (true);
create policy "admin settings" on settings for update using (is_admin());

create policy "see own admin row" on admins for select using (user_id = auth.uid());

create policy "read categories" on categories for select using (true);
create policy "admin categories" on categories for all using (is_admin()) with check (is_admin());

create policy "read entries" on entries for select using (not hidden or is_admin());
create policy "nominate" on entries for insert to authenticated
  with check (phase() = 'nominate' and not hidden and merged_into is null);
create policy "admin entries" on entries for update using (is_admin()) with check (is_admin());
create policy "admin add entries" on entries for insert to authenticated with check (is_admin());
create policy "admin delete entries" on entries for delete using (is_admin());

create policy "see own vote flag" on voters for select using (user_id = auth.uid());
-- ballots: no policies, so nobody can read them directly; use get_matchups().

-- Records the vote flag and the anonymous ballot together. A second call fails.
create function submit_ballot(results jsonb) returns void language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if auth.uid() is null then raise exception 'Not logged in'; end if;
  if phase() <> 'vote' then raise exception 'Voting is not open'; end if;
  if jsonb_typeof(results) <> 'array' or jsonb_array_length(results) > 500 then raise exception 'Bad ballot'; end if;
  for r in select * from jsonb_array_elements(results) loop
    if not exists (
      select 1 from entries w join entries l on l.category_id = w.category_id
      where w.id = (r->>'w')::bigint and l.id = (r->>'l')::bigint and w.id <> l.id
        and not w.hidden and not l.hidden and w.merged_into is null and l.merged_into is null
    ) then raise exception 'Bad matchup'; end if;
  end loop;
  insert into voters (user_id) values (auth.uid());  -- fails if already voted
  insert into ballots (results) values (results);
end $$;

-- Every matchup from every ballot, with no ballot ids. Admin any time; everyone once results are out.
create function get_matchups() returns table (w bigint, l bigint) language sql stable security definer set search_path = public as $$
  select (m->>'w')::bigint, (m->>'l')::bigint
  from ballots, jsonb_array_elements(results) m
  where is_admin() or phase() = 'results'
$$;

create function voter_count() returns int language sql stable security definer set search_path = public as
$$ select count(*)::int from voters $$;

revoke execute on function submit_ballot(jsonb) from public, anon;
grant execute on function submit_ballot(jsonb) to authenticated;

-- Table access for the website. Row level security above still decides what each person can do.
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon, authenticated;
grant insert, update, delete on entries to authenticated;
grant update on settings to authenticated;
grant insert, update, delete on categories to authenticated;
-- Adding a title that already exists fills in its picture if it had none, instead of being ignored.
create or replace function nominate_entry(c text, t text, img text) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not logged in'; end if;
  if phase() <> 'nominate' and not is_admin() then raise exception 'Nominations are closed'; end if;
  if img is not null and img !~ '^https://' then raise exception 'Bad picture link'; end if;
  insert into entries (category_id, title, image_url) values (c, trim(regexp_replace(t, '\s+', ' ', 'g')), img)
  on conflict (category_id, lower(trim(title))) do update set image_url = coalesce(entries.image_url, excluded.image_url);
end $$;
revoke execute on function nominate_entry(text, text, text) from public, anon;
grant execute on function nominate_entry(text, text, text) to authenticated;

-- Admin only: wipe every ballot and every "has voted" flag.
create or replace function reset_votes() returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  delete from ballots where true;
  delete from voters where true;
end $$;
revoke execute on function reset_votes() from public, anon;
grant execute on function reset_votes() to authenticated;

-- ===== Later changes (also shipped as separate migration files) =====
alter table categories add column if not exists subtitle text;
alter table categories add column if not exists kind text not null default 'text' check (kind in ('text','gif'));
alter table entries add column if not exists media_url text
  check (media_url is null or media_url ~* '^https://(media[0-9]*\.tenor\.com|media[0-9]*\.giphy\.com|i\.giphy\.com|i\.imgur\.com|[a-z0-9-]+\.klipy\.com)/');
create unique index if not exists entries_unique_media on entries (category_id, media_url) where media_url is not null;
insert into categories (id, name, sort, kind, subtitle)
  values ('gif', 'GIF of the Year', 7, 'gif', 'The reaction that defined the server')
  on conflict (id) do nothing;
alter table entries drop constraint if exists entries_media_url_check;
alter table entries add constraint entries_media_url_check check (media_url is null or media_url ~* '^https://(media[0-9]*\.tenor\.com|media[0-9]*\.giphy\.com|i\.giphy\.com|i\.imgur\.com|[a-z0-9-]+\.klipy\.com)/');
alter table entries add column if not exists image_url text check (image_url is null or image_url ~ '^https://');
alter table categories add column if not exists source text not null default 'none';
update categories set source = case id when 'album' then 'album' when 'anime' then 'anime' when 'manga' then 'manga'
  when 'tv' then 'tv' when 'movie' then 'movie' when 'game' then 'game' else source end;

-- Adding a title that already exists fills in its picture if it had none, instead of being ignored.
create or replace function nominate_entry(c text, t text, img text) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not logged in'; end if;
  if phase() <> 'nominate' and not is_admin() then raise exception 'Nominations are closed'; end if;
  if img is not null and img !~ '^https://' then raise exception 'Bad picture link'; end if;
  insert into entries (category_id, title, image_url) values (c, trim(regexp_replace(t, '\s+', ' ', 'g')), img)
  on conflict (category_id, lower(trim(title))) do update set image_url = coalesce(entries.image_url, excluded.image_url);
end $$;
revoke execute on function nominate_entry(text, text, text) from public, anon;
grant execute on function nominate_entry(text, text, text) to authenticated;

-- Admin only: wipe every ballot and every "has voted" flag.
create or replace function reset_votes() returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  delete from ballots where true;
  delete from voters where true;
end $$;
revoke execute on function reset_votes() from public, anon;
grant execute on function reset_votes() to authenticated;
alter table entries add column if not exists audio_url text check (audio_url is null or audio_url ~ '^https://');
-- Codes are never linked to ballots, so nobody (admins included) can see who voted for what.

create table if not exists codes (
  code text primary key,
  used boolean not null default false
);
alter table codes enable row level security;
drop policy if exists "admin codes" on codes;
create policy "admin codes" on codes for all using (is_admin()) with check (is_admin());
grant select, insert, update, delete on codes to authenticated;

-- 'ok', 'used' or 'invalid'
create or replace function check_code(code text) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select case when used then 'used' else 'ok' end from codes where codes.code = upper(trim(check_code.code))), 'invalid')
$$;

drop function if exists nominate_entry(text, text, text);
create or replace function nominate_entry(code text, c text, t text, img text default null, media text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then
    if not exists (select 1 from codes where codes.code = upper(trim(nominate_entry.code))) then raise exception 'Invalid invite code'; end if;
    if phase() <> 'nominate' then raise exception 'Nominations are closed'; end if;
  end if;
  if img is not null and img !~ '^https://' then raise exception 'Bad picture link'; end if;
  insert into entries (category_id, title, image_url, media_url) values (c, trim(regexp_replace(t, '\s+', ' ', 'g')), img, media)
  on conflict (category_id, lower(trim(title))) do update set image_url = coalesce(entries.image_url, excluded.image_url);
exception when unique_violation then null;  -- same GIF already nominated
end $$;

drop function if exists submit_ballot(jsonb);
create or replace function submit_ballot(code text, results jsonb) returns void language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if phase() <> 'vote' then raise exception 'Voting is not open'; end if;
  if jsonb_typeof(results) <> 'array' or jsonb_array_length(results) > 500 then raise exception 'Bad ballot'; end if;
  for r in select * from jsonb_array_elements(results) loop
    if not exists (
      select 1 from entries w join entries l on l.category_id = w.category_id
      where w.id = (r->>'w')::bigint and l.id = (r->>'l')::bigint and w.id <> l.id
        and not w.hidden and not l.hidden and w.merged_into is null and l.merged_into is null
    ) then raise exception 'Bad matchup'; end if;
  end loop;
  update codes set used = true where codes.code = upper(trim(submit_ballot.code)) and not used;
  if not found then raise exception 'This invite code is invalid or has already been used'; end if;
  insert into ballots (results) values (results);
end $$;

create or replace function generate_codes(n int) returns setof text language plpgsql security definer set search_path = public as $$
declare k text; i int := 0;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  while i < least(n, 200) loop
    k := upper(substr(translate(replace(gen_random_uuid()::text, '-', ''), '01', ''), 1, 8));
    if length(k) = 8 then
      insert into codes (code) values (k) on conflict do nothing;
      if found then i := i + 1; return next k; end if;
    end if;
  end loop;
end $$;

create or replace function voter_count() returns int language sql stable security definer set search_path = public as
$$ select count(*)::int from codes where used $$;

create or replace function reset_votes() returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  delete from ballots where true;
  update codes set used = false where used;
end $$;

grant execute on function check_code(text) to anon, authenticated;
grant execute on function nominate_entry(text, text, text, text, text) to anon, authenticated;
grant execute on function submit_ballot(text, jsonb) to anon, authenticated;
revoke execute on function generate_codes(int) from public, anon;
grant execute on function generate_codes(int) to authenticated;

-- Nobody adds entries directly any more; it all goes through nominate_entry.
drop policy if exists "nominate" on entries;
-- The old "who has voted" table is no longer used.
drop table if exists voters;

-- Finally, remove stored Discord accounts for everyone except admins (you).
-- delete from auth.users where id not in (select user_id from admins);
-- Purely additive: existing codes, links and ballots are untouched, and voting never reads this column.
alter table codes add column if not exists sent boolean not null default false;
