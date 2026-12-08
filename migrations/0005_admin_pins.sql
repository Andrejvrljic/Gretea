-- Admins bound to the first account that ever had a given name (see FIRST_ACCOUNT_ADMINS in functions/api/_lib.js)
CREATE TABLE IF NOT EXISTS admin_pins (
  username    TEXT PRIMARY KEY,
  player_id   TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
