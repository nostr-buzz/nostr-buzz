/**
 * The picture at the end of Wrapped, to share: the year's numbers, the favourite emoji and the
 * closest people on a honey-dark card (1080 by 1350, a portrait post).
 */
import { direction, locale, t } from '@/lib/i18n';
import { downloadBlob } from '@/lib/media/blobs';
import type { WrappedStats } from '@/lib/social/wrapped';

export interface WrappedPerson {
  pubkey: string;
  name: string;
  picture?: string;
}

const W = 1080;
const H = 1350;
const PAD = 80;
const GAP = 28;
/** Where the numbers start, and the height of their cards and of the row below them. */
const CARDS_Y = 500;
const CARD_H = 172;
const ROW_H = 224;
const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

async function loadPicture(src: string | undefined, signal?: AbortSignal): Promise<ImageBitmap | undefined> {
  if (!src) return undefined;
  try {
    // Same limit as the avatars on screen, so the picture shows the faces the story did.
    const blob = src.startsWith('/') ? await (await fetch(src, { signal })).blob() : await downloadBlob(src, 'image', signal);
    const full = await createImageBitmap(blob);
    // Keep it small: pictures are drawn at most 104px wide.
    const scale = 256 / Math.min(full.width, full.height);
    if (scale >= 1) return full;
    const small = await createImageBitmap(full, {
      resizeWidth: Math.round(full.width * scale), resizeHeight: Math.round(full.height * scale), resizeQuality: 'high',
    });
    full.close();
    return small;
  } catch {
    return undefined;
  }
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

/** A picture cut to a circle, filling it; the first letter of the name on honey without one. */
function avatar(ctx: CanvasRenderingContext2D, picture: ImageBitmap | undefined, name: string, x: number, y: number, size: number, ring: string, font: string) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2 + 5, 0, Math.PI * 2);
  ctx.fillStyle = ring;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.clip();
  if (picture) {
    const scale = Math.max(size / picture.width, size / picture.height);
    const w = picture.width * scale;
    const h = picture.height * scale;
    ctx.drawImage(picture, x + (size - w) / 2, y + (size - h) / 2, w, h);
  } else {
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = '#1c1208';
    ctx.font = `700 ${Math.round(size * 0.45)}px ${font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(Array.from(name.trim())[0]?.toUpperCase() ?? '?', x + size / 2, y + size / 2 + 2);
  }
  ctx.restore();
}

/** Text cut with an ellipsis to fit `width`. */
function fit(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  const chars = Array.from(text);
  while (chars.length > 1 && ctx.measureText(`${chars.join('')}…`).width > width) chars.pop();
  return `${chars.join('')}…`;
}

export async function drawWrapped(stats: WrappedStats, me: WrappedPerson, friends: WrappedPerson[], signal?: AbortSignal): Promise<Blob> {
  await document.fonts?.ready;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas');
  const rtl = direction() === 'rtl';
  ctx.direction = rtl ? 'rtl' : 'ltr';
  const style = getComputedStyle(document.documentElement);
  const sans = style.getPropertyValue('--font-sans').trim() || 'sans-serif';
  const display = style.getPropertyValue('--font-display').trim() || sans;
  const number = new Intl.NumberFormat(locale());
  const compact = new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: 1 });
  /** Where a box `w` wide starting `x` from the reading start sits. */
  const at = (x: number, w: number) => rtl ? W - x - w : x;
  /** The x a line of text starts at, `inset` inside a box. */
  const textStart = (x: number, w: number, inset: number) => rtl ? at(x, w) + w - inset : at(x, w) + inset;

  const [bee, mine, ...faces] = await Promise.all([
    loadPicture('/bee.png', signal),
    loadPicture(me.picture, signal),
    ...friends.map((friend) => loadPicture(friend.picture, signal)),
  ]);

  // Honey dark, lit from two corners, with a faint honeycomb.
  const background = ctx.createLinearGradient(0, 0, W, H);
  background.addColorStop(0, '#1d1308');
  background.addColorStop(1, '#3b1a05');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, W, H);
  glow(ctx, W * 0.92, 40, 640, 'rgba(251,191,36,0.36)');
  glow(ctx, 40, H - 60, 560, 'rgba(249,115,22,0.28)');
  ctx.strokeStyle = 'rgba(251,191,36,0.06)';
  ctx.lineWidth = 2;
  for (let row = 0; row < 11; row++) {
    for (let col = 0; col < 9; col++) {
      const cx = col * 140 + (row % 2) * 70;
      const cy = row * 121 + 20;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const angle = Math.PI / 6 + (i * Math.PI) / 3;
        if (i) ctx.lineTo(cx + 70 * Math.cos(angle), cy + 70 * Math.sin(angle));
        else ctx.moveTo(cx + 70 * Math.cos(angle), cy + 70 * Math.sin(angle));
      }
      ctx.closePath();
      ctx.stroke();
    }
  }

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'start';

  // The brand: the bee and the wordmark (always read left to right).
  if (bee) ctx.drawImage(bee, at(PAD, 92), 70, 92, 92);
  ctx.save();
  ctx.direction = 'ltr';
  ctx.textAlign = 'left';
  ctx.font = `700 46px ${display}`;
  const word = ctx.measureText('nostr').width;
  const buzz = ctx.measureText('.buzz').width;
  const wordX = rtl ? W - PAD - 92 - 20 - word - buzz : PAD + 92 + 20;
  ctx.fillStyle = '#ffffff';
  ctx.fillText('nostr', wordX, 132);
  ctx.fillStyle = '#fbbf24';
  ctx.fillText('.buzz', wordX + word, 132);
  ctx.restore();

  // The year, large, in honey.
  ctx.font = `800 200px ${display}`;
  const year = new Intl.NumberFormat(locale(), { useGrouping: false }).format(stats.year);
  const honey = ctx.createLinearGradient(0, 210, 0, 380);
  honey.addColorStop(0, '#fde68a');
  honey.addColorStop(1, '#f59e0b');
  ctx.fillStyle = honey;
  ctx.fillText(year, textStart(PAD, W - 2 * PAD, 0), 380);
  ctx.font = `500 46px ${sans}`;
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.fillText(t('My year on Nostr'), textStart(PAD, W - 2 * PAD, 4), 446);

  // Four numbers.
  const cardW = (W - 2 * PAD - GAP) / 2;
  const cards: [string, string][] = [
    [number.format(stats.posts), stats.posts === 1 ? t('Post') : t('Posts')],
    [number.format(stats.replies), stats.replies === 1 ? t('Reply') : t('Replies')],
    [compact.format(stats.received.sats), t('Sats received')],
    [compact.format(stats.sent.sats), t('Sats sent')],
  ];
  cards.forEach(([value, label], index) => {
    const x = PAD + (index % 2) * (cardW + GAP);
    const y = CARDS_Y + Math.floor(index / 2) * (CARD_H + GAP);
    ctx.beginPath();
    ctx.roundRect(at(x, cardW), y, cardW, CARD_H, 36);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.stroke();
    ctx.font = `700 86px ${display}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(fit(ctx, value, cardW - 72), textStart(x, cardW, 36), y + 98);
    ctx.font = `500 32px ${sans}`;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(fit(ctx, label, cardW - 72), textStart(x, cardW, 36), y + 142);
  });

  // The favourite emoji and the closest people.
  const rowY = CARDS_Y + 2 * (CARD_H + GAP);
  const emojiW = 300;
  const peopleW = W - 2 * PAD - GAP - emojiW;
  for (const [x, w] of [[PAD, emojiW], [PAD + emojiW + GAP, peopleW]] as const) {
    ctx.beginPath();
    ctx.roundRect(at(x, w), rowY, w, ROW_H, 36);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.stroke();
  }
  ctx.font = `500 32px ${sans}`;
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.fillText(t('My emoji'), textStart(PAD, emojiW, 36), rowY + 60);
  ctx.fillText(t('My people'), textStart(PAD + emojiW + GAP, peopleW, 36), rowY + 60);
  ctx.save();
  ctx.font = `120px ${EMOJI_FONT}`;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(stats.emoji?.emoji ?? '🐝', at(PAD, emojiW) + emojiW / 2, rowY + 190);
  ctx.restore();
  const size = 104;
  const step = 76;
  // Drawn last first, so the closest person sits on top.
  for (let index = Math.min(friends.length, 5) - 1; index >= 0; index--) {
    const x = PAD + emojiW + GAP + 36 + index * step;
    avatar(ctx, faces[index], friends[index].name, at(x, size), rowY + 88, size, '#2a1806', sans);
  }
  if (!friends.length) {
    ctx.font = `500 34px ${sans}`;
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillText(t('Your people show up here'), textStart(PAD + emojiW + GAP, peopleW, 36), rowY + 160);
  }

  // Whose year it is.
  const footY = H - 140;
  avatar(ctx, mine, me.name, at(PAD, 88), footY, 88, 'rgba(251,191,36,0.9)', sans);
  ctx.font = `700 40px ${display}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(fit(ctx, me.name, 520), textStart(PAD + 112, 560, 0), footY + 58);
  ctx.save();
  ctx.direction = 'ltr';
  ctx.textAlign = rtl ? 'left' : 'right';
  ctx.font = `600 34px ${sans}`;
  ctx.fillStyle = '#fbbf24';
  ctx.fillText(`#Wrapped${stats.year}`, rtl ? PAD : W - PAD, footY + 58);
  ctx.restore();

  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('No image')), 'image/png'));
}
