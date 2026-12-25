/**
 * Startup configuration validation. The config module exits the process on
 * invalid settings, so each case runs in a child process.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const CONFIG = fileURLToPath(new URL('../../src/config/index.js', import.meta.url));

const loadConfig = (overrides) =>
  spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `await import(${JSON.stringify(CONFIG)})`],
    {
      env: { ...process.env, ...overrides },
      encoding: 'utf8',
    }
  );

describe('configuration validation', () => {
  it('accepts the test configuration', () => {
    assert.equal(loadConfig({}).status, 0);
  });

  const rejected = [
    ['TRUST_PROXY=true (trusts every forwarded hop)', { TRUST_PROXY: 'true' }, /TRUST_PROXY/],
    ['a wildcard CORS origin', { CORS_ORIGINS: '*' }, /wildcard origins/],
    [
      'an insecure refresh cookie in production',
      { NODE_ENV: 'production', REFRESH_COOKIE_SECURE: 'false' },
      /must be Secure in production/,
    ],
    [
      'SameSite=None without Secure',
      { REFRESH_COOKIE_SAMESITE: 'none', REFRESH_COOKIE_SECURE: 'false' },
      /SameSite=None/,
    ],
    ['a short JWT secret', { JWT_SECRET: 'too-short' }, /JWT_SECRET/],
    ['a malformed duration', { JWT_ACCESS_EXPIRES_IN: '15 minutes' }, /JWT_ACCESS_EXPIRES_IN/],
  ];

  for (const [label, overrides, message] of rejected) {
    it(`rejects ${label}`, () => {
      const result = loadConfig(overrides);
      assert.equal(result.status, 1);
      assert.match(result.stderr, message);
    });
  }

  it('accepts a list of trusted proxy addresses', () => {
    assert.equal(loadConfig({ TRUST_PROXY: 'loopback, 10.0.0.0/8' }).status, 0);
  });
});
