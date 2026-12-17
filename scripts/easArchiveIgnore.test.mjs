import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ignore from 'ignore';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MODULE_FILES = [
  'modules/firebase-test-lab/android/build.gradle',
  'modules/firebase-test-lab/android/src/main/AndroidManifest.xml',
  'modules/firebase-test-lab/android/src/main/java/expo/modules/firebasetestlab/FirebaseTestLabModule.kt',
];

/**
 * eas-cli's Ignore.createForCopyingAsync loads .easignore with the `ignore`
 * package and also ignores .git and node_modules. When .easignore exists it
 * does not read .gitignore, so the modules exception in .gitignore never
 * applies to the upload.
 */
function easArchiveIgnore() {
  return ignore().add('.git\nnode_modules\n').add(fs.readFileSync(path.join(root, '.easignore'), 'utf8'));
}

test('EAS archive filter keeps the Test Lab module and drops root native projects', () => {
  const rules = fs.readFileSync(path.join(root, '.easignore'), 'utf8');
  const patterns = rules.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  for (const pattern of patterns) {
    assert.equal(pattern.startsWith('/'), true, `${pattern} is anchored to the repo root`);
  }
  assert.equal(patterns.includes('/android/'), true);
  assert.equal(patterns.includes('/ios/'), true);
  assert.equal(patterns.includes('android/'), false);
  assert.equal(patterns.includes('ios/'), false);

  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  const archive = easArchiveIgnore();
  const kept = tracked.filter((file) => !archive.ignores(file));

  for (const file of MODULE_FILES) {
    assert.equal(tracked.includes(file), true, `${file} is tracked`);
    assert.equal(archive.ignores(file), false, `${file} is kept`);
    assert.equal(kept.includes(file), true);
  }

  assert.equal(archive.ignores('android/app/build.gradle'), true);
  assert.equal(archive.ignores('ios/Podfile'), true);
  assert.equal(kept.some((file) => file === 'android' || file.startsWith('android/')), false);
  assert.equal(kept.some((file) => file === 'ios' || file.startsWith('ios/')), false);

  const unanchored = ignore().add('android/\nios/\n');
  assert.equal(unanchored.ignores(MODULE_FILES[0]), true);

  const gitignoreOnly = ignore().add(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'));
  assert.equal(gitignoreOnly.ignores('play-service-account.json'), true);
  assert.equal(archive.ignores('play-service-account.json'), false);
  assert.equal(gitignoreOnly.ignores(MODULE_FILES[0]), false);
});
