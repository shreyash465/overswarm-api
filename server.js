/*  OVERSWARM Accounts, Cloud Save & Admin API  –  Aenrox Studios 2026
 *  Standalone Express + dedicated PostgreSQL (`overswarm_db`) backend on Render.
 *  Patterned after Sugarloom backend with isolated DB, Admin Console & Global Leaderboard.
 */
require('dotenv').config();
const express   = require('express');
const cors      = require('cors');
const helmet    = require('helmet');
const rateLimit = require('express-rate-limit');
const { Pool }  = require('pg');
const bcrypt    = require('bcryptjs');
const jwt       = require('jsonwebtoken');
const { ADMIN_HTML } = require('./adminHtml');

/* ── Config ─────────────────────────────────────── */
const PORT         = process.env.PORT || 8080;
const JWT_SECRET   = process.env.JWT_SECRET || 'overswarm-aenrox-2026-secret';
const ADMIN_SECRET = process.env.ADMIN_SECRET || 'aenrox2026';
const DB_URL       = process.env.DATABASE_URL;

if (!DB_URL) {
  console.error('❌  DATABASE_URL not set');
  process.exit(1);
}

const pool = new Pool({
  connectionString: DB_URL,
  ssl: DB_URL.includes('localhost') ? false : { rejectUnauthorized: false }
});

/* ── Middleware ──────────────────────────────────── */
const app = express();
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '1mb' }));

const limiter = rateLimit({ windowMs: 60_000, max: 180, message: { error: 'Too many requests' } });
app.use(limiter);

/* ── DB Bootstrap (Dedicated overswarm_db) ──────── */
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
      coins       BIGINT DEFAULT 0,
      xp          BIGINT DEFAULT 0,
      squad_size  INT DEFAULT 1,
      weapon_tier INT DEFAULT 0,
      upgrades    JSONB DEFAULT '{}',
      stats       JSONB DEFAULT '{}',
      gifts       JSONB DEFAULT '[]',
      updated_at  TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(user_id, slot)
    );
    ALTER TABLE overswarm_saves ADD COLUMN IF NOT EXISTS gifts JSONB DEFAULT '[]';
    ALTER TABLE overswarm_saves ALTER COLUMN coins TYPE BIGINT;
    ALTER TABLE overswarm_saves ALTER COLUMN xp TYPE BIGINT;
    CREATE TABLE IF NOT EXISTS overswarm_leaderboard (
      id          SERIAL PRIMARY KEY,
      user_id     INT UNIQUE REFERENCES overswarm_users(id) ON DELETE CASCADE,
      username    VARCHAR(32) NOT NULL,
      score       BIGINT DEFAULT 0,
      max_level   INT DEFAULT 1,
      max_world   INT DEFAULT 0,
      squad_size  INT DEFAULT 1,
      updated_at  TIMESTAMPTZ DEFAULT NOW()
    );
    ALTER TABLE overswarm_leaderboard ADD COLUMN IF NOT EXISTS squad_size INT DEFAULT 1;
    ALTER TABLE overswarm_leaderboard ALTER COLUMN score TYPE BIGINT;
    CREATE INDEX IF NOT EXISTS idx_overswarm_lb_score ON overswarm_leaderboard(score DESC);
  `);
  console.log('✅  overswarm_db tables ready');
}

/* ── Auth & Admin Helpers ────────────────────────── */
function signToken(user) {
  return jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '90d' });
}

function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : header.trim();
  if (!token) return res.status(401).json({ error: 'No token' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch { res.status(401).json({ error: 'Invalid token' }); }
}

function requireAdmin(req, res, next) {
  const key = req.headers['x-admin-key'] || req.query.key || '';
  if (key !== ADMIN_SECRET) return res.status(403).json({ error: 'Invalid admin key' });
  next();
}

/* ── Routes: Auth ───────────────────────────────── */
async function handleSignup(req, res) {
  try {
    const rawUser = String(req.body.username || '').trim();
    const cleanEmail = String(req.body.email || '').trim().toLowerCase()
      || `${rawUser.toLowerCase().replace(/[^a-z0-9._-]/g, '')}@overswarm.aenrox.com`;
    const password = String(req.body.password || '');

    if (!rawUser || !password) return res.status(400).json({ error: 'Username & password required' });
    if (rawUser.length < 3 || rawUser.length > 24) return res.status(400).json({ error: 'Username 3-24 chars' });
    if (password.length < 4) return res.status(400).json({ error: 'Password min 4 chars' });

    const pw_hash = await bcrypt.hash(password, 12);
    const { rows } = await pool.query(
      'INSERT INTO overswarm_users (username, email, pw_hash) VALUES ($1, $2, $3) RETURNING id, username, email, avatar_idx, created_at',
      [rawUser, cleanEmail, pw_hash]
    );
    const user = rows[0];
    const welcomeGift = [{
      id: `welcome_${Date.now()}`,
      addCoins: 100,
      message: 'Welcome to OVERSWARM Cloud Save! +100 Bonus Coins!',
      at: new Date().toISOString()
    }];
    await pool.query(
      'INSERT INTO overswarm_saves (user_id, slot, coins, gifts) VALUES ($1, 0, 100, $2::jsonb)',
      [user.id, JSON.stringify(welcomeGift)]
    );
    await pool.query('INSERT INTO overswarm_leaderboard (user_id, username, score) VALUES ($1, $2, 100)', [user.id, user.username]);

    res.status(201).json({ user, token: signToken(user), pendingGifts: welcomeGift });
  } catch (e) {
    if (e.code === '23505') {
      const field = e.constraint?.includes('email') ? 'Email' : 'Username';
      return res.status(409).json({ error: `${field} already taken — please Sign In` });
    }
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
}

async function handleLogin(req, res) {
  try {
    const login = String(req.body.login || req.body.username || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!login || !password) return res.status(400).json({ error: 'Missing fields' });

    const { rows } = await pool.query(
      'SELECT * FROM overswarm_users WHERE LOWER(username)=$1 OR email=$1', [login]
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
}

app.post('/auth/signup', handleSignup);
app.post('/api/auth/register', handleSignup);
app.post('/auth/login', handleLogin);
app.post('/api/auth/login', handleLogin);

app.get('/auth/me', auth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, username, email, avatar_idx, created_at FROM overswarm_users WHERE id=$1', [req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ user: rows[0] });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

/* ── Routes: Cloud Save & Gifts ──────────────────── */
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
    const cur = await pool.query('SELECT coins, stats, gifts FROM overswarm_saves WHERE user_id=$1 AND slot=$2', [req.user.id, slot]);
    const existing = cur.rows[0];
    const hasPendingGifts = existing && Array.isArray(existing.gifts) && existing.gifts.length > 0;
    const finalCoins = hasPendingGifts ? Math.max(existing.coins || 0, coins || 0) : (coins || 0);
    const mergedStats = { ...(stats || {}) };
    if (existing?.stats?.maxUnlocked) {
      mergedStats.maxUnlocked = Math.max(existing.stats.maxUnlocked, mergedStats.maxUnlocked || 1);
    }

    const { rows } = await pool.query(`
      INSERT INTO overswarm_saves (user_id, slot, level, world, coins, xp, squad_size, weapon_tier, upgrades, stats, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())
      ON CONFLICT (user_id, slot) DO UPDATE SET
        level=$3, world=$4, coins=$5, xp=$6, squad_size=$7, weapon_tier=$8,
        upgrades=$9, stats=$10, updated_at=NOW()
      RETURNING *
    `, [req.user.id, slot, level||1, world||0, finalCoins, xp||0, squad_size||1, weapon_tier||0,
        JSON.stringify(upgrades||{}), JSON.stringify(mergedStats)]);

    await pool.query(`
      INSERT INTO overswarm_leaderboard (user_id, username, score, max_level, max_world, squad_size, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        score=GREATEST(overswarm_leaderboard.score,$3),
        max_level=GREATEST(overswarm_leaderboard.max_level,$4),
        max_world=GREATEST(overswarm_leaderboard.max_world,$5),
        squad_size=GREATEST(COALESCE(overswarm_leaderboard.squad_size,1),$6),
        updated_at=NOW()
    `, [req.user.id, req.user.username, finalCoins, mergedStats.maxUnlocked || level || 1, world||0, squad_size||1]);

    res.json({ save: rows[0], synced: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/gifts/ack', auth, async (req, res) => {
  try {
    const ids = new Set(Array.isArray(req.body.giftIds) ? req.body.giftIds : []);
    const { rows } = await pool.query('SELECT gifts FROM overswarm_saves WHERE user_id=$1 AND slot=0', [req.user.id]);
    const filtered = ((rows[0] && rows[0].gifts) || []).filter(g => !ids.has(g.id));
    await pool.query('UPDATE overswarm_saves SET gifts=$2::jsonb WHERE user_id=$1 AND slot=0', [req.user.id, JSON.stringify(filtered)]);
    res.json({ ok: true, remaining: filtered.length });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

/* ── Routes: Leaderboard ────────────────────────── */
app.get('/leaderboard', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const { rows } = await pool.query(
      'SELECT username, score::text::bigint AS score, max_level, max_world, COALESCE(squad_size, 1) AS squad_size FROM overswarm_leaderboard ORDER BY max_level DESC, score DESC LIMIT $1', [limit]
    );
    res.json({ leaderboard: rows });
  } catch (e) { res.status(500).json({ error: 'Server error' }); }
});

/* ── Routes: Admin Portal (Matches Sugarloom) ───── */
app.get('/admin', (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(ADMIN_HTML);
});

app.get('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const { rows } = await pool.query(`
      SELECT u.id, u.username, u.email, u.created_at,
             COALESCE(s.level, 1) AS level, COALESCE(s.coins, 0) AS coins,
             COALESCE(s.upgrades, '{}'::jsonb) AS upgrades,
             COALESCE(s.stats, '{}'::jsonb) AS stats,
             COALESCE(s.gifts, '[]'::jsonb) AS "pendingGifts",
             s.updated_at
      FROM overswarm_users u
      LEFT JOIN overswarm_saves s ON s.user_id = u.id AND s.slot = 0
      ORDER BY COALESCE(s.updated_at, u.created_at) DESC
    `);
    const filtered = q ? rows.filter(r => r.username.toLowerCase().includes(q) || (r.email || '').toLowerCase().includes(q)) : rows;
    res.json({ storage: 'postgresql (overswarm_db)', users: filtered });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/users/:username/grant', requireAdmin, async (req, res) => {
  try {
    const uname = String(req.params.username || '').trim().toLowerCase();
    const { rows } = await pool.query('SELECT id FROM overswarm_users WHERE LOWER(username)=$1', [uname]);
    if (!rows.length) return res.status(404).json({ error: 'Player not found' });
    const uid = rows[0].id;
    const addCoins = Math.max(0, Math.floor(Number(req.body.addCoins) || 0));
    const setMax = req.body.setMaxUnlocked ? Math.max(1, Math.min(1000, Math.floor(Number(req.body.setMaxUnlocked)))) : null;
    const msg = String(req.body.message || 'Gift from Aenrox Studios Admin!').slice(0, 140);
    const gift = { id: `gift_${Date.now()}_${Math.random().toString(36).slice(2,6)}`, addCoins, setMaxUnlocked: setMax, message: msg, at: new Date().toISOString() };

    const cur = await pool.query('SELECT coins, stats, gifts FROM overswarm_saves WHERE user_id=$1 AND slot=0', [uid]);
    const s = cur.rows[0] || { coins: 0, stats: {}, gifts: [] };
    const nextCoins = (s.coins || 0) + addCoins;
    const nextStats = { ...(s.stats || {}) };
    if (setMax) nextStats.maxUnlocked = Math.max(nextStats.maxUnlocked || 1, setMax);
    const nextGifts = [...(Array.isArray(s.gifts) ? s.gifts : []), gift];

    await pool.query(
      'UPDATE overswarm_saves SET coins=$2, stats=$3::jsonb, gifts=$4::jsonb, updated_at=NOW() WHERE user_id=$1 AND slot=0',
      [uid, nextCoins, JSON.stringify(nextStats), JSON.stringify(nextGifts)]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/broadcast-gift', requireAdmin, async (req, res) => {
  try {
    const addCoins = Math.max(0, Math.floor(Number(req.body.addCoins) || 0));
    const msg = String(req.body.message || 'Gift from Aenrox Studios!').slice(0, 140);
    const gift = { id: `bc_${Date.now()}`, addCoins, message: msg, at: new Date().toISOString() };
    const { rowCount } = await pool.query(
      'UPDATE overswarm_saves SET coins = coins + $1, gifts = gifts || $2::jsonb, updated_at = NOW() WHERE slot = 0',
      [addCoins, JSON.stringify([gift])]
    );
    res.json({ ok: true, updatedCount: rowCount });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/admin/users/:username/reset-password', requireAdmin, async (req, res) => {
  try {
    const np = String(req.body.newPassword || '');
    if (np.length < 4) return res.status(400).json({ error: 'Password min 4 chars' });
    const pw_hash = await bcrypt.hash(np, 12);
    const { rowCount } = await pool.query('UPDATE overswarm_users SET pw_hash=$2 WHERE LOWER(username)=$1', [
      String(req.params.username || '').trim().toLowerCase(), pw_hash
    ]);
    if (!rowCount) return res.status(404).json({ error: 'Player not found' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

/* ── Health & Index ─────────────────────────────── */
app.get('/health', async (_req, res) => {
  try {
    const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM overswarm_users');
    res.json({ ok: true, status: 'ok', service: 'overswarm-accounts-backend', database: 'overswarm_db', usersCount: rows[0].count, version: '3.1.1', studio: 'Aenrox Studios' });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get('/', (_req, res) => {
  res.json({
    name: 'OVERSWARM Accounts & Cloud API',
    version: '3.1.1',
    studio: 'Aenrox Studios',
    database: 'overswarm_db (PostgreSQL)',
    endpoints: ['/auth/signup', '/auth/login', '/auth/me', '/save', '/gifts/ack', '/leaderboard', '/admin', '/health']
  });
});

/* ── Start ───────────────────────────────────────── */
bootstrap().then(() => {
  app.listen(PORT, () => console.log(`🚀  OVERSWARM Accounts & Admin API on :${PORT} (overswarm_db)`));
}).catch(e => { console.error('DB bootstrap failed:', e); process.exit(1); });
