# CLAUDE.md — FamilyHub

Project anchor for Claude Code sessions. Read this first.

## What this is
A self-hosted family calendar / chore / grocery / meal-plan display — a DIY,
subscription-free alternative to Skylight Calendar. Runs on a small x86 mini PC (or a Pi,
or any machine), shown full-screen on a wall touchscreen, controlled from phones on the LAN.

Two interfaces:
- **Wall display** — `static/index.html`, served at `/`. Glanceable, dark. A bottom nav bar
  switches between pages: **Calendar** (week/month/day + glance side panels), **Home**
  (smart-home tiles — Home Assistant, Phase 2 placeholder for now), **Chores** (checklist +
  scoreboard), **Lists** (groceries + to-do), **Photos**. Sleep-mode photo slideshow + night
  screen-off.
- **Phone app** — `static/phone.html`, served at `/phone.html`. Input-focused PWA. A natural-language
  "quick add" box (AI routes text to the right place) plus manual forms. Color picker on every input.

## Stack
- **Backend:** FastAPI (Python 3.12). Entry: `app/main.py`.
- **DB:** SQLite by default (`familyhub.db`, gitignored). Swap to Postgres via `DATABASE_URL`.
- **Frontend:** plain HTML/CSS/JS, no build step. Polls the API.
- **AI:** Anthropic API for natural-language parsing, voice Q&A (+ web search), meal plans. Needs
  `ANTHROPIC_API_KEY`; model via `FAMILYHUB_AI_MODEL` (`services/ai_model.py`, default `claude-opus-5-5`; its `create()` /
  `effort()` / `web_search_tool()` helpers shape every non-voice request: thinking counts against max_tokens, so callers give room and set effort).

## Layout
```
app/
  main.py              app wiring, router registration, static mount
  db.py                schema + migration + color model docs
  routers/
    dashboard.py       aggregated feed the wall polls (resolves colors)
    calendar.py        merges Google + iCloud events; write-back
    chores.py          chore chart + stars
    todos.py           to-do list (separate from chores)
    groceries.py       grocery list
    meals.py           meal planner
    categories.py      color categories + people management
    ai.py              /parse, /route, /quick-add
    ha.py              Home Assistant tab: tiles, toggle, scenes, alarm PIN pad
    photos.py          slideshow photo feed
  services/
    google_sync.py     Google Calendar API (read + write)
    caldav_sync.py     iCloud/CalDAV
    ai_parse.py        text -> events
    ai_route.py        text -> {kind, items} classifier (event/todo/grocery/meal)
    color.py           central color resolver
    ha_svc.py          Home Assistant REST client (+ demo mode)
static/
  index.html           wall display: markup only; styles in wall.css, script in wall.js (split out Nov 2026; one classic
                       script per page on purpose: top-level code relies on function hoisting, so cut it further with care)
  phone.html           phone control app (Home tab = dark command center + live 3D house): markup; phone.css + phone.js
  home-shared.js       layout (feet grid) + DEFAULT_PLAN (doors/windows), 2D floor plan, icon/state
                       helpers — shared by wall + phone. Rooms are written AS DRAWN on the D.R. Horton
                       sheet (garage left) and mirrored in code (MIRROR=true) because the house is the
                       mirror image. Furnishing hints per room: bed/tv/counter/tub side, shower corner.
  home3d.js            three.js dollhouse: walls/doorways/furniture from the layout, per-room point
                       lights + TV glow driven by HA, tappable device pins. FHHome.render3D(el,h,opts)
  skins.js             holiday skins, auto by date: Valentine's Feb 1–14, St. Patrick's Mar 10–17, Easter −14 d, 4th Jun 28–Jul 4, Halloween Oct,
                       Thanksgiving Nov 1→TG, Christmas →Dec 30, New Year's Eve Dec 31–Jan 1 (+ Birthday). Each DEFS entry: art (frame, per-skin
                       `slim` crop), sign (countdown card art + text insets), sprite (fly/run across). Art in static/skins/ (frames .webp): painted frame, lights,
                       lanterns, gifts, snow caps, countdown banner; settings.skin auto|off|christmas|thanksgiving,
                       ?skin= URL override for phone previews. Pins Seasonal.force(snow|leaves). A skin may carry
                       painted `art` (static/skins/<name>-frame.png, 1920x1080 PNG, centre keyed to transparent) drawn
                       BEHIND the panels with per-side pads; settings.skinArt=false falls back to the vector frame.
  vendor/three.min.js  three.js r160 (MIT, vendored so the wall works offline)
  manifest.json        PWA (Add to Home Screen)
```

## Color model (important — keep consistent)
Two sources: **people** and **categories**, both with colors. Every item can carry a
`category_id` and/or explicit `color`. Resolution order, enforced in `services/color.py`:
`item.color → category.color → person.color → default`. The dashboard resolves a final
`color` field onto every item so the frontend never has to.

## Checks before pushing
`bash tests/run.sh` = pytest (`tests/test_api.py`, `tests/test_units.py`; scratch DB via FAMILYHUB_DB, HA demo devices, no keys)
+ `node --check` on every page script + browser checks of the wall and phone pages (`tests/pages.js`, Playwright).
Never touches familyhub.db. Add a test with every bug fix.

## Run locally
```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```
Wall: http://localhost:8000/  ·  Phone: http://localhost:8000/phone.html

## State of things
- DONE + tested: all views, lists, meals, color coding, sleep slideshow, phone app, quick-add saves,
  theme/light-dark, customization, holiday presets, seasonal effects, recurrence (chores/todos),
  edit/delete (all item types + calendar events), calendar source management, vision quick-add,
  voice input, weather, optional PIN auth, DB backup, day/night hero banner,
  scheduled screen-off + wake webhook, live kids' scoreboard,
  bottom-nav multi-page shell (Calendar/Home/Chores/Lists/Photos), chore check-off celebration.
- NEEDS CREDS to light up: Google (`credentials.json`/`token.json`), iCloud (app-specific password
  via /api/sources/caldav), AI text/vision quick-add (`ANTHROPIC_API_KEY`). Weather works with no key.
- Calendar events render once a source is connected (see README).

## Newer endpoints
- `/api/routines/` — daily step checklists (+ `/countdowns`); both ride `/api/dashboard`
- `/api/photos/upload` (multipart) + `DELETE /api/photos/{name}`; `settings.icloudAlbumUrl` → shared album merged into `/api/photos/`
- `/api/mail/*` — email import inbox (`status`, `pending`, `poll`, `{id}/approve`, `{id}/dismiss`); IMAP creds in `.env` only
- `/api/ha/spotify` (GET state / POST action), `/api/ha/art` — Spotify card; pins in `settings.spotifyPlaylists`
- `/api/ha/events` (SSE) + `/api/ha/version` — live HA state changes via `services/ha_live.py` (WebSocket mirror; demo toggles bump too)
- `GET /api/sources/targets` — writable destinations (FamilyHub / Google / each iCloud calendar); `POST /api/calendar/events` takes `destination`; last choice remembered in `settings.defaultCalendar`
- iCloud **Reminders ↔ To-Do** two-way: `services/reminders_sync.py` (VTODO over the same CalDAV source, every 5 min + `POST /api/todos/sync`; ticking a synced to-do completes it upstream; `todos.ext_uid/ext_source/ext_list`)
- Automations page: `GET /api/ha/automations` (+ `/toggle`, `/setting`, `/routine` GET/POST/DELETE). Built-in packages
  `docs/ha/{peak_thermostat,outdoor_lights,kitchen_lights}.yaml` (underscores — HA rejects dashes) keep every time/temp/
  light list in HA helpers (no `initial:`; a `fh_*_defaults` automation seeds them once, so edits survive restarts).
  Light lists are `input_text` (comma ids) edited with a checklist. Descriptions fill in helper values ({input_x.y}).
  "Your routines" = builder (`automations.build(spec)`) -> HA `/api/config/automation/config/fhu_*` (needs an admin
  token); spec JSON lives in the automation description so it can be re-edited. Builder never unlocks/disarms.
  "Say on the wall" = HA event `familyhub` {kind:say} that `ha_live` turns into an announcement. UI: `static/automations.js`.
  Builder spec extras: `when.for` (minutes, quiet/closed triggers), `between` {after,before}, `dates` {from,to MM-DD, wraps
  New Year} + `dates_except`, `ifoff` (only if the lights it turns on are off), dim `white` warm|cool. "Turn these into my
  own routines" (`POST /api/ha/automations/convert {keys}`) rebuilds the outdoor/kitchen packages as fhu_* routines from the
  current helper values (stale ids fixed via `_guess`), switches the packaged automations off and hides those cards
  (settings key `routines_converted`). Thermostats stay packaged (peak save/restore).
  'Then wait…' steps: minutes = delay in the same run (mode restart); until a time / sunrise / sunset / motion quiet =
  a separate trigger in the same automation (trigger ids part0..N + choose), because HA cancels wait_for_trigger on every
  automation reload. Next-morning parts skip day/date checks. Saved routines are rebuilt once with the current builder (flag routines_v5; bump to rebuild again; now v6 = device/alarm/arrive triggers carry `not_from: unavailable, unknown`; v5 = one step per light with continue_on_error, so a dead light never stops the rest). Motion (not door) routines with a `between` window also trigger 1 min after the window opens if the sensor is already on; "off when quiet" parts get 3 h of grace past the window end (occupancy that stayed on from before the window never makes a fresh change). Next-morning parts check yesterday's day/date; ifoff = "none of the first part's lights on"; Leaving with a door/garage open waits up to 5 min for it to shut, then arms (another button cancels; phones get a push if it never could); /api/ha/mode only counts as a tap for source wall|phone.
  Thermostat schedule = any number of slots {at, days, targets (climate ids), heat, cool}: `services/thermo_sched.py`,
  `GET/POST /api/ha/thermostat-schedule`. Saved into HA as `script.fhs_thermostat_now` (per thermostat, the latest slot
  looking back over the week; auto -> low/high) + automation `fhs_thermostat_slots` (fires at each slot time, not during
  peak, honours sched_enabled; slot list JSON in its description). peak_thermostat.yaml's fh_thermostat_schedule (v2)
  hands over to it, so peak end lands on the right slot; the old fh_sched_apply is switched off on save.
- `/api/summary` — flat JSON of the family's day for HA REST sensors (docs §J)
- Spotify on the wall (official device): `services/spotify_web.py` + `routers/spotify.py`
  (`/api/spotify/status|login|callback|code|token|device|devices|state|playlists|cmd`). The
  wall page loads Spotify's Web Playback SDK and registers "FamilyHub"; voice `_music`
  prefers this link (search anything → play on the wall) over HA's player. Env
  `SPOTIFY_CLIENT_ID/SECRET`, redirect `http://127.0.0.1:8000/api/spotify/callback`;
  tokens in settings key `spotify_auth`. Third-party Connect clients (spotifyd,
  go-librespot) are blocked by Spotify on this account — keep as fallbacks only.
- Voice commands: `services/voice_cmd.py` (`interpret`, devices/modes/timers/lists) + `services/voice_more.py`
  (no-AI-key events with date/time parsing, "we need X", list read-back, check-off, thermostats w/ peak guard).
  Every command + empty transcription is logged: `GET/DELETE /api/ai/voice/log` (phone Settings > Advanced > Voice,
  which also has a "Try a command" box). Whisper gets an `initial_prompt` of names/devices (`voice_cmd.stt_prompt`),
  beam 2 (`FAMILYHUB_STT_BEAM`; model warmed at startup by `speech.warm()`; `FAMILYHUB_STT_THREADS` default all cores; `FAMILYHUB_STT_CHUNK`
  = seconds of audio window, unset = Whisper's 30; a transcription over 3 s logs model/prep seconds, cores and load). Device on/off only fires on command phrasing; scenes need their whole name.
- Voice AI timing (`voice_agent.run`): one streamed call per step, no SDK retries, 55 s total budget (`BUDGET_S`), then a spoken
  "took too long"; an unreachable API falls back to the rules WITHOUT re-asking the old `_ai_answer`. Web search max 4, prompt says
  always search for recent facts. `FAMILYHUB_VOICE_MODEL` overrides the model for spoken requests only. Voice log entries carry
  `took` (seconds · model · searches) and a line per transcription with its seconds.
- AI cost (`services/ai_cost.py`, table `ai_usage`): every Claude call is recorded with tokens, web searches and an approximate
  dollar cost at list prices (`PRICES`); `GET /api/ai/cost` = today / 7 days / month / total + by feature. Voice history entries
  show the cost of each question; phone Settings > Advanced > Voice shows the totals. Counts only from Nov 16, 2026 on.
- Game day (`services/gameday.py`, own thread; `routers/games.py`: `GET /api/games`, `/leagues`, `/teams?league=`, `POST /test`):
  settings.teams [{league nfl|cfb|nba|cbb|mlb|nhl|epl|laliga|bundesliga|seriea|ligue1|intl (soccer: also followed in the cups /
  Champions League / internationals listed in `EXTRA`; each scoreboard paces itself in `_due`; goal scorer from the scoreboard `details`), id, name, short, abbr, color, alt}] from ESPN's public scoreboard (20 s while live,
  5 min otherwise). Our team's score goes up -> after settings.gameDelay s (15, no spoilers) a notification kind `score:#colour`
  (wall: colour burst + confetti + spoken) and settings.gameLights flash team colours then restore. Football skips 1-2 pt gains,
  Only lights on a known fast integration (`_FAST`: zha, mqtt, hue, wled, esphome...) blink; any other (Govee...) gets one colour, held.
  `_restore` re-reads the light and retries until it is back on/off as it was; an unreadable light is skipped. basketball only the win. Nothing after Good night / 23:30-08:00. Live score sits in the wall's calendar status bar (gameChip).
  The spoken line adds who/how (settings.gamePlays): `describe()` reads the game's `scoringPlays` from ESPN's summary after the
  delay, `play_words()` turns "X 12 Yd pass from Y (Z Kick)" into "12-yard touchdown pass to X from Y"; never an older play.
  Last scores are kept in settings row `gameday_last` (a restart mid-game still cheers the next goal / the win; older than 30 min = start
  fresh); `_note` keeps a log of what was announced or skipped and why (Diagnostics). Phone Settings > Game day.
- Diagnostics to paste into a chat: `GET /api/ha/diag?q=<device words>` (`services/diag.py`, plain text, read-only): HA version,
  unavailable devices, the matching entities with attributes / device + integration / last 24 h of changes / HA log lines, plus
  game-day, speech and voice-log state. Secrets, codes and locations are stripped. Phone Settings > Advanced > Diagnostics.
- Monthly house report (`services/house_report.py`): one line per day kept in settings row `house_days` (heat/cool/peak minutes
  from the timeline just after midnight, catching up 9 days; washer/dryer loads bumped by laundry.py) because HA keeps ~10 days.
  1st of the month 09:00 -> push of last month (settings.monthlyReport); `GET /api/ha/report?month=YYYY-MM`; phone Settings > Alerts.
- TV backlights (`services/tv_backlight.py`, ha_live hook): settings.tvBacklights [{light, tv, follow, dim, play, idle}] pairs a WLED
  light with a Roku media_player: on/off with the TV, brightness play% while playing / idle% otherwise; brightness + on/off only;
  waits while Game day flashes that light (`gameday._S["flashing"]`). Phone Settings > TV backlights.
- Offline while armed (`services/offline_watch.py`, house-watch tick, settings.offlineAlert): a camera (not Blink) or the alarm panel
  unavailable ~2 min while armed -> one push per outage (grouped when several drop together), heads-up when arming with one already
  offline, "back online" push. Tell-only.
- Outside power lost (`services/outdoor_power.py`, house-watch tick, settings.outdoorPowerAlert): the village-opening lights +
  xmas plug + outside-named lights/plugs; 2+ of them unavailable 2 min while the indoor lights are mostly fine = the outdoor GFCI
  tripped -> one push naming them, "back on" push. The village-opening plug (settings.villageOpenLights) alerts on its own after 5 min (a breaker on
  just that circuit, Dec 13); the "back on" push says if it came back switched off. xmas.py's own plug-offline push stands down for plugs covered here.
- Leaving vs the evening routines (Nov 27): Leaving never touches lights (Alex's call; TVs still go off) unless settings.awayLightsOff
  is true, and even then it skips lights a routine turned on (state context parent_id set, no user_id; `house_modes._routine_lit`). Leaving closes the village only while out
  (`close_for_night(night=False)` clears `opened`); I'm home in the evening -> `village.back_home()` opens it again (also when I'm home has no village step); while `away` is set, sunset / the outside lights don't open it. Good night still
  closes it until 6 AM. Diagnostics lists every HA routine (on/off, last ran, devices it names that HA lacks, HA routine errors).
- Peak + dryer: `watch._peak_dryer` (settings.peakDryer): dryer running during peak -> wall announcement + push, once a day.
- Nicer voice (optional): `services/cloud_voice.py` = ElevenLabs TTS (`ELEVENLABS_API_KEY` in .env only). `/api/ai/tts` uses it when
  settings.cloudVoiceId is set, or settings.santaVoiceId in Santa season (day after Thanksgiving–Dec 25, settings.santaVoice); every
  sentence cached in models/tts_cache; any failure / out of credits falls back to Piper. `GET /api/ai/voice/cloud` (voices, credits),
  `POST /api/ai/voice/cloud/test`. Picker: phone Settings > Advanced > Voice.
- Hands-free wake word on the wall (`services/wake.py`, own thread): openWakeWord (ONNX, pip --no-deps: tflite-runtime has no
  py3.12 build) listens to the default mic via parec/arecord/pw-record (PipeWire shares it with tap-to-talk; override
  `FAMILYHUB_WAKE_MIC_CMD`). Word -> records until 1.1 s quiet (+0.5 s before the word, `strip_wake` drops it) -> Whisper ->
  SSE `/api/ha/events` field `wake` {n, stage listening|heard|nothing, text} -> wall `wallVoice.wake` chimes, opens the voice
  box and runs `handleText` after `POST /api/ai/wake/claim` (one screen only). settings.wakeWord (hey_jarvis default |
  hey_mycroft | hey_rhasspy | alexa | a custom models/wakeword/<name>.onnx | off), wakeSensitivity low|normal|high.
  `GET /api/ai/wake`, `POST /api/ai/wake/test {text}`. Install `setup/install-wakeword.sh`. Phone Settings > Advanced > Voice.
  Timers by voice: interpret returns timer {cancel, all, label} / {query, label}; the wall's `timerVoice()` does it (by name,
  all, the ringing one, the only one, else asks which) and answers; "stop/okay/thanks…" while one rings is handled on the wall
  in handleText; the wake word silences a ringing timer, and the word alone (nothing after) dismisses it.
- Local speech on the wall: `services/speech.py` (faster-whisper STT + Piper TTS, optional).
  `GET /api/ai/voice/status`, `POST /api/ai/transcribe` (multipart clip), `POST /api/ai/tts` (wav).
  The wall records with MediaRecorder when `stt` is true, else falls back to Web Speech API
  (snap Chromium has none). Install: `setup/install-voice.sh`; env `FAMILYHUB_STT_MODEL`,
  `FAMILYHUB_PIPER_VOICE`. kiosk.sh passes `--use-fake-ui-for-media-stream` (auto-allow mic).
- Cameras + doorbell: `GET /api/ha/camera/{entity}` (snapshot via HA camera_proxy, 4 s cache, token server-side),
  `GET /api/ha/doorbell` (last ring/motion), `POST /api/ha/doorbell/test`. `services/doorbell.py` watches
  ha_live state changes (binary_sensor/event named doorbell|ring|chime|button → ring; a camera's motion sensor →
  motion). SSE `/api/ha/events` carries `ring` (timestamp) so the wall pops the snapshot instantly + chime + speech;
  phones get an HA push with the picture; Rokus that are on show it via media_player.play_media (url/jpg).
  Settings `doorbellTv`, `doorbellSpeak`; env `FAMILYHUB_URL` = LAN URL phones/TVs load the snapshot from.
- 3D driveway: `/api/ha/home` carries `people` (house_modes.presence); Alex's white pickup / Rachell's white CX-9 show while their HA person is home (no person = shown). Garage furnished from photos (workbench wall, fridge, gym wall). Phone Home tab is live via the same SSE stream (30 s backup poll).
- `GET /api/ha/timeline?day=` (`services/timeline.py`): one day of HA history as on-spans (heat/AC from hvac_action, washer/dryer cycles via `laundry.state_sensors`, lights, plugs, TVs) + device_class power sensors + the peak window + stats; phone Home tab "📊 Today" (`static/timeline.js`, day nav, tap a bar for times).
- House watch (`services/watch.py`, 1-min loop): `GET /api/ha/health` (low batteries ≤ settings.batteryLow, unavailable devices → "Needs attention" card on wall + phone Home), peak alert (heat/AC on 3+ min into peak → push once/thermostat/day, settings row `peak_log`), left-off-after-peak alert (`left_off_after_peak`: a thermostat that went off within 5 min of peak end and is still off 10 min later → push; Dec 18 bug: fh_peak_end now clears peak_active first and fh_peak_enforce also checks the peak clock), night check at settings.nightCheckTime (`GET /api/ha/night-check`; push only if something's unlocked/open/alarm off), Sunday 18:00 weekly note. `GET /api/ha/timeline/week` feeds the Today dashboard's Week view. Phone Settings > Alerts to our phones. Pushes via HA mobile_app notifiers; never changes anything.
- Garage left open (`services/garage_watch.py`, house-watch tick): cover open ≥ garageOpenMin (15) after dark (or garageOpenDayMin
  by day, 0 = off) → push with an actionable "Close it" button (HA `mobile_app_notification_action` FH_CLOSE_GARAGE via ha_live →
  `cover.close_cover`, then a closed / didn't-close push); reminder every garageRemindMin (30). Close only, never opens.
- Storms/rain/packages: `services/wx_alerts.py` (`GET /api/weather/alerts` = NWS active alerts for the house point, Moderate+; Severe/Extreme or hurricane/tropical/tornado/flood → push once + wall strip; hurricane/TS prep checklist ticked per device; rain check: ≥60% in 2 h + garage/window open → push, max every 6 h) and `services/porch.py` (camera motion/ring on a front camera → 25–45 s later snapshot → `FAMILYHUB_PACKAGE_MODEL` (default claude-haiku-5-5) says package yes/no → push with picture; reminder after 2 h if still there). Settings wxAlerts / rainCheck / packageAlerts. Both run from the house-watch loop / doorbell hook.
- Laundry (`services/laundry.py`, hooked into ha_live): GE SmartHQ washer GFW550 + dryer GFD55 via HACS `simbaja/ha_gehome`; a washer/dryer state sensor going running→end = "🧺 The washer is done" (wall voice by day only; phone push always normal; quiet hours laundryQuietStart/End silence just the wall). `GET /api/ha/laundry` = running + minutes left. `laundry.tick()` (house-watch loop): "done in ~N min" push (settings.laundrySoonMin, 10), one nudge if the door isn't opened N min after done (laundryNudgeMin, 30; daytime only), washer-done says "move it to the dryer" when the dryer is idle.
- Outside Christmas display (`services/xmas.py`, Nov 10–Jan 15, `GET /api/ha/xmas`): plug = settings.xmasPlug or a switch named
  christmas/xmas/holiday/c9 (never the village). After dark, outdoor motion (front/porch/driveway/yard; Blink included) turns the
  display back on for xmasMotionMin (5) until xmasMotionUntil (01:00), only turning off what it turned on; a doorbell ring after
  dark blinks it twice; Open-Meteo gusts ≥ windGust (30 mph) in 12 h → one push/day; rain ≥60% with gusts ≥ rainGust (20) or ≥0.15 in/h → "bring the porch Santa in" (xmasRain, once/day). Wind+rain: daytime hourly for hours before 8 PM, repeating every xmasRemindHours (3) while still coming; at xmasEveningCheck
  (20:00) one "🌙 Before bed" push covering tonight→9 AM; nothing pushes 20:00–07:00 otherwise; plug unavailable 3+ min → GFCI push (+ back
  online). Hooked into ha_live + the house-watch tick; phone Settings > Alerts.
- Birthdays: `settings.birthdays` [{name, date MM-DD|YYYY-MM-DD}] for relatives (phone Settings > Family > Birthdays) + people.birthday; Skins.birthdayPeople merges both (Birthday skin with their name), `/api/calendar/events` adds "🎂 Name's birthday (turns N)" all-day items.
- To-do lists: `todos.list_name` (NULL = main "To-Do"; iCloud items use ext_list), `settings.todoLists` = extra list names (phone Settings > To-do lists, add/reorder/remove → items move to To-Do via `POST /api/todos/{id}/list`). Wall To-Do box header ‹ › cycles lists (remembered per screen in localStorage fh_todo_list); + adds to the shown list. settings.sideBox2
  (groceries | today | todo) picks what the calendar page's middle box shows: Groceries, Today (`renderTodayBox`: today's events,
  to-dos/chores due today, overdue to-dos) or a second to-do box with its own list (fh_todo_list_b). Groceries stay on the Lists page.
- Wall Home tiles: "By room" (default; FHHome.resolveRooms/roomFor like the phone; cameras first, scenes last, sensors hidden)
  or "By type" (HA groups); choice in localStorage fh_home_group. Every light tile has the ◐/🎨 button; a switch-only light
  says so in the pop-up (tile.modes = HA supported_color_modes).
- Calendar source cache (`routers/calendar.py` `_source_events`): iCloud/Google/ICS fetched at most every 90 s (stale copy served
  while a thread refreshes; last good kept 6 h on failure; a wider cached window serves narrower asks); `cache_clear()` on any
  event write / source change / Sync now. Weather cached 5 min. `PATCH /api/settings` merges keys (FH.save uses it; PUT replaces).
  Notifications: unfired >3 h old are dropped, fired pruned after 30 days. `…/toggle?skip=true` = skip a repeat (no stars, no
  undo); `toggle(id, complete=True)` = voice (never un-does). Dashboard rows carry `was_due` for a just-ticked repeat.
- Undo a check-off (`services/undo.py`): ticked to-dos/chores keep showing crossed out (`just_done`) for settings.undoMinutes
  (30); toggling inside the window restores them (done=0, a repeat's due date from `undo_due`, chore stars removed from the
  ledger, iCloud reminder reopened via `reminders_sync.push_reopen`). Columns `done_at` + `undo_due` on todos and chores.
- Several people per item: to-dos, chores, local events carry `person_ids` (TEXT "1,3"; API takes/returns a list) and
  `person_id` = the first (colors, old code). `services/assign.py` (norm/ids_of/expand/has/remove_person). Chore stars go to
  everyone on it; scoreboard, voice "Alex's chores" and `/api/calendar/events?person_id=` match any assignee. Pickers = tap chips
  (phone forms, wall item editor + event editor); wall rows show "Alex & Rachell".
- `/api/announce` — phone→wall intercom (queued as a notification; wall speaks `kind=announce`)
- `GET /api/notifications/digest` — spoken "today" briefing (`spoken`, `summary`, `details`); wall says it on first wake after `settings.briefingHour`
- `/api/ai/meal-plan` + `/apply` — AI dinner planner (built-in rotation without a key); ingredients → groceries, de-duplicated
- Wall kid mode: tap a scoreboard avatar → `openKidMode(person)`; voice "show Ella's day"
- `/api/sources/` — list/add/remove Google + iCloud + ICS feeds (passwords never returned)
- `/api/calendar/events?person_id=N` — merged feed with optional per-person filter
- `/api/events/` — local events FamilyHub owns: recurrence + per-event reminders
- `/api/notifications/due` + `/digest` — reminders & morning summary (frontend polls)
- `/api/rewards/` — chore-star economy: balances, define rewards, grant, redeem
- `/api/ai/vision` — photo (base64) -> extracted events
- `/api/weather` — Open-Meteo, no key needed, defaults to Socastee SC (now also returns sunrise/sunset)
- `/api/chores/scoreboard` — per-person star balance + today's chore progress (live kids' leaderboard)
- `/api/ha/*` — Home Assistant bridge for the Home tab: `status`, `home` (grouped tiles),
  `toggle` (lights/switches/covers/locks/scenes), `service` (escape hatch), `alarm`
  (arm/disarm w/ PIN). Runs in **demo mode** (sample devices) unless `HA_URL`+`HA_TOKEN`
  are set; force demo with `HA_DEMO=1`. HA talks to the gear; token stays server-side.
- Sleep mode: alarm armed Night (or FamilyHub "Good night") -> wall dark, no photo screensaver, a tap peeks 60 s; ends on disarm, "good morning", or `POST /api/display/morning` (`/bedtime` starts it). `display_svc.on_alarm` (live via ha_live + 30 s poll); settings `sleepOnNightArm`, `sleepArmStates`.
- `/api/display/*` — scheduled screen-off: `state` (wall polls), `wake` (PIR/HA webhook), `sleep`,
  `config` (GET/PUT the night window). On a Pi it cuts the backlight via `vcgencmd display_power`;
  override with `FAMILYHUB_SCREEN_ON_CMD` / `FAMILYHUB_SCREEN_OFF_CMD` for Wayland/non-Pi.
- recurrence: chores/todos/events with `recurrence` roll forward / expand

## North Pole Village (Christmas village, Nov 2026)
Handoff doc: `docs/village/README.md` — three ESP32 boards on the LAN, HTTP-controlled: Board A `village-fx`
(192.168.1.200, effects hub, `/cmd?do=wake|sleep|tree|rachell|carol|train|play:N|light:N|rinkon|lampson|manual…`,
`/status` plain text), Board B `village-train` (192.168.1.121, `/go?laps=N`, `/stop`, `/status`), WLED `village-lights`
(192.168.1.134, presets 1 Off · 2 Sleepy · 3 Evening · 4 Tree show · 5 Rachell's show).
FamilyHub side: `services/village.py` + `routers/village.py` (`GET /api/village/status`, `POST /api/village/cmd {do}` —
tree|rachell|carol|train|stop|laps1|laps3|wake|sleep|rinkon|rinkoff). Tile on the wall + phone Home pages only while the
boards answer. Voice: "start/stop the train", "tree show", "Rachell's show", "carolers", "village to sleep/wake" (+ a
`village` tool for the AI). Good night / Leaving (`settings.villageWithHouse`) = sleep + manual mode + WLED off; FamilyHub
flips it back to automatic 06:00–16:00 or on I'm home, only if it was the one that paused it (settings key `village_paused`).
Firmware A-2026.11.18d / B-2026.11.16a (the village has NO motion sensors; pir1On defaults 0; random extras also while sleepy, ambSleepy) (18a = 16a + Alex's rink safety timer, trainAuto, manual-mode show end; repeat-sent TSTATION/TDEPART, sound check, net setup on WiFi connect, `manualon`/`manualoff`; see docs/village/README §8b).
Follow the house (A-2026.11.18b+, `village.open_for_evening/close_for_night/on_state/_catch_up`, settings.villageAuto, villageOpenLights): outside lights off->on in the evening (15:00-02:00) -> `/cmd?do=open`; bedtime (display_svc.enter_sleep, Good night, an HA scene/script named go to sleep / good night / bedtime, HA script village_sleep) -> `/cmd?do=close` (lights off, rink off, train stopped); closed stays closed until 6 AM (settings row village_auto). The board's closeHour is the latest it stays open. The TRAIN NEVER RUNS ON ITS OWN (Alex's dogs): trainAuto=0, and nothing automatic in FamilyHub sends /go or do=train. Board IPs in `settings.villageFx` / `villageTrain` (private IPs only). Addresses are also learned live: `village._listen` hears the boards' own UDP 4210 name broadcasts (every 5 s) and `_get` falls back to Board A's /links or the .local names, so a new router / new addresses need no setup (Deco mesh, 192.168.68.x, Nov 23). Board S `village-screen` (Nov 30, `docs/village/firmware/VillageScreen`, README §8e) = a 2.8" ESP32 touchscreen remote that only sends Board A's
existing /cmd and /train commands (Train needs two taps). Village is finished and
snow-covered: **never flash firmware unless Alex asks**; real `secrets.h` never goes in the repo. Board A runs its own
schedule (open 16:00–23:00) + motion wake, so HA/FamilyHub should complement it, not fight it. `manual`/`override` toggle.

## Reminders & notifications
Local events can carry `reminder_minutes`; a notification is queued and the wall
polls `/api/notifications/due` every 30s, showing a banner + (if permitted) a native
browser notification. `/api/notifications/digest` builds a 'here's today' summary.
No external push service — all on the LAN.

## Rewards
Completing a chore with stars credits the assigned person's ledger. Define rewards
with a star cost; redeem draws down the balance. `/api/rewards/balances` shows totals.

## External feeds
Subscribe to any public ICS/webcal URL (sports schedules, golf tee times, school,
trash pickup) via `/api/sources/ics`. Parsed by stdlib, merged into the calendar.

## Hardware / install (decided Nov 2026)
- Wall: Forzola 15.6" touchscreen + **C3 mini PC** (Ubuntu, Xorg, kiosk Chromium). One-shot
  installer `setup/install-kiosk.sh`; walkthrough `docs/first-boot.md`. Screen-off uses
  `xset dpms` (set in `.env` by the installer). `familyhub.service` is a template
  (`__USER__`/`__HOME__`) with `EnvironmentFile=.env`.
- Network watchdog for the wall PC: `setup/install-net-watchdog.sh` (Wi-Fi power saving off + a 2-minute systemd timer that
  pings the router and cycles networking / restarts NetworkManager when it's gone; never reboots; `journalctl -t familyhub-net`).
  Added Nov 18 after the wall's Wi-Fi dropped and stayed down until a power cycle. Spectrum router can't reserve addresses.
- Home Assistant OS on a **second C3**, headless: `docs/home-assistant-setup.md` (HAOS x86
  install, IQ Panel via qolsysgw, Roku, openWakeWord/Whisper/Piper, Wyoming satellite via
  `setup/install-satellite.sh` on the screen box).
- 3D-printed mount: `hardware/familyhub-mount.scad` (C3 cradle, Forzola port-hump clearance,
  optional speaker pocket); parts + print order in `hardware/README.md`.
- Floor plan: `DEFAULT_LAYOUT` in `static/wall.js` is the real house traced in feet
  (1 cell = 1 ft, mirrored, garage right); renderers scale adaptively via `layoutExtent()`.

## Security & ops
- Optional PIN auth: set `FAMILYHUB_PIN` env var -> writes need `X-FH-PIN` header; reads stay open.
  Add `FAMILYHUB_LOCK_READS=1` to gate *reads* too — a login screen (`static/auth.js`,
  `/api/auth/*`) asks for the PIN before any data loads; the static shell stays open so the
  login can render. Constant-time compare + per-IP lockout (empty PIN isn't counted as a guess).
  Use this on any public URL (e.g. Railway). For real exposure prefer Tailscale over the PIN.
- Backups: `python backup.py --keep 14`; systemd timer files included.
- Alarm: nothing disarms or unlocks except the I'm home BUTTON (`/api/ha/mode` passes `tapped=True`). It disarms with the
  typed code, or with no code when Alex turned on `settings.welcomeNoCode` (his choice, Nov 2026). Voice/AI never disarm
  (house_modes.run without tapped). Garage only opens after a successful disarm. House buttons = editable steps in
  settings row `house_modes` (`GET/POST/DELETE /api/ha/modes/{mode}`), built-in sequence when empty. Modes: goodnight,
  morning (wakes the wall + briefing; default disarm -> thermostats back to schedule; `disarm` step allowed only here, same
  tap/code rule), away, welcome.

## Known follow-ups (not yet done)
- Jewish holiday dates are approximate (Hebrew calendar) — swap to a proper lib for precision.
- Vision + weather couldn't be tested against live APIs in the build sandbox (no network);
  they have error guards and degrade gracefully, but first real run should verify them.

## Audit notes (Nov 18, 2026: second audit, all findings fixed)
- Anything shown with innerHTML goes through esc(): `banner()` escapes title and body (email subjects, device names, ESPN text).
  Colours are validated server-side (`color.clean`, #hex only).
- Notifications are spoken through `sayNext` (a queue); only voice-assistant replies call `sayAloud` directly and interrupt.
- Game day: one light celebration at a time (`_FLASH_LOCK`); the status-bar score is held back by gameDelay too (`_held`).
- Each house-watch check runs in its own try (`watch.TICK_ERRORS`, shown in diagnostics).
- Diagnostics never list device_tracker / person / zone / geocoded entities; IPs and URL passwords are blanked.

## Audit notes (Dec 29, 2026: third audit)
- Peak routine (`docs/ha/peak_thermostat.yaml`): each thermostat is marked `["done"]` in `input_text.peak_saved` once it is really back on;
  `peak_active` clears only when both are done (or were off), retried every 5 min for up to 4 h, `continue_on_error` throughout. Tested in a real
  HA engine (pip `homeassistant`, fake climate services) with a thermostat that errors. The Dec 18 "guard switched it off" race did NOT reproduce
  there, so its cause is unproven. `watch._off_tick`: a thermostat switched off 2+ h in a room 2 deg under the schedule's heat -> one push/day.
- `ha_svc.toggle(eid, to)`: pages send what the tap meant (open|close|lock|unlock); it opens only from exactly `closed`, unlocks only from `locked`.
- `ha_svc.voice_block(tile)`: voice/AI refuse scenes, scripts and relay plugs that could unlock, open or disarm (looks inside the scene's config).
- iCloud: dates come back as local time; editing a repeating event changes its title only (day/time -> "use the iPhone Calendar app"); new repeats
  get an RRULE; edits/deletes go to the account the event came from (`source_id`). Reminders: rename / re-date / delete are pushed upstream too,
  and ticking a repeating one moves it on (`handle_rrule=True`). `cache_clear()` runs after a write, and a fetch begun before it is discarded.
- Village `away` lasts across days until I'm home, a disarm (`display_svc.on_alarm` -> `village.came_home`), or a phone home on a later day.
- Alarm.com cameras never go unavailable: `offline_watch._unreachable` reads their `_trouble` sensor (CameraNotReachable). An unavailable panel means
  Alarm.com is down, so outdoor_power stays quiet. Doorbell ignores trouble/person/... sensors and HA restarts.
- Phone app reloads itself on return when it's a new day or the server was updated (`freshCheck`), never over half-typed text.

- Thermostat controls: `FHHome.thermoHTML` (home-shared.js) draws them for both pages; the phone wires them in `renderThermostat`, the wall in
  `openThermo` / `drawThermo` (tap a climate tile). `/api/ha/home` carries `peak` for the peak-hours warning.
- Seasonal effects pause (`paused()`) when nothing is visible; launches must check it too (Dec 31: fireworks piled up behind a dark screen).

## Conventions
- Keep the no-build-step frontend (no React/bundler) — simplicity is the point.
- Never commit secrets: `credentials.json`, `token.json`, `.env`, `ANTHROPIC_API_KEY`.
- Don't break the color resolution chain; route new item types through `services/color.py`.

## Next milestones (in priority order)
1. Connect Google + iCloud so the calendar fills with real events.
2. Vision quick-add: photograph a paper flyer/school schedule → events.
3. Recurring chore engine + weekly auto-reset.
4. Tailscale for off-network phone access (see README).
