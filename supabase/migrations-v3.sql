-- Run once in the SQL Editor.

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
