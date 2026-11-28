-- Accounts (username + password) and login sessions
ALTER TABLE players ADD COLUMN username TEXT;
ALTER TABLE players ADD COLUMN pass_hash TEXT;
ALTER TABLE players ADD COLUMN pass_salt TEXT;
ALTER TABLE players ADD COLUMN char_key TEXT;
ALTER TABLE players ADD COLUMN failed_logins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN locked_until INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_players_username ON players (username COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  player_id   TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_player ON sessions (player_id);
