-- Run once in the SQL Editor to allow Klipy GIF links.
alter table entries drop constraint if exists entries_media_url_check;
alter table entries add constraint entries_media_url_check check (media_url is null or media_url ~* '^https://(media[0-9]*\.tenor\.com|media[0-9]*\.giphy\.com|i\.giphy\.com|i\.imgur\.com|[a-z0-9-]+\.klipy\.com)/');
