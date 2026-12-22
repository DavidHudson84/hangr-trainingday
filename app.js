/* Hangr TrainingDay (single login step 5, 11 Dec 2026). Plan: AIOS plans/2026-12-11-trainingday.md
   Same Supabase project and logins as Hangr Ops (pswvmkrtnantiwjoexyq). Training lives in schema `training`,
   closed to the browser; everything goes through the public.tr_* functions, which check the login
   (email + authenticator code) or a SameDay PIN session. Quizzes are marked in the database.
   The publishable key below grants nothing on its own. */
const SB_URL = 'https://pswvmkrtnantiwjoexyq.supabase.co';
const SB_KEY = 'sb_publishable_ssdzvsceXUe5nQOIWiTUTA_Gs8QfWdL';
const BIZ = 'mdc';            // SameDay business whose PINs open TrainingDay
const PIN_IDLE_MIN = 10;      // a PIN session on a shared iPad signs itself out after this long idle
const sb = supabase.createClient(SB_URL, SB_KEY, window.HangrAuth ? { auth: { storage: HangrAuth.storage } } : {});
document.addEventListener('visibilitychange', () => { if (!document.hidden && !S.token && window.HangrAuth?.signedOut() && S.user) location.reload(); });
const S = { user: null, token: localStorage.getItem('td.pin') || null, me: null, courses: [], mx: null };
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtD = d => d ? new Date(d).toLocaleDateString('en-AU', { timeZone: 'Australia/Melbourne', day: 'numeric', month: 'short', year: 'numeric' }) : '';
const chip = (t, k = '') => `<span class="chip ${k}">${esc(t)}</span>`;
const toast = (m, bad) => { const t = document.createElement('div'); t.className = 'card'; t.style.cssText = `position:fixed;right:18px;bottom:18px;z-index:50;max-width:380px;${bad ? 'border-color:var(--bad);color:var(--bad)' : ''}`; t.textContent = m; document.body.appendChild(t); setTimeout(() => t.remove(), bad ? 6000 : 2600); };
const fail = e => toast(e?.message || String(e), true);
async function rpc(name, args = {}, token = true) {
  const { data, error } = await sb.rpc(name, token ? { ...args, p_token: S.token } : args);
  if (error) throw new Error(error.message);
  return data;
}
const STATUS = {
  done: ['Done', 'ok'], expiring: ['Refresher due soon', 'warn'], expired: ['Refresher overdue', 'bad'],
  awaiting_signoff: ['Waiting for sign-off', 'brass'], overdue: ['Overdue', 'bad'], due: ['To do', ''], optional: ['Optional', ''] };
const statChip = s => chip(...(STATUS[s] || [s, '']));
const KIND = { course: 'Course', guide: 'Guide', checklist: 'Hands-on' };

// Lessons are written in a small markdown: ### headings, - and 1. lists, > notes, **bold**, *italic*.
function md(src) {
  const inl = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+?)\*/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = []; let list = null, para = [];
  const flushP = () => { if (para.length) { out.push(`<p>${inl(para.join(' '))}</p>`); para = []; } };
  const flushL = () => { if (list) { out.push(`<${list.t}>${list.items.map(i => `<li>${inl(i)}</li>`).join('')}</${list.t}>`); list = null; } };
  for (const raw of String(src || '').split('\n')) {
    const l = raw.trim();
    let m;
    if (!l) { flushP(); flushL(); continue; }
    if ((m = l.match(/^#{2,4}\s+(.*)/))) { flushP(); flushL(); out.push(`<h3>${inl(m[1])}</h3>`); continue; }
    if ((m = l.match(/^[-*]\s+(.*)/))) { flushP(); if (!list || list.t !== 'ul') { flushL(); list = { t: 'ul', items: [] }; } list.items.push(m[1]); continue; }
    if ((m = l.match(/^\d+[.)]\s+(.*)/))) { flushP(); if (!list || list.t !== 'ol') { flushL(); list = { t: 'ol', items: [] }; } list.items.push(m[1]); continue; }
    if ((m = l.match(/^>\s?(.*)/))) { flushP(); flushL(); out.push(`<blockquote>${inl(m[1])}</blockquote>`); continue; }
    flushL(); para.push(l);
  }
  flushP(); flushL();
  return out.join('');
}

/* ---------- sign-in ---------- */
async function boot() {
  if (S.token) {
    try { return await start(); } catch (e) { pinForget(); return pinView(e.message); }
  }
  if (location.hash.startsWith('#/pin')) return pinView();
  const hashErr = new URLSearchParams(location.hash.replace(/^#/, '')).get('error_description');
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return loginView(hashErr ? `That link didn't work (${hashErr}). Ask for a new one, or use Forgot password.` : '');
  S.user = session.user;
  const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === 'aal2' && aal?.currentLevel !== 'aal2') return mfaChallengeView();
  if (new URLSearchParams(location.search).has('set')) return setPasswordView();
  if (aal?.currentLevel !== 'aal2') return mfaEnrolView();
  { const { data: fresh } = await sb.rpc('mfa_fresh'); if (fresh === false) return mfaChallengeView(true); }
  try { await start(); }
  catch (e) {
    $('#hdr').hidden = true;
    app.innerHTML = `<div class="card login"><h2>Not set up for TrainingDay yet</h2><p>${esc(e.message)}</p><p class="note">Signed in as ${esc(S.user.email)}.</p><button class="btn ghost" onclick="signOut()">Sign out</button></div>`;
  }
}
async function start() {
  const h = await rpc('tr_home');
  S.me = h.me; S.courses = h.courses || [];
  $('#hdr').hidden = false;
  $('#orgName').textContent = S.me.org || '';
  $('#who').textContent = S.token ? `${S.me.name} (PIN)` : (S.user?.email || S.me.name);
  if (!S.token) sb.auth.getSession().then(({ data }) => window.HangrAuth?.switcher($('#hangrApps'), 'trainingday', data.session?.access_token));
  if (S.token) pinIdleWatch();
  window.onhashchange = route; route();
  staffMessages();
}
// staff announcements, full screen after sign-in (ops.hangr.au/shared/messages.js); if it can't load, nothing happens
function staffMessages() {
  const m = { app: 'trainingday', pin: () => S.token, token: async () => (await sb.auth.getSession()).data.session?.access_token };
  window.HangrMessages ? HangrMessages.check(m) : (window.HangrMessagesPending = m);
}

/* PIN sign-in: the same name and PIN as SameDay. Opens only this person's own training. */
function pinForget() { localStorage.removeItem('td.pin'); S.token = null; }
async function pinView(msg) {
  $('#hdr').hidden = true;
  app.innerHTML = '<div class="card login"><p>Loading names…</p></div>';
  let people = [];
  try { people = await rpc('tr_pin_people', { p_business_slug: BIZ }, false); } catch (e) { msg = e.message; }
  app.innerHTML = `<div class="card" style="max-width:760px;margin:22px auto">
    <h2>Who are you?</h2><p class="note">Tap your name, then enter the same 4-digit PIN you use in SameDay.${msg ? ` <span class="err">${esc(msg)}</span>` : ''}</p>
    <input id="pq" placeholder="Search names" style="width:100%;margin-top:8px">
    <div class="pinpick">${people.map(p => `<button data-id="${p.id}" data-via="${p.via}" data-n="${esc(p.name.toLowerCase())}">${esc(p.name)}</button>`).join('') || '<p class="note">No PINs set up yet.</p>'}</div>
    <p style="margin-top:18px"><a href="#/" onclick="location.hash='';location.reload();return false">Office login with email instead</a></p></div>`;
  $('#pq').oninput = e => { const q = e.target.value.trim().toLowerCase(); $$('.pinpick button').forEach(b => b.hidden = q && !b.dataset.n.includes(q)); };
  $$('.pinpick button').forEach(b => b.onclick = () => pinPad({ id: b.dataset.id, via: b.dataset.via, name: b.textContent }));
}
function pinPad(p) {
  let pin = '';
  app.innerHTML = `<div class="card login" style="text-align:center"><h2>Hi ${esc(p.name.split(' ')[0])}</h2><p class="note">Enter your PIN</p>
    <div class="pindots">${'<i></i>'.repeat(4)}</div><p class="err" id="pm"></p>
    <div class="pinpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '', 0, '⌫'].map(k => k === '' ? '<span></span>' : `<button data-k="${k}">${k}</button>`).join('')}</div>
    <a href="#/pin" onclick="pinView();return false">Not you?</a></div>`;
  const dots = () => $$('.pindots i').forEach((d, i) => d.classList.toggle('f', i < pin.length));
  $$('.pinpad button').forEach(b => b.onclick = async () => {
    const k = b.dataset.k;
    if (k === '⌫') { pin = pin.slice(0, -1); dots(); return; }
    if (pin.length >= 4) return;
    pin += k; dots();
    if (pin.length < 4) return;
    const fnName = p.via === 'driver' ? 'driver_login' : 'crew_login';
    const args = { p_business_slug: BIZ, p_pin: pin, p_user_agent: navigator.userAgent.slice(0, 200) };
    args[p.via === 'driver' ? 'p_driver_id' : 'p_crew_id'] = p.id;
    const { data, error } = await sb.schema('sameday').rpc(fnName, args);
    if (error || !data?.ok) { pin = ''; dots(); $('#pm').textContent = error?.message || data?.message || 'That PIN is not right.'; return; }
    S.token = data.token; localStorage.setItem('td.pin', data.token);
    location.hash = '#/';
    try { await start(); } catch (e) { pinForget(); pinView(e.message); }
  });
}
let idleT;
function pinIdleWatch() {
  const reset = () => { clearTimeout(idleT); idleT = setTimeout(signOut, PIN_IDLE_MIN * 60000); };
  ['click', 'keydown', 'touchstart', 'scroll'].forEach(ev => document.addEventListener(ev, reset, { passive: true }));
  reset();
}

function loginView(msg) {
  $('#hdr').hidden = true;
  app.innerHTML = `<div class="card login" id="signin"><h2>Sign in to TrainingDay</h2>
    <p class="note">Office and managers: your Hangr login, the same as Hangr Ops or SameDay.</p>
    <form id="lf"><label>Email</label><input id="em" type="email" autocomplete="username" required>
    <label>Password</label><input id="pw" type="password" autocomplete="current-password" required>
    <div class="row" style="margin-top:14px"><button class="btn">Sign in</button><button type="button" class="btn ghost" id="fp">Forgot password</button></div>
    <p class="note" id="lm">${esc(msg || '')}</p></form>
    <div style="border-top:1px solid var(--line);margin-top:16px;padding-top:14px"><a class="btn ghost" href="#/pin" onclick="pinView();return false">Plant and drivers: sign in with your PIN</a></div></div>`;
  $('#lf').onsubmit = async e => {
    e.preventDefault();
    const { error } = await sb.auth.signInWithPassword({ email: $('#em').value.trim(), password: $('#pw').value });
    if (error) $('#lm').innerHTML = `<span class="err">${esc(error.message === 'Invalid login credentials' ? 'Email or password not right.' : error.message === 'Email not confirmed' ? 'Open the invite email first to set up this login.' : error.message)}</span>`;
    else boot();
  };
  $('#fp').onclick = async () => {
    const email = $('#em').value.trim();
    if (!email) return $('#lm').textContent = 'Type your email above first, then press Forgot password.';
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname + '?set=1' });
    $('#lm').innerHTML = error ? `<span class="err">${esc(error.message)}</span>` : 'If that email has a login, a link to set a new password is on its way. It works for an hour.';
  };
}
function setPasswordView() {
  $('#hdr').hidden = true;
  app.innerHTML = `<div class="card login"><h2>Set your password</h2><p class="note">For ${esc(S.user.email)}. At least 10 characters; a short sentence works well.</p>
    <form id="spf"><label>New password</label><input id="np1" type="password" autocomplete="new-password" required minlength="10">
    <label>Same again</label><input id="np2" type="password" autocomplete="new-password" required minlength="10">
    <div class="row" style="margin-top:14px"><button class="btn">Save password</button></div><p class="note" id="spm"></p></form></div>`;
  $('#spf').onsubmit = async e => {
    e.preventDefault();
    if ($('#np1').value !== $('#np2').value) return $('#spm').innerHTML = '<span class="err">The two passwords don\'t match.</span>';
    const { error } = await sb.auth.updateUser({ password: $('#np1').value });
    if (error) return $('#spm').innerHTML = `<span class="err">${esc(error.message)}</span>`;
    history.replaceState(null, '', location.pathname); boot();
  };
}
async function mfaEnrolView() {
  $('#hdr').hidden = true;
  app.innerHTML = '<div class="card login"><p>Setting up two-factor…</p></div>';
  const { data: f } = await sb.auth.mfa.listFactors();
  for (const x of (f?.all || []).filter(x => x.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: x.id });
  const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Hangr ' + new Date().toISOString().slice(0, 16) });
  if (error) return app.innerHTML = `<div class="card login"><p class="err">${esc(error.message)}</p><button class="btn ghost" onclick="signOut()">Sign out</button></div>`;
  app.innerHTML = `<div class="card login" style="max-width:460px"><h2>Turn on two-factor</h2>
    <p>Every sign-in needs a 6-digit code from your phone as well as your password. One-time setup:</p>
    <ol style="padding-left:18px;line-height:1.6"><li>Install <b>Microsoft Authenticator</b> or <b>Google Authenticator</b> on your phone (free).</li><li>In the app, add an account and scan this code:</li></ol>
    <div style="text-align:center"><img src="${data.totp.qr_code}" alt="QR code" style="width:200px;height:200px"></div>
    <p class="note">Can't scan? Choose "enter a setup key" and type: <b style="word-break:break-all">${esc(data.totp.secret)}</b></p>
    <form id="mf"><input id="mc" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required style="font-size:20px;letter-spacing:4px;width:140px">
    <button class="btn" style="margin-left:8px">Turn on</button></form><p class="note" id="mm"></p>
    <p class="note">Signed in as ${esc(S.user.email)} · <a href="#" onclick="signOut();return false">sign out</a></p></div>`;
  $('#mc').focus();
  $('#mf').onsubmit = async e => {
    e.preventDefault();
    const { error: ve } = await sb.auth.mfa.challengeAndVerify({ factorId: data.id, code: $('#mc').value.trim() });
    if (ve) return $('#mm').innerHTML = `<span class="err">${esc(ve.message.includes('Invalid') ? "That code didn't match. Try the current one." : ve.message)}</span>`;
    boot();
  };
}
async function mfaChallengeView(weekly) {
  $('#hdr').hidden = true;
  const { data: f } = await sb.auth.mfa.listFactors();
  const factor = (f?.totp || []).find(x => x.status === 'verified');
  if (!factor) return mfaEnrolView();
  app.innerHTML = `<div class="card login"><h2>Enter your code</h2><p class="note">${weekly ? "It's been a week since this device last asked. " : ''}The 6-digit code from your authenticator app (the same one you use for Hangr Ops).</p>
    <form id="mf"><input id="mc" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required style="font-size:20px;letter-spacing:4px;width:140px">
    <button class="btn" style="margin-left:8px">Continue</button></form><p class="note" id="mm"></p>
    <p class="note">Lost your phone? Ask David to reset your two-factor. · <a href="#" onclick="signOut();return false">Sign out</a></p></div>`;
  $('#mc').focus();
  $('#mf').onsubmit = async e => {
    e.preventDefault();
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code: $('#mc').value.trim() });
    if (error) return $('#mm').innerHTML = `<span class="err">${esc(error.message.includes('Invalid') ? "That code didn't match. Try the current one." : error.message)}</span>`;
    if (weekly) { const { data: fresh } = await sb.rpc('mfa_fresh'); if (fresh === false) { await sb.auth.signOut({ scope: 'local' }); location.reload(); return; } }
    boot();
  };
}

async function signOut() {
  if (S.token) {
    try { await sb.schema('sameday').rpc('crew_logout', { p_token: S.token }); } catch { /* driver tokens just expire */ }
    pinForget(); location.hash = '#/pin'; location.reload(); return;
  }
  await sb.auth.signOut({ scope: 'local' }); location.hash = ''; location.reload();
}
$('#outBtn').onclick = signOut;
$('#burger').onclick = () => document.body.classList.toggle('navopen');
$('#scrim').onclick = () => document.body.classList.remove('navopen');

/* ---------- routing ---------- */
const ICON = {
  book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21V5"/></svg>',
  grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
  cog: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>' };
ICON.shield = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/></svg>';
const canReport = () => S.me && !S.token && (S.me.is_admin || S.me.is_reader);
const canMatrix = () => S.me && (S.me.is_trainer || S.me.is_reader || S.me.is_admin);
function nav(cur) {
  const items = [['#/', 'My training', 'book', ''], ...(canMatrix() ? [['#/matrix', 'Who is trained', 'grid', 'matrix']] : []),
    ...(canReport() ? [['#/report', 'Compliance report', 'shield', 'report']] : []),
    ...(S.me?.is_admin ? [['#/setup', 'Setup', 'cog', 'setup']] : [])];
  $('#nav').innerHTML = items.map(([h, t, i, k]) => `<div class="sec ${cur === k ? 'on' : ''}"><a href="${h}">${ICON[i]}${t}</a></div>`).join('');
  $('#mcur').textContent = (items.find(x => x[3] === cur) || items[0])[1];
  document.body.classList.remove('navopen');
}
async function route() {
  const [a, b] = location.hash.replace(/^#\/?/, '').split('/');
  try {
    if (a === 'c' && b) { nav(''); return await courseView(decodeURIComponent(b)); }
    if (a === 'matrix' && canMatrix()) { nav('matrix'); return await matrixView(); }
    if (a === 'p' && b && canMatrix()) { nav('matrix'); return await personView(b); }
    if (a === 'report' && canReport()) { nav('report'); return await reportView(); }
    if (a === 'setup' && S.me.is_admin) { nav('setup'); return await setupView(); }
    nav(''); return await homeView();
  } catch (e) { app.innerHTML = `<div class="card"><p class="err">${esc(e.message)}</p><a href="#/">Back to My training</a></div>`; }
}

/* ---------- My training ---------- */
async function homeView() {
  const h = await rpc('tr_home'); S.me = h.me; S.courses = h.courses || [];
  const req = S.courses.filter(c => c.required), opt = S.courses.filter(c => !c.required);
  const n = s => req.filter(c => s.includes(c.status)).length;
  const card = c => `<a class="td-card" href="#/c/${encodeURIComponent(c.slug)}">
    <div class="tr-meta">${statChip(c.status)}${chip(KIND[c.kind] || c.kind)}${c.practical && c.kind === 'course' ? chip('+ hands-on') : ''}</div>
    <h3>${esc(c.title)}</h3>
    <div class="tr-meta">${c.minutes ? `<span>${c.minutes} min</span>` : ''}
      ${c.status === 'done' && c.expires_at ? `<span>· refresher by ${fmtD(c.expires_at)}</span>` : ''}
      ${['due', 'overdue'].includes(c.status) && c.due_at ? `<span>· by ${fmtD(c.due_at)}</span>` : ''}
      ${c.done_at ? `<span>· done ${fmtD(c.done_at)}</span>` : ''}
      ${c.required && c.why && c.why !== 'Everyone' ? `<span>· for ${esc(c.why)}</span>` : ''}</div></a>`;
  app.innerHTML = `<div class="ph"><h1 class="pt"><small>${esc(S.me.org || '')}</small>My training</h1></div>
    <div class="tiles" style="margin-bottom:18px">
      <div class="tile"><div class="l">To do</div><div class="v">${n(['due', 'awaiting_signoff'])}</div></div>
      <div class="tile"><div class="l">Overdue</div><div class="v ${n(['overdue', 'expired']) ? 'dn' : ''}">${n(['overdue', 'expired'])}</div></div>
      <div class="tile"><div class="l">Done</div><div class="v">${n(['done', 'expiring'])}</div></div></div>
    ${req.length ? `<div class="td-h">You need to do these</div><div class="td-list">${req.map(card).join('')}</div>` : '<div class="card">Nothing required of you yet.</div>'}
    ${opt.length ? `<div class="td-h">Other courses you can take</div><div class="td-list">${opt.map(card).join('')}</div>` : ''}`;
}

/* ---------- One course ---------- */
async function courseView(slug) {
  app.innerHTML = '<p class="note">Loading…</p>';
  const c = await rpc('tr_course', { p_slug: slug });
  if (c.kind === 'guide') return guideView(c);
  const b = c.body || {}, lessons = b.lessons || [], qs = b.questions || [], st = c.standing || {};
  const steps = [...lessons.map((l, i) => ({ k: 'l', i, t: l.title })), ...(qs.length ? [{ k: 'q', t: 'Quiz' }] : []),
    ...(b.practical || c.kind === 'checklist' ? [{ k: 's', t: 'Hands-on sign-off' }] : [])];
  let cur = 0; const seen = new Set([0]);
  const head = `<div class="row noprint" style="margin-bottom:10px"><a href="#/" class="note">← My training</a></div>
    <div class="tr-hero"><div class="eye">${esc(KIND[c.kind] || '')}${c.status !== 'live' ? ' · Draft' : ''}${c.area ? ' · ' + esc(c.area) : ''}</div>
    <h1>${esc(c.title)}</h1><p>${esc(c.blurb || '')}</p>
    <div class="tr-meta">${st.status ? statChip(st.status) : ''}${c.minutes ? `<span>${c.minutes} min</span>` : ''}${c.reviewed ? `<span>· reviewed ${esc(c.reviewed)}</span>` : ''}${c.source ? `<span>· from ${esc(c.source)}</span>` : ''}</div></div>
    <div class="td-steps" id="stp"></div><div id="stage"></div>`;
  app.innerHTML = head;
  const drawSteps = () => $('#stp').innerHTML = steps.map((s, i) => `<button class="${i === cur ? 'on' : ''} ${seen.has(i) ? 'seen' : ''}" data-i="${i}">${i + 1}. ${esc(s.t)}</button>`).join('');
  const go = i => { cur = i; seen.add(i); drawSteps(); draw(); window.scrollTo({ top: $('#stp').offsetTop - 12, behavior: 'smooth' }); };
  $('#stp').onclick = e => { const x = e.target.closest('button'); if (x) go(+x.dataset.i); };
  const nextBtn = () => cur < steps.length - 1 ? `<button class="btn" id="nx">Next: ${esc(steps[cur + 1].t)}</button>` : '';
  function draw() {
    const s = steps[cur], el = $('#stage');
    if (s.k === 'l') {
      const l = lessons[s.i];
      el.innerHTML = `<div class="td-lesson"><h2>${esc(l.title)}</h2>${md(l.md)}</div><div class="row">${nextBtn()}</div>`;
    } else if (s.k === 'q') {
      el.innerHTML = `<p class="note" style="max-width:820px">${qs.length} questions. You need ${c.pass_mark}% to pass, and you can retake it as often as you like.${st.best_score != null ? ` Your best so far: ${st.best_score} of ${qs.length}.` : ''}</p>
        <form id="qf">${qs.map((q, i) => `<div class="td-q" id="q${i}"><h3>${i + 1}. ${esc(q.q)}</h3>${q.a.map((a, j) => `<label><input type="radio" name="q${i}" value="${j}">${esc(a)}</label>`).join('')}<div class="why" hidden></div></div>`).join('')}
        <div class="row"><button class="btn">Mark my answers</button><span class="note" id="qm"></span></div></form>`;
      $('#qf').onsubmit = async e => {
        e.preventDefault();
        const ans = qs.map((q, i) => { const r = $(`input[name=q${i}]:checked`); return r ? +r.value : null; });
        const miss = ans.findIndex(x => x === null);
        if (miss >= 0) { $('#qm').innerHTML = `<span class="err">Question ${miss + 1} has no answer yet.</span>`; $(`#q${miss}`).scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
        try {
          const r = await rpc('tr_submit_quiz', { p_course: c.id, p_answers: ans });
          r.feedback.forEach((f, i) => { const d = $(`#q${i}`); d.classList.add(f.right ? 'right' : 'wrong'); const w = d.querySelector('.why'); w.hidden = false; w.innerHTML = `<b>${f.right ? 'Right.' : 'Not quite.'}</b> ${esc(f.why || '')}`; });
          $$('#qf input').forEach(x => x.disabled = true);
          const next = (b.practical || c.kind === 'checklist') ? ' Next, a trainer watches you do it for real and signs you off.' : '';
          $('#qf .row').innerHTML = `<div class="card" style="margin:0;max-width:820px;border-color:${r.passed ? 'var(--good)' : 'var(--bad)'}">
            <h2 style="margin:0 0 6px">${r.passed ? 'Passed' : 'Not passed yet'}: ${r.score} of ${r.out_of} (${r.percent}%)</h2>
            <p style="margin:0">${r.passed ? 'Well done.' + next : `You need ${r.pass_mark}%. Read the explanations above, then try again.`}</p>
            <div class="row" style="margin-top:10px">${r.passed ? (steps[cur + 1] ? `<button class="btn" id="nx2">Next: ${esc(steps[cur + 1].t)}</button>` : '<a class="btn" href="#/">Back to My training</a>') : '<button class="btn" id="again">Try again</button>'}</div></div>`;
          $('#again')?.addEventListener('click', () => draw());
          $('#nx2')?.addEventListener('click', () => go(cur + 1));
          window.scrollTo({ top: $('#qf .row').offsetTop - 80, behavior: 'smooth' });
        } catch (er) { fail(er); }
      };
    } else {
      const checks = b.checks || [];
      el.innerHTML = `<div class="td-lesson"><h2>Hands-on sign-off</h2>
        <p>${esc(b.practical_blurb || 'A trainer watches you do this on a normal shift and signs you off.')}</p>
        ${checks.length ? `<h3>What the trainer looks for</h3><ul>${checks.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        <p>${st.signed_at ? `Signed off ${fmtD(st.signed_at)}.` : 'When you are ready, ask your trainer. They sign you off in TrainingDay on their own login.'}</p></div>
        <div class="row"><a class="btn ghost" href="#/">Back to My training</a></div>`;
    }
    $('#nx')?.addEventListener('click', () => go(cur + 1));
  }
  drawSteps(); draw();
}

/* Guides (from Hangr Ops), with screenshots from the private bucket via the trainingday-files function. */
async function guideView(c) {
  const body = c.body || {}, secs = body.sections || [], st = c.standing || {};
  const fig = (im, cls = '') => im ? `<figure class="tr-fig ${im.size || cls}"><img data-src="${esc(im.src)}" alt="${esc(im.cap || '')}" loading="lazy">${im.cap ? `<figcaption>${esc(im.cap)}</figcaption>` : ''}</figure>` : '';
  const gmd = x => esc(x).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[(.+?)\]\(#([a-z0-9-]+)\)/g, (m, t, id) => `<a href="#trs-${id}" data-sec="${id}">${t}</a>`);
  const block = b => {
    switch (b.t) {
      case 'p': return `<p>${gmd(b.x)}</p>`;
      case 'h': return `<h3>${gmd(b.x)}</h3>`;
      case 'steps': return `<ol class="tr-steps">${b.items.map(i => `<li>${gmd(i)}</li>`).join('')}</ol>`;
      case 'list': return `<ul class="tr-list">${b.items.map(i => `<li>${gmd(i)}</li>`).join('')}</ul>`;
      case 'note': return `<div class="tr-note ${b.kind || 'tip'}"><b class="k">${{ tip: 'Tip', warn: 'Watch out', stop: 'Important' }[b.kind || 'tip']}</b><div>${gmd(b.x)}</div></div>`;
      case 'terms': return `<dl class="tr-terms">${b.items.map(([k, v]) => `<dt>${gmd(k)}</dt><dd>${gmd(v)}</dd>`).join('')}</dl>`;
      case 'table': return `<div class="tw"><table><thead><tr>${b.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${b.rows.map(r => `<tr>${r.map(x => `<td>${gmd(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      case 'img': return fig(b);
      case 'imgs': return `<div class="tr-imgs">${b.items.map(i => fig(i)).join('')}</div>`;
      case 'split': return `<div class="tr-split"><div>${fig(b.img)}</div><div>${b.blocks.map(block).join('')}</div></div>`;
      case 'stepcards': return `<div class="tr-cards">${b.items.map(x => `<div class="tr-sc"><div class="h"><i>${esc(x.n)}</i><b>${esc(x.title)}</b></div><p>${gmd(x.x)}</p>${fig({ src: x.src })}</div>`).join('')}</div>`;
      default: return '';
    }
  };
  app.innerHTML = `<div class="row noprint" style="margin-bottom:10px"><a href="#/" class="note">← My training</a></div>
    <div class="tr-hero"><div class="eye">Guide${c.area ? ' · ' + esc(c.area) : ''}</div><h1>${esc(c.title)}</h1><p>${esc(body.intro || c.blurb || '')}</p>
      <div class="row" style="gap:8px;margin-bottom:12px">${body.app_url ? `<a class="btn" href="${esc(body.app_url)}" target="_blank" rel="noopener">Open the web app</a>` : ''}</div>
      <div class="tr-meta">${st.status ? statChip(st.status) : ''}${c.minutes ? `<span>${c.minutes} min read</span>` : ''}</div></div>
    <div class="tr-wrap"><nav class="tr-toc"><div class="links">${secs.map((s, i) => `<a href="#trs-${s.id}" data-sec="${s.id}"><i>${i + 1}</i>${esc(s.title)}</a>`).join('')}</div></nav>
    <div>${secs.map((s, i) => `<section class="tr-sec" id="trs-${s.id}"><header><span class="n">${i + 1}</span><h2>${esc(s.title)}</h2>${s.who ? chip(s.who) : ''}</header>${(s.blocks || []).map(block).join('')}</section>`).join('')}
      <div class="card tr-done">${st.done_at && !['expiring', 'expired'].includes(st.status) ? `<span>You ticked this off on ${fmtD(st.done_at)}.</span>`
        : st.done_at ? `<span>You last read this on ${fmtD(st.done_at)}. Your refresher is ${st.status === 'expired' ? 'due' : 'due soon'}: read it through again, then tick it.</span><button class="btn" id="rd">I've read this again</button>`
        : '<span>Read it all the way through?</span><button class="btn" id="rd">I\'ve read this</button>'}</div></div></div>`;
  app.querySelector('.tr-wrap').addEventListener('click', e => {
    const a = e.target.closest('a[data-sec]');
    if (a) { e.preventDefault(); $(`#trs-${a.dataset.sec}`)?.scrollIntoView({ behavior: 'smooth' }); return; }
    const im = e.target.closest('.tr-fig img');
    if (im) { const lb = document.createElement('div'); lb.className = 'tr-lb'; lb.innerHTML = `<div><img src="${im.src}" alt=""><div>${esc(im.alt)}</div></div>`; lb.onclick = () => lb.remove(); document.body.appendChild(lb); }
  });
  $('#rd')?.addEventListener('click', async () => { try { await rpc('tr_mark_read', { p_course: c.id }); toast('Ticked off. Thanks.'); courseView(c.slug); } catch (e) { fail(e); } });
  const imgs = $$('img[data-src]', app), names = [...new Set(imgs.map(i => i.dataset.src))];
  if (names.length) {
    try {
      const headers = {};
      if (!S.token) { const { data } = await sb.auth.getSession(); if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`; }
      const { data, error } = await sb.functions.invoke('trainingday-files', { body: { slug: c.slug, files: names, token: S.token }, headers });
      if (error) throw error;
      imgs.forEach(i => { if (data?.urls?.[i.dataset.src]) i.src = data.urls[i.dataset.src]; });
    } catch { /* pictures are a nice-to-have; the words still read */ }
  }
}

/* ---------- Who is trained (matrix) ---------- */
let mxFilter = 'all';
async function matrixView() {
  app.innerHTML = '<p class="note">Loading…</p>';
  S.mx = await rpc('tr_matrix');
  const { courses, people } = S.mx;
  const draw = () => {
    const ps = people.filter(p => mxFilter === 'all' || p.kind === mxFilter || (mxFilter === 'gaps' && Object.values(p.cells || {}).some(c => ['overdue', 'expired'].includes(c.status))));
    const count = (cid, sts) => people.filter(p => sts.includes(p.cells?.[cid]?.status)).length;
    $('#mx').innerHTML = `<table><thead><tr><th>${ps.length} people</th>${courses.map(c => `<th title="${esc(c.title)}">${esc(c.title)}<div class="note">${count(c.id, ['done', 'expiring'])} done${count(c.id, ['overdue', 'expired']) ? `, <span class="err">${count(c.id, ['overdue', 'expired'])} overdue</span>` : ''}</div></th>`).join('')}</tr></thead>
      <tbody>${ps.map(p => `<tr><th><a href="#/p/${p.id}">${esc(p.name)}</a>${p.trainer ? ' ' + chip('Trainer', 'brass') : ''}<div class="note">${esc((p.positions || []).join(', '))}</div></th>
        ${courses.map(c => { const x = p.cells?.[c.id] || {}; const t = `${STATUS[x.status]?.[0] || ''}${x.done_at ? ', done ' + fmtD(x.done_at) : ''}${x.due_at && !x.done_at ? ', due ' + fmtD(x.due_at) : ''}${x.expires_at ? ', refresher ' + fmtD(x.expires_at) : ''}`;
          return `<td class="click" data-p="${p.id}" title="${esc(t)}"><span class="dot ${x.status || ''}"></span></td>`; }).join('')}</tr>`).join('')}</tbody></table>`;
  };
  app.innerHTML = `<div class="ph"><h1 class="pt"><small>${esc(S.me.org || '')}</small>Who is trained</h1></div>
    <div class="row ch"><div class="seg" id="mf">${[['all', 'Everyone'], ['office', 'Office'], ['floor', 'Plant, stores and drivers'], ['gaps', 'Overdue only']].map(([k, t]) => `<button data-k="${k}" class="${mxFilter === k ? 'on' : ''}">${t}</button>`).join('')}</div></div>
    <div class="legend">${['done', 'expiring', 'awaiting_signoff', 'due', 'overdue', 'optional'].map(s => `<span><i class="dot ${s}"></i>${STATUS[s][0]}</span>`).join('')}</div>
    <div class="td-mx" id="mx"></div><p class="note">Click a name or a dot to see that person's training and sign off hands-on skills.</p>
    ${S.me.is_admin ? `<div class="card" style="margin-top:16px"><h2>Mark several people as done <small>For long-serving staff who don't need to sit a course. Pick the course, tick the people, then press the button.</small></h2>
      <div class="row" style="margin-bottom:8px"><select id="bC" style="min-width:300px">${courses.map(c => `<option value="${c.id}">${esc(c.title)}</option>`).join('')}</select>
      <input id="bN" placeholder="Reason (optional)" style="min-width:220px"><input id="bQ" placeholder="Search names"></div>
      <div class="pos-pick" id="bP" style="max-height:320px;columns:2"></div>
      <div class="row" style="margin-top:10px"><button class="btn" id="bGo">Mark ticked people as done</button><span class="note" id="bM"></span></div></div>` : ''}`;
  $('#mf').onclick = e => { const x = e.target.closest('button'); if (!x) return; mxFilter = x.dataset.k; $$('#mf button').forEach(b => b.classList.toggle('on', b === x)); draw(); };
  $('#mx').onclick = e => { const td = e.target.closest('td[data-p]'); if (td) location.hash = `#/p/${td.dataset.p}`; };
  draw();
  if (!S.me.is_admin) return;
  // Admins can mark people done on draft courses too (e.g. long-serving staff before the induction goes live).
  try {
    const st = await rpc('tr_setup', {}, false);
    const live = new Set(courses.map(c => c.id));
    $('#bC').innerHTML = st.courses.filter(c => c.status !== 'retired').map(c => `<option value="${c.id}">${esc(c.title)}${live.has(c.id) ? '' : ' (draft)'}</option>`).join('');
  } catch { /* keep the live list */ }
  const drawBulk = () => {
    const cid = $('#bC').value, q = $('#bQ').value.trim().toLowerCase();
    const todo = people.filter(p => !['done', 'expiring'].includes(p.cells?.[cid]?.status));
    $('#bP').innerHTML = todo.filter(p => !q || p.name.toLowerCase().includes(q)).map(p => `<label><input type="checkbox" value="${p.id}">${esc(p.name)}</label>`).join('') || '<p class="note">Everyone is done on this one.</p>';
    $('#bM').textContent = `${todo.length} not done yet`;
  };
  $('#bC').onchange = drawBulk; $('#bQ').oninput = drawBulk; drawBulk();
  $('#bGo').onclick = async () => {
    const ids = $$('#bP input:checked').map(x => x.value); if (!ids.length) return toast('Tick at least one person.', true);
    const t = $('#bC').selectedOptions[0].textContent;
    if (!confirm(`Mark ${ids.length} ${ids.length === 1 ? 'person' : 'people'} as done on "${t}"?`)) return;
    try { const n = await rpc('tr_mark_done', { p_people: ids, p_course: $('#bC').value, p_note: $('#bN').value }, false); toast(`${n} marked as done.`); matrixView(); } catch (e) { fail(e); }
  };
}

/* ---------- One person: their standing, and sign-off for hands-on skills ---------- */
async function personView(id) {
  if (!S.mx) S.mx = await rpc('tr_matrix');
  const p = S.mx.people.find(x => x.id === id);
  if (!p) throw new Error('Person not found.');
  // Nobody signs off their own training except the owner (platform admin); the database refuses it, so don't offer it
  const self = id === S.me.id;
  const owner = self && !S.token ? await sb.rpc('is_platform_admin').then(r => r.data === true, () => false) : false;
  const canSign = (S.me.is_trainer || S.me.is_admin) && (!self || owner);
  const rows = S.mx.courses.map(c => ({ c, x: p.cells?.[c.id] || {} }));
  // Mark as done lists the same courses as the several-people card: live ones plus drafts (admins only)
  let mdCourses = rows.map(({ c }) => ({ id: c.id, title: c.title, draft: false }));
  if (S.me.is_admin) try {
    const st = await rpc('tr_setup', {}, false), live = new Set(mdCourses.map(c => c.id));
    mdCourses = st.courses.filter(c => c.status !== 'retired').map(c => ({ id: c.id, title: c.title, draft: !live.has(c.id) }));
  } catch { /* keep the live list */ }
  app.innerHTML = `<div class="row noprint" style="margin-bottom:10px"><a href="#/matrix" class="note">← Who is trained</a></div>
    <div class="ph"><h1 class="pt"><small>${esc((p.positions || []).join(', ') || (p.kind === 'office' ? 'Office' : 'Floor'))}</small>${esc(p.name)}</h1></div>
    <div class="card"><div class="tw"><table><thead><tr><th>Course</th><th>Status</th><th>Done</th><th>Due / refresher</th><th>Best quiz</th></tr></thead><tbody>
      ${rows.map(({ c, x }) => `<tr><td>${esc(c.title)}</td><td>${statChip(x.status || 'optional')}${x.required ? '' : ''}</td><td>${fmtD(x.done_at)}</td><td>${fmtD(x.expires_at || x.due_at)}</td><td>${x.score ?? ''}</td></tr>`).join('')}</tbody></table></div></div>
    ${canSign ? `<div class="card"><h2>Sign off a hands-on skill <small>${self ? 'This is you, and as the owner you can sign off your own.' : 'Watch them do it on a normal shift first.'}</small></h2>
      <label>Skill</label><select id="sc" style="min-width:320px">${rows.filter(({ c }) => c.practical || c.kind === 'checklist').map(({ c, x }) => `<option value="${c.id}">${esc(c.title)}${x.status === 'awaiting_signoff' ? ' (quiz passed, waiting)' : ''}</option>`).join('')}</select>
      <div id="sChecks" style="margin:10px 0"></div>
      <label>Note (optional)</label><textarea id="sn" rows="2" style="width:100%;max-width:620px"></textarea>
      <div class="row" style="margin-top:10px"><button class="btn" id="sOk">Signed off</button><button class="btn ghost" id="sNo">Not yet</button><span class="note" id="sm"></span></div></div>` : ''}
    ${self && !canSign && (S.me.is_trainer || S.me.is_admin) ? `<p class="note">This is you. Another trainer signs off your hands-on skills; only the owner can sign off their own.</p>` : ''}
    ${S.me.is_admin ? `<div class="card"><h2>Mark as done <small>For someone who already knows this, e.g. long-serving staff. It counts as done without the quiz or sign-off.</small></h2>
      <div class="row"><select id="mdC" style="min-width:320px">${mdCourses.filter(c => !['done', 'expiring'].includes(p.cells?.[c.id]?.status)).map(c => `<option value="${c.id}">${esc(c.title)}${c.draft ? ' (draft)' : ''}</option>`).join('')}</select>
      <input id="mdN" placeholder="Reason (optional)" style="min-width:240px"><button class="btn ghost" id="mdB">Mark as done</button></div></div>` : ''}`;
  $('#mdB')?.addEventListener('click', async () => {
    const cid = $('#mdC').value; if (!cid) return;
    try { await rpc('tr_mark_done', { p_people: [id], p_course: cid, p_note: $('#mdN').value }, false); toast('Marked as done.'); S.mx = null; personView(id); } catch (e) { fail(e); }
  });
  if (!canSign) return;
  const drawChecks = () => {
    const c = S.mx.courses.find(x => x.id === $('#sc').value);
    $('#sChecks').innerHTML = (c?.checks || []).map((t, i) => `<label class="chk"><input type="checkbox" data-i="${i}">${esc(t)}</label>`).join('') || '<p class="note">No checklist for this one; use the note.</p>';
  };
  $('#sc').onchange = drawChecks; drawChecks();
  const save = async passed => {
    const c = S.mx.courses.find(x => x.id === $('#sc').value);
    const boxes = $$('#sChecks input');
    if (passed && boxes.some(b => !b.checked)) return $('#sm').innerHTML = '<span class="err">Tick every item to sign off, or press Not yet.</span>';
    try {
      await rpc('tr_signoff', { p_person: id, p_course: c.id, p_checks: (c.checks || []).map((t, i) => ({ check: t, ok: !!boxes[i]?.checked })), p_passed: passed, p_note: $('#sn').value });
      toast(passed ? `${p.name} signed off on ${c.title}.` : 'Saved as not yet.');
      S.mx = null; personView(id);
    } catch (e) { fail(e); }
  };
  $('#sOk').onclick = () => save(true); $('#sNo').onclick = () => save(false);
}

/* ---------- Compliance report (admins and managers): for a WorkSafe or Fair Work audit ---------- */
const rp = { from: null, to: null, area: '' };
const isoD = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
function evidence(r) {
  if (r.kind === 'quiz') return `Passed quiz ${r.score ?? ''}${r.out_of ? '/' + r.out_of : ''}${r.note ? ` (${r.note})` : ''}`;
  if (r.kind === 'read') return 'Read and ticked off';
  if (r.kind === 'signoff') {
    const ck = Array.isArray(r.checks) ? r.checks : [], ok = ck.filter(c => c && (c.ok === true || c === true)).length;
    return `Signed off by ${r.by || 'trainer'}${ck.length ? ` (${ok} of ${ck.length} checks)` : ''}${r.note ? ': ' + r.note : ''}`;
  }
  if (r.kind === 'imported') return `Marked done by ${r.by || 'admin'}${r.note ? ': ' + r.note : ''}`;
  return r.kind;
}
function csv(name, head, rows) {
  const q = v => { const t = String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const blob = new Blob(['\ufeff' + [head, ...rows].map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function reportView() {
  if (!rp.to) { const t = new Date(); rp.to = isoD(t); t.setFullYear(t.getFullYear() - 1); rp.from = isoD(t); }
  app.innerHTML = '<p class="note">Loading…</p>';
  const [d, sds] = await Promise.all([rpc('tr_compliance', { p_from: rp.from, p_to: rp.to }, false), rpc('tr_sds', {}, false).catch(() => [])]);
  const sdsDue = sds.filter(x => x.review_due);
  const areas = [...new Set(d.courses.map(c => c.area || 'Other'))].sort();
  const inArea = c => !rp.area || (c.area || 'Other') === rp.area;
  const cs = d.courses.filter(inArea), titles = new Set(cs.map(c => c.title));
  const gaps = d.gaps.filter(g => titles.has(g.course)), reg = d.register.filter(r => !rp.area || (r.area || 'Other') === rp.area);
  const req = cs.reduce((a, c) => a + c.req, 0), done = cs.reduce((a, c) => a + c.done, 0);
  const pct = req ? Math.round(done * 100 / req) : 100;
  const reqFor = c => c.everyone ? 'Everyone' : (c.positions || []).join(', ') || 'Optional';
  const rule = c => [c.due_days ? `within ${c.due_days} days` : '', c.refresh_months ? `refresher every ${c.refresh_months} months` : 'once', c.award_linked ? 'again after award changes' : ''].filter(Boolean).join(', ');
  const asAt = new Date(d.generated_at).toLocaleString('en-AU', { timeZone: 'Australia/Melbourne', dateStyle: 'medium', timeStyle: 'short' });
  app.innerHTML = `<div class="ph"><h1 class="pt"><small>${esc(d.org || '')}</small>Compliance report</h1></div>
    <div class="printonly"><h1 style="margin:0">${esc(d.org || '')}: training and policy compliance</h1>
      <p class="note">As at ${esc(asAt)}. Training record ${fmtD(d.from)} to ${fmtD(d.to)}${rp.area ? `, ${esc(rp.area)} only` : ''}. Produced from Hangr TrainingDay by ${esc(d.generated_by || '')}.</p></div>
    <div class="card noprint"><div class="row" style="gap:10px;flex-wrap:wrap;align-items:end">
      <label>From<br><input type="date" id="rF" value="${rp.from}"></label><label>To<br><input type="date" id="rT" value="${rp.to}"></label>
      <label>Area<br><select id="rA"><option value="">Everything</option>${areas.map(a => `<option ${a === rp.area ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></label>
      <button class="btn ghost" id="rGo">Update</button><button class="btn" id="rPr">Print or save as PDF</button>
      <button class="btn ghost" id="rC1">Download training record (CSV)</button><button class="btn ghost" id="rC2">Download who's done what (CSV)</button></div>
      <p class="note" style="margin-top:8px">For an audit: print this page (or save it as a PDF) and download the training record. Each person's own page under Who is trained prints too.</p></div>
    <div class="tiles" style="margin:14px 0">
      <div class="tile"><div class="l">Staff covered</div><div class="v">${d.staff}</div></div>
      <div class="tile"><div class="l">Required training done</div><div class="v ${pct < 90 ? 'dn' : ''}">${pct}%</div><div class="note">${done} of ${req}</div></div>
      <div class="tile"><div class="l">Overdue</div><div class="v ${gaps.filter(g => g.status === 'overdue').length ? 'dn' : ''}">${gaps.filter(g => g.status === 'overdue').length}</div></div>
      <div class="tile"><div class="l">Refresher overdue</div><div class="v ${gaps.filter(g => g.status === 'expired').length ? 'dn' : ''}">${gaps.filter(g => g.status === 'expired').length}</div></div></div>
    <div class="card"><h2>Policies and training in force <small>What staff must do, who it applies to, and where everyone is up to today.</small></h2>
      <div class="tw rep"><table><thead><tr><th>Course or policy</th><th>Area</th><th>Applies to</th><th>Rule</th><th>Version</th><th>Required</th><th>Done</th><th>To do</th><th>Overdue</th><th>Done %</th></tr></thead><tbody>
      ${cs.map(c => `<tr><td>${esc(c.title)}</td><td>${esc(c.area || '')}</td><td>${esc(reqFor(c))}</td><td>${esc(rule(c))}</td><td>v${c.version} · ${fmtD(c.updated_at)}</td>
        <td>${c.req}</td><td>${c.done}${c.done_optional ? ` <span class="note">+${c.done_optional} optional</span>` : ''}</td><td>${c.open}</td><td>${c.overdue + c.expired ? `<span class="err">${c.overdue + c.expired}</span>` : 0}</td><td>${c.req ? Math.round(c.done * 100 / c.req) + '%' : ''}</td></tr>`).join('') || '<tr><td colspan="10" class="note">Nothing in this area.</td></tr>'}</tbody></table></div></div>
    ${sdsDue.length ? `<div class="card alert"><b>Safety data sheet changes to review.</b> <span class="note">A supplier's sheet changed for a chemical these courses cover.${S.me?.is_admin ? ' Review each one under Setup.' : ''}</span>
      <div class="tw rep"><table><thead><tr><th>Course</th><th>What changed</th></tr></thead><tbody>${sdsDue.map(x => `<tr><td>${esc(x.title)}</td><td style="white-space:pre-line">${esc(x.note || '')}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
    <div class="card"><h2>Overdue <small>Required training not done by its due date, or a refresher that has lapsed.</small></h2>
      ${gaps.length ? `<div class="tw rep"><table><thead><tr><th>Person</th><th>Course or policy</th><th>Status</th><th>Was due</th><th>Last done</th></tr></thead><tbody>
        ${gaps.map(g => `<tr><td>${esc(g.person)}</td><td>${esc(g.course)}</td><td>${statChip(g.status)}</td><td>${fmtD(g.status === 'expired' ? g.expires_at : g.due_at)}</td><td>${fmtD(g.done_at)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="note">Nothing overdue.</p>'}</div>
    <div class="card"><h2>Training record <small>Every completion from ${fmtD(d.from)} to ${fmtD(d.to)}, with the evidence and the version of the course they did. Records are added as people finish; they are never changed afterwards.</small></h2>
      ${reg.length ? `<div class="tw rep"><table><thead><tr><th>Date</th><th>Person</th><th>Course or policy</th><th>Evidence</th><th>Version</th></tr></thead><tbody>
        ${reg.map(r => `<tr><td>${fmtD(r.at)}</td><td>${esc(r.person)}</td><td>${esc(r.course)}</td><td>${esc(evidence(r))}</td><td>${r.version ? 'v' + r.version : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="note">No completions in this period.</p>'}</div>
    ${d.award_changes.length ? `<div class="card"><h2>Award changes <small>Changes to the Dry Cleaning and Laundry Industry Award checked against our policies. When one is applied, staff redo the award-linked policies.</small></h2>
      <div class="tw rep"><table><thead><tr><th>Reference</th><th>Effective</th><th>What changed</th><th>Policies updated</th></tr></thead><tbody>
      ${d.award_changes.map(a => `<tr><td>${esc(a.ref)}</td><td>${fmtD(a.effective)}</td><td>${esc(a.summary || '')}</td><td>${a.applied_at ? fmtD(a.applied_at) : '<span class="err">Not yet</span>'}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
    <p class="note">As at ${esc(asAt)}. Produced from Hangr TrainingDay.</p>`;
  $('#rGo').onclick = () => { rp.from = $('#rF').value || null; rp.to = $('#rT').value || null; rp.area = $('#rA').value; reportView().catch(fail); };
  $('#rA').onchange = () => { rp.area = $('#rA').value; reportView().catch(fail); };
  $('#rPr').onclick = () => window.print();
  $('#rC1').onclick = () => csv(`training-record-${rp.from}-to-${rp.to}.csv`, ['Date', 'Time', 'Person', 'Course or policy', 'Area', 'Evidence', 'Score', 'Out of', 'Signed off or marked by', 'Note', 'Course version'],
    reg.map(r => { const t = new Date(r.at); return [fmtD(r.at), t.toLocaleTimeString('en-AU', { timeZone: 'Australia/Melbourne', hour: '2-digit', minute: '2-digit' }), r.person, r.course, r.area, evidence(r), r.score, r.out_of, r.by, r.note, r.version]; }));
  $('#rC2').onclick = async () => {
    try {
      const m = S.mx || (S.mx = await rpc('tr_matrix'));
      const mc = m.courses.filter(c => titles.has(c.title));
      const rows = [];
      m.people.forEach(p => mc.forEach(c => { const x = p.cells?.[c.id] || {}; if (x.required || x.done_at) rows.push([p.name, (p.positions || []).join('; '), c.title, x.required ? 'Required' : 'Optional', STATUS[x.status]?.[0] || '', fmtD(x.done_at), fmtD(x.due_at), fmtD(x.expires_at), x.score ?? '']); }));
      csv(`who-has-done-what-${rp.to}.csv`, ['Person', 'Position', 'Course or policy', 'Required', 'Status', 'Done', 'Due', 'Refresher due', 'Best quiz score'], rows);
    } catch (e) { fail(e); }
  };
}

/* ---------- Chemicals a course covers (Hangr SDS library). When Hangr approves a new safety data sheet whose
   hazards, PPE, first aid or dangerous goods details changed, a course tied to that product is flagged for review;
   the admin decides whether everyone redoes it (re-train from now) or not. ---------- */
const sdsBadge = x => x.dg ? chip(`DG ${x.dg_class || ''}`.trim(), 'bad') : x.signal_word ? chip(x.signal_word, x.signal_word === 'Danger' ? 'bad' : 'warn') : '';
function sdsReviewBox(c) {
  return `<div class="card alert" style="margin:8px 0"><b>Sheet changed, review this course.</b>
    <div class="note" style="white-space:pre-line;margin:4px 0 8px">${esc(c.note || '')}</div>
    <p class="note">Check the course still matches the new sheet (edit it if not), then choose:</p>
    <div class="row" style="gap:8px;flex-wrap:wrap"><input data-sdsnote="${c.course_id}" placeholder="Note (optional)" style="flex:1;min-width:180px">
      <button class="btn ghost sm" data-sdsrev="${c.course_id}" data-rt="0">Reviewed, no re-training</button>
      <button class="btn sm" data-sdsrev="${c.course_id}" data-rt="1">Everyone redoes it</button></div></div>`;
}
function sdsCard(courses, sds) {
  const by = Object.fromEntries(sds.map(x => [x.course_id, x]));
  const rows = courses.filter(c => c.status !== 'retired').map(c => {
    const x = by[c.id] || { products: [] };
    return `<tr><td>${esc(c.title)}${x.review_due ? ' ' + chip('Sheet changed, review', 'bad') : ''}</td>
      <td>${x.products.length ? x.products.map(p => `${esc(p.name)} <span class="note">${esc(p.supplier)}</span> ${sdsBadge(p)}`).join('<br>') : '<span class="note">None</span>'}</td>
      <td><button class="btn ghost sm" data-sdspick="${c.id}">Change</button></td></tr>
      <tr data-scx="${c.id}" hidden><td colspan="3"></td></tr>
      ${x.review_due ? `<tr><td colspan="3">${sdsReviewBox(x)}</td></tr>` : ''}`;
  }).join('');
  const due = sds.filter(x => x.review_due).length;
  return `<div class="card" id="sdsCard"><h2>Chemicals each course covers <small>Tie a course to the products it teaches from the Hangr SDS library. When Hangr approves a new sheet whose hazards, PPE, first aid or dangerous goods details changed, the course is flagged here and on the Compliance report for you to review.</small></h2>
    ${due ? `<p class="err"><b>${due} course${due > 1 ? 's' : ''} to review</b> because a sheet changed.</p>` : ''}
    <details ${due ? 'open' : ''}><summary>Show courses</summary><div class="tw"><table><thead><tr><th>Course</th><th>Products it covers</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></details></div>`;
}
function sdsWire(courses, sds) {
  const card = $('#sdsCard'); if (!card) return;
  const by = Object.fromEntries(sds.map(x => [x.course_id, x]));
  card.addEventListener('click', async e => {
    const rev = e.target.closest('[data-sdsrev]');
    if (rev) {
      const id = rev.dataset.sdsrev, rt = rev.dataset.rt === '1';
      if (rt && !confirm('Everyone this course applies to will need to do it again, within its days to complete. Go ahead?')) return;
      try {
        await rpc('tr_sds_review', { p_course: id, p_retrain: rt, p_note: $(`[data-sdsnote="${id}"]`)?.value || null }, false);
        toast(rt ? 'Done. Everyone redoes it.' : 'Marked as reviewed.'); setupView().catch(fail);
      } catch (er) { fail(er); }
      return;
    }
    const pk = e.target.closest('[data-sdspick]'); if (!pk) return;
    const id = pk.dataset.sdspick, row = card.querySelector(`[data-scx="${id}"]`), cell = row.firstElementChild;
    if (!row.hidden) { row.hidden = true; return; }
    const picked = new Set((by[id]?.products || []).map(p => p.id));
    cell.innerHTML = `<div class="row" style="gap:8px;margin:6px 0"><input data-q placeholder="Search the library: product or supplier" style="flex:1">
      <button class="btn sm" data-save>Save</button><button class="btn ghost sm" data-x>Cancel</button></div>
      <p class="note">Products on your chemical register come first.</p><div class="pos-pick" data-list style="max-height:320px"><p class="note">Loading…</p></div>`;
    row.hidden = false;
    const list = cell.querySelector('[data-list]');
    const draw = items => {
      list.innerHTML = items.map(p => `<label><input type="checkbox" value="${p.id}" ${picked.has(p.id) ? 'checked' : ''}>${esc(p.name)} <span class="note">${esc(p.supplier)}${p.on_register ? ' · on your register' : ''}</span> ${sdsBadge(p)}</label>`).join('') || '<p class="note">Nothing found.</p>';
      $$('input', list).forEach(b => b.onchange = () => b.checked ? picked.add(b.value) : picked.delete(b.value));
    };
    const search = async q => { try { draw(await rpc('tr_sds_search', { p_q: q || null }, false)); } catch (er) { fail(er); } };
    let t; cell.querySelector('[data-q]').oninput = ev => { clearTimeout(t); t = setTimeout(() => search(ev.target.value.trim()), 250); };
    cell.querySelector('[data-x]').onclick = () => { row.hidden = true; };
    cell.querySelector('[data-save]').onclick = async () => {
      try { await rpc('tr_sds_set', { p_course: id, p_products: [...picked] }, false); toast('Saved.'); setupView().catch(fail); } catch (er) { fail(er); }
    };
    search('');
  });
}

/* ---------- Setup (admins): what's required, for whom, and who trains ---------- */
async function setupView() {
  app.innerHTML = '<p class="note">Loading…</p>';
  const [d, sds] = await Promise.all([rpc('tr_setup'), rpc('tr_sds', {}, false).catch(() => [])]);
  const posName = Object.fromEntries(d.positions.map(p => [p.id, p.title]));
  app.innerHTML = `<div class="ph"><h1 class="pt"><small>${esc(S.me.org || '')}</small>Setup</h1></div>
    <div class="card setup"><h2>Courses <small>Tick Everyone, or pick the positions that need it. Days to complete count from today for current staff and from the start date for new ones.</small></h2>
    <div class="tw"><table><thead><tr><th>Course</th><th>Status</th><th>Everyone</th><th>Positions</th><th>Days to do it</th><th>Refresher (months)</th><th></th></tr></thead><tbody>
    ${d.courses.map(c => `<tr data-id="${c.id}"><td><a href="#/c/${encodeURIComponent(c.slug)}">${esc(c.title)}</a><div class="note">${esc(KIND[c.kind])}${c.library ? ' · Hangr library' : ''}</div></td>
      <td>${c.library ? statChip(c.status === 'live' ? 'done' : c.status).replace('Done', 'Live') : `<select data-st>${['draft', 'live', 'retired'].map(s => `<option ${s === c.status ? 'selected' : ''} value="${s}">${{ draft: 'Draft', live: 'Live', retired: 'Retired' }[s]}</option>`).join('')}</select>`}</td>
      <td><input type="checkbox" data-ev ${c.everyone ? 'checked' : ''}></td>
      <td><details><summary>${c.positions.length ? esc(c.positions.map(x => posName[x]).filter(Boolean).slice(0, 2).join(', ')) + (c.positions.length > 2 ? ` +${c.positions.length - 2}` : '') : '<span class="note">None</span>'}</summary>
        <div class="pos-pick">${d.positions.map(p => `<label><input type="checkbox" data-pos="${p.id}" ${c.positions.includes(p.id) ? 'checked' : ''}>${esc(p.title)}</label>`).join('')}</div></details></td>
      <td><input type="number" min="0" data-due value="${c.due_days ?? ''}"></td><td><input type="number" min="0" data-ref value="${c.refresh_months ?? ''}"></td>
      <td><button class="btn sm" data-save>Save</button></td></tr>`).join('')}</tbody></table></div></div>
    <div class="card"><h2>Trainers <small>Trainers can sign off hands-on skills for anyone except themselves.</small></h2>
      <input id="tq" placeholder="Search" style="margin-bottom:8px"><div class="pos-pick" style="max-height:360px;columns:2">${d.people.map(p => `<label data-n="${esc(p.name.toLowerCase())}"><input type="checkbox" data-tr="${p.id}" ${p.trainer ? 'checked' : ''}>${esc(p.name)}</label>`).join('')}</div></div>
    ${sdsCard(d.courses, sds)}`;
  app.querySelector('.setup').addEventListener('click', async e => {
    const btn = e.target.closest('[data-save]'); if (!btn) return;
    const tr = btn.closest('tr'), id = tr.dataset.id;
    try {
      const st = tr.querySelector('[data-st]');
      if (st) await rpc('tr_set_status', { p_course: id, p_status: st.value }, false);
      await rpc('tr_set_rule', { p_course: id, p_everyone: tr.querySelector('[data-ev]').checked, p_due_days: +tr.querySelector('[data-due]').value || null,
        p_refresh_months: +tr.querySelector('[data-ref]').value || null, p_positions: $$('[data-pos]:checked', tr).map(x => x.dataset.pos) }, false);
      toast('Saved.');
    } catch (er) { fail(er); }
  });
  $('#tq').oninput = e => { const q = e.target.value.trim().toLowerCase(); $$('label[data-n]').forEach(l => l.hidden = q && !l.dataset.n.includes(q)); };
  sdsWire(d.courses, sds);
  $$('[data-tr]').forEach(x => x.onchange = async () => { try { await rpc('tr_set_trainer', { p_person: x.dataset.tr, p_on: x.checked }, false); toast(x.checked ? 'Trainer added.' : 'Trainer removed.'); } catch (e) { fail(e); x.checked = !x.checked; } });
}

boot();
