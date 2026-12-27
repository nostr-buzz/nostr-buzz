/** A folder of chats the user made (Work, Family). A chat can be in several. */
export interface ChatFolder {
  id: string;
  name: string;
  chats: string[];
}

export const MAX_FOLDERS = 12;
export const MAX_FOLDER_NAME = 24;

/** The new list after saving a folder: changed in place, or added at the end. */
export function withFolder(folders: readonly ChatFolder[], folder: ChatFolder): ChatFolder[] {
  const clean = { ...folder, name: folder.name.trim().slice(0, MAX_FOLDER_NAME), chats: [...new Set(folder.chats)] };
  if (!clean.name) return [...folders];
  if (folders.some((item) => item.id === clean.id)) return folders.map((item) => (item.id === clean.id ? clean : item));
  return folders.length < MAX_FOLDERS ? [...folders, clean] : [...folders];
}
