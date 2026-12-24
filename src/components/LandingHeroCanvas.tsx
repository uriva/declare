import { useEffect, useRef } from "react";

export type HeroScene = "wiki" | "issues" | "watch";

interface LandingHeroCanvasProps {
  scene: HeroScene;
}

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

const SCENE_COLORS: Record<
  HeroScene,
  { dark: string; light: string; accent: string }
> = {
  wiki: {
    dark: "rgba(6, 13, 24, 0.88)",
    light: "rgba(232, 242, 255, 0.84)",
    accent: "rgba(224, 145, 83, 0.94)",
  },
  issues: {
    dark: "rgba(5, 16, 20, 0.88)",
    light: "rgba(226, 246, 248, 0.84)",
    accent: "rgba(232, 168, 92, 0.94)",
  },
  watch: {
    dark: "rgba(8, 10, 24, 0.88)",
    light: "rgba(232, 238, 255, 0.84)",
    accent: "rgba(118, 194, 245, 0.94)",
  },
};

const hash2d = (x: number, y: number): number => {
  const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return n - Math.floor(n);
};

interface DitherDot {
  x: number;
  y: number;
  size: number;
  kind: "dark" | "light" | "accent";
  depth: number;
}

const buildSilhouetteDots = (
  width: number,
  height: number,
  scene: HeroScene,
): DitherDot[] => {
  if (width <= 0 || height <= 0) return [];

  const offscreen = document.createElement("canvas");
  offscreen.width = width;
  offscreen.height = height;
  const octx = offscreen.getContext("2d", { willReadFrequently: true });
  if (!octx) return [];

  const isMobile = width < 640;
  const cx = isMobile ? width * 0.84 : width * 0.72;
  const cy = isMobile ? height * 0.74 : height * 0.52;
  const scale = isMobile
    ? Math.min(width, height) * 0.0012
    : Math.min(width, height) * 0.00162;

  octx.clearRect(0, 0, width, height);
  octx.save();
  octx.translate(cx, cy);
  octx.scale(scale, scale);

  // Channel encoding:
  // Red   = dark monolith mass
  // Green = luminous rim / highlight lines
  // Blue  = brand accent signal

  // Outer orbital parallel agent rings
  octx.strokeStyle =
    scene === "watch" ? "rgb(0, 110, 235)" : "rgb(40, 120, 120)";
  octx.lineWidth = 7;
  octx.beginPath();
  octx.ellipse(0, 0, 255, 118, -0.34, 0, Math.PI * 2);
  octx.stroke();

  octx.strokeStyle =
    scene === "issues" ? "rgb(0, 95, 225)" : "rgb(60, 110, 90)";
  octx.lineWidth = 5;
  octx.beginPath();
  octx.ellipse(0, 8, 210, 210, 0.2, 0.35, Math.PI * 1.65);
  octx.stroke();

  // Back document plane (offset versioned layer)
  octx.save();
  octx.translate(34, -26);
  octx.fillStyle = "rgb(150, 0, 0)";
  octx.beginPath();
  octx.roundRect(-102, -148, 204, 276, 18);
  octx.fill();
  octx.strokeStyle = "rgb(0, 170, 0)";
  octx.lineWidth = 5;
  octx.stroke();
  octx.restore();

  // Primary living document monolith
  const grad = octx.createLinearGradient(-115, -140, 115, 155);
  grad.addColorStop(0, "rgb(235, 0, 0)");
  grad.addColorStop(0.7, "rgb(185, 0, 0)");
  grad.addColorStop(1, "rgb(95, 0, 0)");
  octx.fillStyle = grad;
  octx.beginPath();
  octx.roundRect(-114, -140, 228, 294, 20);
  octx.fill();

  // Crisp top-right rim light on the monolith
  octx.strokeStyle = "rgb(0, 230, 0)";
  octx.lineWidth = 6;
  octx.beginPath();
  octx.moveTo(-88, -140);
  octx.lineTo(94, -140);
  octx.quadraticCurveTo(114, -140, 114, -120);
  octx.lineTo(114, 110);
  octx.stroke();

  // Geometric "d." emblem aperture in the upper monolith
  octx.strokeStyle = "rgb(0, 245, 80)";
  octx.lineWidth = 11;
  octx.beginPath();
  octx.arc(-22, -46, 34, 0, Math.PI * 2);
  octx.stroke();
  octx.beginPath();
  octx.moveTo(12, -104);
  octx.lineTo(12, -12);
  octx.stroke();

  // Accent period dot next to "d"
  octx.fillStyle = "rgb(0, 60, 255)";
  octx.beginPath();
  octx.arc(36, -16, 10, 0, Math.PI * 2);
  octx.fill();

  // Versioned Markdown / diff rules inside lower monolith
  const lines = [
    { x: -74, y: 26, w: 148, accent: scene === "wiki" },
    { x: -74, y: 54, w: 118, accent: false },
    { x: -74, y: 82, w: 136, accent: scene === "issues" },
    { x: -74, y: 110, w: 86, accent: false },
  ];
  for (const line of lines) {
    octx.fillStyle = line.accent ? "rgb(0, 90, 255)" : "rgb(0, 185, 0)";
    octx.beginPath();
    octx.roundRect(line.x, line.y, line.w, 10, 5);
    octx.fill();
  }

  // Three parallel agent relay nodes orbiting the document
  const nodes = [
    { x: -206, y: -62, r: 22, accent: scene === "watch" },
    { x: 204, y: -74, r: 26, accent: true },
    { x: 186, y: 116, r: 20, accent: scene === "issues" },
  ];
  for (const node of nodes) {
    octx.fillStyle = "rgb(210, 0, 0)";
    octx.beginPath();
    octx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
    octx.fill();

    octx.strokeStyle = node.accent ? "rgb(0, 80, 255)" : "rgb(0, 210, 0)";
    octx.lineWidth = 6;
    octx.beginPath();
    octx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
    octx.stroke();
  }

  octx.restore();

  const imgData = octx.getImageData(0, 0, width, height).data;
  const step = width < 520 ? 5 : 6;
  const dots: DitherDot[] = [];

  for (let y = 0; y < height; y += step) {
    const by = (Math.floor(y / step) & 3) as 0 | 1 | 2 | 3;
    for (let x = 0; x < width; x += step) {
      const idx = (y * width + x) * 4;
      const a = imgData[idx + 3];
      if (a < 24) continue;

      const r = imgData[idx] / 255;
      const g = imgData[idx + 1] / 255;
      const b = imgData[idx + 2] / 255;

      const bx = (Math.floor(x / step) & 3) as 0 | 1 | 2 | 3;
      const threshold = (BAYER_4X4[by][bx] + 0.5) / 16;

      // Left-edge dissolve zone so pixels emerge organically out of the color field
      const normX = x / width;
      let drawX = x;
      let drawY = y;
      const rnd = hash2d(x, y);
      if (normX < 0.48) {
        const dissolve = (0.48 - normX) / 0.48;
        if (rnd < dissolve * 0.78) continue;
        drawX -= dissolve * dissolve * 46 * (0.4 + rnd);
        drawY += (hash2d(y, x) - 0.5) * dissolve * 18;
      }

      if (b > 0.35 && b > threshold * 0.85) {
        dots.push({
          x: drawX,
          y: drawY,
          size: step - 1.4,
          kind: "accent",
          depth: 1.15,
        });
      } else if (g > 0.3 && g > threshold * 0.88) {
        dots.push({
          x: drawX,
          y: drawY,
          size: step - 1.6,
          kind: "light",
          depth: 0.9,
        });
      } else if (r > threshold * 0.92) {
        dots.push({
          x: drawX,
          y: drawY,
          size: step - 1.5,
          kind: "dark",
          depth: 0.65,
        });
      }
    }
  }

  return dots;
};

export const LandingHeroCanvas = ({ scene }: LandingHeroCanvasProps) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let dots: DitherDot[] = [];
    let targetPx = 0;
    let targetPy = 0;
    let currentPx = 0;
    let currentPy = 0;
    let rafId = 0;
    let disposed = false;

    const palette = SCENE_COLORS[scene];

    const drawFrame = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      for (const kind of ["dark", "light", "accent"] as const) {
        ctx.fillStyle = palette[kind];
        for (let i = 0; i < dots.length; i += 1) {
          const dot = dots[i];
          if (dot.kind !== kind) continue;
          const ox = currentPx * 14 * dot.depth;
          const oy = currentPy * 10 * dot.depth;
          ctx.fillRect(
            Math.round(dot.x + ox),
            Math.round(dot.y + oy),
            dot.size,
            dot.size,
          );
        }
      }
    };

    const rebuild = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      dots = buildSilhouetteDots(width, height, scene);
      drawFrame();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (width <= 0 || height <= 0) return;
      targetPx = (e.clientX / width - 0.5) * 2;
      targetPy = (e.clientY / height - 0.5) * 2;
    };

    const tick = () => {
      if (disposed) return;
      currentPx += (targetPx - currentPx) * 0.08;
      currentPy += (targetPy - currentPy) * 0.08;
      drawFrame();
      rafId = window.requestAnimationFrame(tick);
    };

    rebuild();

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => rebuild())
        : null;
    resizeObserver?.observe(canvas);
    window.addEventListener("resize", rebuild);

    if (!reducedMotion) {
      window.addEventListener("pointermove", onPointerMove, { passive: true });
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      window.removeEventListener("resize", rebuild);
      window.removeEventListener("pointermove", onPointerMove);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [scene]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="absolute inset-0 w-full h-full pointer-events-none select-none opacity-45 sm:opacity-100"
    />
  );
};
