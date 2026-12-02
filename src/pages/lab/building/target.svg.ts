import type { APIRoute } from 'astro';
// Reproducible asymmetric texture for a measured, flat 3:4 print.
export const GET: APIRoute = () => {
  let seed = 1473;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const marks: string[] = [];
  for (let row = 0; row < 16; row++)
    for (let col = 0; col < 12; col++) {
      const x = 10 + col * 38,
        y = 12 + row * 36,
        r = 4 + Math.floor(random() * 12);
      const gray = Math.floor(random() * 170);
      marks.push(
        random() < 0.5
          ? `<rect x="${x}" y="${y}" width="${r + 4}" height="${r * 1.5}" fill="rgb(${gray},${gray},${gray})"/>`
          : `<path d="M${x} ${y} l${r * 1.8} ${r} -${r} ${r} Z" fill="rgb(${gray},${gray},${gray})"/>`,
      );
    }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="640" viewBox="0 0 480 640"><rect width="480" height="640" fill="white"/><rect x="3" y="3" width="474" height="634" fill="none" stroke="black" stroke-width="6"/>${marks.join('')}<text x="18" y="615" font-family="sans-serif" font-size="30" font-weight="bold">ARv2 · FIELD 01</text></svg>`;
  return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml' } });
};
