-- Houses bought by players: one owner per building and server, at most 10 per player and server (functions/api/houses.js)
CREATE TABLE IF NOT EXISTS house_owners (
  server      TEXT NOT NULL,
  building    INTEGER NOT NULL,
  player_id   TEXT NOT NULL,
  owner_name  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (server, building)
);
CREATE INDEX IF NOT EXISTS house_owners_player ON house_owners (server, player_id);
