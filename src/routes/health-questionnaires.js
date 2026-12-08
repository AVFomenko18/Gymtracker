const express = require('express');
const pool = require('../db');
const router = express.Router();
const recipients = new Set(['sashechka', 'kontujeni']);
const identificationFields = ['hq_fio', 'hq_dob', 'hq_city', 'hq_sign_date', 'hq_sign_name'];
const questionnaireFields = [
  ...identificationFields,
  'hq_q1', 'hq_hemor', 'hq3_none', 'hq_cyc_len', 'hq_cyc_35', 'hq_cyc_char', 'hq_cyc_pms',
  ...Array.from({ length: 16 }, (_, i) => 'hq_q' + (i + 5)),
  ...Array.from({ length: 14 }, (_, i) => 'hq2_' + i),
  ...Array.from({ length: 12 }, (_, i) => 'hq3_' + i),
  ...Array.from({ length: 12 }, (_, i) => 'hq3d_' + i),
  ...Array.from({ length: 7 }, (_, i) => 'hq4_' + i)
];

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

function requireRecipient(req, res, next) {
  if (req.dbUser.role !== 'coach' || !recipients.has(req.dbUser.username)) {
    return res.status(403).json({ error: 'Анкеты доступны только тренерам' });
  }
  next();
}

async function ownQuestionnaire(user) {
  if (user.role === 'coach') return null;
  const { rows } = await pool.query(
    `SELECT h.data, 'self' AS source FROM health_questionnaires h WHERE h.user_id = $1
     UNION ALL
     (SELECT answers.data, 'coach' AS source
      FROM assessments a
      JOIN users coach ON coach.id = a.user_id AND coach.role = 'coach'
      CROSS JOIN LATERAL (
        SELECT jsonb_object_agg(field.key, field.value) AS data
        FROM jsonb_each(CASE WHEN jsonb_typeof(a.data) = 'object' THEN a.data ELSE '{}'::jsonb END) field
        WHERE field.key = ANY($2::text[]) AND jsonb_typeof(field.value) IN ('string', 'boolean')
        HAVING bool_or(field.key <> ALL($3::text[]) AND
          (field.value = 'true'::jsonb OR
           (jsonb_typeof(field.value) = 'string' AND field.value #>> '{}' ~ '[^[:space:]]')))
      ) answers
      WHERE a.trainee_id = $1
        AND NOT EXISTS (SELECT 1 FROM health_questionnaires WHERE user_id = $1)
      ORDER BY a.test_date DESC, a.updated_at DESC NULLS LAST, a.id DESC
      LIMIT 1)`,
    [user.id, questionnaireFields, identificationFields]
  );
  return rows[0] || null;
}

router.get('/status', async (req, res) => {
  const questionnaire = await ownQuestionnaire(req.dbUser);
  res.json({ submitted: Boolean(questionnaire), eligible: req.dbUser.role !== 'coach' });
});

router.get('/mine', async (req, res) => {
  const questionnaire = await ownQuestionnaire(req.dbUser);
  res.json(questionnaire || { data: null });
});

router.put('/mine', async (req, res) => {
  const { data, share } = req.body || {};
  if (req.dbUser.role === 'coach') return res.status(403).json({ error: 'Анкета предназначена для подопечных' });
  if (share !== true || !data || typeof data !== 'object' || Array.isArray(data)) {
    return res.status(400).json({ error: 'Подтвердите передачу анкеты тренерам' });
  }
  const answers = Object.fromEntries(Object.entries(data).filter(([key, value]) =>
    /^(?:hq_|hq[234](?:d)?_)[a-z0-9_]{1,48}$/.test(key) &&
    (typeof value === 'boolean' || typeof value === 'string' && value.length <= 5000)));
  if (typeof answers.hq_fio !== 'string' || !answers.hq_fio.trim() ||
      !Object.entries(answers).some(([key, value]) =>
        (/^hq_q(?:[1-9]|1\d|20)$/.test(key) && typeof value === 'string' && value.trim()) ||
        (/^hq[234]_/.test(key) && value === true))) {
    return res.status(400).json({ error: 'Укажите ФИО и заполните хотя бы один ответ на вопрос анкеты' });
  }
  await pool.query(
    `INSERT INTO health_questionnaires (user_id, data) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, submitted_at = NOW()`,
    [req.dbUser.id, JSON.stringify(answers)]
  );
  res.json({ ok: true });
});

router.delete('/mine', async (req, res) => {
  await pool.query('DELETE FROM health_questionnaires WHERE user_id = $1', [req.dbUser.id]);
  res.json({ ok: true });
});

router.get('/received', requireRecipient, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.username, TO_CHAR(h.submitted_at, 'YYYY-MM-DD') AS date
     FROM health_questionnaires h JOIN users u ON u.id = h.user_id ORDER BY h.submitted_at DESC`);
  res.json(rows);
});

router.get('/received/:id', requireRecipient, async (req, res) => {
  if (!/^[1-9]\d{0,17}$/.test(req.params.id)) return res.status(404).json({ error: 'Анкета не найдена' });
  const { rows } = await pool.query(
    'SELECT data FROM health_questionnaires WHERE user_id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Анкета не найдена' });
  res.json(rows[0]);
});

module.exports = router;
