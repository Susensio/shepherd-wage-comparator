-- Schema version 10 (ADR-0038): `mine.home` (`{ place, municipality, province }`, the shepherd's home village for the
-- job, private to the account) and `mine.kmHomeByRoad` (`kmHome` was worked out by road, not typed). Both are optional
-- and need no rewrite: only the stamp moves. The page's `upgrade[9]` in src/schema.js is the identity for browser copies
-- and backups.

update public.offers set schema_version = 10 where schema_version < 10;

-- A page of version 8 does not know that a figure worked out by road belongs to two villages: it would change the job's
-- village and write the old kilometres back as they were. Pages below 9 stop writing.
update public.app_meta set min_page_version = 9 where min_page_version < 9;
