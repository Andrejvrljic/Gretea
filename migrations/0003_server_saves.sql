-- One save game per player AND server (Neon 1 / Neon 2 / Neon 3): money, position, current car, health, weapon.
CREATE TABLE IF NOT EXISTS server_saves (
  player_id   TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  server      TEXT NOT NULL,
  data        TEXT NOT NULL,
  money       INTEGER NOT NULL DEFAULT 0,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (player_id, server)
);
