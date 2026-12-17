/**
 * Refresh the function's deploy copy of scripts/backup-appwrite.mjs.
 * The weekly function bundle cannot see the repo root, so the copy is what
 * Appwrite uploads. Tests refuse a copy that differs from the script.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export function stageBackupSource(destination = path.join(here, 'src', 'backup-appwrite.mjs')) {
  const source = path.resolve(here, '../../scripts/backup-appwrite.mjs');
  fs.copyFileSync(source, destination);
  return { source, destination };
}

function isCliEntry() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (isCliEntry()) {
  const result = stageBackupSource();
  console.log(`staged=${path.relative(process.cwd(), result.destination)}`);
}
