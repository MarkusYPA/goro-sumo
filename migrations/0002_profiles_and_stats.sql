-- User profiles, customization storage, and win/loss stats (Phase 3)
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  session_token_hash TEXT NOT NULL UNIQUE,
  pin_hash TEXT,
  customization_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS profile_stats (
  profile_id TEXT PRIMARY KEY,
  cpu_wins INTEGER NOT NULL DEFAULT 0,
  cpu_losses INTEGER NOT NULL DEFAULT 0,
  cpu_ring_outs INTEGER NOT NULL DEFAULT 0,
  online_wins INTEGER NOT NULL DEFAULT 0,
  online_losses INTEGER NOT NULL DEFAULT 0,
  online_ring_outs INTEGER NOT NULL DEFAULT 0,
  current_streak INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_profiles_session_token_hash
  ON profiles(session_token_hash);

CREATE INDEX IF NOT EXISTS idx_profile_stats_leaderboard
  ON profile_stats(cpu_wins DESC, online_wins DESC, best_streak DESC);

INSERT INTO app_meta (key, value, updated_at)
VALUES ('schema_version', '2', datetime('now'))
ON CONFLICT(key) DO UPDATE SET
  value = excluded.value,
  updated_at = datetime('now');
