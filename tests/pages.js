// Browser checks for the wall and the phone page: they load with no script errors and the main things work.
// Run through tests/run.sh (it starts a scratch server first). Usage: node tests/pages.js http://localhost:PORT
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://localhost:8766';
const fails = [];
const ok = (cond, what) => { if (!cond) fails.push(what); console.log((cond ? '  ok   ' : '  FAIL ') + what); };

(async () => {
  const b = await chromium.launch();

  // ---------------- the wall ----------------
  const w = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  const werr = []; w.on('pageerror', e => werr.push(e.message));
  await w.route('**/api/display/state', async r => { const j = await (await r.fetch()).json(); r.fulfill({ json: { ...j, on: true, night: false, sleep_mode: false } }); });
  await w.goto(base + '/'); await w.waitForTimeout(4500);
  ok(await w.locator('#clock').innerText() !== '--:--', 'wall: clock is running');
  ok(await w.locator('#calbody').count() === 1, 'wall: calendar is drawn');
  ok((await w.locator('#todos .list-row').count()) >= 1, 'wall: to-do box lists the test to-do');
  for (const page of ['home', 'chores', 'lists', 'photos', 'calendar']) {
    await w.evaluate(p => showPage(p), page); await w.waitForTimeout(500);
    ok(await w.evaluate(p => curPage === p, page), 'wall: opens the ' + page + ' page');
  }
  // tick a to-do and bring it back (undo)
  await w.locator('#todos .list-row').first().click(); await w.waitForTimeout(900);
  ok(await w.locator('#todos .list-row.done').count() >= 1, 'wall: a ticked to-do stays, crossed out');
  await w.locator('#todos .list-row.done').first().click(); await w.waitForTimeout(900);
  ok(await w.locator('#todos .list-row.done').count() === 0, 'wall: tapping it again brings it back');
  // middle box modes
  for (const [mode, title] of [['today', 'TODAY'], ['todo', '‹'], ['groceries', 'GROCERIES']]) {
    await w.evaluate(m => FH.save({ sideBox2: m }).then(() => load()), mode); await w.waitForTimeout(900);
    ok((await w.locator('#panel-groceries h2').innerText()).toUpperCase().includes(title), 'wall: middle box shows ' + mode);
  }
  // a score celebration is shown and spoken
  await w.evaluate(() => { window._said = []; const o = sayAloud; sayAloud = s => { window._said.push(s); }; showNotification({ title: 'Goal', body: 'Goal, Testers! Testers 1, Others 0.', kind: 'score:#115740' }); });
  await w.waitForTimeout(300);
  ok(await w.evaluate(() => window._said.length === 1), 'wall: a score is spoken');
  // a phone announcement is spoken even with "say reminders out loud" off, and a line that never finishes can't block the next
  await w.evaluate(() => { window._said = []; FH.get().speakAlerts = false; let first = true;
    sayAloud = s => { window._said.push(s); if (first) { first = false; return new Promise(() => {}); } };
    showNotification({ title: 'Intercom', body: 'Dinner is ready', kind: 'announce' });
    showNotification({ title: 'Goal', body: 'Goal two', kind: 'score:#115740' }); });
  await w.waitForTimeout(800);
  ok(await w.evaluate(() => window._said[0] === 'Dinner is ready'), 'wall: a phone announcement is spoken even with reminders muted');
  await w.evaluate(() => { _sayQ = Promise.resolve(); FH.get().speakAlerts = true; });
  // hands-free: the wake word heard "set a 5 minute timer for eggs" -> the wall opens the voice box and starts the timer
  await w.evaluate(() => { cancelAllTimers(); sayAloud = s => { (window._said = window._said || []).push(s); }; });
  await w.evaluate(b => fetch(b + '/api/ai/wake/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'set a 5 minute timer for eggs' }) }), base);
  await w.waitForTimeout(2500);
  ok(await w.evaluate(() => timers.length === 1 && timers[0].total === 300 && /egg/i.test(timers[0].label)), 'wall: wake word + "5 minute timer for eggs" starts the Eggs timer');
  await w.evaluate(() => { cancelAllTimers(); document.getElementById('voiceov').classList.remove('on'); });
  // a voice timer starts counting only after the wall finishes saying "Timer set…"
  await w.evaluate(() => { cancelAllTimers(); window._done = null; sayAloud = () => new Promise(r => { window._done = r; }); });
  await w.evaluate(b => fetch(b + '/api/ai/wake/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'set a timer for 6 seconds' }) }), base);
  await w.waitForTimeout(2000);
  const before = await w.evaluate(() => timers.length);
  await w.evaluate(() => window._done && window._done()); await w.waitForTimeout(200);
  ok(before === 0 && await w.evaluate(() => timers.length === 1 && timers[0].total === 6), 'wall: a spoken timer starts after "Timer set" is said');
  await w.evaluate(() => { cancelAllTimers(); sayAloud = s => { (window._said = window._said || []).push(s); }; });
  // while it listens / turns speech into text, the screen stops animating; it starts again when the words arrive
  ok(await w.evaluate(async () => { await wallVoice.wake({ n: 999, stage: 'listening' }); const on = document.documentElement.classList.contains('fh-hush');
    await wallVoice.wake({ n: 1000, stage: 'nothing' }); return on && !document.documentElement.classList.contains('fh-hush'); }), 'wall: animations pause while it listens, then resume');
  // turning timers off by voice: by name, "how long left", and "stop" while one rings (handled on the wall, no server trip)
  ok(await w.evaluate(() => { cancelAllTimers(); startTimer(300, 'Chicken'); startTimer(600, 'Rice');
    const q = timerVoice({ query: true, label: 'Rice' }); const c = timerVoice({ cancel: true, label: 'Chicken' });
    return /Rice has (9|10) minutes left/.test(q) && c === 'Cancelled the chicken timer.' && timers.length === 1 && timers[0].label === 'Rice'; }), 'wall: voice cancels the chicken timer by name and tells time left');
  ok(await w.evaluate(() => { timers[0].end = Date.now() - 1000; timers[0].rang = true; startAlarm(); return timerVoice({ cancel: true }) === 'Okay.' && timers.length === 0 && !_alarm; }), 'wall: "stop" silences a ringing timer');
  // December audit: "stop" words only count when they're the whole sentence
  const rang = await w.evaluate(async () => { cancelAllTimers(); startTimer(300, 'Pasta'); startTimer(1, 'Eggs'); const e = timers.find(t => t.label === 'Eggs'); e.end = Date.now() - 1000; e.rang = true;
    const f = window.fetch, asked = []; window.fetch = (u, o) => { if (String(u).includes('/api/ai/command')) { asked.push(JSON.parse(o.body).text); return Promise.resolve(new Response(JSON.stringify({ say: '' }))); } return f(u, o); };
    let n = 5000; const say = async t => { const real = window.post; await (async () => {})(); window._claim = 1; await wallVoice.wake({ n: ++n, stage: 'heard', text: t }); await new Promise(r => setTimeout(r, 400)); };
    const op = window.fetch; window.fetch = (u, o) => String(u).includes('/wake/claim') ? Promise.resolve(new Response('{"ok":true}')) : op(u, o);
    await say('cancel the pasta timer'); await say('okay, set a timer for 5 minutes'); const a = asked.length; await say('okay stop'); window.fetch = f;
    return a === 2 && asked.length === 2 && !timers.some(t => t.label === 'Eggs'); });
  ok(rang, 'wall: "cancel the pasta timer" while Eggs rings is a real command; "okay stop" is not');
  ok(await w.evaluate(() => { const keep = [view, cursor]; view = 'month'; cursor = new Date(2027, 0, 31); navStep(1); const a = cursor.getMonth(); cursor = new Date(2026, 11, 31); navStep(-1); const b = cursor.getMonth(); [view, cursor] = keep; render(); return a === 1 && b === 10; }), 'wall: month arrows never skip February');
  ok(await w.evaluate(() => { renderMeals([{ date: localISODate(), title: '<img src=x onerror="window._xss=1">', slot: 'dinner' }]); return !document.querySelector('#meals img'); }), 'wall: a meal title is shown as text');
  ok(await w.evaluate(async () => { const f = window.fetch; window.fetch = (u, o) => String(u).includes('/api/ha/alarm') ? Promise.resolve(new Response('{"ok":false,"reason":"HA error 400"}')) : f(u, o);
    const el = document.createElement('div'); el.className = 'on'; openAlarmPad(el); pinBuf = '1111'; await submitPin(); window.fetch = f;
    const good = document.getElementById('pinpad').classList.contains('on') && /didn't work/.test(document.getElementById('pin-sub').textContent); closePinPad(); return good; }), 'wall: a wrong alarm code says so');
  ok(await w.evaluate(async () => { const b = document.getElementById('groceries'), i = document.createElement('input'); i.className = 'qa-input'; b.appendChild(i); renderGroceries([], b); const s = i.isConnected; i.remove(); return s; }), 'wall: a refresh leaves the box you are typing in alone');
  ok(await w.evaluate(async () => { photos = ['/x.jpg']; asleep = true; clearTimeout(sleepTimer); sleepTimer = 0; wake(); return !asleep && !!sleepTimer; }), 'wall: the photo slideshow comes back after a reminder');
  // thermostats can be changed on the wall (they were look-only until Dec 31)
  await w.evaluate(() => showPage('home')); await w.waitForTimeout(1200);
  const th = await w.evaluate(async () => { const el = document.querySelector('.tile[data-domain="climate"]'); if (!el) return 'no thermostat tile';
    const sent = [], f = window.fetch; window.fetch = (u, o) => { if (String(u).includes('/api/ha/service')) { sent.push(JSON.parse(o.body)); return Promise.resolve(new Response('{"ok":true}')); } return f(u, o); };
    el.click(); const pop = document.getElementById('thermopop'), n0 = parseFloat(pop.querySelector('.th-set .v').textContent), before = pop.classList.contains('on');
    pop.querySelector('[data-adj][data-d="1"]').click(); pop.querySelector('[data-adj][data-d="1"]').click(); await new Promise(r => setTimeout(r, 1600));
    const cur = pop.querySelector('[data-mode].on').dataset.mode, other = [...pop.querySelectorAll('[data-mode]')].find(b => b.dataset.mode !== cur); other.click(); await new Promise(r => setTimeout(r, 200));
    window.fetch = f; window._thShot = 1; const d = sent[0] && sent[0].data; const v = d && (d.temperature ?? d.target_temp_low);
    return before && sent.length === 2 && sent[0].service === 'set_temperature' && v > n0 && sent[1].service === 'set_hvac_mode' && sent[1].data.hvac_mode === other.dataset.mode ? true : JSON.stringify([before, n0, sent]); });
  ok(th === true, 'wall: a thermostat tile opens controls that change the temperature and mode (' + th + ')');
  if (process.env.SHOT) await w.screenshot({ path: process.env.SHOT });
  await w.evaluate(() => { closeThermo(); showPage('calendar'); });
  // New Year's Eve: fireworks must not pile up while the screen is dark (Dec 31: the wall came back buried in dots)
  const pile = await w.evaluate(async () => { Seasonal.preview('fireworks', 60); const s = document.body, n0 = Seasonal.count();
    s.classList.add('slideshow'); await new Promise(r => setTimeout(r, 4000)); const n1 = Seasonal.count(); s.classList.remove('slideshow');
    await new Promise(r => setTimeout(r, 3500)); const n2 = Seasonal.count(); Seasonal.stop(); applySeasonal(); return [n0, n1, n2]; });
  ok(pile[0] > 0 && pile[1] <= pile[0] && pile[2] > 0 && pile[2] < 800, 'wall: fireworks do not pile up while nothing is drawn (' + pile + ')');
  // a weather warning's details open full size (the wall's 20 px checkbox style once shrank it), under no pop-up
  const wxw = await w.evaluate(() => { FHHome.wxHTML([{ id: 'x', big: true, event: 'Coastal Flood Advisory', headline: 'h' }]);
    const ov = document.createElement('div'); ov.id = 'fhwx-ov'; ov.innerHTML = '<div class="fhwx-box">x</div>'; document.body.appendChild(ov);
    const wdt = ov.firstChild.getBoundingClientRect().width; ov.remove(); return wdt; });
  ok(wxw > 300, 'wall: weather warning details open full size');
  // camera sound: hidden until a live feed with audio plays; a tap turns the video's sound on
  ok(await w.evaluate(() => { const v = document.getElementById('cam-video'); const fake = { _sound: false, hasAudio: () => true, sound(on) { this._sound = on; v.muted = !on; return on; } };
    camSound(fake, true); const b = document.getElementById('cam-snd'); const shown = b.style.display === ''; b.click();
    const on = !v.muted; camSound(null, false); v.muted = true; return shown && on && b.style.display === 'none'; }), 'wall: camera sound button turns sound on');
  ok(await w.evaluate(() => +getComputedStyle(document.getElementById('wx-wall')).zIndex < +getComputedStyle(document.getElementById('add-box')).zIndex), 'wall: the warning strip sits under the add sheet');
  // text from outside (email subjects, device names, ESPN) must show as text, never run as markup
  await w.evaluate(() => { window._pwned = 0; banner('<img src=x onerror="window._pwned=1">', '<b>bold?</b>'); });
  await w.waitForTimeout(300);
  ok(await w.evaluate(() => window._pwned === 0 && document.querySelector('#fh-banner b') === null), 'wall: banner text is escaped');
  // a one-day all-day event whose end equals its start (holidays, birthdays) belongs in the Today box
  await w.evaluate(() => { const d = dateStr(new Date()); cache.events = [{ id: 'h1', title: 'Test Holiday', start: d, end: d, all_day: true }]; FH.get().sideBox2 = 'today'; renderTodayBox(); });
  ok((await w.locator('#groceries').innerText()).includes('Test Holiday'), 'wall: Today box shows a one-day holiday');
  await w.evaluate(() => { FH.get().sideBox2 = 'groceries'; });
  ok(werr.length === 0, 'wall: no script errors' + (werr.length ? ' -> ' + werr.slice(0, 3).join(' | ') : ''));

  // ---------------- the phone ----------------
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  const perr = []; p.on('pageerror', e => perr.push(e.message));
  await p.goto(base + '/phone.html'); await p.waitForTimeout(1200);
  for (const tab of ['home', 'cal', 'settings', 'add']) {
    await p.click('#nav-' + tab); await p.waitForTimeout(700);
    ok(await p.locator('#view-' + tab).isVisible(), 'phone: opens the ' + tab + ' tab');
  }
  // press and hold a light on the Home tab opens brightness + colour
  await p.click('#nav-home'); await p.waitForTimeout(1500);
  const held = await p.evaluate(async () => { const el = document.querySelector('.hm-dev[data-eid^="light."]'); if (!el) return 'no light';
    const r = el.getBoundingClientRect(); el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.x + 5, clientY: r.y + 5 }));
    await new Promise(res => setTimeout(res, 800)); const ov = document.getElementById('lpsheet');
    const okk = !!ov && ov.style.display === 'flex' && ov.querySelector('#lps-body').innerHTML.length > 20; if (ov) closeLightSheet(); return okk; });
  ok(held === true, 'phone: press and hold a light opens brightness / colour (' + held + ')');
  await p.click('#nav-add'); await p.waitForTimeout(300);
  ok(await p.evaluate(async () => { formKind = 'event'; renderForm(); document.getElementById('e_title').value = 'half typed'; await loadCalTargets(); return document.getElementById('e_title').value === 'half typed'; }), 'phone: loading the calendar list keeps what you typed');
  await p.route('**/api/mail/status', r => r.fulfill({ json: { configured: true } }));
  await p.route('**/api/mail/pending', r => r.fulfill({ json: { pending: [{ id: 1, subject: '<img src=x onerror="window._xss=1">', sender: '<b>x', events: [{ title: '<img src=x onerror="window._xss=1">', start: '2027-01-02' }] }] } }));
  await p.evaluate(() => loadMail()); await p.waitForTimeout(600);
  ok(await p.evaluate(() => !window._xss && [...document.querySelectorAll('.pk')].some(e => e.textContent.includes('<img'))), 'phone: an email subject is shown as text, never run');
  const pth = await p.evaluate(() => { const t = FHHome.tilesOf(hmLast || {}).find(x => x.domain === 'climate'); if (!t) return 'none'; openRoom({ climate: t.entity_id }); const n = document.querySelectorAll('#rm-list [data-mode]').length, a = document.querySelectorAll('#rm-list [data-adj]').length; closeRoom(); return n >= 3 && a >= 2; });
  ok(pth === true, 'phone: thermostat controls still open (' + pth + ')');
  await p.click('#nav-settings'); await p.waitForTimeout(500);
  const folds = await p.evaluate(() => [...document.querySelectorAll('#view-settings details')].map(d => { d.open = true; d.dispatchEvent(new Event('toggle')); return 1; }).length);
  await p.waitForTimeout(2500);
  ok(folds > 10, 'phone: every settings section opens (' + folds + ')');
  ok(await p.locator('#gd-league option').count() >= 12, 'phone: Game day lists the leagues');
  await p.fill('#dg-q', 'front door'); await p.click('#dg-go'); await p.waitForTimeout(1200);
  ok((await p.inputValue('#dg-out')).includes('FamilyHub diagnostics'), 'phone: diagnostics gather');
  await p.fill('#vh-try', 'how many days until Christmas'); await p.click('#vh-go'); await p.waitForTimeout(1500);
  ok((await p.locator('#vh-out').innerText()).includes('Christmas is'), 'phone: Try a command answers');
  await p.click('#nav-add'); await p.waitForTimeout(300);
  ok(!(await p.locator('body').innerText()).includes('\\u{'), 'phone: no raw \\u{...} codes showing as text');
  ok(perr.length === 0, 'phone: no script errors' + (perr.length ? ' -> ' + perr.slice(0, 3).join(' | ') : ''));

  await b.close();
  console.log(fails.length ? '\n' + fails.length + ' browser check(s) FAILED' : '\nall browser checks passed');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
