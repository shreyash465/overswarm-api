/*  OVERSWARM Cloud API  –  Aenrox Studios 2026
 *  Express + PostgreSQL backend for accounts, cloud saves, leaderboards.
 *  Deployed on Render.
 */
require('dotenv').config();
const express  = require('express');
const cors     = require('cors');
const helmet   = require('helmet');
const rateLimit = require('express-rate-limit');
const { Pool } = require('pg');
const bcrypt   = require('bcryptjs');
const jwt      = require('jsonwebtoken');

/* ── Config ─────────────────────────────────────── */
const PORT       = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'overswarm-aenrox-2026-secret';
const DB_URL     = process.env.DATABASE_URL;

if (!DB_URL) {
  console.error('❌  DATABASE_URL not set');
  process.exit(1);
}

const pool = new Pool({
  connectionString: DB_URL,
  ssl: { rejectUnauthorized: false }
});

/* ── Middleware ──────────────────────────────────── */
const app = express();
app.use(helmet());
app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '1mb' }));

const limiter = rateLimit({ windowMs: 60_000, max: 120, message: { error: 'Too many requests' } });
app.use(limiter);

/* ── DB Bootstrap ───────────────────────────────── */
async function bootstrap() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS overswarm_users (
      id          SERIAL PRIMARY KEY,
      username    VARCHAR(32) UNIQUE NOT NULL,
      email       VARCHAR(128) UNIQUE NOT NULL,
      pw_hash     TEXT NOT NULL,
      avatar_idx  INT DEFAULT 0,
      created_at  TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS overswarm_saves (
      id          SERIAL PRIMARY KEY,
      user_id     INT REFERENCES overswarm_users(id) ON DELETE CASCADE,
      slot        INT DEFAULT 0,
      level       INT DEFAULT 1,
      world       INT DEFAULT 0,
      coins       INT DEFAULT 0,
      xp          INT DEFAULT 0,
      squad_size  INT DEFAULT 1,
      weapon_tier INT DEFAULT 0,
      upgrades    JSONB DEFAULT '{}',
      stats       JSONB DEFAULT '{}',
      updated_at  TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(user_id, slot)
    );
    CREATE TABLE IF NOT EXISTS overswarm_leaderboard (
      id          SERIAL PRIMARY KEY,
      user_id     INT UNIQUE REFERENCES overswarm_users(id) ON DELETE CASCADE,
      username    VARCHAR(32) NOT NULL,
      score       INT DEFAULT 0,
      max_level   INT DEFAULT 1,
      max_world   INT DEFAULT 0,
      updated_at  TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_overswarm_lb_score ON overswarm_leaderboard(score DESC);
  `);
  console.log('✅  DB tables ready');
}

/* ── Auth helpers ───────────────────────────────── */
function signToken(user) {
  return jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '90d' });
}

function auth(req, res, next) {
  const header = req.headers.authorization;
  if (!header) return res.status(401).json({ error: 'No token' });
  const token = header.startsWith('Bearer ') ? header.slice(7) : header;
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch { res.status(401).json({ error: 'Invalid token' }); }
}

/* ── Routes: Auth ───────────────────────────────── */
app.post('/auth/signup', async (req, res) => {
  try {
    const { username, email, password } = req.body;
    if (!username || !email || !password) return res.status(400).json({ error: 'Missing fields' });
    if (username.length < 3 || username.length > 24) return res.status(400).json({ error: 'Username 3-24 chars' });
    if (password.length < 6) return res.status(400).json({ error: 'Password min 6 chars' });

    const pw_hash = await bcrypt.hash(password, 12);
    const { rows } = await pool.query(
      'INSERT INTO overswarm_users (username, email, pw_hash) VALUES ($1, $2, $3) RETURNING id, username, email, avatar_idx, created_at',
      [username.trim(), email.trim().toLowerCase(), pw_hash]
    );
    const user = rows[0];
    // create default save slot
    await pool.query('INSERT INTO overswarm_saves (user_id, slot) VALUES ($1, 0)', [user.id]);
    // create leaderboard entry
    await pool.query('INSERT INTO overswarm_leaderboard (user_id, username) VALUES ($1, $2)', [user.id, user.username]);

    res.json({ user, token: signToken(user) });
  } catch (e) {
    if (e.code === '23505') {
      const field = e.constraint?.includes('email') ? 'email' : 'username';
      return res.status(409).json({ error: `${field} already taken` });
    }
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/auth/login', async (req, res) => {
  try {
    const { login, password } = req.body;          // login = username or email
    if (!login || !password) return res.status(400).json({ error: 'Missing fields' });

    const { rows } = await pool.query(
      'SELECT * FROM overswarm_users WHERE LOWER(username)=$1 OR email=$1', [login.trim().toLowerCase()]
    );
    if (!rows.length) return res.status(401).json({ error: 'Invalid credentials' });

    const user = rows[0];
    const ok = await bcrypt.compare(password, user.pw_hash);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

    delete user.pw_hash;
    res.json({ user, token: signToken(user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

app.get('/auth/me', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, username, email, avatar_idx, created_at FROM overswarm_users WHERE id=$1', [req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ user: rows[0] });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

/* ── Routes: Cloud Save ─────────────────────────── */
app.get('/save', auth, async (req, res) => {
  try {
    const slot = parseInt(req.query.slot) || 0;
    const { rows } = await pool.query(
      'SELECT * FROM overswarm_saves WHERE user_id=$1 AND slot=$2', [req.user.id, slot]
    );
    if (!rows.length) return res.json({ save: null });
    res.json({ save: rows[0] });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

app.post('/save', auth, async (req, res) => {
  try {
    const { slot = 0, level, world, coins, xp, squad_size, weapon_tier, upgrades, stats } = req.body;
    const { rows } = await pool.query(`
      INSERT INTO overswarm_saves (user_id, slot, level, world, coins, xp, squad_size, weapon_tier, upgrades, stats, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())
      ON CONFLICT (user_id, slot) DO UPDATE SET
        level=$3, world=$4, coins=$5, xp=$6, squad_size=$7, weapon_tier=$8,
        upgrades=$9, stats=$10, updated_at=NOW()
      RETURNING *
    `, [req.user.id, slot, level||1, world||0, coins||0, xp||0, squad_size||1, weapon_tier||0,
        JSON.stringify(upgrades||{}), JSON.stringify(stats||{})]);

    // update leaderboard
    await pool.query(`
      INSERT INTO overswarm_leaderboard (user_id, username, score, max_level, max_world, updated_at)
      VALUES ($1,$2,$3,$4,$5,NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        score=GREATEST(overswarm_leaderboard.score,$3), max_level=GREATEST(overswarm_leaderboard.max_level,$4),
        max_world=GREATEST(overswarm_leaderboard.max_world,$5), updated_at=NOW()
    `, [req.user.id, req.user.username, coins||0, level||1, world||0]);

    res.json({ save: rows[0], synced: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

/* ── Routes: Leaderboard ────────────────────────── */
app.get('/leaderboard', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const { rows } = await pool.query(
      'SELECT username, score, max_level, max_world FROM overswarm_leaderboard ORDER BY score DESC LIMIT $1', [limit]
    );
    res.json({ leaderboard: rows });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

/* ── Health ──────────────────────────────────────── */
app.get('/health', (req, res) => {
  res.json({ status: 'ok', game: 'OVERSWARM', version: '2.1.0', studio: 'Aenrox Studios' });
});

app.get('/', (req, res) => {
  res.json({
    name: 'OVERSWARM Cloud API',
    version: '2.1.0',
    studio: 'Aenrox Studios',
    endpoints: ['/auth/signup','/auth/login','/auth/me','/save','/leaderboard','/health']
  });
});

/* ── Start ───────────────────────────────────────── */
bootstrap().then(() => {
  app.listen(PORT, () => console.log(`🚀  OVERSWARM API on :${PORT}`));
}).catch(e => { console.error('DB bootstrap failed:', e); process.exit(1); });
