const pool = require('./db');

function prepareCoachSchema() {
  return pool.query(`
    DO $$
    BEGIN
      ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'
        CHECK (role IN ('user', 'coach'));
      UPDATE users SET role = 'coach' WHERE username = 'сашечка';
    EXCEPTION WHEN duplicate_column THEN
      NULL;
    END; $$;

    CREATE TABLE IF NOT EXISTS coach_links (
      trainee_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      coach_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      CHECK (trainee_id <> coach_id)
    );
    CREATE INDEX IF NOT EXISTS coach_links_coach_id ON coach_links(coach_id);
  `);
}

module.exports = prepareCoachSchema;
