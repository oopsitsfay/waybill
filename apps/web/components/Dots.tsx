"use client";

import { useEffect, useRef } from "react";

// Threshold pattern for ordered dithering, 8 by 8.
const ORDER = Array.from({ length: 64 }, (_, i) => {
  let [x, y, n] = [i % 8, i >> 3, 0];
  for (let bit = 0; bit < 3; bit++, x >>= 1, y >>= 1) n = n * 4 + (((x ^ y) & 1) * 2 + (y & 1));
  return (n + 0.5) / 64;
});

// Draws a grey picture as dots of one colour, each a whole number of screen pixels, so it's sharp at any size.
export default function Dots({ src, alt, ratio, className }: { src: string; alt: string; ratio: number; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = canvas.current!;
    const picture = new Image();
    let drawn = 0;
    const draw = () => {
      if (!picture.naturalWidth || !c.clientWidth || drawn === c.clientWidth) return;
      drawn = c.clientWidth;
      const dot = Math.max(1, Math.round(devicePixelRatio * 0.8));
      const [w, h] = [c.clientWidth, c.clientWidth / ratio].map((n) => Math.round((n * devicePixelRatio) / dot));
      c.width = w; c.height = h;
      const pen = c.getContext("2d", { willReadFrequently: true })!;
      pen.imageSmoothingQuality = "high";
      pen.drawImage(picture, 0, 0, w, h);
      const image = pen.getImageData(0, 0, w, h);
      const [r, g, b] = getComputedStyle(c).color.match(/[\d.]+/g)!.map(Number);
      for (let i = 0; i < w * h; i++) {
        const grey = Math.min(1, Math.max(0, (image.data[i * 4] / 255 - 0.045) / 0.8)) ** 0.8;
        image.data.set([r, g, b, grey > ORDER[(i % w % 8) + (Math.floor(i / w) % 8) * 8] ? 255 : 0], i * 4);
      }
      pen.putImageData(image, 0, 0);
    };
    picture.onload = draw;
    picture.src = src;
    const watch = new ResizeObserver(draw);
    watch.observe(c);
    return () => watch.disconnect();
  }, [src, ratio]);

  return <canvas ref={canvas} role="img" aria-label={alt} className={className} style={{ aspectRatio: ratio, imageRendering: "pixelated" }} />;
}
