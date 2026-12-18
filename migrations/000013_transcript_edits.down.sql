ALTER TABLE subtitle_requests DROP COLUMN edited_track;
ALTER TABLE subtitle_requests DROP COLUMN transcript_revision;
DELETE FROM schema_migrations WHERE version = 13;
