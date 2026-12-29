import type { FaceLandmarkerResult } from '@mediapipe/tasks-vision';

/** A part of the frame, in pixels. */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where the face is in the picture, for the touch up and shadows. */
export interface FacePose {
  /** The midpoint between the eyes, in pixels of the frame. */
  x: number;
  y: number;
  /** The distance between the eyes in pixels, as if seen from the front. */
  scale: number;
  /** The head's roll in radians, from the line through the eyes. */
  angle: number;
  /** 1 while the face is seen; fades to 0 when it's gone. */
  opacity: number;
}

/** The head in space: a 4x4 matrix in centimeters, as seen by a camera that looks at `region`. */
export interface HeadPose {
  matrix: number[];
  region: Region;
  /** Changes when a face is found anew, so nothing glides across the picture to it. */
  found: number;
}

// Points of MediaPipe's face mesh: the corners of both eyes, forehead and chin.
const LEFT_EYE = [33, 133];
const RIGHT_EYE = [362, 263];
const FOREHEAD = [10];
const CHIN = [152];
/** From forehead to chin, in distances between the eyes. */
const FACE_HEIGHT = 2.8;
const LOST_AFTER = 350;

const lerp = (from: number, to: number, k: number) => from + (to - from) * k;

/** Follows the face the landmark model finds, fading it out when it's gone. */
export class FaceTracker {
  private pose?: Omit<FacePose, 'opacity'>;
  private matrix?: number[];
  private region?: Region;
  private found = 0;
  private seen = -Infinity;
  private opacity = 0;
  private shownAt = 0;
  private tries = 0;

  /**
   * The part of the frame to look at. The model first searches at 128 pixels, so it finds a face further
   * away in the middle square more surely than in the whole frame: both are tried in turn.
   * Once found, the model follows the face at full detail, and the part must stay the same.
   */
  look(width: number, height: number, now: number, whole: boolean): Region {
    const { region } = this;
    if (region && now - this.seen < LOST_AFTER && region.x + region.width <= width && region.y + region.height <= height) return region;
    // A few frames each: the model needs more than one to settle.
    if (whole || width === height || Math.floor(this.tries++ / 3) % 2 === 0) return { x: 0, y: 0, width, height };
    const side = Math.floor(Math.min(width, height) / 2) * 2;
    return { x: Math.floor((width - side) / 4) * 2, y: Math.floor((height - side) / 4) * 2, width: side, height: side };
  }

  /** Takes what the model found in `region` of the frame. */
  update(result: FaceLandmarkerResult, region: Region, now: number) {
    const points = result.faceLandmarks[0];
    const matrix = result.facialTransformationMatrixes[0]?.data;
    if (!points || !matrix) return;
    const at = (indexes: number[]) => {
      let x = 0;
      let y = 0;
      for (const index of indexes) {
        x += points[index].x;
        y += points[index].y;
      }
      return { x: region.x + (x / indexes.length) * region.width, y: region.y + (y / indexes.length) * region.height };
    };
    const a = at(LEFT_EYE);
    const b = at(RIGHT_EYE);
    const top = at(FOREHEAD);
    const chin = at(CHIN);
    // Turned to the side the eyes come together, nodding the face gets shorter: the larger one tells the size.
    const scale = Math.max(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(chin.x - top.x, chin.y - top.y) / FACE_HEIGHT);
    if (scale < 6) return;
    const raw = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, scale, angle: Math.atan2(b.y - a.y, b.x - a.x) };
    const previous = this.pose;
    if (!previous || now - this.seen > LOST_AFTER || this.region !== region) {
      this.pose = raw;
      this.found++;
    } else {
      const turn = Math.atan2(Math.sin(raw.angle - previous.angle), Math.cos(raw.angle - previous.angle));
      this.pose = { x: lerp(previous.x, raw.x, 0.6), y: lerp(previous.y, raw.y, 0.6), scale: lerp(previous.scale, raw.scale, 0.4), angle: previous.angle + turn * 0.6 };
    }
    this.matrix = matrix;
    this.region = region;
    this.seen = now;
  }

  /** The face to draw on now, if any. */
  current(now: number): { face: FacePose; head: HeadPose } | undefined {
    const elapsed = Math.min(100, Math.max(0, now - this.shownAt));
    this.shownAt = now;
    const step = elapsed / 180;
    this.opacity = now - this.seen < LOST_AFTER ? Math.min(1, this.opacity + step) : Math.max(0, this.opacity - step);
    const { pose, matrix, region, found, opacity } = this;
    if (!pose || !matrix || !region || opacity <= 0) return undefined;
    return { face: { ...pose, opacity }, head: { matrix, region, found } };
  }
}
