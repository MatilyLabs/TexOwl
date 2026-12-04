-- Migration 002: Add tags and archive support
-- Already included in schema.sql, kept for tracking
-- ALTER TABLE projects ADD COLUMN tags TEXT DEFAULT '[]';
-- ALTER TABLE projects ADD COLUMN is_archived INTEGER DEFAULT 0;
SELECT 1;
