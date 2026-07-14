const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

let W, H, HORIZON;

function resizeCanvas() {
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = W;
    canvas.height = H;
    HORIZON = H * 0.38;
}
resizeCanvas();
window.addEventListener('resize', resizeCanvas);

let gameState = 'menu';
let currentLevel = 0;
let gameTime = 0;
let raceTime = 0;
let keys = {};

// --- AUDIO ---
let audioCtx = null;
let engineOsc = null;
let musicGain = null;
let musicInterval = null;
let musicPlaying = false;

const melodies = [
    [262, 330, 392, 523, 392, 330, 262, 294],
    [392, 494, 587, 784, 587, 494, 392, 349],
    [523, 659, 784, 1047, 784, 659, 523, 440],
    [330, 415, 494, 659, 494, 415, 330, 294],
    [262, 311, 370, 466, 370, 311, 262, 220]
];

function initAudio() {
    if (audioCtx) return;
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    musicGain = audioCtx.createGain();
    musicGain.gain.value = 0.12;
    musicGain.connect(audioCtx.destination);
}

function playTone(freq, dur, type, vol) {
    if (!audioCtx) initAudio();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type || 'square';
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol || 0.3, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + dur);
    o.connect(g); g.connect(musicGain || audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
}

function playNote(freq, dur, vol) {
    if (!audioCtx) return;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'square';
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol || 0.3, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + dur * 0.9);
    o.connect(g); g.connect(musicGain);
    o.start(); o.stop(audioCtx.currentTime + dur);
}

function startMusic() {
    if (musicPlaying) return;
    initAudio();
    musicPlaying = true;
    let noteIdx = 0;
    musicInterval = setInterval(() => {
        if (!musicPlaying) { clearInterval(musicInterval); return; }
        const mel = melodies[currentLevel] || melodies[0];
        const note = mel[noteIdx % mel.length];
        playNote(note, 0.18, 0.4);
        playNote(note * 0.5, 0.25, 0.2);
        noteIdx++;
    }, 220);
}

function stopMusic() {
    musicPlaying = false;
    if (musicInterval) { clearInterval(musicInterval); musicInterval = null; }
}

function startEngine() {
    if (!audioCtx) initAudio();
    if (engineOsc) return;
    engineOsc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    engineOsc.type = 'sawtooth';
    engineOsc.frequency.value = 60;
    g.gain.value = 0.04;
    engineOsc.connect(g); g.connect(audioCtx.destination);
    engineOsc.start();
}

function updateEngine(speed) {
    if (engineOsc) engineOsc.frequency.value = 50 + speed * 3;
}

function stopEngine() {
    if (engineOsc) { engineOsc.stop(); engineOsc = null; }
}

function playSfx(freq, dur) { playTone(freq, dur, 'square', 0.5); }

// --- TRACK ---
const SEG_LEN = 200;
const DRAW_DIST = 150;
const ROAD_W = 3200;

let track = [];
let trackLen = 0;

function buildTrack(level) {
    track = [];
    const segs = 1200;
    trackLen = segs * SEG_LEN;

    for (let i = 0; i < segs; i++) {
        let curve = 0;
        let hill = 0;
        const t = i / segs;

        if (level === 0) {
            curve = Math.sin(t * Math.PI * 3) * 2;
            hill = Math.sin(t * Math.PI * 5) * 15;
        } else if (level === 1) {
            curve = Math.sin(t * Math.PI * 6) * 4 + Math.cos(t * Math.PI * 2) * 2;
            hill = Math.sin(t * Math.PI * 4) * 20;
        } else if (level === 2) {
            curve = Math.sin(t * Math.PI * 9) * 5;
            hill = Math.sin(t * Math.PI * 7) * 25;
        } else if (level === 3) {
            curve = Math.sin(t * Math.PI * 12) * 6 + Math.cos(t * Math.PI * 8) * 3;
            hill = Math.sin(t * Math.PI * 9) * 30;
        } else {
            curve = Math.sin(t * Math.PI * 15) * 7 + Math.cos(t * Math.PI * 11) * 4;
            hill = Math.sin(t * Math.PI * 10) * 35;
        }

        track.push({ curve, hill, sprites: [] });
    }

    for (let i = 15; i < segs; i += 8 + Math.floor(Math.random() * 12)) {
        track[i].sprites.push({ side: Math.random() > 0.5 ? 1 : -1, type: Math.floor(Math.random() * 4) });
    }
}

// --- PLAYER ---
const player = {
    x: 0,
    speed: 0,
    maxSpeed: 7,
    accel: 0.025,
    decel: 0.018,
    braking: 0.07,
    offroadDecel: 0.35,
    steerSmooth: 0,
    steerTarget: 0,
    steerInertia: 0.88,
    pos: 0,
    laps: 0,
    lapTime: 0,
    bestLap: Infinity
};

// --- AI ---
let aiCars = [];
const AI_COLORS = ['#ff4444', '#44ff44', '#4444ff', '#ffff44', '#ff44ff', '#44ffff', '#ff8800', '#ff2288', '#22ffff'];
let lap2ReinforcementsSpawned = false;

function createAICars(count) {
    aiCars = [];
    for (let i = 0; i < count; i++) {
        aiCars.push({
            pos: Math.random() * 300,
            x: -0.5 + Math.random(),
            speed: 0,
            maxSpeed: 6 + Math.random() * 2.5,
            color: AI_COLORS[i % AI_COLORS.length],
            targetX: 0
        });
    }
}

function spawnReinforcements() {
    for (let i = 0; i < 3; i++) {
        const ahead = player.pos + 600 + Math.random() * 800;
        aiCars.push({
            pos: ahead % trackLen,
            x: -0.4 + Math.random() * 0.8,
            speed: 4 + Math.random() * 2,
            maxSpeed: 6.5 + Math.random() * 2,
            color: AI_COLORS[aiCars.length % AI_COLORS.length],
            targetX: 0
        });
    }
}

// --- PROJECTION ---
function project(coordX, coordY, coordZ) {
    let dz = (coordZ - player.pos) % trackLen;
    if (dz <= 0) dz += trackLen;

    const scale = 120 / dz;
    const screenX = W / 2 + scale * (coordX - player.x) * ROAD_W / 2;
    const screenY = HORIZON + scale * 800 - scale * coordY;
    const screenW = scale * ROAD_W / 2;

    return { x: screenX, y: screenY, w: screenW, scale, dz };
}

function projectCurve(coordX, coordY, coordZ, curveShift) {
    let dz = (coordZ - player.pos) % trackLen;
    if (dz <= 0) dz += trackLen;

    const scale = 120 / dz;
    const screenX = W / 2 + scale * (coordX - player.x) * ROAD_W / 2 + curveShift;
    const screenY = HORIZON + scale * 800 - scale * coordY;
    const screenW = scale * ROAD_W / 2;

    return { x: screenX, y: screenY, w: screenW, scale, dz };
}

function getSegIdx(pos) {
    return Math.floor((pos % trackLen) / SEG_LEN) % track.length;
}

// --- DRAWING ---
function drawQuad(color, x1, y1, x2, y2, x3, y3, x4, y4) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x3, y3);
    ctx.lineTo(x4, y4);
    ctx.fill();
}

function drawSegment3D(n, curveShift) {
    const i = (getSegIdx(player.pos) + n) % track.length;
    const seg = track[i];
    const nextSeg = track[(i + 1) % track.length];

    const z1 = player.pos + n * SEG_LEN;
    const z2 = z1 + SEG_LEN;

    const p1 = projectCurve(0, seg.hill, z1, curveShift);
    const p2 = projectCurve(0, nextSeg.hill, z2, curveShift + seg.curve * 2.5);

    if (!p1 || !p2 || p1.dz <= 0 || p2.dz <= 0) return;
    if (p1.y < HORIZON - 10 || p2.y < HORIZON - 10) return;

    const colors = [
        { road: '#666', grass: '#228B22', rumble: '#ff0000', lane: '#fff' },
        { road: '#887755', grass: '#DAA520', rumble: '#fff', lane: '#ddd' },
        { road: '#557788', grass: '#1a4a5a', rumble: '#00CED1', lane: '#fff' },
        { road: '#664433', grass: '#4a1a1a', rumble: '#DC143C', lane: '#ff0' },
        { road: '#444466', grass: '#1a1a3a', rumble: '#9400D3', lane: '#fff' }
    ];
    const c = colors[currentLevel];
    const alt = Math.floor(i / 3) % 2;

    // Grass
    ctx.fillStyle = alt ? c.grass : '#1a5a1a';
    ctx.fillRect(0, p2.y, W, p1.y - p2.y + 1);

    // Rumble strips
    const rw1 = p1.w * 1.15;
    const rw2 = p2.w * 1.15;
    drawQuad(alt ? c.rumble : '#fff',
        p1.x - rw1, p1.y, p1.x + rw1, p1.y,
        p2.x + rw2, p2.y, p2.x - rw2, p2.y);

    // Road
    drawQuad(c.road,
        p1.x - p1.w, p1.y, p1.x + p1.w, p1.y,
        p2.x + p2.w, p2.y, p2.x - p2.w, p2.y);

    // Lane markings
    if (alt) {
        const lw1 = Math.max(1, p1.w * 0.015);
        const lw2 = Math.max(1, p2.w * 0.015);
        for (let lane = -1; lane <= 1; lane += 2) {
            const lx1 = p1.x + lane * p1.w * 0.5;
            const lx2 = p2.x + lane * p2.w * 0.5;
            drawQuad(c.lane,
                lx1 - lw1, p1.y, lx1 + lw1, p1.y,
                lx2 + lw2, p2.y, lx2 - lw2, p2.y);
        }
    }

    // Finish line
    const finishDist = (trackLen - (player.pos % trackLen));
    if (finishDist < SEG_LEN * DRAW_DIST && Math.abs(finishDist - n * SEG_LEN) < SEG_LEN * 1.5) {
        for (let fx = p2.x - p2.w; fx < p2.x + p2.w; fx += 10) {
            ctx.fillStyle = (Math.floor((fx - p2.x + p2.w) / 10) % 2 === 0) ? '#fff' : '#000';
            ctx.fillRect(fx, p2.y - 2, 10, 4);
        }
    }
}

function drawCarSprite(x, y, w, color, isPlayer) {
    if (w < 3) return;
    const h = w * 0.7;
    const topW = w * 0.72;
    const roofW = w * 0.48;
    const dark = shadeColor(color, -40);
    const darker = shadeColor(color, -60);
    const light = shadeColor(color, 30);

    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.beginPath();
    ctx.ellipse(x, y + 3, w * 0.55, h * 0.08, 0, 0, Math.PI * 2);
    ctx.fill();

    // Left side
    ctx.fillStyle = darker;
    ctx.beginPath();
    ctx.moveTo(x - w / 2, y);
    ctx.lineTo(x - topW / 2, y - h * 0.52);
    ctx.lineTo(x - topW / 2, y - h * 0.78);
    ctx.lineTo(x - w / 2, y - h * 0.35);
    ctx.fill();

    // Right side
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + topW / 2, y - h * 0.52);
    ctx.lineTo(x + topW / 2, y - h * 0.78);
    ctx.lineTo(x + w / 2, y - h * 0.35);
    ctx.fill();

    // Main body
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x - w / 2, y);
    ctx.lineTo(x + w / 2, y);
    ctx.lineTo(x + topW / 2, y - h * 0.52);
    ctx.lineTo(x - topW / 2, y - h * 0.52);
    ctx.fill();

    // Body highlight
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.moveTo(x - topW * 0.3, y - h * 0.5);
    ctx.lineTo(x + topW * 0.3, y - h * 0.5);
    ctx.lineTo(x + topW * 0.2, y - h * 0.45);
    ctx.lineTo(x - topW * 0.2, y - h * 0.45);
    ctx.fill();

    // Hood
    ctx.fillStyle = shadeColor(color, 15);
    ctx.beginPath();
    ctx.moveTo(x - topW / 2, y - h * 0.52);
    ctx.lineTo(x + topW / 2, y - h * 0.52);
    ctx.lineTo(x + roofW / 2, y - h * 0.78);
    ctx.lineTo(x - roofW / 2, y - h * 0.78);
    ctx.fill();

    // Hood vent
    ctx.fillStyle = '#222';
    ctx.fillRect(x - 6, y - h * 0.65, 12, 3);

    // Roof
    ctx.fillStyle = shadeColor(color, 5);
    ctx.beginPath();
    ctx.moveTo(x - roofW / 2, y - h * 0.78);
    ctx.lineTo(x + roofW / 2, y - h * 0.78);
    ctx.lineTo(x + roofW * 0.38, y - h);
    ctx.lineTo(x - roofW * 0.38, y - h);
    ctx.fill();

    // Windshield
    ctx.fillStyle = 'rgba(120,210,255,0.75)';
    ctx.beginPath();
    ctx.moveTo(x - roofW * 0.44, y - h * 0.76);
    ctx.lineTo(x + roofW * 0.44, y - h * 0.76);
    ctx.lineTo(x + roofW * 0.34, y - h * 0.56);
    ctx.lineTo(x - roofW * 0.34, y - h * 0.56);
    ctx.fill();
    // Windshield reflection
    ctx.fillStyle = 'rgba(255,255,255,0.2)';
    ctx.beginPath();
    ctx.moveTo(x - roofW * 0.3, y - h * 0.72);
    ctx.lineTo(x - roofW * 0.1, y - h * 0.72);
    ctx.lineTo(x - roofW * 0.15, y - h * 0.6);
    ctx.lineTo(x - roofW * 0.35, y - h * 0.6);
    ctx.fill();

    // Rear window
    ctx.fillStyle = 'rgba(80,180,230,0.55)';
    ctx.beginPath();
    ctx.moveTo(x - roofW * 0.32, y - h);
    ctx.lineTo(x + roofW * 0.32, y - h);
    ctx.lineTo(x + roofW * 0.38, y - h * 0.82);
    ctx.lineTo(x - roofW * 0.38, y - h * 0.82);
    ctx.fill();

    // Wheels
    ctx.fillStyle = '#0a0a0a';
    ctx.beginPath();
    ctx.ellipse(x - w / 2 - 2, y - h * 0.12, w * 0.06, h * 0.12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + w / 2 + 2, y - h * 0.12, w * 0.06, h * 0.12, 0, 0, Math.PI * 2);
    ctx.fill();
    // Wheel rim
    ctx.fillStyle = '#555';
    ctx.beginPath();
    ctx.ellipse(x - w / 2 - 2, y - h * 0.12, w * 0.03, h * 0.06, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + w / 2 + 2, y - h * 0.12, w * 0.03, h * 0.06, 0, 0, Math.PI * 2);
    ctx.fill();

    // Headlights
    ctx.fillStyle = '#ffffaa';
    ctx.beginPath();
    ctx.ellipse(x - topW * 0.32, y - h * 0.5, 5, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + topW * 0.32, y - h * 0.5, 5, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    // Headlight glow
    ctx.fillStyle = 'rgba(255,255,200,0.3)';
    ctx.beginPath();
    ctx.ellipse(x - topW * 0.32, y - h * 0.5, 8, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + topW * 0.32, y - h * 0.5, 8, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Tail lights
    ctx.fillStyle = '#ff2200';
    ctx.beginPath();
    ctx.ellipse(x - w / 2 + 6, y - 6, 4, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + w / 2 - 6, y - 6, 4, 3, 0, 0, Math.PI * 2);
    ctx.fill();

    // Exhaust
    ctx.fillStyle = '#333';
    ctx.fillRect(x + w * 0.15, y - 3, 8, 4);

    if (isPlayer) {
        ctx.strokeStyle = '#00ff88';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, y - h - 5);
        ctx.lineTo(x - 6, y - h - 12);
        ctx.lineTo(x + 6, y - h - 12);
        ctx.closePath();
        ctx.stroke();
    }
}

function shadeColor(color, percent) {
    const num = parseInt(color.replace('#', ''), 16);
    const amt = Math.round(2.55 * percent);
    const R = Math.max(0, Math.min(255, (num >> 16) + amt));
    const G = Math.max(0, Math.min(255, ((num >> 8) & 0x00FF) + amt));
    const B = Math.max(0, Math.min(255, (num & 0x0000FF) + amt));
    return '#' + (0x1000000 + R * 0x10000 + G * 0x100 + B).toString(16).slice(1);
}

function drawSpriteItem(x, y, w, type, side) {
    if (w < 2) return;
    const offsetX = side * w * 2;

    ctx.save();
    ctx.translate(x + offsetX, y);

    if (type === 0) {
        ctx.fillStyle = '#4a2a0a';
        ctx.fillRect(-w * 0.08, -w * 0.7, w * 0.16, w * 0.7);
        ctx.fillStyle = currentLevel === 0 ? '#228B22' : '#4a6a2a';
        ctx.beginPath();
        ctx.arc(0, -w * 0.85, w * 0.35, 0, Math.PI * 2);
        ctx.fill();
    } else if (type === 1) {
        ctx.fillStyle = '#666';
        ctx.fillRect(-w * 0.08, -w, w * 0.16, w);
        ctx.fillStyle = '#aaa';
        ctx.fillRect(-w * 0.4, -w, w * 0.8, w * 0.12);
    } else if (type === 2) {
        ctx.fillStyle = '#777';
        ctx.beginPath();
        ctx.moveTo(-w * 0.35, 0);
        ctx.lineTo(-w * 0.15, -w * 0.45);
        ctx.lineTo(w * 0.15, -w * 0.35);
        ctx.lineTo(w * 0.35, 0);
        ctx.fill();
    } else {
        ctx.fillStyle = '#8B4513';
        ctx.fillRect(-w * 0.04, -w * 0.7, w * 0.08, w * 0.7);
        ctx.fillStyle = currentLevel === 4 ? '#9400D3' : '#ff0';
        ctx.fillRect(-w * 0.25, -w * 0.8, w * 0.5, w * 0.25);
    }

    ctx.restore();
}

function drawPlayerCar() {
    const baseX = W / 2 + player.x * 80;
    const baseY = H - 30;
    const carW = 120;
    const carH = 85;
    const topW = carW * 0.72;
    const roofW = carW * 0.48;

    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.beginPath();
    ctx.ellipse(baseX, baseY + 6, carW / 2 + 15, 14, 0, 0, Math.PI * 2);
    ctx.fill();

    // Left side
    ctx.fillStyle = '#993300';
    ctx.beginPath();
    ctx.moveTo(baseX - carW / 2, baseY);
    ctx.lineTo(baseX - topW / 2, baseY - carH * 0.52);
    ctx.lineTo(baseX - topW / 2, baseY - carH * 0.78);
    ctx.lineTo(baseX - carW / 2, baseY - carH * 0.35);
    ctx.fill();

    // Right side
    ctx.fillStyle = '#cc5500';
    ctx.beginPath();
    ctx.moveTo(baseX + carW / 2, baseY);
    ctx.lineTo(baseX + topW / 2, baseY - carH * 0.52);
    ctx.lineTo(baseX + topW / 2, baseY - carH * 0.78);
    ctx.lineTo(baseX + carW / 2, baseY - carH * 0.35);
    ctx.fill();

    // Main body
    ctx.fillStyle = '#ff6b00';
    ctx.beginPath();
    ctx.moveTo(baseX - carW / 2, baseY);
    ctx.lineTo(baseX + carW / 2, baseY);
    ctx.lineTo(baseX + topW / 2, baseY - carH * 0.52);
    ctx.lineTo(baseX - topW / 2, baseY - carH * 0.52);
    ctx.fill();

    // Body highlight
    ctx.fillStyle = '#ffaa55';
    ctx.beginPath();
    ctx.moveTo(baseX - topW * 0.3, baseY - carH * 0.5);
    ctx.lineTo(baseX + topW * 0.3, baseY - carH * 0.5);
    ctx.lineTo(baseX + topW * 0.2, baseY - carH * 0.45);
    ctx.lineTo(baseX - topW * 0.2, baseY - carH * 0.45);
    ctx.fill();

    // Hood
    ctx.fillStyle = '#ff8833';
    ctx.beginPath();
    ctx.moveTo(baseX - topW / 2, baseY - carH * 0.52);
    ctx.lineTo(baseX + topW / 2, baseY - carH * 0.52);
    ctx.lineTo(baseX + roofW / 2, baseY - carH * 0.78);
    ctx.lineTo(baseX - roofW / 2, baseY - carH * 0.78);
    ctx.fill();

    // Hood vent
    ctx.fillStyle = '#222';
    ctx.fillRect(baseX - 8, baseY - carH * 0.65, 16, 4);

    // Roof
    ctx.fillStyle = '#dd6600';
    ctx.beginPath();
    ctx.moveTo(baseX - roofW / 2, baseY - carH * 0.78);
    ctx.lineTo(baseX + roofW / 2, baseY - carH * 0.78);
    ctx.lineTo(baseX + roofW * 0.38, baseY - carH);
    ctx.lineTo(baseX - roofW * 0.38, baseY - carH);
    ctx.fill();

    // Windshield
    ctx.fillStyle = 'rgba(120,210,255,0.75)';
    ctx.beginPath();
    ctx.moveTo(baseX - roofW * 0.44, baseY - carH * 0.76);
    ctx.lineTo(baseX + roofW * 0.44, baseY - carH * 0.76);
    ctx.lineTo(baseX + roofW * 0.34, baseY - carH * 0.56);
    ctx.lineTo(baseX - roofW * 0.34, baseY - carH * 0.56);
    ctx.fill();
    // Windshield reflection
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.beginPath();
    ctx.moveTo(baseX - roofW * 0.3, baseY - carH * 0.72);
    ctx.lineTo(baseX - roofW * 0.1, baseY - carH * 0.72);
    ctx.lineTo(baseX - roofW * 0.15, baseY - carH * 0.6);
    ctx.lineTo(baseX - roofW * 0.35, baseY - carH * 0.6);
    ctx.fill();

    // Rear window
    ctx.fillStyle = 'rgba(80,180,230,0.55)';
    ctx.beginPath();
    ctx.moveTo(baseX - roofW * 0.32, baseY - carH);
    ctx.lineTo(baseX + roofW * 0.32, baseY - carH);
    ctx.lineTo(baseX + roofW * 0.38, baseY - carH * 0.82);
    ctx.lineTo(baseX - roofW * 0.38, baseY - carH * 0.82);
    ctx.fill();

    // Wheels
    ctx.fillStyle = '#0a0a0a';
    ctx.beginPath();
    ctx.ellipse(baseX - carW / 2 - 4, baseY - 16, 10, 18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(baseX + carW / 2 + 4, baseY - 16, 10, 18, 0, 0, Math.PI * 2);
    ctx.fill();
    // Wheel rim
    ctx.fillStyle = '#666';
    ctx.beginPath();
    ctx.ellipse(baseX - carW / 2 - 4, baseY - 16, 5, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(baseX + carW / 2 + 4, baseY - 16, 5, 9, 0, 0, Math.PI * 2);
    ctx.fill();

    // Headlights
    ctx.fillStyle = '#ffffaa';
    ctx.beginPath();
    ctx.ellipse(baseX - topW * 0.32, baseY - carH * 0.5, 7, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(baseX + topW * 0.32, baseY - carH * 0.5, 7, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    // Headlight glow
    ctx.fillStyle = 'rgba(255,255,200,0.3)';
    ctx.beginPath();
    ctx.ellipse(baseX - topW * 0.32, baseY - carH * 0.5, 12, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(baseX + topW * 0.32, baseY - carH * 0.5, 12, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    // Tail lights
    ctx.fillStyle = '#ff2200';
    ctx.beginPath();
    ctx.ellipse(baseX - carW / 2 + 8, baseY - 8, 5, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(baseX + carW / 2 - 8, baseY - 8, 5, 4, 0, 0, Math.PI * 2);
    ctx.fill();

    // Exhaust pipes
    ctx.fillStyle = '#333';
    ctx.fillRect(baseX + carW * 0.12, baseY - 4, 10, 5);
    ctx.fillRect(baseX + carW * 0.12 + 12, baseY - 4, 10, 5);

    // Front bumper
    ctx.fillStyle = '#444';
    ctx.beginPath();
    ctx.moveTo(baseX - topW / 2 - 4, baseY - carH * 0.52);
    ctx.lineTo(baseX + topW / 2 + 4, baseY - carH * 0.52);
    ctx.lineTo(baseX + topW / 2, baseY - carH * 0.47);
    ctx.lineTo(baseX - topW / 2, baseY - carH * 0.47);
    ctx.fill();

    // Racing stripe
    ctx.fillStyle = 'rgba(255,255,255,0.2)';
    ctx.beginPath();
    ctx.moveTo(baseX - 6, baseY);
    ctx.lineTo(baseX + 6, baseY);
    ctx.lineTo(baseX + 5, baseY - carH);
    ctx.lineTo(baseX - 5, baseY - carH);
    ctx.fill();
}

// --- UPDATE ---
function updatePlayer() {
    const seg = track[getSegIdx(player.pos)];
    const ratio = player.speed / player.maxSpeed;

    // Steering with inertia for smooth turns
    let steerInput = 0;
    if (keys['ArrowLeft']) steerInput = -1;
    if (keys['ArrowRight']) steerInput = 1;

    player.steerTarget += (steerInput - player.steerTarget) * (1 - player.steerInertia);
    player.steerSmooth += (player.steerTarget - player.steerSmooth) * 0.12;

    // Speed-based steering: slower at high speed, stronger at low speed
    const speedSteerFactor = 1.0 - ratio * 0.45;
    player.x += player.steerSmooth * speedSteerFactor * 0.03;

    // Road curves push player off-center (centrifugal effect)
    player.x += seg.curve * ratio * 0.012;
    player.x = Math.max(-2.5, Math.min(2.5, player.x));

    // Grass: cap speed at 72% of max (28% reduction)
    if (Math.abs(player.x) > 1) {
        player.speed = Math.min(player.speed, player.maxSpeed * 0.72);
    }

    if (keys['ArrowUp']) player.speed += player.accel;
    else if (keys['ArrowDown']) player.speed -= player.braking;
    else player.speed -= player.decel;

    player.speed = Math.max(0, Math.min(player.maxSpeed, player.speed));
    player.pos += player.speed * SEG_LEN * 0.04;
    updateEngine(player.speed);

    if (player.pos > trackLen && player.laps < 2) {
        if (player.pos > trackLen * (player.laps + 1)) {
            player.laps++;
            player.pos -= trackLen;
            if (player.lapTime < player.bestLap) player.bestLap = player.lapTime;
            player.lapTime = 0;
            playSfx(660, 0.1);
            // Lap 2: spawn 3 AI ahead if player overtook anyone
            if (player.laps === 1 && !lap2ReinforcementsSpawned) {
                let overtaken = 0;
                for (const c of aiCars) {
                    let rel = c.pos - player.pos;
                    if (rel < 0) rel += trackLen;
                    if (rel > trackLen / 2) overtaken++;
                }
                if (overtaken > 0) {
                    spawnReinforcements();
                }
                lap2ReinforcementsSpawned = true;
            }
        }
    }

    if (player.laps >= 2) {
        gameState = 'raceComplete';
        stopEngine();
        stopMusic();
        playSfx(523, 0.1); playSfx(659, 0.1); playSfx(784, 0.1); playSfx(1047, 0.3);
    }

    player.lapTime += 1 / 60;
}

function updateAI() {
    for (const car of aiCars) {
        const seg = track[getSegIdx(car.pos)];
        const target = car.maxSpeed * (0.6 + 0.4 * Math.sin(car.pos * 0.0005 + car.x * 5));
        car.speed += (target - car.speed) * 0.02;

        car.x += seg.curve * (car.speed / car.maxSpeed) * 0.006;
        if (car.x > 0.9) car.x -= 0.015;
        if (car.x < -0.9) car.x += 0.015;
        // AI grass penalty
        if (Math.abs(car.x) > 1) {
            car.speed -= 0.25;
        }
        if (Math.random() < 0.003) car.targetX = -0.6 + Math.random() * 1.2;
        car.x += (car.targetX - car.x) * 0.015;

        car.pos += car.speed * SEG_LEN * 0.04;
        if (car.pos > trackLen) car.pos -= trackLen;

        const dx = (player.x - car.x) * ROAD_W / 2;
        const dz = Math.abs(player.pos - car.pos);
        if (Math.abs(dx) < 80 && dz < 60) {
            player.speed *= 0.5;
            car.speed *= 0.7;
        }

        // Rubber-band: AI behind player gets a speed boost
        let rel = car.pos - player.pos;
        if (rel < 0) rel += trackLen;
        if (rel > trackLen / 2) {
            // AI is behind player — accelerate to catch up
            car.speed += 0.04;
        }
    }
}

function update() {
    if (gameState !== 'playing') return;
    gameTime++;
    raceTime += 1 / 60;
    updatePlayer();
    updateAI();
}

// --- DRAW ---
function draw() {
    ctx.clearRect(0, 0, W, H);

    // Sky
    const skyColors = ['#1a4a1a', '#4a3a1a', '#1a3a5a', '#4a1a1a', '#1a1a3a'];
    const skyGrad = ctx.createLinearGradient(0, 0, 0, HORIZON);
    skyGrad.addColorStop(0, skyColors[currentLevel]);
    skyGrad.addColorStop(1, '#000');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, HORIZON);

    // Ground base
    const grassColors = ['#1a5a1a', '#5a4a2a', '#1a3a4a', '#3a1a1a', '#1a1a3a'];
    ctx.fillStyle = grassColors[currentLevel];
    ctx.fillRect(0, HORIZON, W, H - HORIZON);

    if (gameState === 'menu') { drawMenu(); return; }

    // Stars
    if (currentLevel === 4) {
        ctx.fillStyle = '#fff';
        for (let i = 0; i < 60; i++) {
            const sx = (i * 137 + gameTime * 0.05) % W;
            const sy = (i * 97) % (HORIZON - 20);
            ctx.fillRect(sx, sy, 1 + (i % 2), 1 + (i % 2));
        }
    }

    // Draw track segments — precompute curve offsets, then draw far-to-near
    const curveOffsets = new Float32Array(DRAW_DIST + 1);
    curveOffsets[0] = 0;
    for (let n = 1; n <= DRAW_DIST; n++) {
        const i = (getSegIdx(player.pos) + n) % track.length;
        curveOffsets[n] = curveOffsets[n - 1] + track[i].curve;
    }
    for (let n = DRAW_DIST; n > 0; n--) {
        drawSegment3D(n, curveOffsets[n]);
    }

    // Draw sprites and AI cars
    const items = [];

    for (let n = DRAW_DIST; n > 0; n--) {
        const i = (getSegIdx(player.pos) + n) % track.length;
        const seg = track[i];
        const z = player.pos + n * SEG_LEN;
        const p = projectCurve(0, seg.hill, z, curveOffsets[n]);

        if (p && p.dz > 0 && p.y > HORIZON) {
            for (const sp of seg.sprites) {
                items.push({ type: 'sprite', x: p.x, y: p.y, w: p.w, spriteType: sp.type, side: sp.side, dist: n });
            }
        }
    }

    for (const car of aiCars) {
        let rel = car.pos - player.pos;
        if (rel < 0) rel += trackLen;
        if (rel < SEG_LEN * DRAW_DIST) {
            const si = getSegIdx(car.pos);
            // Find curve offset for this car's distance
            const carN = Math.floor(rel / SEG_LEN);
            const cShift = carN <= DRAW_DIST ? curveOffsets[Math.min(carN, DRAW_DIST)] : curveOffsets[DRAW_DIST];
            const p = projectCurve(car.x, track[si].hill, car.pos, cShift);
            if (p && p.dz > 0 && p.y > HORIZON) {
                items.push({ type: 'car', x: p.x, y: p.y, w: p.w, color: car.color, isPlayer: false, dist: rel });
            }
        }
    }

    items.sort((a, b) => b.dist - a.dist);

    for (const item of items) {
        if (item.type === 'car') drawCarSprite(item.x, item.y, item.w * 0.7, item.color, item.isPlayer);
        else drawSpriteItem(item.x, item.y, item.w, item.spriteType, item.side);
    }

    // Player car on top
    drawPlayerCar();

    drawHUD();
}

function drawMenu() {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);

    const cy = H / 2;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ff6b00';
    ctx.font = `bold ${Math.min(52, W * 0.06)}px Arial`;
    ctx.fillText('TROLL RACING', W / 2, cy - 100);

    ctx.fillStyle = '#00ff88';
    ctx.font = `${Math.min(22, W * 0.025)}px Arial`;
    ctx.fillText('RETRO EDITION', W / 2, cy - 65);

    const names = ['Zielona Łąka', 'Pustynia', 'Lodowa Góra', 'Wulkan', 'Kosmos'];
    const cols = ['#228B22', '#DAA520', '#00CED1', '#DC143C', '#9400D3'];
    for (let i = 0; i < 5; i++) {
        ctx.fillStyle = cols[i];
        ctx.font = `${Math.min(16, W * 0.018)}px Arial`;
        ctx.fillText(`L${i + 1}: ${names[i]}`, W / 2, cy - 10 + i * 28);
    }

    ctx.fillStyle = '#fff';
    ctx.font = `${Math.min(20, W * 0.023)}px Arial`;
    ctx.fillText('Naciśnij SPACE', W / 2, cy + 160);

    ctx.font = `${Math.min(14, W * 0.016)}px Arial`;
    ctx.fillStyle = '#888';
    ctx.fillText('↑ Przyspiesz | ↓ Hamuj | ← → Skręcaj', W / 2, cy + 190);
}

function drawHUD() {
    let pos = 1;
    for (const c of aiCars) { if (c.pos > player.pos) pos++; }

    const names = ['ZIELONA ŁĄKA', 'PUSTYNIA', 'LODOWA GÓRA', 'WULKAN', 'KOSMOS'];
    const s = Math.min(W / 900, H / 550);

    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(0, 0, W, 52 * s);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#00ff88';
    ctx.font = `bold ${26 * s}px Courier New`;
    ctx.fillText(`${pos}/${aiCars.length + 1}`, 15, 38 * s);

    ctx.fillStyle = '#fff';
    ctx.font = `${15 * s}px Courier New`;
    ctx.fillText(`L${currentLevel + 1}: ${names[currentLevel]}`, 100 * s, 22 * s);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ff6b00';
    ctx.font = `bold ${18 * s}px Courier New`;
    ctx.fillText(`LAP ${Math.min(player.laps + 1, 3)}/3`, W / 2, 20 * s);

    ctx.fillStyle = '#888';
    ctx.font = `${13 * s}px Courier New`;
    ctx.fillText(`Best: ${player.bestLap < Infinity ? player.bestLap.toFixed(1) + 's' : '--'}`, W / 2, 42 * s);

    ctx.textAlign = 'right';
    const kmh = Math.floor(player.speed * 15);
    ctx.fillStyle = kmh > 140 ? '#ff4444' : '#fff';
    ctx.font = `bold ${30 * s}px Courier New`;
    ctx.fillText(`${kmh} km/h`, W - 15 * s, 35 * s);

    const barW = 140 * s;
    ctx.fillStyle = '#333';
    ctx.fillRect(W - 15 * s - barW, 42 * s, barW, 6 * s);
    ctx.fillStyle = kmh > 160 ? '#ff4444' : '#00ff88';
    ctx.fillRect(W - 15 * s - barW, 42 * s, barW * (player.speed / player.maxSpeed), 6 * s);

    const mmX = 12 * s, mmY = 60 * s, mmW = 70 * s, mmH = 70 * s;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(mmX, mmY, mmW, mmH);
    ctx.strokeStyle = '#555';
    ctx.lineWidth = 1;
    ctx.strokeRect(mmX, mmY, mmW, mmH);

    ctx.fillStyle = '#ff6b00';
    ctx.beginPath();
    ctx.arc(mmX + mmW / 2 + player.x * 10, mmY + mmH / 2, 3, 0, Math.PI * 2);
    ctx.fill();

    for (const c of aiCars) {
        let rel = c.pos - player.pos;
        if (rel < -trackLen / 2) rel += trackLen;
        if (rel > trackLen / 2) rel -= trackLen;
        const cx = mmX + mmW / 2 + c.x * 10;
        const cy = mmY + mmH / 2 + (rel / trackLen) * mmH;
        if (cy > mmY && cy < mmY + mmH) {
            ctx.fillStyle = c.color;
            ctx.beginPath();
            ctx.arc(cx, cy, 2, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    if (gameState === 'raceComplete') {
        ctx.fillStyle = 'rgba(0,0,0,0.85)';
        ctx.fillRect(0, 0, W, H);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#00ff88';
        ctx.font = `bold ${Math.min(44, W * 0.05)}px Arial`;
        ctx.fillText('WYŚCIG UKOŃCZONY!', W / 2, H / 2 - 50);
        ctx.fillStyle = '#fff';
        ctx.font = `${Math.min(22, W * 0.025)}px Arial`;
        ctx.fillText(`Czas: ${raceTime.toFixed(1)}s  |  Pozycja: ${pos}/${aiCars.length + 1}`, W / 2, H / 2 + 5);
        ctx.fillStyle = '#aaa';
        ctx.font = `${Math.min(18, W * 0.02)}px Arial`;
        ctx.fillText('SPACE - nowy wyścig', W / 2, H / 2 + 50);
    }
}

// --- INPUT ---
document.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (e.code === 'Space') {
        if (gameState === 'menu' || gameState === 'raceComplete') {
            initAudio();
            startRace();
        }
    }
});

document.addEventListener('keyup', (e) => { keys[e.code] = false; });

function startRace() {
    buildTrack(currentLevel);
    createAICars(3 + currentLevel);
    player.x = 0;
    player.speed = 0;
    player.pos = 0;
    player.laps = 0;
    player.lapTime = 0;
    player.bestLap = Infinity;
    raceTime = 0;
    gameTime = 0;
    gameState = 'playing';
    startEngine();
    startMusic();
}

function gameLoop() {
    update();
    draw();
    requestAnimationFrame(gameLoop);
}

gameLoop();
