-- Admin rights given or taken away in the admin panel by the owner (OWNER in functions/api/_lib.js).
-- A row overrides the built-in lists: active = 1 -> admin, active = 0 -> not admin (also for built-in admins).
CREATE TABLE IF NOT EXISTS admin_roles (
  player_id   TEXT PRIMARY KEY,
  username    TEXT NOT NULL,
  active      INTEGER NOT NULL,
  granted_by  TEXT,
  updated_at  INTEGER NOT NULL
);
