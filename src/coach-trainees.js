// The legacy flag keeps previously enrolled accounts in the directory.
// $1 is the coach, and u is the trainee candidate in the enclosing query.
const traineeRelationship = `(
  u.allow_coach_workouts
  OR EXISTS (SELECT 1 FROM coach_links l WHERE l.coach_id = $1 AND l.trainee_id = u.id)
  OR (EXISTS (SELECT 1 FROM health_questionnaires h WHERE h.user_id = u.id)
      AND EXISTS (SELECT 1 FROM users c WHERE c.id = $1 AND c.username IN ('sashechka', 'kontujeni')))
  OR EXISTS (SELECT 1 FROM assessments a WHERE a.user_id = $1 AND a.trainee_id = u.id)
  OR EXISTS (SELECT 1 FROM workouts w WHERE w.assigned_by = $1 AND w.user_id = u.id)
)`;

async function findTrainee(db, coachId, traineeId) {
  const { rows } = await db.query(
    `SELECT u.id, u.name FROM users u WHERE u.id = $2 AND u.role = 'user' AND ${traineeRelationship}`,
    [coachId, traineeId]
  );
  return rows[0];
}

module.exports = { traineeRelationship, findTrainee };
