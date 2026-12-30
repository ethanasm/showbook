/** The device half of `lib/export-data.ts`. */

import { Platform, Share } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';

import type { ExportDeps } from './export-data';

async function shareFile(name: string, json: string): Promise<boolean> {
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  try {
    file.write(json);
    const { action } = await Share.share({ url: file.uri });
    return action !== Share.dismissedAction;
  } finally {
    // The whole account is in it, so it doesn't stay in the cache.
    if (file.exists) file.delete();
  }
}

async function saveToFolder(name: string, json: string): Promise<boolean> {
  const folder = await Directory.pickDirectoryAsync();
  folder.createFile(name, 'application/json').write(json);
  return true;
}

export const deviceExport: ExportDeps = {
  fetch: (url, init) => fetch(url, init),
  deliver: Platform.OS === 'ios' ? shareFile : saveToFolder,
};
