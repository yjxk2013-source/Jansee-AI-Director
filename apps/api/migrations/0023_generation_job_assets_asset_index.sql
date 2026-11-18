BEGIN;

CREATE INDEX IF NOT EXISTS generation_job_assets_asset_idx
  ON generation_job_assets(asset_id, job_id);

INSERT INTO schema_migrations(version)
VALUES ('0023_generation_job_assets_asset_index')
ON CONFLICT (version) DO NOTHING;

COMMIT;
