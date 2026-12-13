import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GOVERNING_LAW_FALLBACK, readLegalSettings } from '../legal';

describe('readLegalSettings', () => {
  it('returns the configured values, trimmed', () => {
    assert.deepEqual(
      readLegalSettings({
        LEGAL_CONTACT_EMAIL: '  owner@deploy.test ',
        LEGAL_GOVERNING_LAW: ' the State of Oregon, USA ',
      }),
      { contactEmail: 'owner@deploy.test', governingLaw: 'the State of Oregon, USA' },
    );
  });

  it('returns null for unset or blank values instead of a made-up address', () => {
    assert.deepEqual(readLegalSettings({}), { contactEmail: null, governingLaw: null });
    assert.deepEqual(
      readLegalSettings({ LEGAL_CONTACT_EMAIL: '   ', LEGAL_GOVERNING_LAW: '' }),
      { contactEmail: null, governingLaw: null },
    );
  });

  it('reads process.env by default', () => {
    const before = process.env.LEGAL_CONTACT_EMAIL;
    process.env.LEGAL_CONTACT_EMAIL = 'runtime@deploy.test';
    try {
      assert.equal(readLegalSettings().contactEmail, 'runtime@deploy.test');
    } finally {
      if (before === undefined) delete process.env.LEGAL_CONTACT_EMAIL;
      else process.env.LEGAL_CONTACT_EMAIL = before;
    }
  });

  it('has a fallback that names no real jurisdiction', () => {
    assert.match(GOVERNING_LAW_FALLBACK, /operator/);
  });
});
