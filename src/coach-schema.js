const pool = require('./db');

function prepareCoachSchema() {
  return pool.query(`
    SELECT pg_advisory_xact_lock(178314, 1);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user'
      CHECK (role IN ('user', 'coach'));

    CREATE TABLE IF NOT EXISTS app_migrations (
      name TEXT PRIMARY KEY
    );

    -- Apply only once so later registrations cannot inherit a coach role.
    WITH applied AS (
      INSERT INTO app_migrations (name) VALUES ('coach-accounts-v2')
      ON CONFLICT DO NOTHING
      RETURNING name
    )
    UPDATE users
    SET role = CASE WHEN username = 'сашечка' THEN 'user' ELSE 'coach' END
    FROM applied
    WHERE username IN ('sashechka', 'kontujeni', 'сашечка');

    CREATE TABLE IF NOT EXISTS coach_links (
      trainee_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      coach_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      CHECK (trainee_id <> coach_id)
    );
    CREATE INDEX IF NOT EXISTS coach_links_coach_id ON coach_links(coach_id);
    ALTER TABLE coach_links ADD COLUMN IF NOT EXISTS share_details BOOLEAN NOT NULL DEFAULT FALSE;

    CREATE TABLE IF NOT EXISTS assessments (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_name TEXT NOT NULL,
      test_date DATE NOT NULL DEFAULT CURRENT_DATE,
      total_score INTEGER,
      data JSONB NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    ALTER TABLE assessments ADD COLUMN IF NOT EXISTS trainee_id BIGINT
      REFERENCES users(id) ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS idx_assessments_user ON assessments(user_id);
    ALTER TABLE body_measurements ADD COLUMN IF NOT EXISTS abdomen_sides_cm NUMERIC(5,2);
  `);
}

module.exports = prepareCoachSchema;
