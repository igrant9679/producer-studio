// Idempotent schema creation + a schema_version table for later migrations. Runs identically on PGlite and Postgres.
export const SCHEMA_VERSION = 44

export const DDL_V1 = `
CREATE TABLE IF NOT EXISTS schema_version (id integer PRIMARY KEY, version integer NOT NULL, updated_at double precision NOT NULL);

CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  avatar_color text NOT NULL,
  created_at double precision NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at double precision NOT NULL,
  created_at double precision NOT NULL,
  user_agent text
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);

CREATE TABLE IF NOT EXISTS workspaces (
  id text PRIMARY KEY,
  name text NOT NULL,
  personal boolean NOT NULL DEFAULT false,
  created_by text NOT NULL,
  created_at double precision NOT NULL
);

CREATE TABLE IF NOT EXISTS memberships (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL,
  created_at double precision NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX IF NOT EXISTS memberships_user_idx ON memberships(user_id);

CREATE TABLE IF NOT EXISTS invites (
  token text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL,
  created_by text NOT NULL,
  created_at double precision NOT NULL,
  accepted_at double precision,
  accepted_by text
);

CREATE TABLE IF NOT EXISTS projects (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'edit',
  doc jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  thumbnail text,
  duration double precision NOT NULL DEFAULT 0,
  width integer NOT NULL,
  height integer NOT NULL,
  is_template boolean NOT NULL DEFAULT false,
  trashed_at double precision,
  created_by text NOT NULL,
  created_at double precision NOT NULL,
  updated_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS projects_ws_idx ON projects(workspace_id, updated_at);

CREATE TABLE IF NOT EXISTS assets (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id text,
  kind text NOT NULL,
  name text NOT NULL,
  mime text NOT NULL,
  size double precision NOT NULL DEFAULT 0,
  status text NOT NULL,
  origin text NOT NULL DEFAULT 'upload',
  error text,
  source_key text NOT NULL,
  proxy_key text,
  thumb_key text,
  filmstrip_key text,
  audio_key text,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by text NOT NULL,
  created_at double precision NOT NULL,
  updated_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS assets_ws_idx ON assets(workspace_id, created_at);

CREATE TABLE IF NOT EXISTS jobs (
  id text PRIMARY KEY,
  kind text NOT NULL,
  status text NOT NULL,
  progress double precision NOT NULL DEFAULT 0,
  message text NOT NULL DEFAULT '',
  input jsonb NOT NULL,
  result jsonb,
  error text,
  project_id text,
  workspace_id text NOT NULL,
  user_id text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  cancel_requested boolean NOT NULL DEFAULT false,
  locked_by text,
  locked_at double precision,
  created_at double precision NOT NULL,
  updated_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_queue_idx ON jobs(status, created_at);
CREATE INDEX IF NOT EXISTS jobs_ws_idx ON jobs(workspace_id, created_at);

CREATE TABLE IF NOT EXISTS exports (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  workspace_id text NOT NULL,
  asset_id text NOT NULL,
  job_id text,
  name text NOT NULL,
  resolution text NOT NULL,
  fps integer NOT NULL,
  format text NOT NULL,
  size_bytes double precision NOT NULL,
  duration double precision NOT NULL,
  created_by text NOT NULL,
  created_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS exports_project_idx ON exports(project_id, created_at);

CREATE TABLE IF NOT EXISTS share_links (
  token text PRIMARY KEY,
  project_id text NOT NULL,
  export_id text,
  created_by text NOT NULL,
  created_at double precision NOT NULL
);

CREATE TABLE IF NOT EXISTS brand_kits (
  workspace_id text PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  doc jsonb NOT NULL,
  updated_at double precision NOT NULL
);
`

/**
 * v2 — desktop/cloud sync: server-wide change feed (change_seq on synced tables, set by triggers so every write
 * path bumps it), tombstones for hard deletes, asset sha256, device tokens.
 */
export const DDL_V2 = `
CREATE SEQUENCE IF NOT EXISTS change_seq;

ALTER TABLE projects ADD COLUMN IF NOT EXISTS change_seq bigint;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS change_seq bigint;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS sha256 text;
ALTER TABLE brand_kits ADD COLUMN IF NOT EXISTS change_seq bigint;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS change_seq bigint;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS change_seq bigint;

CREATE TABLE IF NOT EXISTS tombstones (
  kind text NOT NULL,
  id text NOT NULL,
  workspace_id text NOT NULL,
  change_seq bigint NOT NULL,
  deleted_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS tombstones_seq_idx ON tombstones(workspace_id, change_seq);

CREATE TABLE IF NOT EXISTS devices (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  created_at double precision NOT NULL,
  last_seen_at double precision
);
CREATE INDEX IF NOT EXISTS devices_user_idx ON devices(user_id);

CREATE OR REPLACE FUNCTION ps_bump_change_seq() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.change_seq := nextval('change_seq');
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION ps_tombstone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO tombstones (kind, id, workspace_id, change_seq, deleted_at)
  VALUES (TG_ARGV[0], OLD.id, OLD.workspace_id, nextval('change_seq'), extract(epoch from clock_timestamp()) * 1000);
  RETURN OLD;
END $$;

-- joining a workspace republishes its content so the new member's replicas receive it
CREATE OR REPLACE FUNCTION ps_membership_joined() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE projects SET change_seq = 0 WHERE workspace_id = NEW.workspace_id;
  UPDATE assets SET change_seq = 0 WHERE workspace_id = NEW.workspace_id;
  UPDATE brand_kits SET change_seq = 0 WHERE workspace_id = NEW.workspace_id;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS projects_change_seq ON projects;
CREATE TRIGGER projects_change_seq BEFORE INSERT OR UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION ps_bump_change_seq();
DROP TRIGGER IF EXISTS assets_change_seq ON assets;
CREATE TRIGGER assets_change_seq BEFORE INSERT OR UPDATE ON assets FOR EACH ROW EXECUTE FUNCTION ps_bump_change_seq();
DROP TRIGGER IF EXISTS brand_kits_change_seq ON brand_kits;
CREATE TRIGGER brand_kits_change_seq BEFORE INSERT OR UPDATE ON brand_kits FOR EACH ROW EXECUTE FUNCTION ps_bump_change_seq();
DROP TRIGGER IF EXISTS memberships_change_seq ON memberships;
CREATE TRIGGER memberships_change_seq BEFORE INSERT OR UPDATE ON memberships FOR EACH ROW EXECUTE FUNCTION ps_bump_change_seq();
DROP TRIGGER IF EXISTS workspaces_change_seq ON workspaces;
CREATE TRIGGER workspaces_change_seq BEFORE INSERT OR UPDATE ON workspaces FOR EACH ROW EXECUTE FUNCTION ps_bump_change_seq();
DROP TRIGGER IF EXISTS memberships_joined ON memberships;
CREATE TRIGGER memberships_joined AFTER INSERT ON memberships FOR EACH ROW EXECUTE FUNCTION ps_membership_joined();
DROP TRIGGER IF EXISTS projects_tombstone ON projects;
CREATE TRIGGER projects_tombstone AFTER DELETE ON projects FOR EACH ROW EXECUTE FUNCTION ps_tombstone('project');
DROP TRIGGER IF EXISTS assets_tombstone ON assets;
CREATE TRIGGER assets_tombstone AFTER DELETE ON assets FOR EACH ROW EXECUTE FUNCTION ps_tombstone('asset');

UPDATE projects SET change_seq = 0 WHERE change_seq IS NULL;
UPDATE assets SET change_seq = 0 WHERE change_seq IS NULL;
UPDATE brand_kits SET change_seq = 0 WHERE change_seq IS NULL;
UPDATE memberships SET change_seq = 0 WHERE change_seq IS NULL;
UPDATE workspaces SET change_seq = 0 WHERE change_seq IS NULL;
CREATE INDEX IF NOT EXISTS projects_seq_idx ON projects(workspace_id, change_seq);
CREATE INDEX IF NOT EXISTS assets_seq_idx ON assets(workspace_id, change_seq);
`

/**
 * v3 — bring-your-own-key AI providers: per-workspace AI settings (non-secret JSON) and encrypted provider keys
 * (AES-256-GCM, key from SECRETS_KEY). Deliberately no change_seq triggers: never part of the sync change feed.
 */
export const DDL_V3 = `
CREATE TABLE IF NOT EXISTS workspace_ai_settings (
  workspace_id text PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  doc jsonb NOT NULL,
  updated_at double precision NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_keys (
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider text NOT NULL,
  ciphertext text NOT NULL,
  iv text NOT NULL,
  tag text NOT NULL,
  last4 text NOT NULL,
  updated_at double precision NOT NULL,
  PRIMARY KEY (workspace_id, provider)
);
`

/**
 * v4 — per-user appearance preferences (UserPreferences JSON). No change_seq trigger: not part of the sync feed.
 */
export const DDL_V4 = `
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  doc jsonb NOT NULL,
  updated_at double precision NOT NULL
);
`

/**
 * v5 — leaving a workspace (membership deleted, including by a workspace delete cascading) writes a tombstone
 * ('membership', user_id, workspace_id) so that user's desktop replicas drop the space (SyncChanges.deleted.workspaces).
 */
export const DDL_V5 = `
CREATE OR REPLACE FUNCTION ps_membership_left() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO tombstones (kind, id, workspace_id, change_seq, deleted_at)
  VALUES ('membership', OLD.user_id, OLD.workspace_id, nextval('change_seq'), extract(epoch from clock_timestamp()) * 1000);
  RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS memberships_left ON memberships;
CREATE TRIGGER memberships_left AFTER DELETE ON memberships FOR EACH ROW EXECUTE FUNCTION ps_membership_left();
CREATE INDEX IF NOT EXISTS tombstones_membership_idx ON tombstones(id, change_seq) WHERE kind = 'membership';
`

/**
 * v6 — VoiceStudio voice profiles (cloned / designed voices). The reference audio and the VoiceStudio-side profile live
 * only on the desktop that created it (`device_id`, `vs_profile_id` is local-only); the row itself syncs like a project
 * (change_seq + tombstones) so every replica can list and use the voice. Relay jobs (`voice.relay`) let the cloud ask that
 * desktop to generate speech.
 */
export const DDL_V6 = `
CREATE TABLE IF NOT EXISTS voice_profiles (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL,
  engine text NOT NULL,
  language text,
  gender text,
  description text,
  consent jsonb NOT NULL,
  device_id text,
  vs_profile_id text,
  sample_asset_id text,
  created_by text NOT NULL,
  created_at double precision NOT NULL,
  updated_at double precision NOT NULL,
  change_seq bigint
);
CREATE INDEX IF NOT EXISTS voice_profiles_ws_idx ON voice_profiles(workspace_id, change_seq);
DROP TRIGGER IF EXISTS voice_profiles_change_seq ON voice_profiles;
CREATE TRIGGER voice_profiles_change_seq BEFORE INSERT OR UPDATE ON voice_profiles FOR EACH ROW EXECUTE FUNCTION ps_bump_change_seq();
DROP TRIGGER IF EXISTS voice_profiles_tombstone ON voice_profiles;
CREATE TRIGGER voice_profiles_tombstone AFTER DELETE ON voice_profiles FOR EACH ROW EXECUTE FUNCTION ps_tombstone('voice_profile');

-- republish a workspace's voices to a member who joins it (ps_membership_joined covers projects/assets/brand)
CREATE OR REPLACE FUNCTION ps_membership_joined() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE projects SET change_seq = 0 WHERE workspace_id = NEW.workspace_id;
  UPDATE assets SET change_seq = 0 WHERE workspace_id = NEW.workspace_id;
  UPDATE brand_kits SET change_seq = 0 WHERE workspace_id = NEW.workspace_id;
  UPDATE voice_profiles SET change_seq = 0 WHERE workspace_id = NEW.workspace_id;
  RETURN NEW;
END $$;
`

/**
 * v7 — invites expire (7 days from creation; older rows count from created_at) and can be withdrawn by an owner.
 * An invite is accepted only by the account whose email it was sent to.
 */
export const DDL_V7 = `
ALTER TABLE invites ADD COLUMN IF NOT EXISTS expires_at double precision;
ALTER TABLE invites ADD COLUMN IF NOT EXISTS revoked_at double precision;
CREATE INDEX IF NOT EXISTS invites_ws_idx ON invites(workspace_id);
`

/**
 * v8 — a safe resume point for the change feed. change_seq is taken when a row is written, not when its transaction
 * commits, so a slow transaction can commit after newer changes were already read, behind a desktop's cursor. Every
 * change-writing transaction now registers where its changes start before taking its first number: a shared
 * transaction-level advisory lock keyed (CHANGE_LOCK_NS << 48) | <the sequence's value just before>, held until it ends.
 * The feed (routes/sync.ts) reads the sequence, then these locks, then the rows, and never lets `safe` pass the
 * lowest registered value. Shared locks never wait on each other, so writers don't block. Same on PGlite and Postgres.
 */
export const DDL_V8 = `
CREATE OR REPLACE FUNCTION ps_next_change_seq() RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
  low bigint;
BEGIN
  IF current_setting('ps.change_tx', true) IS DISTINCT FROM txid_current()::text THEN
    SELECT last_value INTO low FROM change_seq;
    PERFORM pg_advisory_xact_lock_shared((20563::bigint << 48) | low);
    PERFORM set_config('ps.change_tx', txid_current()::text, true);
  END IF;
  RETURN nextval('change_seq');
END $$;

CREATE OR REPLACE FUNCTION ps_bump_change_seq() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.change_seq := ps_next_change_seq();
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION ps_tombstone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO tombstones (kind, id, workspace_id, change_seq, deleted_at)
  VALUES (TG_ARGV[0], OLD.id, OLD.workspace_id, ps_next_change_seq(), extract(epoch from clock_timestamp()) * 1000);
  RETURN OLD;
END $$;

CREATE OR REPLACE FUNCTION ps_membership_left() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO tombstones (kind, id, workspace_id, change_seq, deleted_at)
  VALUES ('membership', OLD.user_id, OLD.workspace_id, ps_next_change_seq(), extract(epoch from clock_timestamp()) * 1000);
  RETURN OLD;
END $$;
`

/**
 * v9 — voice profiles carry a server-stamped version (1 on create, +1 on every change the cloud accepts), so replicas
 * order edits by what the cloud saw, never by each computer's clock.
 */
export const DDL_V9 = `
ALTER TABLE voice_profiles ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
`

/**
 * v10 — project version history (the last saves of every project, thinned with age; services/versions.ts) and
 * idempotency keys for POSTs (a retried request answers with the first one's response instead of running again).
 * Neither is synced to desktops.
 */
export const DDL_V10 = `
CREATE TABLE IF NOT EXISTS project_versions (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  workspace_id text NOT NULL,
  version integer NOT NULL,
  doc jsonb NOT NULL,
  label text NOT NULL,
  name text,
  note text,
  size_bytes integer NOT NULL,
  created_by text,
  created_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS project_versions_project_idx ON project_versions(project_id, created_at);
CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id text NOT NULL,
  key text NOT NULL,
  method text NOT NULL,
  path text NOT NULL,
  body_hash text NOT NULL,
  status integer,
  response text,
  content_type text,
  created_at double precision NOT NULL,
  PRIMARY KEY (user_id, key)
);
CREATE INDEX IF NOT EXISTS idempotency_keys_created_idx ON idempotency_keys(created_at);
`

/**
 * v11 — collaboration. Share links get their own settings (expiry, password, download, comments) and a view count.
 * Timecoded review comments (threaded: a reply names its thread's first comment; share-page visitors comment with a
 * name and no account). A per-space activity feed. None of these sync to desktops: they live on the cloud.
 */
export const DDL_V11 = `
ALTER TABLE share_links ADD COLUMN IF NOT EXISTS expires_at double precision;
ALTER TABLE share_links ADD COLUMN IF NOT EXISTS password_hash text;
ALTER TABLE share_links ADD COLUMN IF NOT EXISTS allow_download boolean NOT NULL DEFAULT true;
ALTER TABLE share_links ADD COLUMN IF NOT EXISTS allow_comments boolean NOT NULL DEFAULT false;
ALTER TABLE share_links ADD COLUMN IF NOT EXISTS views integer NOT NULL DEFAULT 0;
ALTER TABLE share_links ADD COLUMN IF NOT EXISTS last_viewed_at double precision;
CREATE INDEX IF NOT EXISTS share_links_project_idx ON share_links(project_id);

CREATE TABLE IF NOT EXISTS comments (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  workspace_id text NOT NULL,
  parent_id text,
  author_id text,
  author_name text NOT NULL,
  share_token text,
  body text NOT NULL,
  at double precision,
  x double precision,
  y double precision,
  resolved_at double precision,
  resolved_by text,
  created_at double precision NOT NULL,
  updated_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS comments_project_idx ON comments(project_id, created_at);

CREATE TABLE IF NOT EXISTS activity (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  project_id text,
  actor_id text,
  actor_name text NOT NULL,
  kind text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS activity_ws_idx ON activity(workspace_id, created_at, id);
`

/**
 * v12 — accounts and mail. Single-use tokens for password reset and email verification (only their sha256 is kept),
 * when an account's address was confirmed, its notification choices, when a session was last used, and when an
 * invite was last emailed.
 */
export const DDL_V12 = `
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at double precision;
ALTER TABLE users ADD COLUMN IF NOT EXISTS notify jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen_at double precision;
ALTER TABLE invites ADD COLUMN IF NOT EXISTS sent_at double precision;
ALTER TABLE invites ADD COLUMN IF NOT EXISTS sends integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS auth_tokens (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL,
  email text NOT NULL,
  ip text,
  created_at double precision NOT NULL,
  expires_at double precision NOT NULL,
  used_at double precision
);
CREATE INDEX IF NOT EXISTS auth_tokens_user_idx ON auth_tokens(user_id, purpose, created_at);
CREATE INDEX IF NOT EXISTS auth_tokens_ip_idx ON auth_tokens(ip, created_at);
`

/**
 * v13 — the media trash (a deleted clip keeps its files until the trash is emptied or its time there runs out) and
 * the space-wide exports list (every export of a space, newest first).
 */
export const DDL_V13 = `
ALTER TABLE assets ADD COLUMN IF NOT EXISTS trashed_at double precision;
CREATE INDEX IF NOT EXISTS assets_ws_trashed_idx ON assets(workspace_id, trashed_at);
CREATE INDEX IF NOT EXISTS exports_ws_idx ON exports(workspace_id, created_at, id);
`

/**
 * v14 — brand kits and voice (R3-C): a space's other brand kits (brand_kits stays its default, the one desktops sync),
 * font files uploaded for them, the space's own settings (pronunciation dictionary, its sample project), and each member's own settings
 * in a space (Voice Studio draft, favourite voices, the onboarding checklist). None of these sync to desktops.
 */
export const DDL_V14 = `
CREATE TABLE IF NOT EXISTS extra_brand_kits (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  doc jsonb NOT NULL,
  created_by text,
  created_at double precision NOT NULL,
  updated_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS extra_brand_kits_ws_idx ON extra_brand_kits(workspace_id, created_at);

CREATE TABLE IF NOT EXISTS brand_fonts (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  family text NOT NULL,
  format text NOT NULL,
  weight integer NOT NULL DEFAULT 400,
  italic boolean NOT NULL DEFAULT false,
  storage_key text NOT NULL,
  size_bytes integer NOT NULL,
  created_by text,
  created_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS brand_fonts_ws_idx ON brand_fonts(workspace_id, family);

CREATE TABLE IF NOT EXISTS space_settings (
  workspace_id text PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  doc jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at double precision NOT NULL
);

CREATE TABLE IF NOT EXISTS member_settings (
  user_id text NOT NULL,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  doc jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at double precision NOT NULL,
  PRIMARY KEY (user_id, workspace_id)
);
`

/**
 * v15 — usage and limits that hold across replicas. Rate windows (requests per user, IP or space in a time window);
 * daily usage per space and person (AI requests and tokens per provider and model, job minutes per kind); whether a
 * space may use the server's own AI key (spaces that existed before v15 keep it, new ones start without it). An index
 * for the fair claim, which counts each space's running jobs, and when each job's latest run started (queue waits
 * and the job history). None of these sync to desktops.
 */
export const DDL_V15 = `
CREATE TABLE IF NOT EXISTS rate_windows (
  key text PRIMARY KEY,
  n integer NOT NULL,
  reset_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_windows_reset_idx ON rate_windows(reset_at);
CREATE TABLE IF NOT EXISTS usage_daily (
  workspace_id text NOT NULL,
  user_id text NOT NULL DEFAULT '',
  day text NOT NULL,
  metric text NOT NULL,
  subject text NOT NULL DEFAULT '',
  amount double precision NOT NULL DEFAULT 0,
  updated_at double precision NOT NULL,
  PRIMARY KEY (workspace_id, day, metric, subject, user_id)
);
CREATE INDEX IF NOT EXISTS usage_daily_user_idx ON usage_daily(user_id, day);
CREATE TABLE IF NOT EXISTS workspace_usage_settings (
  workspace_id text PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  builtin_ai boolean NOT NULL DEFAULT false,
  updated_by text,
  updated_at double precision NOT NULL
);
INSERT INTO workspace_usage_settings (workspace_id, builtin_ai, updated_at)
  SELECT id, true, extract(epoch from clock_timestamp()) * 1000 FROM workspaces
  ON CONFLICT (workspace_id) DO NOTHING;
CREATE INDEX IF NOT EXISTS jobs_ws_status_idx ON jobs(workspace_id, status);
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS started_at double precision;
`

/**
 * v16 — operations (R4-A): the security audit log (sign-ins, account and access changes, operator actions); who has
 * a project open, in Postgres so several API processes share it; what each job waited, ran and used, and its raw
 * error for operators (people see a plain sentence); an operator can disable an account. None of these sync to
 * desktops.
 */
export const DDL_V16 = `
CREATE TABLE IF NOT EXISTS audit_log (
  id text PRIMARY KEY,
  at double precision NOT NULL,
  kind text NOT NULL,
  actor_id text,
  actor_email text,
  workspace_id text,
  target_id text,
  target text,
  ip text,
  user_agent text,
  request_id text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS audit_log_ws_idx ON audit_log(workspace_id, at, id);
CREATE INDEX IF NOT EXISTS audit_log_at_idx ON audit_log(at, id);
CREATE INDEX IF NOT EXISTS audit_log_actor_idx ON audit_log(actor_id, at);
CREATE INDEX IF NOT EXISTS audit_log_target_idx ON audit_log(target_id, at);

CREATE TABLE IF NOT EXISTS presence (
  project_id text NOT NULL,
  user_id text NOT NULL,
  client text NOT NULL,
  workspace_id text NOT NULL,
  name text NOT NULL,
  color text NOT NULL,
  role text NOT NULL,
  since double precision NOT NULL,
  seen double precision NOT NULL,
  PRIMARY KEY (project_id, user_id, client)
);
CREATE INDEX IF NOT EXISTS presence_seen_idx ON presence(seen);

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS wait_ms double precision;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS run_ms double precision;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS peak_rss double precision;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS error_detail text;
CREATE INDEX IF NOT EXISTS jobs_status_created_idx ON jobs(status, created_at);

ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at double precision;

CREATE INDEX IF NOT EXISTS tombstones_deleted_idx ON tombstones(deleted_at);
CREATE INDEX IF NOT EXISTS auth_tokens_expires_idx ON auth_tokens(expires_at);
`

/**
 * v17 — the media pipeline (P-5, P-21): resumable multipart uploads in progress (which storage upload holds a clip's
 * parts), and an index for finding an identical file already processed in the same space (same sha256), so an upload
 * of it reuses that clip's proxy, thumbnails and waveform instead of making them again.
 */
export const DDL_V17 = `
CREATE TABLE IF NOT EXISTS upload_sessions (
  asset_id text PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  key text NOT NULL,
  upload_id text NOT NULL,
  part_size double precision NOT NULL,
  size double precision NOT NULL,
  created_at double precision NOT NULL,
  updated_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS upload_sessions_updated_idx ON upload_sessions(updated_at);
CREATE INDEX IF NOT EXISTS assets_ws_sha256_idx ON assets(workspace_id, sha256) WHERE sha256 IS NOT NULL;
`

/**
 * v18 — a sync feed that can forget (R4-C). Deleting tombstones (compaction) raises the feed's horizon: a replica whose
 * cursor is below it may have missed deletes and does a full resync. A space's other brand kits and its font files
 * now sync to desktops (change_seq, tombstones 'brand_kit' / 'brand_font', republished to a member who joins).
 */
export const DDL_V18 = `
CREATE TABLE IF NOT EXISTS sync_horizon (
  id integer PRIMARY KEY,
  seq bigint NOT NULL,
  updated_at double precision NOT NULL
);
CREATE OR REPLACE FUNCTION ps_tombstones_compacted() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  top bigint;
BEGIN
  SELECT max(change_seq) INTO top FROM gone;
  IF top IS NOT NULL THEN
    INSERT INTO sync_horizon (id, seq, updated_at) VALUES (1, top, extract(epoch from clock_timestamp()) * 1000)
    ON CONFLICT (id) DO UPDATE SET seq = GREATEST(sync_horizon.seq, EXCLUDED.seq), updated_at = EXCLUDED.updated_at;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS tombstones_compacted ON tombstones;
CREATE TRIGGER tombstones_compacted AFTER DELETE ON tombstones REFERENCING OLD TABLE AS gone FOR EACH STATEMENT EXECUTE FUNCTION ps_tombstones_compacted();
CREATE INDEX IF NOT EXISTS tombstones_deleted_idx ON tombstones(deleted_at);

ALTER TABLE extra_brand_kits ADD COLUMN IF NOT EXISTS change_seq bigint;
ALTER TABLE brand_fonts ADD COLUMN IF NOT EXISTS change_seq bigint;
DROP TRIGGER IF EXISTS extra_brand_kits_change_seq ON extra_brand_kits;
CREATE TRIGGER extra_brand_kits_change_seq BEFORE INSERT OR UPDATE ON extra_brand_kits FOR EACH ROW EXECUTE FUNCTION ps_bump_change_seq();
DROP TRIGGER IF EXISTS brand_fonts_change_seq ON brand_fonts;
CREATE TRIGGER brand_fonts_change_seq BEFORE INSERT OR UPDATE ON brand_fonts FOR EACH ROW EXECUTE FUNCTION ps_bump_change_seq();
DROP TRIGGER IF EXISTS extra_brand_kits_tombstone ON extra_brand_kits;
CREATE TRIGGER extra_brand_kits_tombstone AFTER DELETE ON extra_brand_kits FOR EACH ROW EXECUTE FUNCTION ps_tombstone('brand_kit');
DROP TRIGGER IF EXISTS brand_fonts_tombstone ON brand_fonts;
CREATE TRIGGER brand_fonts_tombstone AFTER DELETE ON brand_fonts FOR EACH ROW EXECUTE FUNCTION ps_tombstone('brand_font');
UPDATE extra_brand_kits SET change_seq = 0 WHERE change_seq IS NULL;
UPDATE brand_fonts SET change_seq = 0 WHERE change_seq IS NULL;
CREATE INDEX IF NOT EXISTS extra_brand_kits_seq_idx ON extra_brand_kits(workspace_id, change_seq);
CREATE INDEX IF NOT EXISTS brand_fonts_seq_idx ON brand_fonts(workspace_id, change_seq);

CREATE OR REPLACE FUNCTION ps_membership_joined() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE projects SET change_seq = 0 WHERE workspace_id = NEW.workspace_id;
  UPDATE assets SET change_seq = 0 WHERE workspace_id = NEW.workspace_id;
  UPDATE brand_kits SET change_seq = 0 WHERE workspace_id = NEW.workspace_id;
  UPDATE voice_profiles SET change_seq = 0 WHERE workspace_id = NEW.workspace_id;
  UPDATE extra_brand_kits SET change_seq = 0 WHERE workspace_id = NEW.workspace_id;
  UPDATE brand_fonts SET change_seq = 0 WHERE workspace_id = NEW.workspace_id;
  RETURN NEW;
END $$;
`

/**
 * v19 — AI keys shared between spaces. An owner of two spaces lets one use the other's stored key: a pointer to the
 * key's row (never a copy), so replacing or removing the key reaches every space that uses it. One source per
 * receiving space and provider. Like ai_keys, never part of the sync change feed.
 */
export const DDL_V19 = `
CREATE TABLE IF NOT EXISTS ai_key_shares (
  to_workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider text NOT NULL,
  from_workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by text,
  created_at double precision NOT NULL,
  PRIMARY KEY (to_workspace_id, provider)
);
CREATE INDEX IF NOT EXISTS ai_key_shares_from_idx ON ai_key_shares(from_workspace_id, provider);
`

/**
 * v20 — what a linked desktop can make for the cloud (VoiceStudio 0.5.8's sound effects): the desktop reports it
 * (PUT /api/voice/abilities), and the website sends a sound effect only to a desktop that can make one.
 */
export const DDL_V20 = `
ALTER TABLE devices ADD COLUMN IF NOT EXISTS abilities jsonb;
`

/**
 * v21 — memberships bought on a membership website (meyousocial.com) for a space: one per space, found by the
 * website's own id for it (source + external_id). Provisioning (/api/provision) writes them; the plan and status decide
 * what the space gets (services/membership.ts). Not synced; deleted with the space.
 */
export const DDL_V21 = `
CREATE TABLE IF NOT EXISTS workspace_plans (
  workspace_id text PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  source text NOT NULL,
  external_id text NOT NULL,
  plan text NOT NULL,
  status text NOT NULL,
  seats integer,
  email text,
  created_at double precision NOT NULL,
  updated_at double precision NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS workspace_plans_external_idx ON workspace_plans(source, external_id);
`

/**
 * v22 — settings of the whole server that an operator changes in the app (not per space): first, which shared key
 * serves spaces that chose no AI provider (services/platform-ai.ts: the server's Claude or OpenRouter). Not synced.
 */
export const DDL_V22 = `
CREATE TABLE IF NOT EXISTS platform_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_by text,
  updated_at double precision NOT NULL
);
`

/**
 * v23 — "Memory", part 4a: the rules a space has set for its AI (core/spaceRules.ts). One row a rule: its words, where
 * it applies (everywhere or one area), whether it is on, where it was saved from, who saved it. Not synced.
 */
export const DDL_V23 = `
CREATE TABLE IF NOT EXISTS space_rules (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  text text NOT NULL,
  "where" text NOT NULL,
  "on" boolean NOT NULL DEFAULT true,
  source jsonb,
  created_by text NOT NULL,
  created_at double precision NOT NULL,
  updated_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS space_rules_workspace_idx ON space_rules(workspace_id);
`

/** v24: the space's graphics library ("Memory", part 4b; core/spaceGraphics.ts): every graphic put on, kept once by its key. Not synced. */
export const DDL_V24 = `
CREATE TABLE IF NOT EXISTS space_graphics (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  key text NOT NULL,
  name text NOT NULL,
  graphic jsonb NOT NULL,
  layout text,
  picture jsonb,
  drawing jsonb,
  source jsonb,
  uses integer NOT NULL DEFAULT 1,
  last_used_at double precision NOT NULL,
  created_by text NOT NULL,
  created_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS space_graphics_workspace_idx ON space_graphics(workspace_id);
CREATE UNIQUE INDEX IF NOT EXISTS space_graphics_key_idx ON space_graphics(workspace_id, key);
`

/**
 * v25 — "Memory", part 4c: the corrections a space's people make (core/spaceCorrections.ts): what they typed in the
 * rewrite box, Voice Studio's writer and a brief's notes, and the kinds of graphic they turned off. A correction that
 * comes back is offered as a rule. `dismissed`: put aside ("Not now", or saved as a rule). Not synced.
 */
export const DDL_V25 = `
CREATE TABLE IF NOT EXISTS space_corrections (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  kind text NOT NULL,
  text text NOT NULL,
  "where" text NOT NULL,
  occasion text NOT NULL DEFAULT '',
  source jsonb,
  dismissed boolean NOT NULL DEFAULT false,
  created_by text NOT NULL,
  created_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS space_corrections_workspace_idx ON space_corrections(workspace_id, created_at);
`

/** Namespace (high 16 bits) of the advisory lock keys in DDL_V8: 'PS'. */
export const CHANGE_LOCK_NS = 20563

/**
 * v26 — What's new (core/whatsNew.ts, shell/WhatsNew.tsx): when the person last closed the banner, so it shows only the
 * changes since. Null: never closed (the changes since the account was made are shown).
 */
export const DDL_V26 = `
ALTER TABLE users ADD COLUMN IF NOT EXISTS whats_new_seen_at double precision;
`

/**
 * v27 — Ready to post (roadmap step 8, part 8a): the words to post written for an export (titles, description,
 * chapters, hashtags, a caption per platform; core/postWords.ts), kept with it so Publisher can read them (step 12).
 */
export const DDL_V27 = `
ALTER TABLE exports ADD COLUMN IF NOT EXISTS post jsonb;
`

/**
 * v28 — Ready to post, part 8b: an export's three thumbnails (core/thumbnails.ts ExportThumbs: the frames offered, the
 * words, each design's check at list size, the one chosen). The pictures are in storage under the export's asset.
 */
export const DDL_V28 = `
ALTER TABLE exports ADD COLUMN IF NOT EXISTS thumbs jsonb;
`

/**
 * v29 — Publish through Publisher (roadmap step 12b): a space's connection to MeYouSocial Publisher (its address and a
 * workspace API token, sealed like AI keys with SECRETS_KEY, bound to the space), and on each export what was sent.
 */
export const DDL_V29 = `
CREATE TABLE IF NOT EXISTS publisher_links (
  workspace_id text PRIMARY KEY,
  url text NOT NULL,
  token_ciphertext text NOT NULL,
  token_iv text NOT NULL,
  token_tag text NOT NULL,
  token_hint text NOT NULL,
  checked_at bigint,
  check_error text,
  check_workspace text,
  check_accounts integer,
  set_by text NOT NULL,
  set_at bigint NOT NULL
);
ALTER TABLE exports ADD COLUMN IF NOT EXISTS published jsonb;
`

/**
 * v30 — Agents (roadmap step 13a): keys an AI app uses to read and edit one space as the person who made them. Only the
 * key's hash is kept; a key goes with its person or its space.
 */
export const DDL_V30 = `
CREATE TABLE IF NOT EXISTS agent_keys (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  access text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  token_hint text NOT NULL,
  created_at bigint NOT NULL,
  last_used_at bigint,
  last_app text
);
CREATE INDEX IF NOT EXISTS agent_keys_workspace_idx ON agent_keys(workspace_id);
CREATE INDEX IF NOT EXISTS agent_keys_user_idx ON agent_keys(user_id);
`

/**
 * v31 — Signing in an AI app (roadmap step 13c): apps that registered, a person's yes on its way to the app (a code), and
 * the tokens it opens. The connection itself is an agent_keys row with no key. Answers that once held a new key in
 * plain text (kept for retries before 13b) go.
 */
export const DDL_V31 = `
ALTER TABLE agent_keys ALTER COLUMN token_hash DROP NOT NULL;
ALTER TABLE agent_keys ADD COLUMN IF NOT EXISTS client_id text;
ALTER TABLE agent_keys ADD COLUMN IF NOT EXISTS client_host text;
CREATE TABLE IF NOT EXISTS oauth_clients (
  id text PRIMARY KEY,
  name text NOT NULL,
  redirect_uris jsonb NOT NULL,
  created_at bigint NOT NULL,
  used_at bigint
);
CREATE TABLE IF NOT EXISTS oauth_codes (
  hash text PRIMARY KEY,
  client_id text NOT NULL,
  client_name text NOT NULL,
  client_host text NOT NULL,
  redirect_uri text NOT NULL,
  challenge text NOT NULL,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  access text NOT NULL,
  expires_at bigint NOT NULL,
  used_at bigint,
  key_id text
);
CREATE TABLE IF NOT EXISTS agent_tokens (
  hash text PRIMARY KEY,
  key_id text NOT NULL REFERENCES agent_keys(id) ON DELETE CASCADE,
  kind text NOT NULL,
  expires_at bigint NOT NULL,
  used_at bigint
);
CREATE INDEX IF NOT EXISTS agent_tokens_key_idx ON agent_tokens(key_id);
DELETE FROM idempotency_keys WHERE path LIKE '/api/agents/%';
`

/** v32 — Recipes (roadmap step 15; core/recipes.ts): a space's saved ways of editing a recording. Not synced. */
export const DDL_V32 = `
CREATE TABLE IF NOT EXISTS space_recipes (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  name text NOT NULL,
  steps jsonb NOT NULL,
  uses integer NOT NULL DEFAULT 0,
  created_by text NOT NULL,
  created_at double precision NOT NULL,
  updated_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS space_recipes_workspace_idx ON space_recipes(workspace_id);
`

/**
 * v33: what a space's footage shows (roadmap step 17; services/footage-index.ts): one row a clip, its stretches' times and
 * the picture model's numbers for them (base64, one byte each). Made by the server, never sent anywhere or synced; made
 * again when the clip's file or the model changes. `status` working | done | error, with a lease while it is looked at.
 */
export const DDL_V33 = `
CREATE TABLE IF NOT EXISTS footage_index (
  asset_id text PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  workspace_id text NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  model text NOT NULL,
  source_key text NOT NULL,
  status text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  locked_by text,
  locked_at double precision,
  spans jsonb NOT NULL DEFAULT '[]'::jsonb,
  vectors text NOT NULL DEFAULT '',
  error text,
  ms double precision,
  updated_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS footage_index_workspace_idx ON footage_index(workspace_id, status);
`

/**
 * v34 (roadmap step 18, Review and approve): a share link can ask for a decision, and every answer is kept (the last one
 * of each person counts). An export keeps where each item of the edit was, and a comment what was on screen at its time,
 * so notes stay on their moments while the edit changes (core/review.ts). Decisions go with their project.
 */
export const DDL_V34 = `
ALTER TABLE share_links ADD COLUMN IF NOT EXISTS ask_approval boolean NOT NULL DEFAULT false;
ALTER TABLE exports ADD COLUMN IF NOT EXISTS pieces jsonb;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS anchor jsonb;
CREATE TABLE IF NOT EXISTS share_decisions (
  id text PRIMARY KEY,
  token text NOT NULL,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  workspace_id text NOT NULL,
  export_id text NOT NULL,
  verdict text NOT NULL,
  name text NOT NULL,
  note text,
  created_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS share_decisions_project ON share_decisions (project_id, created_at);
`

/**
 * v35 (roadmap step 19, Learn from results): what an export was (read from the edit as it was rendered) and how the post
 * it became in Publisher did (core/results.ts), and when the space last asked Publisher.
 */
export const DDL_V35 = `
ALTER TABLE exports ADD COLUMN IF NOT EXISTS facts jsonb;
ALTER TABLE exports ADD COLUMN IF NOT EXISTS results jsonb;
ALTER TABLE publisher_links ADD COLUMN IF NOT EXISTS results_at bigint;
ALTER TABLE publisher_links ADD COLUMN IF NOT EXISTS results_error text;
`

/**
 * v36 (roadmap step 20b, crash reports): the ways the app has broken in people's browsers, one row each, and who met each
 * (a keyed hash, only to count them). What a report may hold is core/crash.ts. Kept 90 days after the last time.
 */
export const DDL_V36 = `
CREATE TABLE IF NOT EXISTS crash_groups (
  id text PRIMARY KEY,
  kind text NOT NULL,
  name text NOT NULL,
  message text NOT NULL,
  place text,
  trail jsonb NOT NULL,
  pages jsonb NOT NULL,
  browsers jsonb NOT NULL,
  build text NOT NULL,
  times integer NOT NULL DEFAULT 0,
  first_at double precision NOT NULL,
  last_at double precision NOT NULL,
  fixed_at double precision
);
CREATE INDEX IF NOT EXISTS crash_groups_last ON crash_groups (last_at);
CREATE TABLE IF NOT EXISTS crash_people (
  crash_id text NOT NULL REFERENCES crash_groups(id) ON DELETE CASCADE,
  person text NOT NULL,
  PRIMARY KEY (crash_id, person)
);
`

/**
 * v37 (roadmap step 22, names spelled right): a space's names, products and words of its own, with what each tends to be
 * heard as (core/names.ts). One row per right spelling. Not synced.
 */
export const DDL_V37 = `
CREATE TABLE IF NOT EXISTS space_names (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  "right" text NOT NULL,
  heard_as jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by text NOT NULL,
  created_at double precision NOT NULL,
  updated_at double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS space_names_workspace_idx ON space_names(workspace_id);
`

/**
 * v38 (roadmap step 24, pictures to post): an export's quote cards and carousels, with the lines and frames they are
 * made from (core/postPictures.ts). Not synced, like the thumbnails.
 */
export const DDL_V38 = `
ALTER TABLE exports ADD COLUMN IF NOT EXISTS pictures jsonb;
`

/**
 * v39 (roadmap step 26, the nightly rehearsal): one row per night the server rehearsed its main jobs in its own test
 * space (core/rehearsal.ts): each step's checks, time and AI cost, and the scores. A week is kept. Cloud only.
 */
export const DDL_V39 = `
CREATE TABLE IF NOT EXISTS rehearsal_nights (
  id text PRIMARY KEY,
  day text NOT NULL UNIQUE,
  status text NOT NULL,
  reason text,
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  score jsonb,
  usd double precision NOT NULL DEFAULT 0,
  started_by text,
  started_at double precision NOT NULL,
  finished_at double precision
);
`

/**
 * v40 (roadmap step 29, what each membership gets): when a membership's free trial began (its $10 of the server's AI is
 * counted from that day) and when it ended (the space is read-only for 30 days from then, then waits for deletion).
 */
export const DDL_V40 = `
ALTER TABLE workspace_plans ADD COLUMN IF NOT EXISTS trial_started_at double precision;
ALTER TABLE workspace_plans ADD COLUMN IF NOT EXISTS ended_at double precision;
`

/**
 * v42 (roadmap step 32, the rehearsal takes over the list): what a night set out to do, its turns and steps
 * (core RehearsalPlan). Nights are now kept five weeks (what they made, still one).
 */
export const DDL_V42 = `
ALTER TABLE rehearsal_nights ADD COLUMN IF NOT EXISTS plan jsonb;
`

/** v43 (roadmap step 40, let the first member in): trials that wait for a place, and the membership website's calls. */
export const DDL_V43 = `
ALTER TABLE workspace_plans ADD COLUMN IF NOT EXISTS trial_waiting_since double precision;
CREATE TABLE IF NOT EXISTS website_calls (
  id text PRIMARY KEY,
  at double precision NOT NULL,
  kind text NOT NULL,
  status integer NOT NULL,
  reason text,
  external_id text,
  said text,
  times integer NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS website_calls_at_idx ON website_calls (at);
`

/** v44 (roadmap step 42, "this isn't working"): what members reported (core/problem.ts), kept a year at most. */
export const DDL_V44 = `
CREATE TABLE IF NOT EXISTS problem_reports (
  id text PRIMARY KEY,
  at double precision NOT NULL,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id text,
  space text,
  text text NOT NULL,
  page text NOT NULL,
  version text NOT NULL,
  app text NOT NULL,
  browser text NOT NULL,
  job_id text,
  job_what text,
  job_error text,
  project_id text,
  open_until double precision,
  emailed boolean NOT NULL DEFAULT false,
  answered_at double precision
);
CREATE INDEX IF NOT EXISTS problem_reports_at_idx ON problem_reports (at);
`

/** v41: membership notices, each sent once per space (roadmap step 31c). */
export const DDL_V41 = `
CREATE TABLE IF NOT EXISTS membership_notices (
  workspace_id text NOT NULL,
  key text NOT NULL,
  sent_at double precision NOT NULL,
  PRIMARY KEY (workspace_id, key)
);
`

/** Ordered migrations after v1: [version, sql]. Append here; never edit a shipped entry. */
export const MIGRATIONS: Array<[number, string]> = [
  [2, DDL_V2],
  [3, DDL_V3],
  [4, DDL_V4],
  [5, DDL_V5],
  [6, DDL_V6],
  [7, DDL_V7],
  [8, DDL_V8],
  [9, DDL_V9],
  [10, DDL_V10],
  [11, DDL_V11],
  [12, DDL_V12],
  [13, DDL_V13],
  [14, DDL_V14],
  [15, DDL_V15],
  [16, DDL_V16],
  [17, DDL_V17],
  [18, DDL_V18],
  [19, DDL_V19],
  [20, DDL_V20],
  [21, DDL_V21],
  [22, DDL_V22],
  [23, DDL_V23],
  [24, DDL_V24],
  [25, DDL_V25],
  [26, DDL_V26],
  [27, DDL_V27],
  [28, DDL_V28],
  [29, DDL_V29],
  [30, DDL_V30],
  [31, DDL_V31],
  [32, DDL_V32],
  [33, DDL_V33],
  [34, DDL_V34],
  [35, DDL_V35],
  [36, DDL_V36],
  [37, DDL_V37],
  [38, DDL_V38],
  [39, DDL_V39],
  [40, DDL_V40],
  [41, DDL_V41],
  [42, DDL_V42],
  [43, DDL_V43],
  [44, DDL_V44],
]
