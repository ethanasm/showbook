import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isEmailAllowed } from '../auth-allowlist';
import { isTestIdentity, testIdentitiesAllowed } from '../test-identity';

const env = process.env as Record<string, string | undefined>;
const before = { NODE_ENV: env.NODE_ENV, ENABLE_TEST_ROUTES: env.ENABLE_TEST_ROUTES };

describe('test identities', () => {
  afterEach(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete env[key];
      else env[key] = value;
    }
  });

  it('knows a reserved .test address from a real one', () => {
    assert.equal(isTestIdentity('pro-user@journey.test'), true);
    assert.equal(isTestIdentity('PRO@JOURNEY.TEST '), true);
    assert.equal(isTestIdentity('someone@latest.com'), false);
    assert.equal(isTestIdentity('test@example.com'), false);
    assert.equal(isTestIdentity(null), false);
  });

  it('a live server open to everyone still refuses them', () => {
    env.NODE_ENV = 'production';
    delete env.ENABLE_TEST_ROUTES;
    const open = { emails: [], domains: [] };
    assert.equal(isEmailAllowed('pro-user@journey.test', open), false);
    assert.equal(isEmailAllowed('someone@example.com', open), true);
  });

  it('lets them in where they are named, or on a test server', () => {
    env.NODE_ENV = 'production';
    delete env.ENABLE_TEST_ROUTES;
    assert.equal(isEmailAllowed('phone@journey.test', { emails: ['phone@journey.test'], domains: [] }), true);
    assert.equal(testIdentitiesAllowed({ NODE_ENV: 'production', ENABLE_TEST_ROUTES: '1' }), true);
    assert.equal(testIdentitiesAllowed({ NODE_ENV: 'development' }), true);
    assert.equal(testIdentitiesAllowed({ NODE_ENV: 'production' }), false);
  });
});
