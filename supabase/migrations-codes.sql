-- Run once in the SQL Editor: voters use one-time invite codes instead of Discord login.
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
