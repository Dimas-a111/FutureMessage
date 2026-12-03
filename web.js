const express = require('express');
const crypto = require('node:crypto');
const path = require('node:path');

function createWebApp({ getQueue, persistQueue, scheduleNext, maxPending }) {
  const app = express();
  const states = new Map();
  const secret = process.env.SESSION_SECRET;
  const baseUrl = process.env.BASE_URL?.replace(/\/$/, '');
  const clientId = process.env.CLIENT_ID;
  const clientSecret = process.env.DISCORD_CLIENT_SECRET;
  const redirectUri = baseUrl && `${baseUrl}/auth/callback`;
  const production = process.env.NODE_ENV === 'production';
  if (!secret || secret.length < 32) throw new Error('Set SESSION_SECRET to a random string of at least 32 characters.');
  if (!baseUrl || !clientId || !clientSecret) throw new Error('Set BASE_URL, CLIENT_ID, and DISCORD_CLIENT_SECRET to enable the website login.');
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  const sign = value => crypto.createHmac('sha256', secret).update(value).digest('base64url');
  function setSession(res, userId) {
    const payload = Buffer.from(JSON.stringify({ userId, expires: Date.now() + 7 * 86400000 })).toString('base64url');
    res.cookie('future_session', `${payload}.${sign(payload)}`, { httpOnly: true, secure: production, sameSite: 'lax', path: '/', maxAge: 7 * 86400000 });
  }
  function getUserId(req) {
    const cookie = req.headers.cookie?.split(';').map(v => v.trim()).find(v => v.startsWith('future_session='))?.slice(15);
    if (!cookie) return null;
    const [payload, signature] = cookie.split('.');
    if (!payload || !signature) return null;
    const expected = sign(payload);
    if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
    try { const session = JSON.parse(Buffer.from(payload, 'base64url').toString()); return session.expires > Date.now() ? session.userId : null; } catch { return null; }
  }
  const auth = (req, res, next) => {
    req.userId = getUserId(req);
    if (!req.userId) return res.status(401).json({ error: 'Sign in with Discord to continue.' });
    next();
  };
  const csrf = (req, res, next) => req.get('origin') === baseUrl ? next() : res.status(403).json({ error: 'Request origin could not be verified.' });

  app.get('/auth/login', (req, res) => {
    for (const [key, expiry] of states) if (expiry < Date.now()) states.delete(key);
    const state = crypto.randomBytes(24).toString('hex');
    states.set(state, Date.now() + 600000);
    const url = new URL('https://discord.com/oauth2/authorize');
    for (const [key, value] of Object.entries({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri, scope: 'identify', state })) url.searchParams.set(key, value);
    res.redirect(url.toString());
  });
  app.get('/auth/callback', async (req, res) => {
    const { code, state } = req.query;
    const expires = states.get(state);
    states.delete(state);
    if (!code || !expires || expires < Date.now()) return res.redirect('/?error=login');
    try {
      const tokenResponse = await fetch('https://discord.com/api/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'authorization_code', code, redirect_uri: redirectUri }) });
      if (!tokenResponse.ok) throw new Error(`OAuth token request returned ${tokenResponse.status}`);
      const { access_token } = await tokenResponse.json();
      const userResponse = await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${access_token}` } });
      if (!userResponse.ok) throw new Error(`Discord user request returned ${userResponse.status}`);
      setSession(res, (await userResponse.json()).id);
      res.redirect('/');
    } catch (error) { console.error('Discord sign-in failed:', error.message); res.redirect('/?error=login'); }
  });
  app.post('/auth/logout', csrf, (req, res) => {
    res.clearCookie('future_session', { httpOnly: true, secure: production, sameSite: 'lax', path: '/' });
    res.json({ ok: true });
  });
  app.get('/api/me', (req, res) => res.json({ signedIn: Boolean(getUserId(req)) }));
  app.get('/api/messages', auth, (req, res) => {
    const messages = getQueue().filter(item => item.userId === req.userId && item.status === 'pending').sort((a, b) => a.sendAt - b.sendAt).map(({ id, message, sendAt }) => ({ id, message, sendAt }));
    res.json({ messages });
  });
  app.post('/api/messages', auth, csrf, async (req, res) => {
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    const value = typeof req.body.sendAt === 'string' ? req.body.sendAt : '';
    const sendAt = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? Date.parse(value) : NaN;
    if (!message || message.length > 1800) return res.status(400).json({ error: 'Write a message between 1 and 1800 characters.' });
    if (!Number.isFinite(sendAt) || sendAt <= Date.now()) return res.status(400).json({ error: 'Choose a future date and time.' });
    if (sendAt > Date.now() + 5 * 365 * 86400000) return res.status(400).json({ error: 'Choose a date within the next five years.' });
    const queue = getQueue();
    if (queue.filter(item => item.userId === req.userId && item.status === 'pending').length >= maxPending) return res.status(400).json({ error: `You can have up to ${maxPending} upcoming messages.` });
    const item = { id: `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`, userId: req.userId, message, sendAt, status: 'pending', createdAt: Date.now() };
    queue.push(item);
    await persistQueue(); scheduleNext();
    res.status(201).json({ message: { id: item.id, message: item.message, sendAt: item.sendAt } });
  });
  app.delete('/api/messages/:id', auth, csrf, async (req, res) => {
    const item = getQueue().find(entry => entry.id === req.params.id && entry.userId === req.userId && entry.status === 'pending');
    if (!item) return res.status(404).json({ error: 'Upcoming message not found.' });
    item.status = 'cancelled'; await persistQueue(); res.json({ ok: true });
  });
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use((error, req, res, next) => { console.error('Website request failed:', error.message); res.status(500).json({ error: 'Something went wrong. Please try again.' }); });
  return app;
}
module.exports = { createWebApp };

