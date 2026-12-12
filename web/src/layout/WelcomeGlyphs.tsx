import { useEffect, useRef } from 'react';
import { useAppMotion } from '../components/Motion';

const characters = '天地玄黄宇宙洪荒日月盈昃辰宿列张云腾致雨露结为霜山川林泉江河湖海风雪松竹星汉流光浮影晨曦青岚花叶清梦飞鸿万象初开思绪灵感创造探索知行合一';
const trailMs = 560;
const waveMs = 1000;

type Point = { x: number; y: number };
type Wave = Point & { start: number };
type Glyph = Point & { index: number; fade: number; opacity: number; dx: number; dy: number; touched: number; tile?: 'block' | 'pixel' };

// Stable per-cell variation keeps the field still across resizes and theme changes.
function noise(column: number, row: number) {
  const seed = Math.sin(column * 78.233 + row * 12.9898) * 43758.5453;
  return seed - Math.floor(seed);
}

// All distances are in glyph widths, independent of UI scale and pixel density.
function makeGrid(width: number, height: number, logoY: number) {
  const glyphs: Glyph[] = [];
  const step = 1.55;
  const halfColumns = Math.floor(width / (2 * step));
  for (let row = 0; row * step < height; row++) {
    for (let column = -halfColumns; column <= halfColumns; column++) {
      const x = width / 2 + column * step;
      const y = (row + .5) * step;
      // Leave a soft opening for the mark and wordmark, even on narrow panes.
      const gap = Math.hypot(Math.max(0, Math.abs(x - width / 2) - 9.5), Math.max(0, Math.abs(y - logoY) - 2.5));
      const edge = Math.hypot(2 * x / width - 1, 2 * y / height - 1);
      const fade = Math.min(1, gap / 2.5, (1.13 - edge) * 2.25, y / 3, (height - y) / 3);
      if (fade <= 0) continue;
      const index = Math.floor(noise(column, row) * characters.length);
      const opacity = .055 + .36 * noise(column, row + 37) ** 2;
      glyphs.push({ x, y, index, fade, opacity, dx: 0, dy: 0, touched: -Infinity });
    }
  }
  return glyphs;
}

function makeStartupGrid(width: number, height: number) {
  const glyphs: Glyph[] = [];
  const step = 2.2;
  const columns = Math.floor(width / (2 * step));
  const rows = Math.floor(height / (2 * step));
  for (let row = -rows; row <= rows; row++) {
    for (let column = -columns; column <= columns; column++) {
      const x = column * step;
      const y = row * step;
      // Keep the logo, activity indicator and status clear of full-size tiles.
      const gap = Math.hypot(Math.max(0, Math.abs(x) - 11), Math.max(0, Math.abs(y) - 6));
      const radius = Math.hypot(x / width, y / height);
      const fade = Math.min(1, (gap - 1) / 6, (.56 - radius) * 4);
      if (fade <= 0 || noise(column, row) > .32 + .4 * fade) continue;
      const seed = noise(column, row + 32);
      const tile = seed < .13 ? 'block' : seed < .52 ? 'pixel' : undefined;
      const index = Math.floor(noise(column, row + 77) * characters.length);
      const opacity = .12 + (tile === 'block' ? .75 : .45) * noise(column, row + 8) ** 2;
      glyphs.push({ x: width / 2 + x, y: height / 2 + y, index, fade, opacity, tile, dx: 0, dy: 0, touched: -Infinity });
    }
  }
  return glyphs;
}

export default function WelcomeGlyphs({ startup = false }: { startup?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { enabled } = useAppMotion();
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !canvas.parentElement) return;
    const intro = canvas.parentElement;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let glyphs: Glyph[] = [];
    let waves: Wave[] = [];
    let pointer: Point | null = null;
    let frame = 0;
    let unit = 1;

    function schedule() {
      if (!frame) frame = requestAnimationFrame(draw);
    }

    const draw = (now: number) => {
      frame = 0;
      waves = waves.filter(wave => now - wave.start < waveMs);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let active = false;
      for (const glyph of glyphs) {
        if (pointer) {
          const dx = glyph.x - pointer.x;
          const dy = glyph.y - pointer.y;
          const distance = Math.hypot(dx, dy);
          if (distance < 9) {
            const force = (1 - distance / 9) ** 2 / Math.max(1, distance);
            glyph.dx = dx * force;
            glyph.dy = dy * force;
            glyph.touched = now;
          }
        }
        const trail = Math.max(0, 1 - (now - glyph.touched) / trailMs) ** 2;
        let x = glyph.x + glyph.dx * trail * 1.7;
        let y = glyph.y + glyph.dy * trail * 1.7;
        let light = Math.hypot(glyph.dx, glyph.dy) * trail;
        for (const wave of waves) {
          const progress = Math.max(0, (now - wave.start) / waveMs);
          const dx = glyph.x - wave.x;
          const dy = glyph.y - wave.y;
          const distance = Math.hypot(dx, dy);
          const front = distance - 44 * progress;
          const pulse = Math.exp(-front * front / 8) * (1 - progress);
          const push = pulse / Math.max(1, distance);
          x += dx * push;
          y += dy * push;
          light += pulse;
        }
        active ||= trail > 0;
        const shift = light > .1 ? 1 + Math.floor(now / 80) % (characters.length - 1) : 0;
        ctx.globalAlpha = glyph.fade * Math.min(1, glyph.opacity + light);
        if (glyph.tile === 'pixel') {
          const side = unit * (.15 + glyph.opacity * .48);
          ctx.fillRect(x * unit - side / 2, y * unit - side / 2, side, side);
          continue;
        }
        if (glyph.tile === 'block') {
          ctx.beginPath();
          ctx.roundRect((x - .87) * unit, (y - .87) * unit, 1.74 * unit, 1.74 * unit, .23 * unit);
          ctx.fill();
          ctx.save();
          ctx.fillStyle = '#fff';
        }
        ctx.fillText(characters[(glyph.index + shift) % characters.length], x * unit, y * unit);
        if (glyph.tile === 'block') ctx.restore();
      }
      pointer = null;
      if (active || waves.length) schedule();
    };

    const resize = () => {
      const { width, height } = canvas.getBoundingClientRect();
      const style = getComputedStyle(canvas);
      // Bound the full-window backing store on high-DPI displays.
      const scale = Math.min(2, window.devicePixelRatio, 3840 / Math.max(width, height));
      unit = parseFloat(style.fontSize);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.font = `${unit}px ${style.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = style.color;
      const logoY = (intro.offsetHeight / 2 - canvas.offsetTop) / unit;
      if (enabled && !glyphs.length && width && height) {
        waves.push({ x: width / (2 * unit), y: logoY, start: performance.now() });
      }
      glyphs = startup ? makeStartupGrid(width / unit, height / unit) : makeGrid(width / unit, height / unit, logoY);
      schedule();
    };
    const move = (event: PointerEvent) => {
      pointer = { x: event.offsetX / unit, y: event.offsetY / unit };
      schedule();
    };
    const pulse = (event: PointerEvent) => {
      if (event.button !== 0) return;
      if (waves.length === 4) waves.shift();
      waves.push({ x: event.offsetX / unit, y: event.offsetY / unit, start: performance.now() });
      schedule();
    };
    const size = new ResizeObserver(resize);
    size.observe(canvas);
    const theme = new MutationObserver(resize);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    if (enabled) {
      canvas.addEventListener('pointermove', move);
      canvas.addEventListener('pointerdown', pulse);
    }
    return () => {
      size.disconnect();
      theme.disconnect();
      cancelAnimationFrame(frame);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerdown', pulse);
    };
  }, [enabled, startup]);

  return <canvas ref={ref} className={startup ? 'app-startup-glyphs' : 'welcome-glyphs'} aria-hidden="true" />;
}
