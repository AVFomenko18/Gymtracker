const express = require('express');
const router = express.Router();
const pool = require('../db');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HABIT_FIELDS = new Set(['english', 'activity', 'nutrition', 'vibe_coding']);
const HABIT_STATUSES = new Set(['pending', 'done', 'missed']);
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const defaults = [
  { id: 'english', name: 'Английский', emoji: '🇬🇧', days: [1, 2, 3, 4, 5] },
  { id: 'activity', name: 'Тренировка / 10 000 шагов', emoji: '🏃', days: [1, 2, 3, 4, 5, 6, 7] },
  { id: 'nutrition', name: 'Правильное питание', emoji: '🥗', days: [1, 2, 3, 4, 5, 6, 7] },
  { id: 'vibe_coding', name: 'Вайб-кодинг', emoji: '💻', days: [1, 2, 3, 4, 5, 6, 7] }
];

function isValidDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

router.get('/config', async (req, res) => {
  const { rows } = await pool.query('SELECT definitions FROM habit_settings WHERE user_id = $1', [req.dbUser.id]);
  res.json(rows[0]?.definitions || defaults);
});

router.put('/config', async (req, res) => {
  const { habits } = req.body || {};
  const invalid = () => res.status(400).json({ error: 'Проверьте названия, эмодзи и дни привычек' });
  if (!Array.isArray(habits) || habits.length > 40) return invalid();
  const seen = new Set();
  const definitions = [];
  for (const entry of habits) {
    const { id, name, emoji, days, archived } = entry || {};
    if (typeof id !== 'string' || (!HABIT_FIELDS.has(id) && !UUID_RE.test(id)) || seen.has(id) ||
      typeof name !== 'string' || !name.trim() || name.length > 80 ||
      typeof emoji !== 'string' || emoji.length > 24 || !Array.isArray(days) || !days.length ||
      days.length > 7 || days.some(day => !Number.isInteger(day) || day < 1 || day > 7) ||
      typeof archived !== 'boolean') return invalid();
    seen.add(id);
    definitions.push({ id, name: name.trim(), emoji: emoji.trim(), days: [...new Set(days)].sort(), archived });
  }
  await pool.query(
    `INSERT INTO habit_settings (user_id, definitions) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET definitions = EXCLUDED.definitions`,
    [req.dbUser.id, JSON.stringify(definitions)]
  );
  res.json(definitions);
});

router.get('/', async (req, res) => {
  const { from, to } = req.query;
  if (!isValidDate(from) || !isValidDate(to) || from > to) {
    return res.status(400).json({ error: 'Укажите корректный диапазон дат' });
  }

  const result = await pool.query(
    `SELECT TO_CHAR(date, 'YYYY-MM-DD') AS date,
            CASE WHEN english THEN 'done' WHEN english_missed THEN 'missed' ELSE 'pending' END AS english,
            CASE WHEN activity THEN 'done' WHEN activity_missed THEN 'missed' ELSE 'pending' END AS activity,
            CASE WHEN nutrition THEN 'done' WHEN nutrition_missed THEN 'missed' ELSE 'pending' END AS nutrition,
            CASE WHEN vibe_coding THEN 'done' WHEN vibe_coding_missed THEN 'missed' ELSE 'pending' END AS vibe_coding
     FROM daily_habits
     WHERE user_id = $1 AND date BETWEEN $2 AND $3
     ORDER BY date`,
    [req.dbUser.id, from, to]
  );
  const custom = await pool.query(
    `SELECT TO_CHAR(date, 'YYYY-MM-DD') AS date, habit_id, status
     FROM personal_habit_marks WHERE user_id = $1 AND date BETWEEN $2 AND $3`,
    [req.dbUser.id, from, to]
  );
  const byDate = new Map(result.rows.map(row => [row.date, row]));
  for (const mark of custom.rows) {
    if (!byDate.has(mark.date)) byDate.set(mark.date, { date: mark.date });
    byDate.get(mark.date)[mark.habit_id] = mark.status;
  }
  res.json([...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)));
});

router.put('/:date', async (req, res) => {
  const { date } = req.params;
  const { habit, status } = req.body || {};
  if (!isValidDate(date) || typeof habit !== 'string' ||
    (!HABIT_FIELDS.has(habit) && !UUID_RE.test(habit)) || !HABIT_STATUSES.has(status)) {
    return res.status(400).json({ error: 'Некорректная отметка привычки' });
  }

  if (!HABIT_FIELDS.has(habit)) {
    const result = await pool.query(
      `INSERT INTO personal_habit_marks (user_id, habit_id, date, status)
       SELECT $1, $2::uuid, $3, $4 FROM habit_settings s WHERE s.user_id = $1 AND EXISTS (
         SELECT 1 FROM jsonb_array_elements(s.definitions) AS h(item)
         WHERE item->>'id' = $2::text AND item->>'archived' = 'false'
       )
       ON CONFLICT (user_id, date, habit_id) DO UPDATE SET status = EXCLUDED.status
       RETURNING status`,
      [req.dbUser.id, habit, date, status]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Привычка не найдена или скрыта' });
    return res.json({ date, [habit]: result.rows[0].status });
  }

  const missedField = `${habit}_missed`;
  const done = status === 'done';
  const missed = status === 'missed';

  const result = await pool.query(
    `INSERT INTO daily_habits (user_id, date, ${habit}, ${missedField})
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, date)
     DO UPDATE SET ${habit} = EXCLUDED.${habit}, ${missedField} = EXCLUDED.${missedField}, updated_at = NOW()
     RETURNING TO_CHAR(date, 'YYYY-MM-DD') AS date,
       CASE WHEN english THEN 'done' WHEN english_missed THEN 'missed' ELSE 'pending' END AS english,
       CASE WHEN activity THEN 'done' WHEN activity_missed THEN 'missed' ELSE 'pending' END AS activity,
       CASE WHEN nutrition THEN 'done' WHEN nutrition_missed THEN 'missed' ELSE 'pending' END AS nutrition,
       CASE WHEN vibe_coding THEN 'done' WHEN vibe_coding_missed THEN 'missed' ELSE 'pending' END AS vibe_coding`,
    [req.dbUser.id, date, done, missed]
  );
  res.json(result.rows[0]);
});

module.exports = router;
