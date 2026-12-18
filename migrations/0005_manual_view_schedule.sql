-- Staff review public counts manually at each campaign's chosen hour interval.
ALTER TABLE campaigns ADD COLUMN view_check_interval_hours INTEGER NOT NULL DEFAULT 6
  CHECK (view_check_interval_hours BETWEEN 1 AND 168);
ALTER TABLE campaigns ADD COLUMN content_requirements TEXT NOT NULL DEFAULT ''
  CHECK (length(content_requirements) <= 4000);

DROP VIEW public_campaigns;
CREATE VIEW public_campaigns AS
SELECT c.id, c.brand_id, b.name AS brand_name, c.title, c.slug, c.category,
       c.campaign_type, c.brief, c.content_requirements, c.source_assets_url,
       c.rate_paisa_per_1000, c.max_payout_paisa, c.view_check_interval_hours,
       c.starts_at, c.ends_at, c.published_at
FROM campaigns c JOIN brands b ON b.id = c.brand_id
WHERE c.status = 'published' AND c.visibility = 'public';

-- Operations-only view; API role checks are still required before exposing it.
-- Derive due times so changing an interval or adding a snapshot cannot leave stale jobs.
CREATE VIEW manual_view_check_queue AS
WITH ranked_snapshots AS (
  SELECT s.*, ROW_NUMBER() OVER (
    PARTITION BY clip_id ORDER BY observed_at DESC, recorded_at DESC, rowid DESC
  ) AS position
  FROM view_snapshots s
)
SELECT cl.id AS clip_id, cl.campaign_id, cl.user_id, cl.platform, cl.posted_url,
       c.title AS campaign_title, c.view_check_interval_hours,
       s.id AS last_snapshot_id, s.observed_at AS last_checked_at,
       COALESCE(s.observed_views, 0) AS observed_views,
       COALESCE(s.eligible_views, 0) AS eligible_views,
       COALESCE(s.observed_at, cl.approved_at) + c.view_check_interval_hours * 3600
         AS next_check_at
FROM clips cl
JOIN campaigns c ON c.id = cl.campaign_id
LEFT JOIN ranked_snapshots s ON s.clip_id = cl.id AND s.position = 1
WHERE cl.status = 'approved' AND c.status = 'published'
  AND (c.starts_at IS NULL OR c.starts_at <= unixepoch())
  AND (c.ends_at IS NULL OR c.ends_at > unixepoch());
