// Painted textures for the Tower scene (mock art, drawn in code). Each texture is painted once with the Canvas 2D API
// (gradients, glows, highlights) at ZOOM× resolution, so it stays sharp when the camera zooms into a room.
// Colours follow the town's Magic Tower (lavender stone, pink trim, warm lantern light, a moon on top).
// Real art can replace any key below with an image of the same size: see docs/design/TOWER_SCENE.md.
import type Phaser from 'phaser';
import { ZOOM } from '../../app/view';

/** world sizes of the painted pieces */
export const ART = {
  room: { w: 560, h: 250 },
  shell: { w: 596, h: 250 },
  win: { w: 110, h: 150 },
  roof: { w: 720, h: 440 },
  ground: { w: 3000, h: 260 },
  grave: { w: 40, h: 50 },
};
/** room features the scene places things on (x from the room's left wall, y from its top) */
export const ROOM = {
  floorY: 216,
  door: { x: 128, w: 58, h: 118 },
  lanterns: [178, 404].map((x) => ({ x, y: 78 })),
  window: { x: 300, y: 26, w: 76, h: 98 },
  graves: [32, 62, 92],
};

type Ctx = CanvasRenderingContext2D;

/** the Tower's four zones of 5 floors (the story's zone intros, the zone music): each has its own room look */
export const TOWER_ZONES = ['garden', 'gate', 'lanterns', 'summit'] as const;
export type TowerZone = (typeof TOWER_ZONES)[number];
export const zoneOf = (floor: number): TowerZone => TOWER_ZONES[Math.max(0, Math.min(3, Math.floor((floor - 1) / 5)))];
type RGB = [number, number, number];

/**
 * A zone's look inside the rooms (where the fights play) and on the fight's team panel. The outside of the tower
 * (sky, walls, roof) keeps its own colours by height (towerTone); these only change the rooms, so a fight stays bright.
 * Boss floors (F5, F10, F15, F20) take the zone's darker wall and red-and-gold banners and rug.
 */
export interface RoomLook {
  wall: [string, string];
  bossWall: [string, string];
  brick: RGB;
  bossBrick: RGB;
  brickSize: [number, number];
  sky: [string, string];
  frame: [string, string, string];
  banner: [string, string];
  emblem: string;
  lampGlow: string;
  lamp: [string, string];
  floor: [string, string];
  rug: string;
  rugTrim: string;
  pillar: [string, string, string];
  fence: string;
  vignette: string;
  /** scene colours: lantern flame and halo, the floor heading, the team panel strip, its line, a card, a card's edge */
  flame: number;
  halo: number;
  head: string;
  panel: number;
  panelLine: number;
  card: number;
  cardLine: number;
}
export const ROOM_LOOKS: Record<TowerZone, RoomLook> = {
  // F1-5: an overgrown garden hall: mossy green stone, a teal night, fireflies, flowers on the vines
  garden: {
    wall: ['#4a7d60', '#24463a'], bossWall: ['#4e3a4e', '#241626'], brick: [86, 136, 104], bossBrick: [98, 70, 92], brickSize: [56, 26],
    sky: ['#123344', '#3f7a86'], frame: ['#8cc4a0', '#5e9474', '#a6d8b4'], banner: ['#6fbf8c', '#b8f0c8'], emblem: '#fff4e4',
    lampGlow: 'rgba(205,255,150,A)', lamp: ['#f2ffc8', '#a8e070'], floor: ['#7a6a42', '#4a4024'], rug: '#3e7a5a', rugTrim: '#f6b8d6',
    pillar: ['#4f8a66', '#7cb894', '#3f7454'], fence: '#2e5040', vignette: '8,26,18',
    flame: 0xf4ffd0, halo: 0x9be070, head: '#d8ffd0', panel: 0x0b1a13, panelLine: 0x9be070, card: 0x163126, cardLine: 0x4f8a66,
  },
  // F6-10: the stone gate: big grey blocks, torches, chains, war banners, flagstones
  gate: {
    wall: ['#4c4c5c', '#24242e'], bossWall: ['#4a3236', '#20141a'], brick: [92, 92, 106], bossBrick: [96, 70, 74], brickSize: [72, 34],
    sky: ['#141826', '#3a4058'], frame: ['#9a9aae', '#6a6a7e', '#b0b0c2'], banner: ['#7a3030', '#a84040'], emblem: '#e0c080',
    lampGlow: 'rgba(255,150,70,A)', lamp: ['#ffd080', '#ff7a30'], floor: ['#5a5a66', '#33333d'], rug: '#5a2a2a', rugTrim: '#c0a060',
    pillar: ['#5c5c6e', '#82829a', '#4a4a5a'], fence: '#2c2c36', vignette: '8,8,14',
    flame: 0xffe0a0, halo: 0xff7a30, head: '#ffd6a0', panel: 0x111116, panelLine: 0xc0a060, card: 0x23232c, cardLine: 0x6a6a80,
  },
  // F11-15: the lantern hall: red lacquer and gold, a string of paper lanterns, a red moon, falling petals
  lanterns: {
    wall: ['#5a2232', '#2a0e18'], bossWall: ['#3e1220', '#16060c'], brick: [118, 48, 62], bossBrick: [86, 30, 44], brickSize: [56, 26],
    sky: ['#2a0f2a', '#6a2a4a'], frame: ['#d4a85a', '#9a7232', '#e8c070'], banner: ['#c23a48', '#e85a60'], emblem: '#ffd56b',
    lampGlow: 'rgba(255,120,90,A)', lamp: ['#ffd0a0', '#ff5a4a'], floor: ['#5a2a1e', '#2e140e'], rug: '#8e1f3a', rugTrim: '#ffd56b',
    pillar: ['#8a2a30', '#b8443e', '#6a1e26'], fence: '#3a1418', vignette: '20,4,10',
    flame: 0xffe0c0, halo: 0xff5a4a, head: '#ffd0b0', panel: 0x1a0a10, panelLine: 0xff7a6a, card: 0x3a1620, cardLine: 0x9a3a48,
  },
  // F16-20: the moon summit: silver-blue marble, a big moon in the window, stars on the walls
  summit: {
    wall: ['#2c3266', '#10132e'], bossWall: ['#3a2450', '#140a22'], brick: [84, 92, 150], bossBrick: [96, 64, 120], brickSize: [64, 30],
    sky: ['#0a0c26', '#2a3a8a'], frame: ['#d0d8ff', '#8a94c8', '#e6ecff'], banner: ['#c8d0ff', '#ffffff'], emblem: '#ffd56b',
    lampGlow: 'rgba(170,200,255,A)', lamp: ['#ffffff', '#a8c0ff'], floor: ['#6a70a0', '#3a3e66'], rug: '#3a3e8e', rugTrim: '#ffd56b',
    pillar: ['#9aa4d8', '#d0d8ff', '#7a84b8'], fence: '#2a2e5a', vignette: '4,6,24',
    flame: 0xffffff, halo: 0x9ab8ff, head: '#e6ecff', panel: 0x0a0c1e, panelLine: 0xc8d0ff, card: 0x1a1e3e, cardLine: 0x6a74b8,
  },
};

function seeded(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function paint(scene: Phaser.Scene, key: string, w: number, h: number, draw: (c: Ctx) => void) {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, Math.ceil(w * ZOOM), Math.ceil(h * ZOOM));
  if (!tex) return;
  const c = tex.getContext();
  c.scale(ZOOM, ZOOM);
  draw(c);
  tex.refresh();
}

function rr(c: Ctx, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
}

function arch(c: Ctx, x: number, y: number, w: number, h: number) {
  c.beginPath();
  c.moveTo(x, y + h);
  c.lineTo(x, y + w / 2);
  c.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0);
  c.lineTo(x + w, y + h);
  c.closePath();
}

function glow(c: Ctx, x: number, y: number, r: number, color: string, a: number) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color.replace('A', String(a)));
  g.addColorStop(1, color.replace('A', '0'));
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
}

/** stone bricks with a little colour variation, a top highlight and a bottom shadow */
function bricks(c: Ctx, x0: number, y0: number, w: number, h: number, bw: number, bh: number, base: [number, number, number], rnd: () => number) {
  for (let y = y0, row = 0; y < y0 + h; y += bh, row++) {
    for (let x = x0 - (row % 2 ? bw / 2 : 0); x < x0 + w; x += bw) {
      const v = (rnd() - 0.5) * 18;
      const [r, g, b] = base.map((k) => Math.max(0, Math.min(255, k + v)));
      const bx = Math.max(x0, x + 1.5);
      const bwid = Math.min(x0 + w, x + bw - 1.5) - bx;
      if (bwid <= 2) continue;
      c.fillStyle = `rgb(${r},${g},${b})`;
      rr(c, bx, y + 1.5, bwid, bh - 3, 3);
      c.fill();
      c.fillStyle = 'rgba(255,255,255,0.07)';
      c.fillRect(bx + 2, y + 2, bwid - 4, 2);
      c.fillStyle = 'rgba(0,0,0,0.16)';
      c.fillRect(bx + 2, y + bh - 4.5, bwid - 4, 2);
    }
  }
}

function moon(c: Ctx, x: number, y: number, r: number) {
  glow(c, x, y, r * 2.6, 'rgba(255,233,160,A)', 0.35);
  c.fillStyle = '#ffe9a3';
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = 'rgba(214,180,110,0.35)';
  c.beginPath();
  c.arc(x - r * 0.3, y - r * 0.2, r * 0.22, 0, Math.PI * 2);
  c.arc(x + r * 0.35, y + r * 0.3, r * 0.15, 0, Math.PI * 2);
  c.fill();
}

function bunnyFace(c: Ctx, x: number, y: number, s: number, color: string) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x - s * 0.35, y - s * 0.9, s * 0.18, s * 0.5, -0.15, 0, Math.PI * 2);
  c.ellipse(x + s * 0.35, y - s * 0.9, s * 0.18, s * 0.5, 0.15, 0, Math.PI * 2);
  c.fill();
  c.beginPath();
  c.ellipse(x, y, s * 0.62, s * 0.5, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#3a2b48';
  c.beginPath();
  c.arc(x - s * 0.22, y - s * 0.05, s * 0.07, 0, Math.PI * 2);
  c.arc(x + s * 0.22, y - s * 0.05, s * 0.07, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#ff9cc2';
  c.beginPath();
  c.arc(x, y + s * 0.12, s * 0.06, 0, Math.PI * 2);
  c.fill();
}

function flower(c: Ctx, x: number, y: number, r: number, color: string) {
  c.fillStyle = color;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    c.beginPath();
    c.arc(x + Math.cos(a) * r, y + Math.sin(a) * r, r * 0.8, 0, Math.PI * 2);
    c.fill();
  }
  c.fillStyle = '#ffe08a';
  c.beginPath();
  c.arc(x, y, r * 0.6, 0, Math.PI * 2);
  c.fill();
}

function vine(c: Ctx, x: number, y: number, len: number, rnd: () => number) {
  c.strokeStyle = '#4f7a46';
  c.lineWidth = 2.4;
  c.beginPath();
  c.moveTo(x, y);
  let cx = x;
  for (let t = 0; t < len; t += 8) {
    cx += Math.sin(t * 0.15) * 2.5;
    c.lineTo(cx, y + t);
  }
  c.stroke();
  for (let t = 6; t < len; t += 11) {
    const lx = x + Math.sin(t * 0.15) * 4;
    c.fillStyle = rnd() < 0.5 ? '#6b9a5a' : '#5a8a4c';
    c.beginPath();
    c.ellipse(lx + (t % 22 ? 5 : -5), y + t, 5, 2.6, t % 22 ? 0.5 : -0.5, 0, Math.PI * 2);
    c.fill();
    if (rnd() < 0.3) flower(c, lx, y + t + 3, 2.2, rnd() < 0.5 ? '#f6b8d6' : '#ffd0e4');
  }
}

/** each zone's own props on the back wall (drawn over the bricks, under the floor) */
function zoneDecor(c: Ctx, zone: TowerZone, boss: boolean, rnd: () => number) {
  const { w } = ART.room;
  if (zone === 'garden') {
    // more vines with flowers, and fireflies
    for (const x of [96, 210, 392, 520]) vine(c, x, 14, 40 + rnd() * 60, rnd);
    for (let i = 0; i < 14; i++) {
      const x = 20 + rnd() * (w - 40);
      const y = 30 + rnd() * (ROOM.floorY - 60);
      glow(c, x, y, 7, 'rgba(210,255,140,A)', 0.55);
      c.fillStyle = '#f4ffd0';
      c.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
    }
  } else if (zone === 'gate') {
    // chains hanging from the beam, cracks in the stone, a shield on the wall
    for (const x of [70, 500]) {
      c.strokeStyle = '#1e1e26';
      c.lineWidth = 2;
      for (let y = 16; y < 120; y += 9) {
        c.beginPath();
        c.ellipse(x + (((y / 9) | 0) % 2 ? 1 : -1), y + 4, 2.6, 4.4, 0, 0, Math.PI * 2);
        c.stroke();
      }
    }
    c.strokeStyle = 'rgba(10,10,16,0.55)';
    c.lineWidth = 1.4;
    for (const [x0, y0] of [[200, 40], [430, 90], [60, 140]] as const) {
      c.beginPath();
      c.moveTo(x0, y0);
      let x = x0;
      for (let y = y0; y < y0 + 46; y += 8) {
        x += (rnd() - 0.5) * 10;
        c.lineTo(x, y);
      }
      c.stroke();
    }
    for (const sx of [430]) {
      c.fillStyle = boss ? '#7a2a2a' : '#5a5a6e';
      c.beginPath();
      c.moveTo(sx - 18, 120);
      c.lineTo(sx + 18, 120);
      c.lineTo(sx + 18, 140);
      c.quadraticCurveTo(sx, 166, sx - 18, 140);
      c.closePath();
      c.fill();
      c.strokeStyle = '#c0a060';
      c.lineWidth = 2;
      c.stroke();
    }
  } else if (zone === 'lanterns') {
    // a gold trim line and a string of round paper lanterns under the beam, a few falling petals
    c.fillStyle = '#c9a36a';
    c.fillRect(0, 22, w, 2);
    c.strokeStyle = '#2a0e14';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(0, 26);
    c.quadraticCurveTo(w / 2, 46, w, 26);
    c.stroke();
    for (let i = 1; i < 9; i++) {
      const x = (i / 9) * w;
      const y = 26 + Math.sin((i / 9) * Math.PI) * 20 + 4;
      glow(c, x, y + 8, 20, 'rgba(255,110,80,A)', 0.35);
      c.fillStyle = i % 2 ? '#e8463c' : '#ff7a4a';
      c.beginPath();
      c.ellipse(x, y + 8, 7, 9, 0, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#ffd56b';
      c.fillRect(x - 4, y - 1, 8, 2);
      c.fillRect(x - 4, y + 16, 8, 2);
    }
    for (let i = 0; i < 12; i++) flower(c, 20 + rnd() * (w - 40), 60 + rnd() * (ROOM.floorY - 90), 1.4, rnd() < 0.5 ? '#ffb0c0' : '#ff8aa0');
  } else {
    // stars and a constellation on the walls
    for (let i = 0; i < 26; i++) {
      const x = 10 + rnd() * (w - 20);
      const y = 20 + rnd() * (ROOM.floorY - 50);
      glow(c, x, y, 5, 'rgba(200,215,255,A)', 0.5);
      c.fillStyle = '#ffffff';
      c.fillRect(x - 0.7, y - 0.7, 1.4, 1.4);
    }
    const pts = [[60, 60], [96, 44], [130, 66], [168, 50], [150, 92]];
    c.strokeStyle = 'rgba(200,215,255,0.35)';
    c.lineWidth = 1;
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.stroke();
    for (const [x, y] of pts) glow(c, x, y, 6, 'rgba(255,240,200,A)', 0.8);
  }
}

/** a battle room: stone wall, a moonlit window, a doorway the heroes enter by, lanterns, banners, a floor; in a zone's look */
function paintRoom(c: Ctx, boss: boolean, zone: TowerZone) {
  const { w, h } = ART.room;
  const k = ROOM_LOOKS[zone];
  const rnd = seeded((boss ? 77 : 7) + TOWER_ZONES.indexOf(zone) * 101);
  // back wall
  const wall = c.createLinearGradient(0, 0, 0, h);
  wall.addColorStop(0, boss ? k.bossWall[0] : k.wall[0]);
  wall.addColorStop(1, boss ? k.bossWall[1] : k.wall[1]);
  c.fillStyle = wall;
  c.fillRect(0, 0, w, h);
  bricks(c, 0, 14, w, ROOM.floorY - 14, k.brickSize[0], k.brickSize[1], boss ? k.bossBrick : k.brick, rnd);
  // moonlight shaft from the window
  const win = ROOM.window;
  const shaft = c.createLinearGradient(0, win.y + win.h, 0, ROOM.floorY + 30);
  shaft.addColorStop(0, 'rgba(200,190,255,0.16)');
  shaft.addColorStop(1, 'rgba(200,190,255,0)');
  c.fillStyle = shaft;
  c.beginPath();
  c.moveTo(win.x - win.w / 2 + 6, win.y + win.h);
  c.lineTo(win.x + win.w / 2 - 6, win.y + win.h);
  c.lineTo(win.x + win.w / 2 + 70, ROOM.floorY + 30);
  c.lineTo(win.x - win.w / 2 - 30, ROOM.floorY + 30);
  c.closePath();
  c.fill();
  // the window: night sky, moon, stars, stone frame, mullions
  c.save();
  arch(c, win.x - win.w / 2, win.y, win.w, win.h);
  c.clip();
  const sky = c.createLinearGradient(0, win.y, 0, win.y + win.h);
  sky.addColorStop(0, k.sky[0]);
  sky.addColorStop(1, k.sky[1]);
  c.fillStyle = sky;
  c.fillRect(win.x - win.w / 2, win.y, win.w, win.h);
  if (zone === 'lanterns') {
    // a red moon
    glow(c, win.x + 14, win.y + 30, 28, 'rgba(255,110,90,A)', 0.4);
    c.fillStyle = '#ff8a6a';
    c.beginPath();
    c.arc(win.x + 14, win.y + 30, 11, 0, Math.PI * 2);
    c.fill();
  } else moon(c, win.x + (zone === 'summit' ? 0 : 14), win.y + (zone === 'summit' ? 40 : 30), zone === 'summit' ? 20 : 11);
  c.fillStyle = '#ffffff';
  for (let i = 0; i < 9; i++) c.fillRect(win.x - win.w / 2 + rnd() * win.w, win.y + 10 + rnd() * win.h * 0.7, 1.4, 1.4);
  c.restore();
  c.lineWidth = 7;
  c.strokeStyle = k.frame[0];
  arch(c, win.x - win.w / 2, win.y, win.w, win.h);
  c.stroke();
  c.lineWidth = 3;
  c.strokeStyle = k.frame[1];
  c.beginPath();
  c.moveTo(win.x, win.y + 4);
  c.lineTo(win.x, win.y + win.h);
  c.moveTo(win.x - win.w / 2, win.y + win.h * 0.55);
  c.lineTo(win.x + win.w / 2, win.y + win.h * 0.55);
  c.stroke();
  if (zone === 'gate') {
    // iron bars across the window
    c.strokeStyle = '#2a2a32';
    c.lineWidth = 2;
    for (let bx = win.x - win.w / 2 + 12; bx < win.x + win.w / 2; bx += 13) {
      c.beginPath();
      c.moveTo(bx, win.y + 10);
      c.lineTo(bx, win.y + win.h);
      c.stroke();
    }
  }
  c.fillStyle = k.frame[2];
  rr(c, win.x - win.w / 2 - 8, win.y + win.h - 2, win.w + 16, 9, 3);
  c.fill();
  // the doorway the team walks in by
  const d = ROOM.door;
  const dy = ROOM.floorY - d.h + 4;
  c.save();
  arch(c, d.x - d.w / 2, dy, d.w, d.h);
  c.clip();
  const dark = c.createLinearGradient(0, dy, 0, dy + d.h);
  dark.addColorStop(0, '#120c26');
  dark.addColorStop(1, '#2a2050');
  c.fillStyle = dark;
  c.fillRect(d.x - d.w / 2, dy, d.w, d.h);
  // steps going up into the dark
  c.fillStyle = 'rgba(120,100,180,0.35)';
  for (let i = 0; i < 4; i++) c.fillRect(d.x - d.w / 2, dy + d.h - 10 - i * 12, d.w, 4);
  c.restore();
  c.lineWidth = 6;
  c.strokeStyle = k.frame[0];
  arch(c, d.x - d.w / 2, dy, d.w, d.h);
  c.stroke();
  c.fillStyle = '#f6b8d6';
  c.beginPath();
  c.arc(d.x, dy + 4, 4, 0, Math.PI * 2);
  c.fill();
  // banners with the moon emblem (red with gold on boss floors)
  for (const bx of [236, 364]) {
    const top = 18;
    c.fillStyle = '#3a2b48';
    c.fillRect(bx - 22, top - 3, 44, 5);
    const bg = c.createLinearGradient(bx - 18, 0, bx + 18, 0);
    bg.addColorStop(0, boss ? '#9c2a44' : k.banner[0]);
    bg.addColorStop(0.5, boss ? '#c23a58' : k.banner[1]);
    bg.addColorStop(1, boss ? '#9c2a44' : k.banner[0]);
    c.fillStyle = bg;
    c.beginPath();
    c.moveTo(bx - 18, top);
    c.lineTo(bx + 18, top);
    c.lineTo(bx + 18, top + 70);
    c.lineTo(bx, top + 60);
    c.lineTo(bx - 18, top + 70);
    c.closePath();
    c.fill();
    c.fillStyle = boss ? '#ffd56b' : k.emblem;
    c.beginPath();
    c.arc(bx, top + 28, 9, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = boss ? '#c23a58' : k.banner[1];
    c.beginPath();
    c.arc(bx + 4, top + 25, 8, 0, Math.PI * 2);
    c.fill();
  }
  // lanterns on brackets with a warm glow
  for (const l of ROOM.lanterns) {
    glow(c, l.x, l.y + 6, 70, k.lampGlow, 0.28);
    c.strokeStyle = '#3a2b48';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(l.x, l.y - 18);
    c.lineTo(l.x, l.y - 6);
    c.stroke();
    c.fillStyle = '#5a3f2a';
    rr(c, l.x - 9, l.y - 8, 18, 5, 2);
    c.fill();
    const lg = c.createLinearGradient(0, l.y - 4, 0, l.y + 16);
    lg.addColorStop(0, k.lamp[0]);
    lg.addColorStop(1, k.lamp[1]);
    c.fillStyle = lg;
    rr(c, l.x - 7, l.y - 4, 14, 20, 4);
    c.fill();
    c.fillStyle = '#5a3f2a';
    rr(c, l.x - 9, l.y + 15, 18, 5, 2);
    c.fill();
  }
  // graveyard corner: a little fence and a lantern
  c.fillStyle = k.fence;
  for (let x = 14; x < 108; x += 12) {
    rr(c, x, ROOM.floorY - 36, 6, 38, 2);
    c.fill();
  }
  c.fillRect(12, ROOM.floorY - 28, 98, 4);
  c.fillRect(12, ROOM.floorY - 14, 98, 4);
  // ceiling beam with bolts
  const beam = c.createLinearGradient(0, 0, 0, 16);
  beam.addColorStop(0, '#2a1d14');
  beam.addColorStop(1, '#5a3f2a');
  c.fillStyle = beam;
  c.fillRect(0, 0, w, 16);
  c.fillStyle = '#c9a36a';
  for (let x = 30; x < w; x += 70) {
    c.beginPath();
    c.arc(x, 8, 2.2, 0, Math.PI * 2);
    c.fill();
  }
  // cobweb in the right corner
  c.strokeStyle = 'rgba(230,225,255,0.35)';
  c.lineWidth = 0.8;
  for (let i = 0; i < 5; i++) {
    c.beginPath();
    c.moveTo(w - 4, 16);
    c.lineTo(w - 4 - Math.cos((i / 4) * Math.PI / 2) * 46, 16 + Math.sin((i / 4) * Math.PI / 2) * 46);
    c.stroke();
  }
  for (let r = 12; r <= 44; r += 11) {
    c.beginPath();
    c.arc(w - 4, 16, r, Math.PI / 2, Math.PI);
    c.stroke();
  }
  // vines from the beam (an overgrown garden has many)
  vine(c, 24, 14, 90, rnd);
  vine(c, 470, 14, 60, rnd);
  zoneDecor(c, zone, boss, rnd);
  // floor: planks with grain, a rug (a red carpet with gold trim on boss floors)
  const fy = ROOM.floorY - 6;
  const fl = c.createLinearGradient(0, fy, 0, h);
  fl.addColorStop(0, k.floor[0]);
  fl.addColorStop(1, k.floor[1]);
  c.fillStyle = fl;
  c.fillRect(0, fy, w, h - fy);
  c.strokeStyle = 'rgba(0,0,0,0.25)';
  c.lineWidth = 1;
  for (let y = fy + 9; y < h; y += 9) {
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(w, y);
    c.stroke();
  }
  for (let y = fy; y < h; y += 9) {
    for (let x = (y / 9) % 2 ? 0 : 40; x < w; x += 80) {
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x, y + 9);
      c.stroke();
    }
  }
  c.fillStyle = 'rgba(255,230,190,0.18)';
  c.fillRect(0, fy, w, 2);
  const rugX = 150;
  const rugW = 360;
  c.fillStyle = boss ? '#8e1f3a' : k.rug;
  rr(c, rugX, fy + 6, rugW, h - fy - 10, 6);
  c.fill();
  c.strokeStyle = boss ? '#ffd56b' : k.rugTrim;
  c.lineWidth = 2;
  rr(c, rugX + 5, fy + 10, rugW - 10, h - fy - 18, 4);
  c.stroke();
  // side pillars
  for (const px of [0, w - 22]) {
    const pg = c.createLinearGradient(px, 0, px + 22, 0);
    pg.addColorStop(0, k.pillar[0]);
    pg.addColorStop(0.5, k.pillar[1]);
    pg.addColorStop(1, k.pillar[2]);
    c.fillStyle = pg;
    c.fillRect(px, 0, 22, h);
    c.fillStyle = 'rgba(0,0,0,0.18)';
    for (let y = 30; y < h; y += 30) c.fillRect(px, y, 22, 2);
  }
  // vignette
  const vg = c.createRadialGradient(w / 2, h * 0.55, h * 0.3, w / 2, h * 0.55, w * 0.62);
  vg.addColorStop(0, `rgba(${k.vignette},0)`);
  vg.addColorStop(1, `rgba(${k.vignette},0.45)`);
  c.fillStyle = vg;
  c.fillRect(0, 0, w, h);
}

/** the outside of one floor: lavender stone, a pink ledge, vines (3 variants) */
function paintShell(c: Ctx, variant: number) {
  const { w, h } = ART.shell;
  const rnd = seeded(31 + variant * 13);
  const g = c.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, '#5f4ca0');
  g.addColorStop(0.45, '#8571c9');
  g.addColorStop(1, '#4f3e8c');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  bricks(c, 0, 0, w, h - 18, 64, 30, [128, 110, 196], rnd);
  // light from the left, shade on the right
  const sh = c.createLinearGradient(0, 0, w, 0);
  sh.addColorStop(0, 'rgba(255,255,255,0.08)');
  sh.addColorStop(0.5, 'rgba(255,255,255,0)');
  sh.addColorStop(1, 'rgba(20,10,50,0.35)');
  c.fillStyle = sh;
  c.fillRect(0, 0, w, h);
  // the pink ledge with scallops
  c.fillStyle = '#f6b8d6';
  rr(c, -6, h - 20, w + 12, 16, 4);
  c.fill();
  c.fillStyle = '#e48fbd';
  for (let x = 0; x < w; x += 24) {
    c.beginPath();
    c.arc(x + 12, h - 4, 10, 0, Math.PI);
    c.fill();
  }
  c.fillStyle = 'rgba(255,255,255,0.35)';
  c.fillRect(0, h - 19, w, 2);
  if (variant === 1) vine(c, 30, 0, h - 30, rnd);
  if (variant === 2) vine(c, w - 30, 0, h - 60, rnd);
}

/** a window seen from outside: dark, warm lit, or red (the floor that stopped the climb) */
function paintWindow(c: Ctx, state: 'off' | 'on' | 'lost') {
  const { w, h } = ART.win;
  const ww = 70;
  const wh = 112;
  const x = (w - ww) / 2;
  const y = (h - wh) / 2 + 6;
  if (state !== 'off') glow(c, w / 2, y + wh / 2, 75, state === 'on' ? 'rgba(255,214,120,A)' : 'rgba(255,110,110,A)', 0.5);
  c.save();
  arch(c, x, y, ww, wh);
  c.clip();
  const gl = c.createLinearGradient(0, y, 0, y + wh);
  if (state === 'on') {
    gl.addColorStop(0, '#fff2c0');
    gl.addColorStop(1, '#ffb85c');
  } else if (state === 'lost') {
    gl.addColorStop(0, '#ffc0c0');
    gl.addColorStop(1, '#e0485a');
  } else {
    gl.addColorStop(0, '#2a2156');
    gl.addColorStop(1, '#16112e');
  }
  c.fillStyle = gl;
  c.fillRect(x, y, ww, wh);
  if (state === 'off') {
    c.fillStyle = 'rgba(180,170,255,0.18)';
    c.beginPath();
    c.moveTo(x + 8, y + 30);
    c.lineTo(x + 22, y + 18);
    c.lineTo(x + 22, y + 40);
    c.lineTo(x + 8, y + 52);
    c.fill();
  }
  c.restore();
  c.lineWidth = 7;
  c.strokeStyle = '#f6b8d6';
  arch(c, x, y, ww, wh);
  c.stroke();
  c.lineWidth = 3.5;
  c.strokeStyle = state === 'off' ? '#4a3a80' : 'rgba(90,60,40,0.7)';
  c.beginPath();
  c.moveTo(x + ww / 2, y + 4);
  c.lineTo(x + ww / 2, y + wh);
  c.moveTo(x, y + wh * 0.5);
  c.lineTo(x + ww, y + wh * 0.5);
  c.stroke();
  c.fillStyle = '#e48fbd';
  rr(c, x - 8, y + wh - 2, ww + 16, 9, 3);
  c.fill();
}

/** the roof: a scalloped cone with a balcony rim, a dormer and the moon on top */
function paintRoof(c: Ctx) {
  const { w, h } = ART.roof;
  const cx = w / 2;
  const base = h - 30;
  glow(c, cx, 52, 90, 'rgba(255,233,160,A)', 0.4);
  // cone with rows of scallop shingles
  c.save();
  c.beginPath();
  c.moveTo(cx - 330, base);
  c.quadraticCurveTo(cx - 120, base - 120, cx, 90);
  c.quadraticCurveTo(cx + 120, base - 120, cx + 330, base);
  c.closePath();
  c.clip();
  const rg = c.createLinearGradient(cx - 330, 0, cx + 330, 0);
  rg.addColorStop(0, '#6a4fb8');
  rg.addColorStop(0.45, '#9d82e6');
  rg.addColorStop(1, '#55409c');
  c.fillStyle = rg;
  c.fillRect(0, 0, w, h);
  for (let y = 100, row = 0; y < base + 20; y += 22, row++) {
    for (let x = row % 2 ? 0 : 18; x < w; x += 36) {
      c.fillStyle = 'rgba(40,20,90,0.25)';
      c.beginPath();
      c.arc(x, y + 18, 18, 0, Math.PI);
      c.fill();
      c.fillStyle = 'rgba(255,255,255,0.08)';
      c.beginPath();
      c.arc(x, y + 14, 16, Math.PI * 1.1, Math.PI * 1.9);
      c.fill();
    }
  }
  c.restore();
  // dormer window
  c.fillStyle = '#8571c9';
  c.beginPath();
  c.moveTo(cx - 44, base - 70);
  c.lineTo(cx, base - 118);
  c.lineTo(cx + 44, base - 70);
  c.closePath();
  c.fill();
  c.fillStyle = '#6b56a8';
  c.fillRect(cx - 34, base - 72, 68, 52);
  glow(c, cx, base - 46, 40, 'rgba(255,214,120,A)', 0.45);
  c.fillStyle = '#ffd56b';
  arch(c, cx - 18, base - 70, 36, 46);
  c.fill();
  bunnyFace(c, cx, base - 40, 12, '#fff4e4');
  // balcony rim
  c.fillStyle = '#f6b8d6';
  rr(c, cx - 345, base - 6, 690, 22, 8);
  c.fill();
  c.fillStyle = '#e48fbd';
  for (let x = cx - 340; x < cx + 340; x += 26) {
    c.beginPath();
    c.arc(x + 13, base + 16, 11, 0, Math.PI);
    c.fill();
  }
  // spire and moon
  c.fillStyle = '#c9a36a';
  c.fillRect(cx - 3, 54, 6, 44);
  moon(c, cx, 44, 22);
  c.fillStyle = '#6a4fb8';
  c.beginPath();
  c.arc(cx + 11, 36, 19, 0, Math.PI * 2);
  c.fill();
  // flags
  for (const fx of [cx - 230, cx + 230]) {
    c.fillStyle = '#3a2b48';
    c.fillRect(fx - 1.5, base - 92, 3, 90);
    c.fillStyle = '#f6b8d6';
    c.beginPath();
    c.moveTo(fx + 1.5, base - 92);
    c.lineTo(fx + 38, base - 82);
    c.lineTo(fx + 1.5, base - 70);
    c.closePath();
    c.fill();
  }
}

/** the ground: grass, flowers, a path, steps and the big door with the bunny emblem */
function paintGround(c: Ctx) {
  const { w, h } = ART.ground;
  const cx = w / 2;
  const rnd = seeded(5);
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#5e8f52');
  g.addColorStop(1, '#2f4a2c');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#76a964';
  for (let x = 0; x < w; x += 14) {
    c.beginPath();
    c.ellipse(x, 4, 12, 7, 0, 0, Math.PI * 2);
    c.fill();
  }
  for (let i = 0; i < 260; i++) {
    const fx = rnd() * w;
    const fy = 24 + rnd() * (h - 30);
    if (Math.abs(fx - cx) < 70) continue;
    if (rnd() < 0.5) flower(c, fx, fy, 2.4 + rnd() * 1.5, rnd() < 0.5 ? '#f6b8d6' : '#fff4e4');
    else {
      c.fillStyle = 'rgba(30,60,30,0.5)';
      c.fillRect(fx, fy, 2, 6);
    }
  }
  // stone path
  const pg = c.createLinearGradient(0, 0, 0, h);
  pg.addColorStop(0, '#c9b28a');
  pg.addColorStop(1, '#8e7a5a');
  c.fillStyle = pg;
  c.beginPath();
  c.moveTo(cx - 46, 0);
  c.lineTo(cx + 46, 0);
  c.lineTo(cx + 90, h);
  c.lineTo(cx - 90, h);
  c.closePath();
  c.fill();
  c.strokeStyle = 'rgba(80,60,40,0.4)';
  for (let y = 18; y < h; y += 26) {
    c.beginPath();
    c.moveTo(cx - 46 - y * 0.17, y);
    c.lineTo(cx + 46 + y * 0.17, y);
    c.stroke();
  }
  // lanterns on posts by the path
  for (const lx of [cx - 120, cx + 120]) {
    c.fillStyle = '#3a2b48';
    c.fillRect(lx - 2, 30, 4, 60);
    glow(c, lx, 28, 40, 'rgba(255,190,110,A)', 0.4);
    c.fillStyle = '#ffd08a';
    rr(c, lx - 8, 16, 16, 20, 4);
    c.fill();
  }
}

/** the tower's front door (drawn just above the ground line, on the F1 wall) */
function paintDoor(c: Ctx) {
  const w = 130;
  const h = 150;
  c.fillStyle = '#6b56a8';
  arch(c, 0, 0, w, h);
  c.fill();
  const dg = c.createLinearGradient(0, 0, 0, h);
  dg.addColorStop(0, '#c77fb3');
  dg.addColorStop(1, '#8e4f86');
  c.fillStyle = dg;
  arch(c, 12, 12, w - 24, h - 12);
  c.fill();
  c.strokeStyle = 'rgba(60,30,60,0.35)';
  c.lineWidth = 2;
  for (let x = 30; x < w - 20; x += 18) {
    c.beginPath();
    c.moveTo(x, 30);
    c.lineTo(x, h);
    c.stroke();
  }
  bunnyFace(c, w / 2, 70, 18, '#fff4e4');
  c.fillStyle = '#ffd56b';
  c.beginPath();
  c.arc(w - 30, 100, 5, 0, Math.PI * 2);
  c.fill();
}

/** a cute gravestone for a fallen hero */
function paintGrave(c: Ctx) {
  const { w, h } = ART.grave;
  c.fillStyle = 'rgba(0,0,0,0.3)';
  c.beginPath();
  c.ellipse(w / 2, h - 4, w * 0.45, 4, 0, 0, Math.PI * 2);
  c.fill();
  const g = c.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, '#9f97c4');
  g.addColorStop(0.5, '#c7c0e6');
  g.addColorStop(1, '#8a82b2');
  c.fillStyle = g;
  arch(c, 6, 4, w - 12, h - 10);
  c.fill();
  c.strokeStyle = '#5c5488';
  c.lineWidth = 1.5;
  arch(c, 6, 4, w - 12, h - 10);
  c.stroke();
  c.fillStyle = '#5c5488';
  c.font = 'bold 9px Kanit, sans-serif';
  c.textAlign = 'center';
  c.fillText('RIP', w / 2, 24);
  c.strokeStyle = 'rgba(70,60,110,0.6)';
  c.beginPath();
  c.moveTo(w / 2 + 6, 28);
  c.lineTo(w / 2 + 2, 33);
  c.lineTo(w / 2 + 5, 37);
  c.stroke();
  c.fillStyle = '#5e8f52';
  for (let x = 6; x < w - 6; x += 5) {
    c.beginPath();
    c.moveTo(x, h - 5);
    c.lineTo(x + 2.5, h - 12);
    c.lineTo(x + 5, h - 5);
    c.fill();
  }
  flower(c, 10, h - 9, 2.2, '#f6b8d6');
}

/** a room's texture key: one per zone, and its boss floor */
export const roomKey = (zone: TowerZone, boss: boolean) => `tw_room_${zone}${boss ? '_boss' : ''}`;

/** The same paintings for a page (features/guild/tower.ts): a room, the outer wall (the page tints it by height), the roof, the ground. */
export function towerPicture(what: { room: TowerZone; boss: boolean } | { shell: number } | 'roof' | 'ground'): HTMLCanvasElement {
  const [w, h, draw]: [number, number, (c: Ctx) => void] =
    what === 'roof' ? [ART.roof.w, ART.roof.h, paintRoof]
    : what === 'ground' ? [2400, ART.ground.h, (c) => { c.translate((2400 - ART.ground.w) / 2, 0); paintGround(c); }]
    : 'room' in what ? [ART.room.w, ART.room.h, (c) => paintRoom(c, what.boss, what.room)]
    : [ART.shell.w, ART.shell.h, (c) => paintShell(c, what.shell)];
  const k = 1.3;
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(w * k);
  cv.height = Math.ceil(h * k);
  const c = cv.getContext('2d');
  if (c) {
    c.scale(k, k);
    draw(c);
  }
  return cv;
}

/** paint every Tower texture once, one per step (keys: tw_room_<zone>[_boss], tw_shell0-2, tw_win_off/on/lost, tw_roof, tw_ground, tw_door, tw_grave) */
export function* paintTowerArt(scene: Phaser.Scene): Generator<void> {
  for (const z of TOWER_ZONES) {
    paint(scene, roomKey(z, false), ART.room.w, ART.room.h, (c) => paintRoom(c, false, z));
    yield;
    paint(scene, roomKey(z, true), ART.room.w, ART.room.h, (c) => paintRoom(c, true, z));
    yield;
  }
  for (let v = 0; v < 3; v++) {
    paint(scene, `tw_shell${v}`, ART.shell.w, ART.shell.h, (c) => paintShell(c, v));
    yield;
  }
  for (const s of ['off', 'on', 'lost'] as const) {
    paint(scene, `tw_win_${s}`, ART.win.w, ART.win.h, (c) => paintWindow(c, s));
    yield;
  }
  paint(scene, 'tw_roof', ART.roof.w, ART.roof.h, paintRoof);
  yield;
  paint(scene, 'tw_ground', ART.ground.w, ART.ground.h, paintGround);
  yield;
  paint(scene, 'tw_door', 130, 150, paintDoor);
  yield;
  paint(scene, 'tw_grave', ART.grave.w, ART.grave.h, paintGrave);
  yield;
}
