'use strict';
const fs = require('fs'), path = require('path');
const express = require('express'), helmet = require('helmet'), cookieSession = require('cookie-session');
const bcrypt = require('bcryptjs'), rateLimit = require('express-rate-limit');
const { Pool } = require('pg');

const { SESSION_SECRET, ADMIN_PASSWORD_HASH, ADMIN_USER = 'owner', NODE_ENV } = process.env;
const PORT = +process.env.PORT || 3000;
if (!SESSION_SECRET || SESSION_SECRET.length < 32 || !ADMIN_PASSWORD_HASH) {
  console.error('Missing settings: set SESSION_SECRET (32+ characters) and ADMIN_PASSWORD_HASH in .env');
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

/* ---------- Database: PostgreSQL ---------- */
const initDb = async () => {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS store (
        id SERIAL PRIMARY KEY CHECK (id=1),
        json TEXT NOT NULL,
        updated TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS snap (
        day DATE PRIMARY KEY,
        json TEXT NOT NULL
      );
    `);
  } finally {
    client.release();
  }
};

const getData = async () => {
  const res = await pool.query('SELECT json FROM store WHERE id=1');
  return res.rows.length ? res.rows[0].json : null;
};

const putData = async (json) => {
  const now = new Date().toISOString();
  const day = now.slice(0, 10);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'INSERT INTO store (id, json, updated) VALUES (1, $1, $2) ON CONFLICT (id) DO UPDATE SET json = $1, updated = $2',
      [json, now]
    );
    await client.query(
      'INSERT INTO snap (day, json) VALUES ($1, $2) ON CONFLICT (day) DO UPDATE SET json = $2',
      [day, json]
    );
    await client.query("DELETE FROM snap WHERE day < $1", [new Date(Date.now() - 30*24*60*60*1000).toISOString().slice(0, 10)]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
};

/* ---------- Web server ---------- */
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: {
  directives: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "'unsafe-inline'"],
    scriptSrcAttr: ["'unsafe-inline'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:'],
    connectSrc: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
    objectSrc: ["'none'"],
    upgradeInsecureRequests: null
  }
}}));
app.use(cookieSession({ name: 'sm', keys: [SESSION_SECRET], httpOnly: true, sameSite: 'lax', secure: NODE_ENV === 'production', maxAge: 7*864e5 }));

const auth = (req, res, next) => req.session && req.session.u ? next()
  : (req.path.startsWith('/api') || req.method !== 'GET' ? res.sendStatus(401) : res.redirect('/login'));
const csrf = (req, res, next) => req.get('X-Requested-With') === 'salon' ? next() : res.sendStatus(403);
const limiter = rateLimit({ windowMs: 15*60*1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: 'Too many attempts. Try again in 15 minutes.' });

const loginPage = err => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1" title="Log in">
<style>:root{--bg:#f3f5f9;--s:#fff;--ink:#14213d;--ln:#dfe3ec;--acc:#0b2a5b}@media(prefers-color-scheme:dark){:root{--bg:#0f1520;--s:#18202e;--ink:#e8ecf4;--ln:#2a3548;--acc:#4f86e8}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:15px system-ui,sans-serif;padding:16px}
form{background:var(--s);border:1px solid var(--ln);border-radius:10px;padding:24px;width:100%;max-width:340px;display:grid;gap:12px}
h1{margin:0 0 4px;font-size:20px}input{width:100%;padding:10px;border:1px solid var(--ln);border-radius:6px;background:var(--bg);color:inherit;font:inherit}
button{padding:10px;border:0;border-radius:6px;background:var(--acc);color:#fff;font:inherit;font-weight:600;cursor:pointer}.e{color:#c2303a;margin:0}</style></head>
<body><form method="post" action="/login"><h1>Salon Manager</h1>${err ? '<p class="e">Wrong username or password.</p>' : ''}<input name="u" placeholder="Username" autocomplete="username" required autofocus><input name="p" type="password" placeholder="Password" autocomplete="current-password" required><button>Log in</button></form></body></html>`;

app.get('/login', (req, res) => req.session && req.session.u ? res.redirect('/') : res.set('Cache-Control', 'no-store').send(loginPage(req.query.e)));
app.post('/login', limiter, express.urlencoded({ extended: false }), (req, res) => {
  const okPw = bcrypt.compareSync(String((req.body || {}).p || ''), ADMIN_PASSWORD_HASH);
  if (okPw && (req.body || {}).u === ADMIN_USER) { req.session.u = 1; return res.redirect('/'); }
  res.status(401).send(loginPage(true));
});
app.post('/logout', csrf, (req, res) => { req.session = null; res.sendStatus(204); });

const APP = fs.readFileSync(path.join(__dirname, 'app.html'), 'utf8');

app.get('/', auth, async (req, res) => {
  const d = await getData();
  res.set('Cache-Control', 'no-store').type('html').send(APP.replace('window.__DB__=null;', () => 'window.__DB__=' + (d ? d.replace(/</g, '\u003c') : 'null') + ';'));
});

app.get('/api/data', auth, async (req, res) => {
  res.set('Cache-Control', 'no-store').type('json').send(await getData() || 'null');
});

app.put('/api/data', auth, csrf, express.json({ limit: '25mb' }), async (req, res) => {
  const d = req.body;
  if (!d || typeof d !== 'object' || !d.salon || !Array.isArray(d.bills)) return res.status(400).json({ error: 'Invalid data' });
  await putData(JSON.stringify(d));
  res.json({ ok: true });
});

app.get('/api/backup', auth, async (req, res) => {
  res.set('Content-Disposition', `attachment; filename="salon-backup-${new Date().toISOString().slice(0,10)}.json"`).type('json').send(await getData() || '{}');
});

app.get('/healthz', (req, res) => res.send('ok'));

initDb().then(() => {
  const server = app.listen(PORT, () => console.log('Salon Manager running on port ' + PORT));
  process.on('SIGTERM', () => {
    server.close(() => {
      pool.end(() => process.exit(0));
    });
  });
  process.on('SIGINT', () => {
    server.close(() => {
      pool.end(() => process.exit(0));
    });
  });
}).catch(err => {
  console.error('Failed to initialize database', err);
  process.exit(1);
});
