/** What the Library's "New" and "Edit" windows ask for, and the events they make. */
import type { NostrEvent } from '@nostrify/nostrify';
import { finalizeEvent, getPublicKey, nip19, verifyEvent } from 'nostr-tools';

import { decodeGeohash, encodeGeohash } from '@/lib/geohash';
import { t, tf } from '@/lib/i18n';
import { sanitizeUrl } from '@/lib/sanitize';
import { BOOK_REVIEW, EBOOK, readIsbn, readReview } from '@/lib/social/books';
import { MIN_NOTES, OCARINA, readDraft, songTags } from '@/lib/social/ocarina';
import { COLOR_LAYOUTS, COLOR_MOMENT, type ColorLayout, readColorMoment } from '@/lib/social/colorMoment';
import { QUIZ, quizDraft } from '@/lib/social/quiz';
import { WEBXDC_MIME } from '@/lib/social/webxdc';
import {
  addressOf, APP, bookmarkUrl, CASHU_MINT, CHESS_GAME, EPISODE, FEDIMINT, GEOCACHE, GEOCACHE_FOUND, GEOCACHE_PROOF, ISSUE, isAddressable, MINT_REVIEW, MUSIC_TRACK, NAMED_SITE,
  PATCH, PLAYLIST, PODCAST, PULL_REQUEST, REPO, SNIPPET, STATUS_KINDS, statusLabel, tagOf, tagsOf, TORRENT, WEB_BOOKMARK, WIKI, WIKI_MERGE, wikiName,
} from '@/lib/social/library';

export type Values = Record<string, string>;
export interface Template { kind: number; content: string; tags: string[][] }

export interface Field {
  id: string;
  label: string;
  type?: 'text' | 'long' | 'code' | 'choice' | 'image' | 'audio' | 'place' | 'folder' | 'torrent' | 'colors' | 'song' | 'file';
  required?: boolean;
  placeholder?: string;
  hint?: string;
  options?: { value: string; label: string }[];
  /** For `file`: what may be chosen. Its size and sha256 go to `<id>:size` and `<id>:hash`. */
  accept?: string;
  /** Addresses, code and numbers read left to right in every language. */
  ltr?: boolean;
}

/** Files of a folder picked for a site, already on the media servers. */
export interface SiteFile { path: string; hash: string }

export interface LibraryForm {
  id: string;
  /** The window's title, and the button that opens it. */
  title: string;
  submit: string;
  fields: Field[];
  read?: (event: NostrEvent) => Values;
  /** `base` is the event being edited. Throws with a message for the person when something is wrong. */
  build: (values: Values, context: { base?: NostrEvent; pubkey: string; site?: SiteFile[] }) => Template;
}

const newId = () => `${Date.now().toString(36)}${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;
const lines = (value = '') => value.split(/[\n,]+/).map((line) => line.trim()).filter(Boolean);
const topics = (value = '') => [...new Set(value.split(/[\s,#]+/).map((name) => name.toLowerCase()).filter((name) => /^[\p{L}\p{M}\p{N}_-]{1,40}$/u.test(name)))].slice(0, 12).map((name) => ['t', name]);
const optional = (name: string, value: string | undefined, ...rest: string[]): string[][] => value?.trim() ? [[name, value.trim(), ...rest]] : [];

function url(value: string | undefined, label: string): string | undefined {
  if (!value?.trim()) return undefined;
  const safe = sanitizeUrl(/^[a-z][a-z0-9+.-]*:/i.test(value.trim()) ? value : `https://${value.trim()}`);
  if (!safe) throw new Error(tf('{field}: enter an https address.', { field: label }));
  return safe;
}

/** The tags of the event being edited that this form does not know, so an edit loses nothing. */
const kept = (base: NostrEvent | undefined, known: string[]): string[][] => base?.tags.filter(([name]) => ![...known, 'client', 'alt'].includes(name)) ?? [];

const TITLE = (id = 'title'): Field => ({ id, label: t('Title'), required: true });
const TOPICS = (): Field => ({ id: 'topics', label: t('Topics'), placeholder: 'nostr, bitcoin' });
const topicsValue = (event: NostrEvent) => tagsOf(event, 't').join(', ');

export function repoForm(): LibraryForm {
  return {
    id: 'repo', title: t('Share a repository'), submit: t('Publish'),
    fields: [
      { id: 'name', label: t('Name'), required: true },
      { id: 'description', label: t('Description'), type: 'long' },
      { id: 'clone', label: t('Clone address'), required: true, ltr: true, placeholder: 'https://example.com/me/project.git' },
      { id: 'web', label: t('Website'), ltr: true, placeholder: 'https://' },
      { id: 'relays', label: t('Relays for issues'), ltr: true, placeholder: 'wss://relay.ngit.dev' },
      TOPICS(),
    ],
    read: (event) => ({ name: tagOf(event, 'name') ?? '', description: tagOf(event, 'description') ?? '', clone: multi(event, 'clone'), web: multi(event, 'web'), relays: multi(event, 'relays'), topics: topicsValue(event) }),
    build: (values, { base }) => {
      const clone = lines(values.clone);
      if (clone.some((address) => !/^(?:https:\/\/|ssh:\/\/|git@|git:\/\/|nostr:\/\/)\S+$/.test(address))) throw new Error(t('Enter a valid clone address.'));
      const web = lines(values.web).map((address) => url(address, t('Website'))!);
      const relays = lines(values.relays);
      if (relays.some((relay) => !/^wss:\/\/\S+$/.test(relay))) throw new Error(t('Relay addresses start with wss://'));
      return {
        kind: REPO, content: base?.content ?? '', tags: [
          ['d', tagOf(base ?? { tags: [] }, 'd') ?? (wikiName(values.name) || newId())], ['name', values.name.trim()], ...optional('description', values.description),
          ['clone', ...clone], ...(web.length ? [['web', ...web]] : []), ...(relays.length ? [['relays', ...relays]] : []), ...topics(values.topics),
          ...kept(base, ['d', 'name', 'description', 'clone', 'web', 'relays', 't']), ['alt', `Git repository: ${values.name.trim()}`],
        ],
      };
    },
  };
}
const multi = (event: NostrEvent, name: string) => event.tags.filter(([key]) => key === name).flatMap(([, ...values]) => values).join('\n');

const repoTags = (repo: NostrEvent): string[][] => [['a', addressOf(repo)!], ['p', repo.pubkey], ...optional('r', repo.tags.find(([name, , marker]) => name === 'r' && marker === 'euc')?.[1])];

export function issueForm(repo: NostrEvent): LibraryForm {
  return {
    id: 'issue', title: t('New issue'), submit: t('Send'),
    fields: [{ id: 'subject', label: t('Title'), required: true }, { id: 'content', label: t('Details'), type: 'long' }, { id: 'topics', label: t('Labels') }],
    build: (values) => ({ kind: ISSUE, content: values.content?.trim() || values.subject.trim(), tags: [['a', addressOf(repo)!], ['p', repo.pubkey], ['subject', values.subject.trim()], ...topics(values.topics), ['alt', `Issue: ${values.subject.trim()}`]] }),
  };
}

export function patchForm(repo: NostrEvent): LibraryForm {
  return {
    id: 'patch', title: t('Send a patch'), submit: t('Send'),
    fields: [{ id: 'content', label: t('Patch'), type: 'code', required: true, hint: t('Paste what git format-patch gives.') }],
    build: (values) => {
      const text = values.content.replace(/^\s+/, '');
      if (!/^(?:From [0-9a-f]{40}|diff --git|From: )/m.test(text)) throw new Error(t('This is not a git patch.'));
      if (new TextEncoder().encode(text).length > 60_000) throw new Error(t('Too big for a patch. Send a pull request.'));
      const commit = /^From ([0-9a-f]{40})/m.exec(text)?.[1];
      return { kind: PATCH, content: text, tags: [...repoTags(repo), ['t', 'root'], ...(commit ? [['commit', commit], ['r', commit]] : []), ['alt', 'Git patch']] };
    },
  };
}

export function pullForm(repo: NostrEvent): LibraryForm {
  return {
    id: 'pull', title: t('New pull request'), submit: t('Send'),
    fields: [
      { id: 'subject', label: t('Title'), required: true }, { id: 'content', label: t('Details'), type: 'long' },
      { id: 'clone', label: t('Clone address'), required: true, ltr: true }, { id: 'commit', label: t('Last commit id'), required: true, ltr: true }, { id: 'branch', label: t('Branch'), ltr: true },
    ],
    build: (values) => {
      const commit = values.commit.trim().toLowerCase();
      if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(commit)) throw new Error(t('Enter the whole commit id.'));
      if (lines(values.clone).some((address) => !/^(?:https|ssh|git|nostr):\/\/\S+$|^git@\S+$/.test(address))) throw new Error(t('Enter a valid clone address.'));
      return { kind: PULL_REQUEST, content: values.content?.trim() ?? '', tags: [...repoTags(repo), ['subject', values.subject.trim()], ['c', commit], ['clone', ...lines(values.clone)], ...optional('branch-name', values.branch), ['alt', `Pull request: ${values.subject.trim()}`]] };
    },
  };
}

/** Opens, finishes or closes an issue, patch or pull request (NIP-34). */
export function statusTemplate(target: NostrEvent, kind: number): Template {
  const repo = tagsOf(target, 'a').find((value) => value.startsWith(`${REPO}:`));
  const owner = repo?.split(':')[1];
  return { kind: STATUS_KINDS.includes(kind) ? kind : 1630, content: '', tags: [
    ['e', target.id, '', 'root'], ...[...new Set([owner, target.pubkey])].filter((key) => !!key).map((key) => ['p', key!]),
    ...(repo ? [['a', repo]] : []), ['alt', `Status: ${statusLabel(kind)}`],
  ] };
}

export function snippetForm(): LibraryForm {
  return {
    id: 'snippet', title: t('Share code'), submit: t('Publish'),
    fields: [
      { id: 'name', label: t('File name'), required: true, ltr: true, placeholder: 'hello.js' }, { id: 'content', label: t('Code'), type: 'code', required: true },
      { id: 'language', label: t('Language'), ltr: true, placeholder: 'javascript' }, { id: 'description', label: t('Description') },
      { id: 'license', label: t('License'), ltr: true, placeholder: 'MIT' }, TOPICS(),
    ],
    build: (values) => {
      const extension = /\.([a-z0-9]{1,10})$/i.exec(values.name.trim())?.[1].toLowerCase();
      return { kind: SNIPPET, content: values.content, tags: [
        ['name', values.name.trim()], ...optional('l', values.language?.toLowerCase()), ...optional('extension', extension), ...optional('description', values.description),
        ...optional('license', values.license), ...topics(values.topics), ['alt', `Code snippet: ${values.name.trim()}`],
      ] };
    },
  };
}

/** A wiki page; with `from`, one's own version of somebody else's page. */
export function wikiForm(from?: NostrEvent): LibraryForm {
  return {
    id: 'wiki', title: from ? t('Write your version') : t('Write a wiki page'), submit: t('Publish'),
    fields: [TITLE(), { id: 'summary', label: t('Summary') }, { id: 'content', label: t('Text'), type: 'long', required: true, hint: t('Write [name][] to link to another page.') }],
    read: (event) => ({ title: tagOf(event, 'title') ?? tagOf(event, 'd') ?? '', summary: tagOf(event, 'summary') ?? '', content: event.content }),
    build: (values, { base, pubkey }) => {
      const mine = base?.pubkey === pubkey ? base : undefined;
      const name = mine || from ? tagOf(mine ?? from!, 'd') : wikiName(values.title);
      if (!name) throw new Error(t('Enter a title.'));
      const fork = from && !mine ? [['a', addressOf(from)!, '', 'fork'], ['e', from.id, '', 'fork']] : [];
      return { kind: WIKI, content: values.content.trim(), tags: [['d', name], ['title', values.title.trim()], ...optional('summary', values.summary), ...fork, ...kept(mine, ['d', 'title', 'summary']), ['alt', `Wiki page: ${values.title.trim()}`]] };
    },
  };
}

/** Asks the writer of a page to take over one's own version of it. */
export function mergeForm(mine: NostrEvent, original: NostrEvent): LibraryForm {
  return {
    id: 'merge', title: t('Suggest your version'), submit: t('Send'),
    fields: [{ id: 'content', label: t('What did you change?'), type: 'long' }],
    build: (values) => ({ kind: WIKI_MERGE, content: values.content?.trim() ?? '', tags: [['a', addressOf(original)!], ['e', original.id], ['p', original.pubkey], ['e', mine.id, '', 'source'], ['alt', 'Wiki merge request']] }),
  };
}

export function podcastForm(): LibraryForm {
  return {
    id: 'podcast', title: t('My podcast'), submit: t('Save'),
    fields: [TITLE(), { id: 'description', label: t('Description'), type: 'long' }, { id: 'image', label: t('Cover'), type: 'image' }, { id: 'website', label: t('Website'), ltr: true, placeholder: 'https://' }],
    read: (event) => ({ title: tagOf(event, 'title') ?? '', description: tagOf(event, 'description') ?? '', image: tagOf(event, 'image') ?? '', website: tagOf(event, 'website') ?? '' }),
    build: (values, { base }) => ({ kind: PODCAST, content: '', tags: [
      ['title', values.title.trim()], ...optional('description', values.description), ...optional('image', url(values.image, t('Cover'))), ...optional('website', url(values.website, t('Website'))),
      ...kept(base, ['title', 'description', 'image', 'website']), ['alt', `Podcast: ${values.title.trim()}`],
    ] }),
  };
}

export function episodeForm(): LibraryForm {
  return {
    id: 'episode', title: t('New episode'), submit: t('Publish'),
    fields: [TITLE(), { id: 'audio', label: t('Sound'), type: 'audio', required: true }, { id: 'description', label: t('Summary') }, { id: 'image', label: t('Cover'), type: 'image' }, { id: 'content', label: t('Notes'), type: 'long' }, TOPICS()],
    build: (values) => ({ kind: EPISODE, content: values.content?.trim() ?? '', tags: [
      ['title', values.title.trim()], ['audio', url(values.audio, t('Sound'))!, ...(/\.mp3(?:$|\?)/i.test(values.audio) ? ['audio/mpeg'] : [])], ...optional('description', values.description), ...optional('image', url(values.image, t('Cover'))),
      ...topics(values.topics), ['alt', `Podcast episode: ${values.title.trim()}`],
    ] }),
  };
}

const DATE = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/;
function released(value: string | undefined): string[][] {
  if (value?.trim() && !DATE.test(value.trim())) throw new Error(t('Write the date like 2026-05-31.'));
  return optional('released', value);
}
const RELEASED = (): Field => ({ id: 'released', label: t('Released'), ltr: true, placeholder: '2026-05-31' });

export function trackForm(): LibraryForm {
  return {
    id: 'track', title: t('Share a song'), submit: t('Publish'),
    fields: [
      TITLE(), { id: 'artist', label: t('Artist'), required: true }, { id: 'url', label: t('Sound'), type: 'audio', required: true, hint: t('Share only music you may share.') },
      { id: 'image', label: t('Cover'), type: 'image' }, { id: 'album', label: t('Album') }, RELEASED(), { id: 'content', label: t('Notes'), type: 'long' }, TOPICS(),
    ],
    read: (event) => ({
      title: tagOf(event, 'title') ?? '', artist: tagOf(event, 'artist') ?? '', url: tagOf(event, 'url') ?? '', image: tagOf(event, 'image') ?? '', album: tagOf(event, 'album') ?? '',
      released: tagOf(event, 'released') ?? '', content: event.content, topics: tagsOf(event, 't').filter((topic) => topic !== 'music').join(', '),
    }),
    build: (values, { base }) => {
      const src = url(values.url, t('Sound'))!;
      // What the older version said about its file isn't true of another file.
      const file = base && tagOf(base, 'url') !== src ? ['duration', 'format', 'bitrate', 'sample_rate', 'm', 'x', 'size'] : [];
      return { kind: MUSIC_TRACK, content: values.content?.trim() ?? '', tags: [
        ['d', tagOf(base ?? { tags: [] }, 'd') ?? newId()], ['title', values.title.trim()], ['artist', values.artist.trim()], ['url', src], ...optional('image', url(values.image, t('Cover'))),
        ...optional('album', values.album), ...released(values.released), ['t', 'music'], ...topics(values.topics).filter(([, topic]) => topic !== 'music'),
        ...kept(base, ['d', 'title', 'artist', 'url', 'image', 'album', 'released', 't', ...file]), ['alt', `Music track: ${values.title.trim()} by ${values.artist.trim()}`],
      ] };
    },
  };
}

export function playlistForm(): LibraryForm {
  return {
    id: 'playlist', title: t('New playlist'), submit: t('Create'),
    fields: [
      TITLE(), { id: 'type', label: t('Type'), type: 'choice', options: [{ value: 'playlist', label: t('Playlist') }, { value: 'album', label: t('Album') }] },
      { id: 'description', label: t('Description'), type: 'long' }, { id: 'image', label: t('Cover'), type: 'image' }, RELEASED(), TOPICS(),
    ],
    read: (event) => ({
      title: tagOf(event, 'title') ?? '', type: tagsOf(event, 't').some((topic) => topic.toLowerCase() === 'album') ? 'album' : 'playlist', description: tagOf(event, 'description') ?? event.content,
      image: tagOf(event, 'image') ?? '', released: tagOf(event, 'released') ?? '', topics: tagsOf(event, 't').filter((topic) => topic.toLowerCase() !== 'album').join(', '),
    }),
    build: (values, { base }) => ({ kind: PLAYLIST, content: values.description?.trim() ?? '', tags: [
      ['d', tagOf(base ?? { tags: [] }, 'd') ?? newId()], ['title', values.title.trim()], ...optional('description', values.description), ...optional('image', url(values.image, t('Cover'))), ...released(values.released),
      ...(values.type === 'album' ? [['t', 'album']] : []), ...topics(values.topics).filter(([, topic]) => topic !== 'album'),
      ...kept(base, ['d', 'title', 'description', 'image', 'released', 't']), ['alt', `${values.type === 'album' ? 'Album' : 'Playlist'}: ${values.title.trim()}`],
    ] }),
  };
}

const PLATFORMS = ['web', 'android-arm64-v8a', 'ios-arm64', 'darwin-arm64', 'windows-x86_64', 'linux-x86_64'];
export function appForm(): LibraryForm {
  return {
    id: 'app', title: t('List an app'), submit: t('Publish'),
    fields: [
      { id: 'name', label: t('Name'), required: true }, { id: 'id', label: t('App id'), required: true, ltr: true, placeholder: 'com.example.app' }, { id: 'summary', label: t('Summary') },
      { id: 'content', label: t('Description'), type: 'long' }, { id: 'icon', label: t('Icon'), type: 'image' },
      { id: 'platforms', label: t('Platforms'), required: true, ltr: true, placeholder: PLATFORMS.slice(1, 4).join(', ') },
      { id: 'url', label: t('Website'), ltr: true, placeholder: 'https://' }, { id: 'repository', label: t('Source code'), ltr: true, placeholder: 'https://' }, TOPICS(),
    ],
    read: (event) => ({
      name: tagOf(event, 'name') ?? '', id: tagOf(event, 'd') ?? '', summary: tagOf(event, 'summary') ?? '', content: event.content, icon: tagOf(event, 'icon') ?? '', platforms: tagsOf(event, 'f').join(', '),
      url: tagOf(event, 'url') ?? '', repository: tagOf(event, 'repository') ?? '', topics: topicsValue(event),
    }),
    build: (values, { base }) => ({ kind: APP, content: values.content?.trim() ?? '', tags: [
      ['d', tagOf(base ?? { tags: [] }, 'd') ?? values.id.trim()], ['name', values.name.trim()], ...lines(values.platforms).map((id) => ['f', id]), ...optional('summary', values.summary),
      ...optional('icon', url(values.icon, t('Icon'))), ...optional('url', url(values.url, t('Website'))), ...optional('repository', url(values.repository, t('Source code'))), ...topics(values.topics),
      ...kept(base, ['d', 'name', 'f', 'summary', 'icon', 'url', 'repository', 't']), ['alt', `App: ${values.name.trim()}`],
    ] }),
  };
}

export function torrentForm(): LibraryForm {
  return {
    id: 'torrent', title: t('Share a torrent'), submit: t('Publish'),
    fields: [
      { id: 'magnet', label: t('Magnet link'), required: true, ltr: true, placeholder: 'magnet:?xt=urn:btih:' }, TITLE(), { id: 'content', label: t('Description'), type: 'long' },
      { id: 'files', label: t('Files'), type: 'long', hint: t('One file per line.') }, TOPICS(),
    ],
    build: (values) => {
      const magnet = values.magnet.trim();
      const hash = /(?:urn:btih:|^)([0-9a-f]{40})(?:$|&)/i.exec(magnet)?.[1].toLowerCase();
      if (!hash) throw new Error(t('Enter a valid magnet link.'));
      const trackers = magnet.startsWith('magnet:') ? new URLSearchParams(magnet.slice(magnet.indexOf('?') + 1)).getAll('tr') : [];
      const files = (values.files ?? '').split('\n').map((name) => name.trim()).filter(Boolean).slice(0, 500);
      return { kind: TORRENT, content: values.content?.trim() ?? '', tags: [
        ['title', values.title.trim()], ['x', hash], ...files.map((name) => ['file', name]), ...trackers.filter((tracker) => /^(?:udp|https?|wss):\/\/\S+$/i.test(tracker)).slice(0, 20).map((tracker) => ['tracker', tracker]),
        ...topics(values.topics), ['alt', `Torrent: ${values.title.trim()}`],
      ] };
    },
  };
}

export function siteForm(): LibraryForm {
  return {
    id: 'site', title: t('Publish a site'), submit: t('Publish'),
    fields: [
      { id: 'name', label: t('Short name'), required: true, ltr: true, placeholder: 'blog', hint: t('1 to 13 letters, numbers or -') }, TITLE(), { id: 'description', label: t('Description') },
      { id: 'folder', label: t('Folder with index.html'), type: 'folder', required: true },
    ],
    read: (event) => ({ name: tagOf(event, 'd') ?? '', title: tagOf(event, 'title') ?? '', description: tagOf(event, 'description') ?? '' }),
    build: (values, { base, site = [] }) => {
      const name = tagOf(base ?? { tags: [] }, 'd') ?? values.name.trim().toLowerCase();
      if (!/^[a-z0-9-]{0,12}[a-z0-9]$/.test(name)) throw new Error(t('Short name: 1 to 13 letters, numbers or -'));
      if (!site.some((file) => file.path === '/index.html')) throw new Error(t('The folder has no index.html.'));
      return { kind: NAMED_SITE, content: '', tags: [
        ['d', name], ['title', values.title.trim()], ...optional('description', values.description), ...site.map((file) => ['path', file.path, file.hash]),
        ...kept(base, ['d', 'title', 'description', 'path', 'x']), ['alt', `Site: ${values.title.trim()}`],
      ] };
    },
  };
}

export function bookmarkForm(): LibraryForm {
  return {
    id: 'link', title: t('Save a link'), submit: t('Save'),
    fields: [{ id: 'url', label: t('Address'), required: true, ltr: true, placeholder: 'https://' }, TITLE(), { id: 'content', label: t('Note'), type: 'long' }, TOPICS()],
    read: (event) => ({ url: bookmarkUrl(event) ?? '', title: tagOf(event, 'title') ?? '', content: event.content, topics: topicsValue(event) }),
    build: (values, { base }) => {
      const address = url(values.url, t('Address'))!;
      return { kind: WEB_BOOKMARK, content: values.content?.trim() ?? '', tags: [
        ['d', tagOf(base ?? { tags: [] }, 'd') ?? address.replace(/^https:\/\//, '').replace(/^([^/?#]+)\/$/, '$1')], ['title', values.title.trim()],
        ['published_at', tagOf(base ?? { tags: [] }, 'published_at') ?? String(Math.floor(Date.now() / 1000))], ...topics(values.topics), ...kept(base, ['d', 'title', 'published_at', 't']), ['alt', `Web link: ${values.title.trim()}`],
      ] };
    },
  };
}

const scores = () => [1, 2, 3, 4, 5].map((score) => ({ value: String(score), label: String(score) }));
export function geocacheForm(): LibraryForm {
  return {
    id: 'geocache', title: t('Hide a geocache'), submit: t('Publish'),
    fields: [
      { id: 'name', label: t('Name'), required: true }, { id: 'place', label: t('Place'), type: 'place', required: true, ltr: true, placeholder: '59.91273, 10.74609' }, { id: 'content', label: t('Description'), type: 'long', required: true },
      { id: 'difficulty', label: t('Difficulty'), type: 'choice', options: scores() }, { id: 'terrain', label: t('Terrain'), type: 'choice', options: scores() },
      { id: 'size', label: t('Size'), type: 'choice', options: [['micro', t('Micro')], ['small', t('Small')], ['regular', t('Medium')], ['large', t('Large')], ['other', t('Other')]].map(([value, label]) => ({ value, label })) },
      { id: 'hint', label: t('Hint') }, { id: 'image', label: t('Photo'), type: 'image' },
    ],
    read: (event) => {
      const hash = tagsOf(event, 'g').sort((a, b) => b.length - a.length)[0];
      const place = hash ? decodeGeohash(hash) : undefined;
      return {
        name: tagOf(event, 'name') ?? '', content: event.content, place: place ? `${place.lat.toFixed(5)}, ${place.lon.toFixed(5)}` : '', difficulty: tagOf(event, 'D') ?? '1', terrain: tagOf(event, 'T') ?? '1',
        size: tagOf(event, 'S') ?? 'small', hint: tagOf(event, 'hint') ?? '', image: tagOf(event, 'image') ?? '',
      };
    },
    build: (values, { base }) => {
      const [lat, lon] = values.place.split(',').map((part) => Number(part.trim()));
      if (!values.place.includes(',') || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error(t('Enter the place as latitude, longitude.'));
      const hash = encodeGeohash({ lat, lon }, 9);
      return { kind: GEOCACHE, content: values.content.trim(), tags: [
        ['d', tagOf(base ?? { tags: [] }, 'd') ?? newId()], ['name', values.name.trim()], ...Array.from({ length: 7 }, (_, index) => ['g', hash.slice(0, index + 3)]),
        ['D', values.difficulty || '1'], ['T', values.terrain || '1'], ['S', values.size || 'small'], ...(base ? [] : [['t', 'traditional']]), ...optional('hint', values.hint), ...optional('image', url(values.image, t('Photo'))),
        ...kept(base, ['d', 'name', 'g', 'D', 'T', 'S', 'hint', 'image']), ['alt', `Geocache: ${values.name.trim()}`],
      ] };
    },
  };
}

/** A visit to a geocache (NIP-CC): found, or a comment saying otherwise. */
export function geocacheLogForm(cache: NostrEvent): LibraryForm {
  const verified = /^[0-9a-f]{64}$/.test(tagOf(cache, 'verification') ?? '');
  return {
    id: 'log', title: t('Log a visit'), submit: t('Send'),
    fields: [
      { id: 'result', label: t('Result'), type: 'choice', options: [{ value: 'found', label: t('Found it') }, { value: 'dnf', label: t('Did not find it') }, { value: 'note', label: t('Note') }, { value: 'maintenance', label: t('Needs repair') }] },
      { id: 'content', label: t('Message'), type: 'long', required: true }, { id: 'image', label: t('Photo'), type: 'image' },
      ...(verified ? [{ id: 'code', label: t('Code in the box'), ltr: true, hint: t('Proves that you were there.') }] : []),
    ],
    build: (values, { pubkey }) => {
      const address = addressOf(cache)!;
      const photo = optional('image', url(values.image, t('Photo')));
      if ((values.result || 'found') !== 'found') {
        return { kind: 1111, content: values.content.trim(), tags: [['A', address], ['K', String(GEOCACHE)], ['P', cache.pubkey], ['a', address], ['k', String(GEOCACHE)], ['p', cache.pubkey], ['e', cache.id], ['E', cache.id], ['t', values.result], ...photo] };
      }
      return { kind: GEOCACHE_FOUND, content: values.content.trim(), tags: [['a', address], ['p', cache.pubkey], ...photo, ...(values.code?.trim() ? [['verification', JSON.stringify(proofOfVisit(cache, values.code, pubkey))]] : []), ['alt', 'Geocache found']] };
    },
  };
}

const cacheCode = (cache: NostrEvent) => nip19.naddrEncode({ kind: GEOCACHE, pubkey: cache.pubkey, identifier: tagOf(cache, 'd') ?? '' });

/** Signs the visit with the key hidden in the box (usually a QR code there). The key is not kept. */
function proofOfVisit(cache: NostrEvent, code: string, finder: string): NostrEvent {
  let key: Uint8Array | undefined;
  const text = code.trim().split(/[#=/]/).at(-1) ?? '';
  if (/^[0-9a-f]{64}$/i.test(text)) key = Uint8Array.from(text.match(/../g)!, (byte) => parseInt(byte, 16));
  else {
    try {
      const decoded = nip19.decode(text);
      if (decoded.type === 'nsec') key = decoded.data;
    } catch { /* Not a key: said below. */ }
  }
  if (!key || getPublicKey(key) !== tagOf(cache, 'verification')) throw new Error(t('This code is not from this box.'));
  const { kind, content, tags, created_at, pubkey, id, sig } = finalizeEvent({
    kind: GEOCACHE_PROOF, created_at: Math.floor(Date.now() / 1000), content: `Geocache verification for ${nip19.npubEncode(finder)}`, tags: [['a', `${finder}:${cacheCode(cache)}`]],
  }, key);
  return { kind, content, tags, created_at, pubkey, id, sig };
}

/** Whether a "found it" carries a proof signed with the box's own key. */
export function isVerifiedFind(log: NostrEvent, cache: NostrEvent): boolean {
  const key = tagOf(cache, 'verification');
  if (!key || log.kind !== GEOCACHE_FOUND) return false;
  try {
    const proof = JSON.parse(tagOf(log, 'verification') ?? '') as NostrEvent;
    const [finder, code] = (tagOf(proof, 'a') ?? '').split(':');
    const target = nip19.decode(code);
    return proof.kind === GEOCACHE_PROOF && proof.pubkey === key && finder === log.pubkey && target.type === 'naddr' && target.data.kind === GEOCACHE
      && target.data.pubkey === cache.pubkey && target.data.identifier === tagOf(cache, 'd') && verifyEvent(proof);
  } catch {
    return false;
  }
}

export function mintReviewForm(mint: NostrEvent): LibraryForm {
  return {
    id: 'review', title: t('Recommend this mint'), submit: t('Recommend'),
    fields: [{ id: 'content', label: t('Why?'), type: 'long' }],
    build: (values) => ({ kind: MINT_REVIEW, content: values.content?.trim() ?? '', tags: [['k', String(mint.kind === FEDIMINT ? FEDIMINT : CASHU_MINT)], ['d', tagOf(mint, 'd') ?? ''], ...tagsOf(mint, 'u').slice(0, 3).map((value) => ['u', value]), ['a', addressOf(mint)!], ['alt', 'Mint recommendation']] }),
  };
}

export function chessForm(): LibraryForm {
  return {
    id: 'chess', title: t('Share a chess game'), submit: t('Publish'),
    fields: [{ id: 'content', label: 'PGN', type: 'code', required: true, placeholder: '1. e4 e5 2. Nf3 Nc6 *' }],
    build: (values) => ({ kind: CHESS_GAME, content: values.content.trim(), tags: [['alt', `Chess game: ${values.content.trim().replace(/\s+/g, ' ').slice(0, 100)}`]] }),
  };
}

export function colorForm(): LibraryForm {
  const names: Record<ColorLayout, string> = { horizontal: t('Rows'), vertical: t('Columns'), grid: t('Grid'), star: t('Star'), checkerboard: t('Checkerboard'), diagonalStripes: t('Diagonal') };
  return {
    id: 'color', title: t('Share colors'), submit: t('Publish'),
    fields: [
      { id: 'colors', label: t('Colors'), type: 'colors', required: true }, { id: 'layout', label: t('Arrangement'), type: 'choice', options: COLOR_LAYOUTS.map((value) => ({ value, label: names[value] })) },
      { id: 'name', label: t('Name') }, { id: 'emoji', label: t('Emoji') },
    ],
    build: (values) => {
      const colors = values.colors.split(',').map((color) => color.toUpperCase());
      const event = { kind: COLOR_MOMENT, content: values.emoji?.trim() ?? '', tags: [...colors.map((color) => ['c', color]), ['layout', values.layout], ...optional('name', values.name?.slice(0, 50)), ['alt', `Color moment: ${colors.join(', ')}`]] };
      const read = readColorMoment(event);
      if (!read) throw new Error(t('Choose 3 to 6 colors.'));
      if (event.content && !read.emoji) throw new Error(t('Enter one emoji.'));
      return event;
    },
  };
}

/** `answers` is the song this one replies to. */
export function ocarinaForm(answers?: NostrEvent): LibraryForm {
  return {
    id: 'ocarina', title: answers ? t('Answer with a song') : t('Write an ocarina song'), submit: t('Publish'),
    fields: [{ id: 'song', label: t('Song'), type: 'song', required: true }, { id: 'title', label: t('Title') }],
    build: (values) => {
      const song = readDraft(values.song ?? '');
      if (song.notes.length < MIN_NOTES) throw new Error(tf('Write at least {n} notes.', { n: MIN_NOTES }));
      return { kind: OCARINA, content: '', tags: songTags(song, values.title, answers) };
    },
  };
}

/** The quiz window is its own (`QuizEditor`); this only names it. */
export const quizForm = (): LibraryForm => ({ id: 'quiz', title: t('Make a quiz'), submit: t('Publish'), fields: [], build: () => { throw new Error('Not used'); } });

const fileTags = (values: Values, id: string): string[][] => [...optional('x', values[`${id}:hash`]), ...optional('size', values[`${id}:size`])];

export function bookForm(): LibraryForm {
  return {
    id: 'book', title: t('Share a book'), submit: t('Publish'),
    fields: [
      TITLE(), { id: 'url', label: t('File'), type: 'file', accept: '.pdf,.epub,application/pdf,application/epub+zip', required: true, hint: t('Share only books you may share.') }, { id: 'summary', label: t('Summary') },
      { id: 'content', label: t('Description'), type: 'long' }, { id: 'image', label: t('Cover'), type: 'image' }, { id: 'language', label: t('Language'), ltr: true, placeholder: 'en' }, TOPICS(),
    ],
    read: (event) => ({
      title: tagOf(event, 'title') ?? '', url: tagOf(event, 'url') ?? '', 'url:hash': tagOf(event, 'x') ?? '', 'url:size': tagOf(event, 'size') ?? '', summary: tagOf(event, 'summary') ?? '', content: event.content,
      image: tagOf(event, 'image') ?? '', language: tagOf(event, 'l') ?? '', topics: topicsValue(event),
    }),
    build: (values, { base }) => {
      const file = url(values.url, t('File'))!;
      const known = base && tagOf(base, 'url') === file ? tagOf(base, 'm') : undefined;
      const type = known ?? (/\.pdf(?:$|\?)/i.test(file) ? 'application/pdf' : /\.epub(?:$|\?)/i.test(file) ? 'application/epub+zip' : undefined);
      if (!type) throw new Error(t('Choose a PDF or EPUB file.'));
      return { kind: EBOOK, content: values.content?.trim() ?? '', tags: [
        ['d', tagOf(base ?? { tags: [] }, 'd') ?? newId()], ['title', values.title.trim()], ['url', file], ['m', type], ...fileTags(values, 'url'), ...optional('summary', values.summary), ...optional('image', url(values.image, t('Cover'))),
        ...optional('l', values.language), ...topics(values.topics), ['published_at', tagOf(base ?? { tags: [] }, 'published_at') ?? String(Math.floor(Date.now() / 1000))],
        ...kept(base, ['d', 'title', 'url', 'm', 'x', 'size', 'summary', 'image', 'l', 't', 'published_at']), ['alt', `Ebook: ${values.title.trim()}`],
      ] };
    },
  };
}

export function bookReviewForm(isbn?: string): LibraryForm {
  return {
    id: 'book-review', title: t('Review a book'), submit: t('Publish'),
    fields: [
      ...(isbn ? [] : [{ id: 'isbn', label: 'ISBN', required: true, ltr: true, placeholder: '978-0-14-118280-3', hint: t('The number by the barcode.') }]),
      { id: 'stars', label: t('Stars'), type: 'choice' as const, options: [5, 4, 3, 2, 1].map((stars) => ({ value: String(stars), label: '★'.repeat(stars) })) }, { id: 'content', label: t('Review'), type: 'long' as const, required: true },
      { id: 'spoiler', label: t('Tells the ending'), type: 'choice' as const, options: [{ value: '', label: t('No') }, { value: 'yes', label: t('Yes') }] },
    ],
    read: (event) => { const review = readReview(event); return { isbn: review?.isbn ?? '', stars: String(Math.max(1, Math.round(review?.stars ?? 5))), content: event.content, spoiler: review?.warning ? 'yes' : '' }; },
    build: (values, { base }) => {
      const number = isbn ?? readIsbn(values.isbn);
      if (!number) throw new Error(t('This is not an ISBN.'));
      return { kind: BOOK_REVIEW, content: values.content.trim(), tags: [
        ['d', `isbn:${number}`], ['k', 'isbn'], ['i', `isbn:${number}`], ['rating', String(Number(values.stars || 5) / 5)], ...(values.spoiler ? [['content-warning', 'Spoiler']] : []),
        ...kept(base, ['d', 'k', 'i', 'rating', 'content-warning']), ['alt', `Book review: ISBN ${number}`],
      ] };
    },
  };
}

export function webxdcForm(): LibraryForm {
  return {
    id: 'webxdc', title: t('Share a mini app'), submit: t('Publish'),
    fields: [{ id: 'name', label: t('Name'), required: true }, { id: 'url', label: t('File'), type: 'file', accept: '.xdc', required: true, hint: t('A webxdc app: a .xdc file.') }, { id: 'content', label: t('Description'), type: 'long' }, { id: 'image', label: t('Icon'), type: 'image' }],
    build: (values) => {
      if (!values['url:hash']) throw new Error(t('Choose the file from this device.'));
      return { kind: 1063, content: values.content?.trim() ?? '', tags: [
        ['url', url(values.url, t('File'))!], ['m', WEBXDC_MIME], ...fileTags(values, 'url'), ['webxdc', crypto.randomUUID()], ...optional('image', url(values.image, t('Icon'))), ['alt', `Webxdc app: ${values.name.trim()}`],
      ] };
    },
  };
}

/** What can be made in a section. The first is the section's own button. */
export function sectionForms(section: string): LibraryForm[] {
  switch (section) {
    case 'wiki': return [wikiForm()];
    case 'music': return [trackForm()];
    case 'playlists': return [playlistForm()];
    case 'books': return [bookForm(), bookReviewForm()];
    case 'quizzes': return [quizForm()];
    case 'miniapps': return [webxdcForm()];
    case 'colors': return [colorForm()];
    case 'ocarina': return [ocarinaForm()];
    case 'podcasts': return [episodeForm(), podcastForm()];
    case 'apps': return [appForm()];
    case 'code': return [repoForm()];
    case 'snippets': return [snippetForm()];
    case 'links': return [bookmarkForm()];
    case 'sites': return [siteForm()];
    case 'torrents': return [torrentForm()];
    case 'geocaches': return [geocacheForm()];
    case 'chess': return [chessForm()];
    default: return [];
  }
}

/** The form that edits one's own item, for kinds whose newest version replaces the older. */
export function editForm(event: NostrEvent): LibraryForm | undefined {
  if (!isAddressable(event.kind) && event.kind !== PODCAST) return undefined;
  const forms: Record<number, (() => LibraryForm) | undefined> = { [REPO]: repoForm, [WIKI]: () => wikiForm(), [PODCAST]: podcastForm, [MUSIC_TRACK]: trackForm, [PLAYLIST]: playlistForm, [APP]: appForm, [NAMED_SITE]: siteForm, [WEB_BOOKMARK]: bookmarkForm, [GEOCACHE]: geocacheForm, [EBOOK]: bookForm, [BOOK_REVIEW]: () => bookReviewForm(readReview(event)?.isbn), ...(quizDraft(event) ? { [QUIZ]: quizForm } : {}) };
  return forms[event.kind]?.();
}
