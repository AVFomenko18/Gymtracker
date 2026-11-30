const express = require('express');
const pool = require('../db');
const router = express.Router();

router.get('/', async (req, res) => {
  const { rows } = await pool.query('SELECT text FROM coach_notes WHERE coach_id = $1', [req.dbUser.id]);
  res.json({ text: rows[0]?.text ?? '' });
});

router.put('/', async (req, res) => {
  const { text } = req.body || {};
  if (typeof text !== 'string' || text.length > 50000) {
    return res.status(400).json({ error: 'Введите не больше 50 000 символов' });
  }
  await pool.query(
    `INSERT INTO coach_notes (coach_id, text) VALUES ($1, $2)
     ON CONFLICT (coach_id) DO UPDATE SET text = EXCLUDED.text`,
    [req.dbUser.id, text]
  );
  res.json({ ok: true });
});

module.exports = router;
