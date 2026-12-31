/* Seasonal ambient effects for the wall display.
   Auto-detects the date and renders a subtle canvas animation:
     - Dec (+ snow toggle): falling snow, and a Santa hat on the header
     - Jul 4 / Dec 31-Jan 1: fireworks bursts
     - Oct (Halloween week): drifting bats / falling leaves
     - Spring: occasional falling petals
   Respects prefers-reduced-motion and a settings toggle (effects on/off).
   Lightweight: capped particle counts, pauses when the tab/display sleeps. */
const Seasonal = (() => {
  let canvas, ctx, raf, particles = [], splashes = [], mode = "none", running = false;
  let fireworkTimer = null;
  let intense = false;   // preview / "make it obvious" mode: more + bigger particles
  let forced = null;     // a holiday skin can pin the effect (snow for Christmas, leaves for Thanksgiving)
  const N = (base) => Math.round(base * (intense ? 2.4 : 1));
  const BIG = (r) => intense ? r * 1.8 : r;

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function detect() {
    const n = new Date();
    const m = n.getMonth() + 1, d = n.getDate();
    if ((m === 7 && d === 4) || (m === 12 && d === 31) || (m === 1 && d === 1)) return "fireworks";
    if (m === 12) return "snow";
    if (m === 10 && d >= 24) return "halloween";
    if (m === 3 || m === 4) return "petals";
    if (m === 1 || m === 2) return "snow";
    return "none";
  }

  function setup() {
    canvas = document.getElementById("seasonal");
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.id = "seasonal";
      canvas.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:40;";
      document.body.appendChild(canvas);
    }
    ctx = canvas.getContext("2d");
    resize();
    window.addEventListener("resize", resize);
  }
  function resize() {
    if (!canvas) return;
    canvas.width = window.innerWidth; canvas.height = window.innerHeight;
  }

  // ---- particle factories ----
  function snowflake() {
    return { x: Math.random()*canvas.width, y: -10, r: BIG(2+Math.random()*4),
      sx: -0.5+Math.random(), sy: 0.8+Math.random()*2, o: 0.6+Math.random()*0.4 };
  }
  function petal() {
    const p = snowflake(); p.color = ["#f7c9d9","#ffd9b3","#e7c6ff"][Math.floor(Math.random()*3)];
    p.sy *= 0.7; return p;
  }
  function confetti() {
    const p = snowflake(); p.color = ["#ff6fae","#5bc0eb","#f2c14e","#7cf37c","#b388ff","#ff8a65"][Math.floor(Math.random()*6)]; p.r = BIG(2+Math.random()*3); p.sp = (p.sp||1)*1.4; return p;
  }
  function leaf() {
    const p = snowflake(); p.color = ["#d2691e","#cd853f","#b8860b","#a0522d"][Math.floor(Math.random()*4)];
    p.r = BIG(4+Math.random()*5); p.sy *= 0.8; return p;
  }
  function bat() {
    return { x: Math.random()*canvas.width, y: Math.random()*canvas.height*0.6,
      sx: 1+Math.random()*1.5, sy: -0.3+Math.random()*0.6, flap: Math.random()*6, r: BIG(10+Math.random()*8) };
  }
  // three depths: far drops are thin and faint, near ones long, thick and bright (so rain reads from across the room)
  function raindrop() {
    const z = Math.random() < 0.5 ? 0 : (Math.random() < 0.65 ? 1 : 2);
    return { x: Math.random()*canvas.width, y: Math.random()*-canvas.height, z,
      len: BIG([13, 22, 34][z] + Math.random()*10), sp: [9, 13, 18][z] + (intense?4:0) + Math.random()*5 };
  }
  function fogblob() {
    return { x: Math.random()*canvas.width, y: canvas.height*(0.25+Math.random()*0.7),
      r: BIG(70+Math.random()*130), sp: 0.15+Math.random()*0.4, o: 0.035+Math.random()*0.05 };
  }
  function burst() {
    const cx = canvas.width*(0.2+Math.random()*0.6), cy = canvas.height*(0.15+Math.random()*0.35);
    const hue = Math.floor(Math.random()*360), n = N(50)+Math.floor(Math.random()*30);
    const out = [];
    for (let i=0;i<n;i++){ const a=(Math.PI*2*i)/n, sp=(intense?2:1)+Math.random()*(intense?6:4);
      out.push({ x:cx, y:cy, vx:Math.cos(a)*sp, vy:Math.sin(a)*sp, life:1, hue }); }
    return out;
  }

  let seeded = "";
  function seed() {
    const want = mode + "|" + intense + "|" + canvas.width + "x" + canvas.height;
    if (seeded === want && particles.length) return;      // the same effect is already going: don't start the snow over every minute
    seeded = want;
    particles = [];
    clearInterval(fireworkTimer);   // always reset so switching modes is clean
    if (mode === "snow") for (let i=0;i<N(110);i++) particles.push(snowflake());
    else if (mode === "rain" || mode === "thunder") { for (let i=0;i<N(240);i++) particles.push(raindrop()); splashes = []; }
    else if (mode === "fog") for (let i=0;i<N(14);i++) particles.push(fogblob());
    else if (mode === "petals") for (let i=0;i<N(60);i++) particles.push(petal());
    else if (mode === "leaves") for (let i=0;i<N(40);i++) particles.push(leaf());
    else if (mode === "confetti") for (let i=0;i<N(90);i++) particles.push(confetti());
    else if (mode === "halloween") {
      for (let i=0;i<N(45);i++) particles.push(leaf());
      for (let i=0;i<N(6);i++) particles.push(bat());
    }
    else if (mode === "fireworks") {
      particles.push(...burst());   // one immediately so it's instant
      fireworkTimer = setInterval(()=>{ if (running && !paused() && particles.length < 600) particles.push(...burst());   // none while nothing is drawn: a night of them piled up and buried the wall (Dec 31)
 }, intense ? 450 : 900);
    }
  }

  const paused = () => document.hidden || document.documentElement.classList.contains("fh-hush") || !!document.querySelector("#screenoff.on") || document.body.classList.contains("slideshow");
  function step() {
    if (!running) return;
    // the wall is listening / working out what was said: draw nothing so the speech model gets the processor
    // (or the screen is dark / showing photos: nobody can see it)
    if (paused()) { raf = 0; setTimeout(() => { if (running && !raf) raf = requestAnimationFrame(step); }, 300); return; }
    ctx.clearRect(0,0,canvas.width,canvas.height);

    if (mode === "fireworks") {
      particles = particles.filter(p => p.life > 0);
      particles.forEach(p => {
        p.x += p.vx; p.y += p.vy; p.vy += 0.04; p.life -= 0.010;
        ctx.globalAlpha = Math.max(p.life,0);
        ctx.fillStyle = `hsl(${p.hue},95%,62%)`;
        ctx.beginPath(); ctx.arc(p.x,p.y, intense?3.5:2.2, 0,7); ctx.fill();
      });
      ctx.globalAlpha = 1;
    } else if (mode === "rain" || mode === "thunder") {
      if (mode === "thunder") maybeFlash();
      const light = document.documentElement.getAttribute("data-theme")==="light";
      const W = [1.2, 1.8, 2.6], A = light ? [.32, .48, .65] : [.32, .5, .7];
      const wind = intense ? 3.2 : 2.2;
      // a stormy blue-grey cast over the whole screen
      ctx.fillStyle = light ? "rgba(40,70,110,.04)" : "rgba(30,55,95,.08)"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      // one path per depth (not one per drop): far more drops for the same processor time
      for (let z = 0; z < 3; z++) {
        ctx.strokeStyle = light ? `rgba(60,95,150,${A[z]})` : `rgba(205,225,255,${A[z]})`;
        ctx.lineWidth = W[z] * (intense ? 1.3 : 1); ctx.lineCap = "round";
        ctx.beginPath();
        for (const p of particles) {
          if (p.z !== z) continue;
          p.y += p.sp; p.x += wind * (0.6 + z*0.3);
          if (p.y > canvas.height+20) {
            if (z > 0 && splashes.length < 40 && Math.random() < 0.4) splashes.push({ x: p.x, y: canvas.height - 4 - Math.random()*10, r: 1, life: 1, z });
            p.y = -20 - Math.random()*80; p.x = Math.random()*(canvas.width+200) - 200;
          }
          const dx = wind * (0.6 + z*0.3) * p.len / p.sp;
          ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - dx, p.y - p.len);
        }
        ctx.stroke();
      }
      // little splash rings along the bottom of the screen
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = light ? "rgba(60,95,150,.45)" : "rgba(215,232,255,.5)";
      splashes = splashes.filter(sp => sp.life > 0);
      for (const sp of splashes) {
        sp.r += 0.9 + sp.z*0.5; sp.life -= 0.07;
        ctx.globalAlpha = Math.max(0, sp.life);
        ctx.beginPath(); ctx.ellipse(sp.x, sp.y, sp.r*1.8, sp.r*0.55, 0, Math.PI, 2*Math.PI); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.globalAlpha = 1;
      if (flashAlpha > 0) {
        ctx.globalAlpha = flashAlpha; ctx.fillStyle = "#fff";
        ctx.fillRect(0,0,canvas.width,canvas.height); ctx.globalAlpha = 1; flashAlpha -= 0.06;
      }
    } else if (mode === "fog") {
      const light = document.documentElement.getAttribute("data-theme")==="light";
      particles.forEach(p => {
        p.x += p.sp; if (p.x - p.r > canvas.width) p.x = -p.r;
        ctx.globalAlpha = p.o;
        ctx.fillStyle = light ? "rgba(140,150,165,1)" : "rgba(200,205,215,1)";
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
      });
      ctx.globalAlpha = 1;
    } else if (mode === "halloween") {
      particles.forEach(p => {
        if (p.flap !== undefined) { // bat
          p.x += p.sx; p.y += p.sy + Math.sin(p.x/40)*0.4; p.flap += 0.3;
          if (p.x > canvas.width+20) { p.x = -20; p.y = Math.random()*canvas.height*0.5; }
          drawBat(p);
        } else { fall(p, true); }
      });
    } else {
      particles.forEach(p => fall(p, mode!=="snow"));
    }
    raf = requestAnimationFrame(step);
  }

  function fall(p, colored) {
    p.x += p.sx; p.y += p.sy;
    if (p.y > canvas.height+10) { p.y = -10; p.x = Math.random()*canvas.width; }
    ctx.globalAlpha = p.o ?? 0.7;
    ctx.fillStyle = colored && p.color ? p.color : "rgba(255,255,255,.9)";
    if (document.documentElement.getAttribute("data-theme")==="light" && !p.color)
      ctx.fillStyle = "rgba(150,170,200,.7)"; // snow visible on white
    ctx.beginPath(); ctx.arc(p.x,p.y,p.r,0,7); ctx.fill();
    ctx.globalAlpha = 1;
  }
  function drawBat(p){
    ctx.fillStyle = "rgba(30,20,40,.8)";
    const w = p.r, f = Math.sin(p.flap)*w*0.5;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.quadraticCurveTo(p.x-w, p.y-f, p.x-w*1.6, p.y);
    ctx.quadraticCurveTo(p.x-w, p.y+w*0.3, p.x, p.y+w*0.4);
    ctx.quadraticCurveTo(p.x+w, p.y+w*0.3, p.x+w*1.6, p.y);
    ctx.quadraticCurveTo(p.x+w, p.y-f, p.x, p.y);
    ctx.fill();
  }

  // ---- Santa hat on the header date (December) ----
  function santaHat(on) {
    let hat = document.getElementById("santa-hat");
    if (!on) { if (hat) hat.remove(); return; }
    if (hat) return;
    const date = document.getElementById("date");
    if (!date) return;
    hat = document.createElement("span");
    hat.id = "santa-hat";
    hat.textContent = "🎅";
    hat.style.cssText = "font-size:26px;margin-left:8px;vertical-align:middle;";
    date.appendChild(hat);
  }

  let flashAlpha = 0, nextFlash = 0;
  function maybeFlash() {
    const t = performance.now();
    if (t > nextFlash) { flashAlpha = 0.55; nextFlash = t + 3500 + Math.random()*6000; }
  }

  // Map a WMO weather code (from /api/weather) to an ambient effect.
  function weatherMode(code) {
    if (code == null) return "none";
    if ([71,72,73,74,75,76,77,85,86].includes(code)) return "snow";
    if ([95,96,99].includes(code)) return "thunder";
    if ([51,52,53,54,55,56,57,61,62,63,64,65,66,67,80,81,82].includes(code)) return "rain";
    if ([45,48].includes(code)) return "fog";
    return "none";   // clear / cloudy -> no overlay
  }

  let lastEnabled = true, lastPrefs = {}, previewTimer = null;

  function start(enabled, prefs) {
    lastEnabled = enabled; lastPrefs = prefs || {};
    intense = false;
    clearTimeout(previewTimer);
    setup();
    mode = detect();
    if (lastPrefs[mode] === false) mode = "none";   // this effect turned off
    if (forced && lastPrefs[forced] !== false) mode = forced;
    santaHat(enabled && (new Date().getMonth()===11 || forced === "snow") && lastPrefs.snow !== false);
    if (!enabled || reduced || mode === "none") { stop(); ctx && ctx.clearRect(0,0,canvas.width,canvas.height); return; }
    running = true; seed();
    cancelAnimationFrame(raf); step();
  }
  // Force a specific effect on screen for a few seconds, regardless of date —
  // used by the settings "Preview" buttons so you can see each one in action.
  function preview(which, seconds) {
    clearTimeout(previewTimer);
    setup();
    intense = true;            // over-exaggerate so it's unmistakable
    mode = which;
    santaHat(which === "snow");
    running = true; seed();
    cancelAnimationFrame(raf); step();
    previewTimer = setTimeout(() => start(lastEnabled, lastPrefs), (seconds || 12) * 1000);
  }
  // Drive the overlay from the LIVE weather instead of the date.
  function applyWeather(code, enabled, prefs) {
    lastEnabled = enabled; lastPrefs = prefs || {};
    intense = false; clearTimeout(previewTimer);
    setup();
    mode = enabled ? weatherMode(code) : "none";
    if (mode === "snow" && lastPrefs.snow === false) mode = "none";
    if (forced && lastPrefs[forced] !== false && (mode === "none" || mode === "snow")) mode = forced;   // real rain/fog still wins
    santaHat(enabled && forced === "snow" && lastPrefs.snow !== false);
    if (!enabled || reduced || mode === "none") { stop(); ctx && ctx.clearRect(0,0,canvas.width,canvas.height); return; }
    running = true; seed();
    cancelAnimationFrame(raf); step();
  }

  function stop() {
    running = false; seeded = ""; cancelAnimationFrame(raf); clearInterval(fireworkTimer);
    if (ctx) ctx.clearRect(0,0,canvas.width,canvas.height);
  }

  function force(m) { forced = m || null; }
  return { count: () => particles.length, start, stop, detect, preview, applyWeather, weatherMode, force };
})();
