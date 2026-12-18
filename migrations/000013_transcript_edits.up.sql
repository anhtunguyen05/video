ALTER TABLE subtitle_requests ADD COLUMN edited_track text;
ALTER TABLE subtitle_requests ADD COLUMN transcript_revision integer NOT NULL DEFAULT 0;
INSERT INTO schema_migrations (version) VALUES (13) ON CONFLICT (version) DO NOTHING;
