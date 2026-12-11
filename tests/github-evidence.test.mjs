import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import api from '@forge/api';
import { getGitHubEvidence } from '../src/index.js';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048
});

const originalFetch = api.fetch;
const originalEnv = {
  appId: process.env.GITHUB_APP_ID,
  installationId: process.env.GITHUB_INSTALLATION_ID,
  privateKey: process.env.GITHUB_APP_PRIVATE_KEY
};

const installationId = '12345678';

function response(status, data) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    headers: { get: () => null }
  };
}

async function runScenario(branchMode, pullMode) {
  process.env.GITHUB_APP_ID = 'local-test-app';
  process.env.GITHUB_INSTALLATION_ID = installationId;
  process.env.GITHUB_APP_PRIVATE_KEY =
    privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  api.fetch = async (url, options = {}) => {
    const parsed = new URL(url);

    if (
      options.method === 'POST' &&
      parsed.pathname.endsWith(
        `/app/installations/${installationId}/access_tokens`
      )
    ) {
      return response(201, { token: 'fake-local-test-token' });
    }

    let mode;

    if (parsed.pathname.endsWith('/branches')) {
      mode = branchMode;
    } else if (parsed.pathname.endsWith('/pulls')) {
      mode = pullMode;
    } else {
      throw new Error(`Unexpected test request: ${parsed.pathname}`);
    }

    if (mode === 'network-error') {
      throw new Error('Simulated network failure');
    }

    if (typeof mode === 'number') {
      return response(mode, { message: 'Simulated HTTP failure' });
    }

    return response(200, mode);
  };

  return getGitHubEvidence({ issueKey: 'DESIGN-8' });
}

test('GitHub evidence failure handling', async (t) => {
  try {
    await t.test('Both listings succeed', async () => {
      const result = await runScenario([], []);

      assert.equal(result.success, true);
      assert.equal(result.evidenceStatus, 'complete_within_limits');
      assert.equal(result.coverageStatus, 'issue_linked_only');
    });

    await t.test('Branch listing returns HTTP 500', async () => {
      const result = await runScenario(500, []);

      assert.equal(result.success, true);
      assert.equal(result.evidenceStatus, 'partial');
      assert.equal(result.coverageStatus, 'issue_linked_only');
      assert.ok(result.warnings.some(w => w.includes('Branch listing failed')));
    });

    await t.test('Pull request listing returns HTTP 403', async () => {
      const result = await runScenario([], 403);

      assert.equal(result.success, true);
      assert.equal(result.evidenceStatus, 'partial');
      assert.equal(result.coverageStatus, 'issue_linked_only');
      assert.ok(result.warnings.some(w => w.includes('Pull request listing failed')));
    });

    await t.test('Both listings fail with HTTP 401', async () => {
      const result = await runScenario(401, 401);

      assert.equal(result.success, false);
      assert.equal(result.evidenceStatus, 'unavailable');
      assert.equal(result.coverageStatus, 'unavailable');
      assert.equal(result.warnings.length, 2);
    });

    await t.test('Branch request has a network failure', async () => {
      const result = await runScenario('network-error', []);

      assert.equal(result.success, true);
      assert.equal(result.evidenceStatus, 'partial');
      assert.equal(result.coverageStatus, 'issue_linked_only');
      assert.ok(result.warnings.some(w => w.includes('Simulated network failure')));
    });

    await t.test('Invalid Jira key is rejected', async () => {
      const result = await getGitHubEvidence({ issueKey: 'NOT-VALID-KEY' });

      assert.equal(result.success, false);
      assert.equal(result.evidenceStatus, 'unavailable');
      assert.equal(result.coverageStatus, 'unavailable');
      assert.match(result.message, /valid Jira issue key/i);
    });
  } finally {
    api.fetch = originalFetch;

    if (originalEnv.appId === undefined) {
      delete process.env.GITHUB_APP_ID;
    } else {
      process.env.GITHUB_APP_ID = originalEnv.appId;
    }

    if (originalEnv.installationId === undefined) {
      delete process.env.GITHUB_INSTALLATION_ID;
    } else {
      process.env.GITHUB_INSTALLATION_ID = originalEnv.installationId;
    }

    if (originalEnv.privateKey === undefined) {
      delete process.env.GITHUB_APP_PRIVATE_KEY;
    } else {
      process.env.GITHUB_APP_PRIVATE_KEY = originalEnv.privateKey;
    }
  }
});

