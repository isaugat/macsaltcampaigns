-- Adds the Logo and Theme Page campaign types. SQLite cannot widen campaign_type's CHECK
-- without rebuilding a table other tables point at, so `kind` holds the type from now on.
-- campaign_type stays filled (logo and theme_page store 'clipping') for the existing views.
ALTER TABLE campaigns ADD COLUMN kind TEXT NOT NULL DEFAULT 'clipping'
  CHECK (kind IN ('clipping', 'ugc', 'sound', 'logo', 'theme_page'));
UPDATE campaigns SET kind = campaign_type;
