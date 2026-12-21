-- Run once in the SQL Editor. Adds a "sent" tick for your own tracking.
-- Purely additive: existing codes, links and ballots are untouched, and voting never reads this column.
alter table codes add column if not exists sent boolean not null default false;
