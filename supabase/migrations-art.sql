-- Run once in the SQL Editor: cover art for entries and a lookup source per category.
alter table entries add column if not exists image_url text check (image_url is null or image_url ~ '^https://');
alter table categories add column if not exists source text not null default 'none';
update categories set source = case id when 'album' then 'album' when 'anime' then 'anime' when 'manga' then 'manga'
  when 'tv' then 'tv' when 'movie' then 'movie' when 'game' then 'game' else source end;
