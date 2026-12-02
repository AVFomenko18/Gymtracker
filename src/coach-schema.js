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
    ALTER TABLE users ADD COLUMN IF NOT EXISTS allow_coach_workouts BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE workouts ADD COLUMN IF NOT EXISTS assigned_by BIGINT REFERENCES users(id) ON DELETE SET NULL;
    ALTER TABLE workouts ADD COLUMN IF NOT EXISTS coach_plan JSONB;
    ALTER TABLE workouts ADD COLUMN IF NOT EXISTS coach_plan_version INTEGER NOT NULL DEFAULT 0;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_workout_assignment_per_day ON workouts(user_id, date)
      WHERE coach_plan IS NOT NULL;
    CREATE TABLE IF NOT EXISTS workout_plan_exercises (
      workout_id BIGINT NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
      exercise_id BIGINT NOT NULL REFERENCES exercises(id),
      PRIMARY KEY (workout_id, exercise_id)
    );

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
    CREATE TABLE IF NOT EXISTS assessment_workouts (
      id BIGSERIAL PRIMARY KEY,
      assessment_id BIGINT NOT NULL,
      date DATE NOT NULL,
      coach_plan JSONB NOT NULL,
      coach_plan_version INTEGER NOT NULL DEFAULT 0,
      CONSTRAINT assessment_workouts_assessment_fkey FOREIGN KEY (assessment_id)
        REFERENCES assessments(id) ON DELETE RESTRICT,
      UNIQUE (assessment_id, date)
    );
    ALTER TABLE body_measurements ADD COLUMN IF NOT EXISTS abdomen_sides_cm NUMERIC(5,2);

    CREATE TABLE IF NOT EXISTS coach_notes (
      coach_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL CHECK (char_length(text) <= 50000)
    );

    CREATE TABLE IF NOT EXISTS health_questionnaires (
      user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      data JSONB NOT NULL,
      submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS habit_settings (
      user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      definitions JSONB NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_habits (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date DATE NOT NULL,
      english BOOLEAN NOT NULL DEFAULT FALSE,
      activity BOOLEAN NOT NULL DEFAULT FALSE,
      nutrition BOOLEAN NOT NULL DEFAULT FALSE,
      vibe_coding BOOLEAN NOT NULL DEFAULT FALSE,
      english_missed BOOLEAN NOT NULL DEFAULT FALSE,
      activity_missed BOOLEAN NOT NULL DEFAULT FALSE,
      nutrition_missed BOOLEAN NOT NULL DEFAULT FALSE,
      vibe_coding_missed BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (user_id, date)
    );
    ALTER TABLE daily_habits ADD COLUMN IF NOT EXISTS english_missed BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE daily_habits ADD COLUMN IF NOT EXISTS activity_missed BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE daily_habits ADD COLUMN IF NOT EXISTS nutrition_missed BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE daily_habits ADD COLUMN IF NOT EXISTS vibe_coding BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE daily_habits ADD COLUMN IF NOT EXISTS vibe_coding_missed BOOLEAN NOT NULL DEFAULT FALSE;
    CREATE INDEX IF NOT EXISTS idx_daily_habits_user_date ON daily_habits(user_id, date);

    CREATE TABLE IF NOT EXISTS personal_habit_marks (
      user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
      habit_id UUID NOT NULL,
      date DATE NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'done', 'missed')),
      PRIMARY KEY (user_id, date, habit_id)
    );
  `);
}

module.exports = prepareCoachSchema;
