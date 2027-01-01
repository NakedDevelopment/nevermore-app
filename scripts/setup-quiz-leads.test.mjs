import assert from 'node:assert/strict';
import test from 'node:test';
import { PRODUCTION_PROJECT_ID, readSetupConfig } from './setup-quiz-leads.mjs';

test('setup refuses the production project and missing credentials', () => {
  assert.throws(
    () => readSetupConfig({
      APPWRITE_ENDPOINT: 'https://nyc.cloud.appwrite.io/v1',
      APPWRITE_PROJECT_ID: PRODUCTION_PROJECT_ID,
      APPWRITE_DATABASE_ID: 'db',
      APPWRITE_API_KEY: 'secret-key',
    }),
    /production Appwrite project/,
  );

  assert.throws(
    () => readSetupConfig({
      APPWRITE_ENDPOINT: 'https://nyc.cloud.appwrite.io/v1',
      APPWRITE_PROJECT_ID: 'staging-project',
      APPWRITE_DATABASE_ID: 'db',
    }),
    /APPWRITE_API_KEY/,
  );

  const config = readSetupConfig({
    APPWRITE_ENDPOINT: 'https://nyc.cloud.appwrite.io/v1',
    APPWRITE_PROJECT_ID: 'staging-project',
    APPWRITE_DATABASE_ID: 'staging-db',
    APPWRITE_API_KEY: 'secret-key',
  });
  assert.equal(config.projectId, 'staging-project');
});
