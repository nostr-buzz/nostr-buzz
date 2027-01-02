import { t } from '@/lib/i18n';
import { readTelegram } from '@/lib/move/telegram';
import { MAX_FILE, type MovedExport } from '@/lib/move/types';
import { readWhatsApp, whatsAppTitle } from '@/lib/move/whatsapp';
import { openZip } from '@/lib/move/zip';

const baseName = (path: string) => path.split('/').at(-1)!;

/** Opens what the person picked: a zip, a text file, `result.json`, or the files of a folder. */
export async function readExport(picked: readonly File[]): Promise<MovedExport> {
  // A zip in a picked folder is a file someone sent.
  const zip = picked.find((file) => !file.webkitRelativePath && /\.zip$/i.test(file.name));
  const files = new Map<string, (limit?: number) => Promise<Blob | undefined>>();
  if (zip) {
    const opened = await openZip(zip).catch(() => { throw new Error(t('This file is damaged.')); });
    for (const name of opened.names) if (!name.startsWith('__MACOSX/')) files.set(name, (limit) => opened.read(name, limit));
  } else {
    for (const file of picked) files.set(file.webkitRelativePath || file.name, () => Promise.resolve(file));
  }
  const find = (test: RegExp) => [...files.keys()].filter((path) => test.test(baseName(path)));
  const textOf = async (path: string) => (await (await files.get(path)!())!.text());

  const json = find(/^result.*\.json$/i)[0] ?? find(/\.json$/i)[0];
  let damaged = false;
  if (json) {
    const root = json.slice(0, -baseName(json).length);
    let chats: MovedExport['chats'] = [];
    try {
      chats = readTelegram(await textOf(json), (path) => files.has(root + path));
    } catch {
      // It may only be a file someone sent in a WhatsApp chat.
      damaged = true;
    }
    if (chats.length) return { chats, open: (path) => files.get(root + path)?.(MAX_FILE) ?? Promise.resolve(undefined) };
  }
  for (const path of find(/\.txt$/i)) {
    const root = path.slice(0, -baseName(path).length);
    const title = whatsAppTitle(baseName(path)) ?? (zip && whatsAppTitle(zip.name)) ?? baseName(zip?.name ?? path).replace(/\.\w+$/, '');
    const chat = readWhatsApp(await textOf(path), title, (name) => files.has(root + name));
    if (chat) return { chats: [chat], open: (name) => files.get(root + name)?.(MAX_FILE) ?? Promise.resolve(undefined) };
  }
  if (damaged) throw new Error(t('This file is damaged.'));
  if (find(/^messages\d*\.html$/i).length) throw new Error(t('This is an HTML export. Choose JSON in Telegram.'));
  throw new Error(t('No chats found in this file.'));
}
