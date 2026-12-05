/**
 * `window.__sceneText()`: every canvas text on screen now with the size it really has in CSS px (font size × object
 * scale × camera zoom × how far the page scales the canvas). The text-size checks read it (tests/e2e/text-size.mjs);
 * the game does not.
 */
import type Phaser from 'phaser';

export interface SceneTextRow {
  scene: string;
  text: string;
  /** the style's font size (world units) */
  font: number;
  /** height of the letters on screen, CSS px */
  px: number;
  /** the scene camera's zoom now, and the depth of the text (of the container it sits in) */
  cam: number;
  depth: number;
  /** box on screen, CSS px */
  x: number;
  y: number;
  w: number;
  h: number;
}

export function attachTextProbe(game: Phaser.Game) {
  const probe = (): SceneTextRow[] => {
    const cr = game.canvas.getBoundingClientRect();
    if (!cr.width) return [];
    const k = cr.width / game.scale.width;
    const out: SceneTextRow[] = [];
    for (const scene of game.scene.getScenes(true)) {
      const cam = scene.cameras.main;
      const walk = (list: Phaser.GameObjects.GameObject[], shown: number, top?: number) => {
        for (const o of list) {
          const v = o as unknown as { visible?: boolean; alpha?: number; depth?: number; list?: Phaser.GameObjects.GameObject[] };
          if (v.visible === false) continue;
          const a = shown * (v.alpha ?? 1);
          if (a < 0.05) continue;
          const depth = top ?? v.depth ?? 0;
          if (v.list) walk(v.list, a, depth);
          if (o.type !== 'Text') continue;
          const t = o as Phaser.GameObjects.Text;
          if (!t.text.trim()) continue;
          const m = t.getWorldTransformMatrix();
          const b = t.getBounds();
          const sx = t.scrollFactorX;
          const sy = t.scrollFactorY;
          const cm = (cam as unknown as { matrix: Phaser.GameObjects.Components.TransformMatrix }).matrix;
          const p0 = cm.transformPoint(b.x - cam.scrollX * sx, b.y - cam.scrollY * sy);
          const p1 = cm.transformPoint(b.right - cam.scrollX * sx, b.bottom - cam.scrollY * sy);
          const font = Number.parseFloat(String(t.style.fontSize));
          const r = (n: number) => Math.round(n * 10) / 10;
          const x = cr.left + p0.x * k;
          const y = cr.top + p0.y * k;
          const w = (p1.x - p0.x) * k;
          const h = (p1.y - p0.y) * k;
          // off the page: not something a player reads
          if (x + w < 0 || y + h < 0 || x > innerWidth || y > innerHeight) continue;
          out.push({ scene: scene.sys.settings.key, text: t.text.slice(0, 24), font, px: r(font * Math.abs(m.scaleY) * cam.zoom * k), cam: r(cam.zoom * 10) / 10, depth, x: r(x), y: r(y), w: r(w), h: r(h) });
        }
      };
      walk(scene.children.list, 1);
    }
    return out;
  };
  (window as unknown as { __sceneText: typeof probe }).__sceneText = probe;
}
