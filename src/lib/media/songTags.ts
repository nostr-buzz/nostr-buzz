/** What a sound file says about itself: its name, artist, album, length and cover. */
export interface SongTags {
  title: string;
  artist?: string;
  album?: string;
  duration?: number;
  cover?: Blob;
}

const COVER_SIDE = 640;

const words = (value: string | undefined): string | undefined => value?.replaceAll('\0', '').trim().slice(0, 200) || undefined;

/** "Artist - Title.mp3" is how most files without tags are named. */
function fromName(name: string): Pick<SongTags, 'title' | 'artist'> {
  const base = name.replace(/\.[a-z0-9]{2,5}$/i, '').replaceAll('_', ' ').replace(/^\d{1,3}[\s.-]+(?=\D)/, '').trim();
  const [artist, ...rest] = base.split(/\s+[-–—]\s+/);
  return rest.length ? { artist: words(artist), title: words(rest.join(' - ')) ?? base } : { title: words(base) ?? name.slice(0, 200) };
}

/** Covers in files can weigh megabytes: kept as a picture of the size it is shown at. */
async function smaller(picture: Blob): Promise<Blob | undefined> {
  try {
    const image = await createImageBitmap(picture);
    const scale = Math.min(1, COVER_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    return await new Promise((resolve) => canvas.toBlob((made) => resolve(made ?? undefined), 'image/jpeg', 0.86));
  } catch {
    return undefined;
  }
}

/** The length, asked of the browser when the file doesn't say. Also tells whether it can play it at all. */
function lengthOf(file: Blob): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const audio = new Audio();
    const src = URL.createObjectURL(file);
    const done = (finish: () => void) => {
      clearTimeout(timer);
      audio.removeAttribute('src');
      URL.revokeObjectURL(src);
      finish();
    };
    const timer = setTimeout(() => done(() => resolve(undefined)), 8000);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => { const { duration } = audio; done(() => resolve(Number.isFinite(duration) ? duration : undefined)); };
    audio.onerror = () => done(() => reject(new Error('Not a sound this browser plays.')));
    audio.src = src;
  });
}

/** Throws when the browser can't play the file. */
export async function readSong(file: File): Promise<SongTags> {
  const duration = await lengthOf(file);
  const named = fromName(file.name);
  try {
    const { parseBlob, selectCover } = await import('music-metadata');
    const { common, format } = await parseBlob(file);
    const picture = selectCover(common.picture);
    return {
      title: words(common.title) ?? named.title,
      artist: words(common.artist) ?? (common.title ? undefined : named.artist),
      album: words(common.album),
      duration: duration ?? format.duration,
      cover: picture ? await smaller(new Blob([new Uint8Array(picture.data)], { type: picture.format })) : undefined,
    };
  } catch {
    return { ...named, duration };
  }
}
