// A drawn face that the finder takes for one: for the tests, so that no photo of anyone is needed.
import sharp from "sharp";

const face = (x: number, y: number, s: number) => `<g transform="translate(${x} ${y}) scale(${s})">
<path d="M-62 -10 Q-70 -95 0 -98 Q70 -95 62 -10 L58 40 L-58 40Z" fill="#3b2a20"/><rect x="-22" y="50" width="44" height="50" fill="#c99574"/><path d="M-110 170 Q-100 95 0 92 Q100 95 110 170Z" fill="#39506b"/>
<ellipse rx="50" ry="66" fill="url(#skin)"/><path d="M-50 -20 Q-45 -72 0 -70 Q45 -72 50 -20 Q30 -50 0 -48 Q-30 -50 -50 -20Z" fill="#3b2a20"/>
<path d="M-34 -17 Q-21 -25 -9 -17 M9 -17 Q21 -25 34 -17" stroke="#3b2a20" stroke-width="4" fill="none"/>
<ellipse cx="-20" cy="-5" rx="9" ry="5" fill="#fff"/><ellipse cx="20" cy="-5" rx="9" ry="5" fill="#fff"/><circle cx="-20" cy="-5" r="4.6" fill="#2a1c14"/><circle cx="20" cy="-5" r="4.6" fill="#2a1c14"/>
<path d="M-3 -4 L-7 18 Q0 24 7 18" stroke="#a06a4c" stroke-width="3" fill="none"/><path d="M-18 36 Q0 30 18 36 Q0 48 -18 36Z" fill="#a34f4a"/></g>`;

/** A JPEG with a face at each spot: the middle of it, and its size (1: about 130 pixels high). */
export const drawnFaces = (w: number, h: number, faces: { x: number; y: number; s: number }[]): Promise<Buffer> => sharp(Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><radialGradient id="skin"><stop offset="0.4" stop-color="#ecc0a0"/><stop offset="1" stop-color="#c08a68"/></radialGradient></defs><rect width="100%" height="100%" fill="#9fb0a8"/>${faces.map((f) => face(f.x, f.y, f.s)).join("")}</svg>`)).blur(0.6).jpeg({ quality: 90 }).toBuffer();
