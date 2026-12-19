-- Run once in the SQL Editor (already included in schema.sql for fresh setups).
alter table categories add column if not exists subtitle text;
alter table categories add column if not exists kind text not null default 'text' check (kind in ('text','gif'));
alter table entries add column if not exists media_url text
  check (media_url is null or media_url ~* '^https://(media[0-9]*\.tenor\.com|media[0-9]*\.giphy\.com|i\.giphy\.com|i\.imgur\.com|[a-z0-9-]+\.klipy\.com)/');
create unique index if not exists entries_unique_media on entries (category_id, media_url) where media_url is not null;
insert into categories (id, name, sort, kind, subtitle)
  values ('gif', 'GIF of the Year', 7, 'gif', 'The reaction that defined the server')
  on conflict (id) do nothing;
