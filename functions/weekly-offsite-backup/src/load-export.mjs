import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export function exportModulePaths() {
  return {
    source: path.resolve(here, '../../../scripts/backup-appwrite.mjs'),
    deployCopy: path.resolve(here, './backup-appwrite.mjs'),
  };
}

export async function loadExportModule() {
  const { source, deployCopy } = exportModulePaths();
  const hasSource = fs.existsSync(source);
  const hasCopy = fs.existsSync(deployCopy);
  if (hasSource && hasCopy) {
    const original = fs.readFileSync(source);
    const copy = fs.readFileSync(deployCopy);
    if (!original.equals(copy)) {
      throw new Error(
        'functions/weekly-offsite-backup/src/backup-appwrite.mjs does not match scripts/backup-appwrite.mjs. Run npm run backup:stage-function.',
      );
    }
  }
  const chosen = hasSource ? source : deployCopy;
  if (!fs.existsSync(chosen)) {
    throw new Error(
      'backup-appwrite.mjs is not available. Run npm run backup:stage-function before deploying the function.',
    );
  }
  return import(pathToFileURL(chosen).href);
}
