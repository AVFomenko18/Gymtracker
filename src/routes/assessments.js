const express = require('express');
const pool = require('../db');
const router = express.Router();
const validId = value => /^[1-9]\d{0,17}$/.test(String(value));

// List assessments (for the client list view)
router.get('/', async (req, res) => {
  const result = await pool.query(
    `SELECT id, client_name, TO_CHAR(test_date, 'YYYY-MM-DD') AS test_date,
            total_score, updated_at, trainee_id
     FROM assessments
     WHERE user_id = $1
     ORDER BY client_name, test_date DESC`,
    [req.dbUser.id]
  );
  res.json(result.rows);
});

// Full record (for viewing/editing)
router.get('/:id', async (req, res) => {
  const result = await pool.query(
    `SELECT id, client_name, TO_CHAR(test_date, 'YYYY-MM-DD') AS test_date,
            total_score, data
     FROM assessments WHERE id = $1 AND user_id = $2`,
    [req.params.id, req.dbUser.id]
  );
  if (!result.rows.length) return res.status(404).json({ error: 'Не найдено' });
  res.json(result.rows[0]);
});

// Create
router.post('/', async (req, res) => {
  const { client_name, test_date, total_score, data, trainee_id = null } = req.body;
  if (!client_name || !data) {
    return res.status(400).json({ error: 'client_name, data required' });
  }
  if (trainee_id !== null && !/^[1-9]\d{0,17}$/.test(String(trainee_id))) {
    return res.status(400).json({ error: 'Некорректный подопечный' });
  }
  const result = await pool.query(
    `INSERT INTO assessments (user_id, client_name, test_date, total_score, data, trainee_id)
     SELECT $1, $2, COALESCE($3, CURRENT_DATE), $4, $5, $6
     WHERE $6::bigint IS NULL OR EXISTS (
       SELECT 1 FROM coach_links l JOIN users u ON u.id = l.trainee_id
       WHERE l.coach_id = $1 AND l.trainee_id = $6 AND u.role = 'user'
     )
     RETURNING id`,
    [req.dbUser.id, client_name, test_date || null, total_score ?? null, data, trainee_id]
  );
  if (!result.rows.length) return res.status(403).json({ error: 'Подопечный больше не подключён' });
  res.json({ id: result.rows[0].id });
});

router.get('/:id/trainee-candidates', async (req, res) => {
  const search = typeof req.query.q === 'string' ? req.query.q.trim().replace(/^@/, '') : '';
  if (!validId(req.params.id) || !search || search.length > 100) {
    return res.status(400).json({ error: 'Введите точный логин или имя нового подопечного' });
  }
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.username,
            TO_CHAR(u.created_at AT TIME ZONE 'Europe/Moscow', 'YYYY-MM-DD') AS registered_date
     FROM users u
     WHERE u.role = 'user' AND u.username IS NOT NULL
       AND EXISTS (SELECT 1 FROM assessments a WHERE a.id = $1 AND a.user_id = $2 AND a.trainee_id IS NULL)
       AND (u.username = lower($3) OR (
         (u.created_at AT TIME ZONE 'Europe/Moscow')::date = (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Moscow')::date
         AND lower($3) IN (lower(u.name), lower(split_part(u.name, ' ', 1)))
       ))
     ORDER BY (u.username = lower($3)) DESC, u.created_at DESC, u.id DESC
     LIMIT 20`,
    [req.params.id, req.dbUser.id, search]
  );
  res.json(rows);
});

router.put('/:id/trainee', async (req, res) => {
  const { trainee_id, username } = req.body;
  if (!validId(req.params.id) || (trainee_id !== null && !validId(trainee_id))) {
    return res.status(400).json({ error: 'Некорректная анкета или подопечный' });
  }
  if (typeof username === 'string') {
    if (!validId(trainee_id)) return res.status(400).json({ error: 'Выберите аккаунт подопечного' });
    const { rows } = await pool.query(
      `UPDATE assessments a SET trainee_id = u.id
       FROM users u
       WHERE a.id = $1 AND a.user_id = $2 AND u.id = $3 AND u.username = $4 AND u.role = 'user'
         AND (a.trainee_id IS NULL OR a.trainee_id = u.id)
       RETURNING a.id`,
      [req.params.id, req.dbUser.id, trainee_id, username]
    );
    if (!rows.length) return res.status(404).json({ error: 'Анкета уже привязана или аккаунт недоступен' });
    return res.json({ ok: true });
  }
  const result = await pool.query(
    `UPDATE assessments SET trainee_id = $3
     WHERE id = $1 AND user_id = $2
       AND ($3::bigint IS NULL OR EXISTS (
         SELECT 1 FROM coach_links l JOIN users u ON u.id = l.trainee_id
         WHERE l.trainee_id = $3 AND l.coach_id = $2 AND u.role = 'user'
       ))
     RETURNING id`,
    [req.params.id, req.dbUser.id, trainee_id]
  );
  if (!result.rows.length) return res.status(404).json({ error: 'Анкета или подопечный недоступны' });
  res.json({ ok: true });
});

// Update
router.put('/:id', async (req, res) => {
  const { client_name, test_date, total_score, data } = req.body;
  if (!client_name || !data) {
    return res.status(400).json({ error: 'client_name, data required' });
  }
  const result = await pool.query(
    `UPDATE assessments
     SET client_name = $1, test_date = COALESCE($2, test_date),
         total_score = $3, data = $4, updated_at = NOW()
     WHERE id = $5 AND user_id = $6
     RETURNING id`,
    [client_name, test_date || null, total_score || null, data, req.params.id, req.dbUser.id]
  );
  if (!result.rows.length) return res.status(404).json({ error: 'Не найдено' });
  res.json({ ok: true });
});

// Delete
router.delete('/:id', async (req, res) => {
  try {
    await pool.query('DELETE FROM assessments WHERE id = $1 AND user_id = $2', [req.params.id, req.dbUser.id]);
  } catch (error) {
    if (error.code !== '23503' || error.constraint !== 'assessment_workouts_assessment_fkey') throw error;
    return res.status(409).json({ error: 'К этой карточке привязаны тренировки. Удаление карточки недоступно.' });
  }
  res.json({ ok: true });
});

module.exports = router;
