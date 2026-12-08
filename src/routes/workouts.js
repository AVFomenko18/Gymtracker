const express = require('express');
const router = express.Router();
const pool = require('../db');
const withWorkoutOwnerLock = require('../workout-owner-lock');

function visibleWorkout(workout, user) {
  if (!workout.coach_plan || user.role === 'coach') return workout;
  const { comment, ...plan } = workout.coach_plan;
  return { ...workout, coach_plan: plan };
}

// List workouts — one per date, prefer the one with most sets
router.get('/', async (req, res) => {
  const result = await pool.query(
    `WITH stats AS (
       SELECT w.id, w.date, w.created_at, w.coach_plan IS NOT NULL AS assigned,
              COALESCE(SUM(s.weight * s.reps), 0) AS tonnage,
              COUNT(DISTINCT s.id) AS total_sets
       FROM workouts w
       LEFT JOIN sets s ON s.workout_id = w.id
       WHERE w.user_id = $1
       GROUP BY w.id
     )
     SELECT DISTINCT ON (date) id, date, created_at, tonnage, total_sets, assigned
     FROM stats
     ORDER BY date DESC, assigned DESC, total_sets DESC, created_at DESC`,
    [req.dbUser.id]
  );
  res.json(result.rows);
});

// Create workout
router.post('/', async (req, res) => {
  const date = req.body.date || new Date().toISOString().slice(0, 10);
  const result = await withWorkoutOwnerLock(req.dbUser.id, async db => {
    const assigned = await db.query(
      'SELECT * FROM workouts WHERE user_id = $1 AND date = $2 AND coach_plan IS NOT NULL',
      [req.dbUser.id, date]
    );
    if (assigned.rows.length) return { workout: assigned.rows[0], status: 200 };
    const created = await db.query(
      'INSERT INTO workouts (user_id, date) VALUES ($1, $2) RETURNING *', [req.dbUser.id, date]);
    return { workout: created.rows[0], status: 201 };
  });
  res.status(result.status).json(visibleWorkout(result.workout, req.dbUser));
});

// Get workout with all sets + supersets
router.get('/:id', async (req, res) => {
  const workout = await pool.query(
    `SELECT * FROM workouts WHERE id = $1 AND user_id = $2`,
    [req.params.id, req.dbUser.id]
  );
  if (!workout.rows.length) return res.status(404).json({ error: 'Not found' });

  const sets = await pool.query(
    `SELECT id, exercise_id, weight, reps, set_order, exercise_name, muscle_group
     FROM (
       SELECT s.id, s.exercise_id, s.weight, s.reps, s.set_order,
              e.name AS exercise_name, e.muscle_group,
              MIN(s.id) OVER (PARTITION BY s.exercise_id) AS ex_first_id
       FROM sets s
       JOIN exercises e ON e.id = s.exercise_id
       WHERE s.workout_id = $1
     ) q
     ORDER BY ex_first_id, set_order`,
    [req.params.id]
  );

  const supersets = await pool.query(
    `SELECT * FROM supersets WHERE workout_id = $1`,
    [req.params.id]
  );

  res.json({ ...visibleWorkout(workout.rows[0], req.dbUser), sets: sets.rows, supersets: supersets.rows });
});

// Create superset
router.post('/:id/supersets', async (req, res) => {
  const { exercise_id_1, exercise_id_2 } = req.body;
  if (!exercise_id_1 || !exercise_id_2) {
    return res.status(400).json({ error: 'exercise_id_1 and exercise_id_2 required' });
  }
  const own = await pool.query(
    `SELECT id FROM workouts WHERE id = $1 AND user_id = $2`,
    [req.params.id, req.dbUser.id]
  );
  if (!own.rows.length) return res.status(404).json({ error: 'Workout not found' });

  await pool.query(
    `DELETE FROM supersets WHERE workout_id = $1
     AND (exercise_id_1 IN ($2,$3) OR exercise_id_2 IN ($2,$3))`,
    [req.params.id, exercise_id_1, exercise_id_2]
  );
  const result = await pool.query(
    `INSERT INTO supersets (workout_id, exercise_id_1, exercise_id_2)
     VALUES ($1, $2, $3) RETURNING *`,
    [req.params.id, exercise_id_1, exercise_id_2]
  );
  res.status(201).json(result.rows[0]);
});

// Delete superset
router.delete('/:id/supersets/:supersetId', async (req, res) => {
  await pool.query(
    `DELETE FROM supersets WHERE id = $1 AND workout_id = $2
     AND workout_id IN (SELECT id FROM workouts WHERE user_id = $3)`,
    [req.params.supersetId, req.params.id, req.dbUser.id]
  );
  res.json({ ok: true });
});

// Update workout date
router.put('/:id', async (req, res) => {
  const { date } = req.body;
  if (!date) return res.status(400).json({ error: 'date required' });
  const result = await withWorkoutOwnerLock(req.dbUser.id, async db => {
    const collision = await db.query(
      `SELECT 1 FROM workouts w
       JOIN workouts other ON other.user_id = w.user_id AND other.id <> w.id AND other.date = $1
       WHERE w.id = $2 AND w.user_id = $3
         AND (other.coach_plan IS NOT NULL OR w.coach_plan IS NOT NULL)`,
      [date, req.params.id, req.dbUser.id]
    );
    if (collision.rows.length) return null;
    return db.query(`UPDATE workouts SET date = $1,
      coach_plan_version = coach_plan_version + CASE WHEN coach_plan IS NOT NULL AND date <> $1 THEN 1 ELSE 0 END
      WHERE id = $2 AND user_id = $3 RETURNING *`,
      [date, req.params.id, req.dbUser.id]);
  });
  if (!result) return res.status(409).json({ error: 'На эту дату уже есть тренировка. Выберите другую дату.' });
  if (!result.rows.length) return res.status(404).json({ error: 'Not found' });
  res.json(visibleWorkout(result.rows[0], req.dbUser));
});

// Delete workout
router.delete('/:id', async (req, res) => {
  // First fetch the date so we can wipe ALL workouts for that day
  // (duplicate empty workouts accumulate from navigation bugs and would
  //  reappear after deleting only the target ID)
  const row = await pool.query(
    `SELECT date FROM workouts WHERE id = $1 AND user_id = $2`,
    [req.params.id, req.dbUser.id]
  );
  if (!row.rows.length) return res.json({ ok: true }); // already gone
  await pool.query(
    `DELETE FROM workouts WHERE user_id = $1 AND date = $2`,
    [req.dbUser.id, row.rows[0].date]
  );
  res.json({ ok: true });
});

// Add set to workout
router.post('/:id/sets', async (req, res) => {
  const { exercise_id, weight, reps } = req.body;
  if (!exercise_id || weight === undefined || weight === null || weight < 0 || !reps) {
    return res.status(400).json({ error: 'exercise_id, weight, reps required' });
  }

  const result = await withWorkoutOwnerLock(req.dbUser.id, async db => {
    const workout = await db.query(
      'SELECT id FROM workouts WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [req.params.id, req.dbUser.id]
    );
    if (!workout.rows.length) return null;
    const order = await db.query(
      `SELECT COALESCE(MAX(set_order), 0) + 1 AS next_order
       FROM sets WHERE workout_id = $1 AND exercise_id = $2`,
      [req.params.id, exercise_id]
    );
    return db.query(
      `INSERT INTO sets (workout_id, exercise_id, weight, reps, set_order)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [req.params.id, exercise_id, weight, reps, order.rows[0].next_order]
    );
  });
  if (!result) return res.status(404).json({ error: 'Workout not found' });
  res.status(201).json(result.rows[0]);
});

// Delete set
router.delete('/sets/:setId', async (req, res) => {
  await pool.query(
    `DELETE FROM sets WHERE id = $1
     AND workout_id IN (SELECT id FROM workouts WHERE user_id = $2)`,
    [req.params.setId, req.dbUser.id]
  );
  res.json({ ok: true });
});

module.exports = router;
