const express = require('express');
const pool = require('../db');
const requireCoach = require('../middleware/coach');

const router = express.Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.use('/connection', (req, res, next) => {
  if (req.dbUser.role === 'coach') {
    return res.status(403).json({ error: 'Подключение тренера доступно подопечным' });
  }
  next();
});

router.get('/connection', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT u.name, u.username, l.share_details FROM coach_links l JOIN users u ON u.id = l.coach_id
     WHERE l.trainee_id = $1 AND u.role = 'coach'`,
    [req.dbUser.id]
  );
  res.json({ coach: rows[0] || null });
});

router.put('/connection', async (req, res) => {
  const username = req.body?.username;
  if (typeof username !== 'string' || !username.trim() || username.length > 100) {
    return res.status(400).json({ error: 'Укажите логин тренера' });
  }
  const result = await pool.query(
    `INSERT INTO coach_links (trainee_id, coach_id, share_details)
     SELECT $1, id, $3 FROM users WHERE username = $2 AND role = 'coach' AND id <> $1
     ON CONFLICT (trainee_id) DO UPDATE
       SET coach_id = EXCLUDED.coach_id, share_details = EXCLUDED.share_details
     RETURNING coach_id`,
    [req.dbUser.id, username.trim().toLowerCase(), req.body.share_details === true]
  );
  if (!result.rowCount) return res.status(404).json({ error: 'Тренер с таким логином не найден' });
  res.json({ ok: true });
});

router.delete('/connection', async (req, res) => {
  await pool.query('DELETE FROM coach_links WHERE trainee_id = $1', [req.dbUser.id]);
  res.json({ ok: true });
});

router.get('/trainees', requireCoach, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.username, l.share_details FROM coach_links l JOIN users u ON u.id = l.trainee_id
     WHERE l.coach_id = $1 AND u.role = 'user' ORDER BY u.name, u.id`,
    [req.dbUser.id]
  );
  res.json(rows);
});

router.get('/trainees/:id/details', requireCoach, async (req, res) => {
  const traineeId = req.params.id;
  if (!/^[1-9]\d{0,17}$/.test(traineeId)) return res.status(404).json({ error: 'Подопечный не найден' });
  const { rows } = await pool.query(
    `SELECT
       (SELECT COALESCE(json_agg(m), '[]') FROM (
          SELECT TO_CHAR(date, 'YYYY-MM-DD') AS date, weight_kg, chest_cm, waist_cm,
                 abdomen_sides_cm, hips_cm, biceps_cm, thigh_cm, body_fat_pct
          FROM body_measurements WHERE user_id = l.trainee_id
          ORDER BY date DESC, id DESC LIMIT 100
       ) m) AS measurements,
       (SELECT COALESCE(json_agg(m), '[]') FROM (
          SELECT name, eaten_at, calories, protein, fat, carbs
          FROM meals WHERE user_id = l.trainee_id ORDER BY eaten_at DESC, id DESC LIMIT 200
       ) m) AS meals
     FROM coach_links l JOIN users u ON u.id = l.trainee_id
     WHERE l.coach_id = $1 AND l.trainee_id = $2 AND l.share_details AND u.role = 'user'`,
    [req.dbUser.id, traineeId]
  );
  if (!rows.length) return res.status(403).json({ error: 'Подопечный ещё не открыл доступ к замерам и питанию' });
  res.json(rows[0]);
});

router.get('/trainees/:id/workouts', requireCoach, async (req, res) => {
  const traineeId = req.params.id;
  if (!/^[1-9]\d{0,17}$/.test(traineeId)) return res.status(404).json({ error: 'Подопечный не найден' });
  const { rows } = await pool.query(
    `WITH recent_workouts AS (
       SELECT w.id, w.date FROM coach_links l JOIN workouts w ON w.user_id = l.trainee_id
       JOIN users u ON u.id = l.trainee_id
       WHERE l.coach_id = $1 AND l.trainee_id = $2 AND u.role = 'user'
       ORDER BY w.date DESC, w.id DESC LIMIT 90
     )
     SELECT w.id, TO_CHAR(w.date, 'YYYY-MM-DD') AS date,
            COALESCE(json_agg(json_build_object('name', e.name, 'weight', s.weight, 'reps', s.reps)
              ORDER BY s.exercise_id, s.set_order, s.id) FILTER (WHERE s.id IS NOT NULL), '[]') AS sets
     FROM recent_workouts w LEFT JOIN sets s ON s.workout_id = w.id
     LEFT JOIN exercises e ON e.id = s.exercise_id
     GROUP BY w.id, w.date ORDER BY w.date DESC, w.id DESC`,
    [req.dbUser.id, traineeId]
  );
  res.json(rows);
});

module.exports = router;
