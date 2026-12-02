const pool = require('./db');

async function withWorkoutOwnerLock(userId, action) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT id, name, role, allow_coach_workouts FROM users WHERE id = $1 FOR UPDATE', [userId]
    );
    const result = await action(client, rows[0]);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = withWorkoutOwnerLock;
