const express = require('express');
const pool = require('../db');
const router = express.Router();
const ready = pool.query(`
 CREATE TABLE IF NOT EXISTS game_profiles (
 user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 started_on DATE NOT NULL DEFAULT CURRENT_DATE,
 points INTEGER NOT NULL DEFAULT 10,
 penalty INTEGER NOT NULL DEFAULT 5,
 target_weight NUMERIC(5,2));
 ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS penalty INTEGER NOT NULL DEFAULT 5;
 CREATE TABLE IF NOT EXISTS game_rewards (
 id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL, cost INTEGER NOT NULL CHECK(cost > 0));
 CREATE TABLE IF NOT EXISTS game_purchases (
 id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL, cost INTEGER NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW());
`);
// Attach a rejection handler immediately; requests still report failed migrations.
ready.catch(e => console.error('Game migration failed:', e.message));
router.use(async (req, res, next) => {
 await ready;
 await pool.query('INSERT INTO game_profiles(user_id) VALUES($1) ON CONFLICT DO NOTHING', [req.dbUser.id]);
 next();
});
async function balance(db, uid) {
 const result = await db.query(`SELECT p.*,
 COALESCE((SELECT SUM((english::int + activity::int + nutrition::int + vibe_coding::int))
 FROM daily_habits h WHERE h.user_id=p.user_id AND h.date >= p.started_on AND h.date <= CURRENT_DATE),0)::int AS completed,
 COALESCE((SELECT SUM((english_missed::int + activity_missed::int + nutrition_missed::int + vibe_coding_missed::int))
 FROM daily_habits h WHERE h.user_id=p.user_id AND h.date >= p.started_on AND h.date <= CURRENT_DATE),0)::int AS missed,
 COALESCE((SELECT SUM(cost) FROM game_purchases WHERE user_id=p.user_id),0)::int AS spent
 FROM game_profiles p WHERE p.user_id=$1`, [uid]);
 const p = result.rows[0];
 return {...p, xp: p.completed * 25, coins: p.completed * p.points - p.missed * p.penalty - p.spent};
}
router.get('/', async (req,res) => {
 const uid = req.dbUser.id;
 const [profile,rewards,purchases,measurements] = await Promise.all([
 balance(pool,uid), pool.query('SELECT * FROM game_rewards WHERE user_id=$1 ORDER BY id',[uid]),
 pool.query('SELECT * FROM game_purchases WHERE user_id=$1 ORDER BY id DESC LIMIT 20',[uid]),
 pool.query(`SELECT TO_CHAR(date,'YYYY-MM-DD') AS date, weight_kg, waist_cm, abdomen_sides_cm
 FROM body_measurements WHERE user_id=$1 ORDER BY date, id`,[uid])]);
 res.json({profile,rewards:rewards.rows,purchases:purchases.rows,measurements:measurements.rows});
});
router.put('/profile',async(req,res)=>{
 const {points,penalty,target_weight} = req.body;
 if (!Number.isInteger(points)||points<1||points>100 || !Number.isInteger(penalty)||penalty<0||penalty>100 ||
 (target_weight!==null && (typeof target_weight!=='number'||!Number.isFinite(target_weight)||target_weight<=0||target_weight>500)))
 return res.status(400).json({error:'Проверьте монеты и целевой вес'});
 await pool.query('UPDATE game_profiles SET points=$2,target_weight=$3,penalty=$4 WHERE user_id=$1',[req.dbUser.id,points,target_weight,penalty]);
 res.json({ok:true});
});
router.post('/rewards',async(req,res)=>{
 const {name,cost}=req.body;
 if(typeof name!=='string'||!name.trim()||name.length>100||!Number.isInteger(cost)||cost<1||cost>100000)
 return res.status(400).json({error:'Укажите название и целую стоимость'});
 const r=await pool.query('INSERT INTO game_rewards(user_id,name,cost) VALUES($1,$2,$3) RETURNING *',[req.dbUser.id,name.trim(),cost]);
 res.status(201).json(r.rows[0]);
});
router.delete('/rewards/:id',async(req,res)=>{
 await pool.query('DELETE FROM game_rewards WHERE id=$1 AND user_id=$2',[req.params.id,req.dbUser.id]);
 res.json({ok:true});
});
router.post('/rewards/:id/buy',async(req,res)=>{
 const db=await pool.connect();
 try {
 await db.query('BEGIN');
 await db.query('SELECT user_id FROM game_profiles WHERE user_id=$1 FOR UPDATE',[req.dbUser.id]);
 const r=await db.query('SELECT * FROM game_rewards WHERE id=$1 AND user_id=$2',[req.params.id,req.dbUser.id]);
 if(!r.rows.length){await db.query('ROLLBACK');return res.status(404).json({error:'Награда не найдена'});}
 const reward=r.rows[0], p=await balance(db,req.dbUser.id);
 if(p.coins<reward.cost){await db.query('ROLLBACK');return res.status(400).json({error:'Пока недостаточно монет'});}
 await db.query('INSERT INTO game_purchases(user_id,name,cost) VALUES($1,$2,$3)',[req.dbUser.id,reward.name,reward.cost]);
 await db.query('COMMIT');res.json({ok:true});
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
});
module.exports=router;
