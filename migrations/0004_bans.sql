-- Admin bans: until (ms since epoch, 0 = not banned, very large = permanent), reason and the admin who banned
ALTER TABLE players ADD COLUMN banned_until INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN ban_reason TEXT;
ALTER TABLE players ADD COLUMN banned_by TEXT;
CREATE INDEX IF NOT EXISTS idx_players_banned ON players (banned_until);
