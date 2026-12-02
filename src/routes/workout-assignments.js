const express = require('express');
const pool = require('../db');
const withWorkoutOwnerLock = require('../workout-owner-lock');
const { findTrainee } = require('../coach-trainees');
const router = express.Router({ mergeParams: true });
const validId = value => typeof value === 'string' && /^[1-9]\d{0,17}$/.test(value);
const assessmentPrefix = 'assessment:';

router.use((req, res, next) => {
  const assessmentId = req.params.id.startsWith(assessmentPrefix)
    ? req.params.id.slice(assessmentPrefix.length) : null;
  if (!validId(assessmentId ?? req.params.id)) {
    return res.status(404).json({ error: 'Тренировка или подопечный не найдены' });
  }
  req.assignmentAssessmentId = assessmentId;
  next();
});

router.get('/', async (req, res) => {
  if (req.assignmentAssessmentId) {
    const { rows } = await pool.query(
      `SELECT w.id, TO_CHAR(w.date, 'YYYY-MM-DD') AS date,
              w.coach_plan->>'title' AS title, jsonb_array_length(w.coach_plan->'exercises') AS exercise_count
       FROM assessment_workouts w JOIN assessments a ON a.id = w.assessment_id
       WHERE a.id = $1 AND a.user_id = $2
       ORDER BY w.date DESC, w.id DESC LIMIT 90`,
      [req.assignmentAssessmentId, req.dbUser.id]
    );
    return res.json(rows);
  }
  const { rows } = await pool.query(
    `SELECT w.id, TO_CHAR(w.date, 'YYYY-MM-DD') AS date,
            w.coach_plan->>'title' AS title, jsonb_array_length(w.coach_plan->'exercises') AS exercise_count
     FROM workouts w WHERE w.user_id = $1 AND w.assigned_by = $2 AND w.coach_plan IS NOT NULL
     ORDER BY w.date DESC, w.id DESC LIMIT 90`,
    [req.params.id, req.dbUser.id]
  );
  res.json(rows);
});

router.get('/editor', async (req, res) => {
  if (req.assignmentAssessmentId) {
    const { rows } = await pool.query(
      'SELECT client_name AS trainee_name FROM assessments WHERE id = $1 AND user_id = $2',
      [req.assignmentAssessmentId, req.dbUser.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Карточка подопечного не найдена' });
    return res.json(rows[0]);
  }
  const trainee = await findTrainee(pool, req.dbUser.id, req.params.id);
  if (!trainee) return res.status(403).json({ error: 'Аккаунт не найден среди ваших подопечных' });
  res.json({ trainee_name: trainee.name });
});

router.get('/:workoutId', async (req, res) => {
  if (!validId(req.params.workoutId)) return res.status(404).json({ error: 'Тренировка не найдена' });
  if (req.assignmentAssessmentId) {
    const { rows } = await pool.query(
      `SELECT w.id, TO_CHAR(w.date, 'YYYY-MM-DD') AS date, w.coach_plan, w.coach_plan_version,
              a.client_name AS trainee_name
       FROM assessment_workouts w JOIN assessments a ON a.id = w.assessment_id
       WHERE w.id = $1 AND a.id = $2 AND a.user_id = $3`,
      [req.params.workoutId, req.assignmentAssessmentId, req.dbUser.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'План недоступен для редактирования' });
    return res.json(rows[0]);
  }
  const { rows } = await pool.query(
    `SELECT w.id, TO_CHAR(w.date, 'YYYY-MM-DD') AS date, w.coach_plan, w.coach_plan_version, u.name AS trainee_name
     FROM workouts w JOIN users u ON u.id = w.user_id
     WHERE w.id = $1 AND w.assigned_by = $2 AND w.user_id = $3 AND w.coach_plan IS NOT NULL
       AND u.role = 'user'`,
    [req.params.workoutId, req.dbUser.id, req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'План недоступен для редактирования' });
  res.json(rows[0]);
});

function parsePlan(body, allowEmpty) {
  const { date, title, comment, exercises, supersets = [] } = body || {};
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(date + 'T00:00:00Z');
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date) return null;
  if (typeof title !== 'string' || !title.trim() || title.length > 80 ||
      typeof comment !== 'string' || comment.length > 500 ||
      !Array.isArray(exercises) || (!allowEmpty && !exercises.length) || exercises.length > 40) return null;
  const seen = new Set();
  for (const entry of exercises) {
    if (!entry || !validId(entry.exercise_id) || seen.has(entry.exercise_id) ||
        !Array.isArray(entry.sets) || entry.sets.length > 50) return null;
    seen.add(entry.exercise_id);
    if (entry.sets.some(set => !set || !Number.isFinite(set.weight) || set.weight < 0 ||
      set.weight > 9999 || !Number.isInteger(set.reps) || set.reps < 1 || set.reps > 500)) return null;
  }
  if (!Array.isArray(supersets) || supersets.length > 20) return null;
  const paired = new Set();
  for (const pair of supersets) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    for (const id of pair) {
      if (!seen.has(id) || paired.has(id)) return null;
      paired.add(id);
    }
  }
  return { date, title: title.trim(), comment: comment.trim(), exercises, supersets };
}

async function buildPlan(db, plan, coachId, previousExercises = []) {
  const available = await db.query(
    `SELECT id::text, name, muscle_group FROM exercises
     WHERE id = ANY($1::bigint[]) AND (user_id IS NULL OR user_id = $2) FOR SHARE`,
    [plan.exercises.map(entry => entry.exercise_id), coachId]
  );
  const byId = new Map(previousExercises.map(ex => [ex.exercise_id,
    { id: ex.exercise_id, name: ex.exercise_name, muscle_group: ex.muscle_group }]));
  for (const ex of available.rows) byId.set(ex.id, ex);
  if (plan.exercises.some(entry => !byId.has(entry.exercise_id))) return null;
  const exercises = plan.exercises.map(entry => {
    const ex = byId.get(entry.exercise_id);
    return { exercise_id: ex.id, exercise_name: ex.name, muscle_group: ex.muscle_group,
      sets: entry.sets.map(set => ({ weight: set.weight, reps: set.reps })) };
  });
  return { title: plan.title, comment: plan.comment, exercises, supersets: plan.supersets };
}

async function saveAssessmentWorkout(req, plan, start) {
  const assessmentId = req.assignmentAssessmentId;
  const coachId = req.dbUser.id;
  const { workoutId } = req.params;
  return withWorkoutOwnerLock(coachId, async (db, owner) => {
    if (owner?.role !== 'coach') return { status: 403, error: 'Нужен аккаунт тренера' };
    const card = await db.query(
      'SELECT id FROM assessments WHERE id = $1 AND user_id = $2 FOR UPDATE', [assessmentId, coachId]);
    if (!card.rows.length) return { status: 404, error: 'Карточка подопечного не найдена' };

    let existingExercises;
    if (workoutId) {
      const { rows } = await db.query(
        'SELECT coach_plan_version, coach_plan FROM assessment_workouts WHERE id = $1 AND assessment_id = $2',
        [workoutId, assessmentId]);
      if (!rows.length) return { status: 404, error: 'План не найден' };
      if (rows[0].coach_plan_version !== req.body?.version) {
        return { status: 409, error: 'Тренировка изменилась в другом окне. Обновите страницу и повторите правку.' };
      }
      existingExercises = rows[0].coach_plan.exercises;
    }
    const { rows } = await db.query(
      'SELECT id FROM assessment_workouts WHERE assessment_id = $1 AND date = $2 AND id IS DISTINCT FROM $3::bigint',
      [assessmentId, plan.date, workoutId || null]);
    if (rows.length) return start ? { status: 200, id: rows[0].id }
      : { status: 409, error: 'У подопечного уже есть тренировка на эту дату' };

    const data = await buildPlan(db, plan, coachId, existingExercises);
    if (!data) return { status: 400, error: 'Одно из упражнений больше не доступно' };
    const json = JSON.stringify(data);
    const updated = workoutId
      ? await db.query(`UPDATE assessment_workouts SET coach_plan = $1, date = $2,
                         coach_plan_version = coach_plan_version + 1
                         WHERE id = $3 RETURNING id, coach_plan_version`, [json, plan.date, workoutId])
      : await db.query(`INSERT INTO assessment_workouts (assessment_id, date, coach_plan)
                         VALUES ($1,$2,$3) RETURNING id, coach_plan_version`, [assessmentId, plan.date, json]);
    return { status: workoutId ? 200 : 201, id: updated.rows[0].id, version: updated.rows[0].coach_plan_version };
  });
}

async function save(req, res, start = false) {
  const { id, workoutId } = req.params;
  const version = req.body?.version;
  const plan = parsePlan(start
    ? { date: req.body?.date, title: 'Тренировка от тренера', comment: '', exercises: [] }
    : req.body, start || Boolean(workoutId));
  if (!plan) return res.status(400).json({ error: 'Проверьте дату, название, упражнения и подходы' });
  if (workoutId !== undefined && !validId(workoutId)) return res.status(404).json({ error: 'Тренировка не найдена' });
  if (req.assignmentAssessmentId) {
    const result = await saveAssessmentWorkout(req, plan, start);
    return res.status(result.status).json(result.error ? { error: result.error } : { id: result.id, version: result.version });
  }
  const result = await withWorkoutOwnerLock(id, async (db, owner) => {
    const coachId = req.dbUser.id;
    if (owner?.role !== 'user' || !await findTrainee(db, coachId, id)) {
      return { status: 403, error: 'Аккаунт не найден среди ваших подопечных' };
    }
    if (start) {
      const { rows } = await db.query(
        `SELECT id FROM workouts WHERE user_id = $1 AND date = $2
           AND assigned_by = $3 AND coach_plan IS NOT NULL`, [id, plan.date, coachId]);
      if (rows.length) return { status: 200, id: rows[0].id };
    }
    if (workoutId) {
      const existing = await db.query(
        `SELECT date = $4 AS same_day, coach_plan_version AS version,
                 EXISTS(SELECT 1 FROM sets WHERE workout_id = workouts.id) AS started
         FROM workouts WHERE id = $1 AND user_id = $2 AND assigned_by = $3 AND coach_plan IS NOT NULL FOR UPDATE`,
        [workoutId, id, coachId, plan.date]
      );
      if (!existing.rows.length) return { status: 404, error: 'План не найден' };
      if (!Number.isInteger(version) || existing.rows[0].version !== version) {
        return { status: 409, error: 'Тренировка изменилась в другом окне. Обновите страницу и повторите правку.' };
      }
      if (existing.rows[0].started && !existing.rows[0].same_day) {
        return { status: 409, error: 'Подопечный уже записал подходы. Дату можно поменять только в его тренировке.' };
      }
    }
    const conflict = await db.query(
      'SELECT 1 FROM workouts WHERE user_id = $1 AND date = $2 AND id IS DISTINCT FROM $3::bigint',
      [id, plan.date, workoutId || null]);
    if (conflict.rows.length) return { status: 409, error: 'У подопечного уже есть тренировка на эту дату' };

    const data = await buildPlan(db, plan, coachId);
    if (!data) return { status: 400, error: 'Одно из упражнений больше не доступно' };
    const json = JSON.stringify(data);
    const updated = workoutId
      ? await db.query(`UPDATE workouts SET coach_plan = $1, date = $2, coach_plan_version = coach_plan_version + 1
                       WHERE id = $3 RETURNING id, coach_plan_version`, [json, plan.date, workoutId])
      : await db.query('INSERT INTO workouts (user_id, date, assigned_by, coach_plan) VALUES ($1,$2,$3,$4) RETURNING id, coach_plan_version',
        [id, plan.date, coachId, json]);
    const savedId = updated.rows[0].id;
    if (workoutId) await db.query('DELETE FROM workout_plan_exercises WHERE workout_id = $1', [savedId]);
    await db.query(
      'INSERT INTO workout_plan_exercises (workout_id, exercise_id) SELECT $1, unnest($2::bigint[])',
      [savedId, data.exercises.map(ex => ex.exercise_id)]
    );
    return { status: workoutId ? 200 : 201, id: savedId, version: updated.rows[0].coach_plan_version };
  });
  res.status(result.status).json(result.error ? { error: result.error } : { id: result.id, version: result.version });
}

router.post('/start', (req, res) => save(req, res, true));
router.post('/', (req, res) => save(req, res));
router.put('/:workoutId', (req, res) => save(req, res));
module.exports = router;
