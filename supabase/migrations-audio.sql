-- Run once in the SQL Editor: optional song-preview override per album entry.
alter table entries add column if not exists audio_url text check (audio_url is null or audio_url ~ '^https://');
