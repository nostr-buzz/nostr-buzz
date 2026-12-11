import type { Detection } from '@mediapipe/tasks-vision';
import type { FacePose } from './renderer';

type Pose = Omit<FacePose, 'opacity'>;

/** A part of the frame, in pixels. */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

const lerp = (from: number, to: number, k: number) => from + (to - from) * k;

/**
 * Follows the largest face the detector finds (keypoints: eyes, nose tip, mouth, ears), smoothed so
 * stickers stay still on a still head and keep up with a moving one, and fades it out when it's gone.
 */
export class FaceTracker {
  private pose?: Pose;
  private seen = -Infinity;
  private opacity = 0;
  private shownAt = 0;

  /** Takes what the detector found in `region` of the frame. */
  update(detections: Detection[], region: Region, now: number) {
    let best: Detection | undefined;
    let largest = 0;
    for (const detection of detections) {
      const box = detection.boundingBox;
      const area = box ? box.width * box.height : 0;
      if (detection.keypoints.length >= 3 && area >= largest) {
        best = detection;
        largest = area;
      }
    }
    if (!best) return;
    const [first, second, noseTip] = best.keypoints;
    const at = (point: { x: number; y: number }) => ({ x: region.x + point.x * region.width, y: region.y + point.y * region.height });
    const a = at(first);
    const b = at(second);
    // Left and right as the picture shows them, whichever way the camera mirrors.
    const [left, right] = a.x <= b.x ? [a, b] : [b, a];
    const scale = Math.hypot(right.x - left.x, right.y - left.y);
    if (scale < 6) return;
    const angle = Math.atan2(right.y - left.y, right.x - left.x);
    const x = (left.x + right.x) / 2;
    const y = (left.y + right.y) / 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const tip = at(noseTip);
    const nx = tip.x - x;
    const ny = tip.y - y;
    const raw: Pose = { x, y, scale, angle, nose: { x: (nx * cos + ny * sin) / scale, y: (-nx * sin + ny * cos) / scale } };
    const previous = this.pose;
    if (!previous || now - this.seen > 500) {
      this.pose = raw;
    } else {
      // Still: average the jitter away. Moving: follow closely.
      const moved = Math.hypot(raw.x - previous.x, raw.y - previous.y) / previous.scale;
      const k = Math.min(1, 0.3 + moved * 3);
      const turn = Math.atan2(Math.sin(raw.angle - previous.angle), Math.cos(raw.angle - previous.angle));
      this.pose = {
        x: lerp(previous.x, raw.x, k),
        y: lerp(previous.y, raw.y, k),
        scale: lerp(previous.scale, raw.scale, k * 0.7),
        angle: previous.angle + turn * k,
        nose: { x: lerp(previous.nose.x, raw.nose.x, k), y: lerp(previous.nose.y, raw.nose.y, k) },
      };
    }
    this.seen = now;
  }

  /**
   * Where to look for the face next: a square around it while it's followed. The detector sees its input
   * at 128 pixels, so a face at arm's length is found far more surely in a crop than in the whole frame.
   */
  region(now: number, width: number, height: number): Region | undefined {
    const pose = this.pose;
    if (!pose || now - this.seen > 500) return undefined;
    const even = (n: number) => Math.max(0, Math.floor(n / 2) * 2);
    const size = even(Math.min(width, height, Math.max(192, pose.scale * 7)));
    const x = even(Math.min(width - size, Math.max(0, pose.x - size / 2)));
    const y = even(Math.min(height - size, Math.max(0, pose.y + pose.scale * 0.3 - size / 2)));
    return { x, y, width: size, height: size };
  }

  /** The face to draw on now, if any. */
  current(now: number): FacePose | undefined {
    const elapsed = Math.min(100, Math.max(0, now - this.shownAt));
    this.shownAt = now;
    const step = elapsed / 180;
    this.opacity = now - this.seen < 350 ? Math.min(1, this.opacity + step) : Math.max(0, this.opacity - step);
    if (!this.pose || this.opacity <= 0) return undefined;
    return { ...this.pose, opacity: this.opacity };
  }
}
