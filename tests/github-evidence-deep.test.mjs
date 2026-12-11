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
const repoPath = '/repos/harishragavvv/DecisionGuardPro';

function response(status, data, link = '') {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    headers: { get: name => name.toLowerCase() === 'link' ? link : null }
  };
}

const sampleCommit = {
  sha: 'abc123',
  commit: {
    message: 'DESIGN-8 implement authentication change',
    author: {
      name: 'Local Test',
      date: '2026-12-11T10:00:00Z'
    }
  },
  html_url: 'https://github.com/harishragavvv/DecisionGuardPro/commit/abc123'
};

const samplePR = {
  number: 8,
  title: 'DESIGN-8 authentication implementation',
  body: 'Implements the requested change.',
  state: 'open',
  merged_at: null,
  head: { ref: 'DESIGN-8-feature' },
  base: { ref: 'main' },
  html_url: 'https://github.com/harishragavvv/DecisionGuardPro/pull/8'
};

async function runScenario({
  branches = [],
  pullRequests = [],
  commitsByBranch = {},
  commitDetails = {},
  prFiles = {},
  failures = {},
  links = {}
}) {
  process.env.GITHUB_APP_ID = 'local-test-app';
  process.env.GITHUB_INSTALLATION_ID = installationId;
  process.env.GITHUB_APP_PRIVATE_KEY =
    privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  api.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    const path = parsed.pathname;

    if (
      options.method === 'POST' &&
      path.endsWith(`/app/installations/${installationId}/access_tokens`)
    ) {
      return response(201, { token: 'fake-local-test-token' });
    }

    if (path.endsWith('/branches')) {
      if (failures.branches) {
        return response(failures.branches, {});
      }
      return response(200, branches, links.branches || '');
    }

    if (path.endsWith('/pulls')) {
      if (failures.pullRequests) {
        return response(failures.pullRequests, {});
      }
      return response(200, pullRequests, links.pullRequests || '');
    }

    if (path.includes('/commits/')) {
      const sha = path.split('/commits/')[1];

      if (failures.commitDetails) {
        return response(failures.commitDetails, {});
      }

      return response(200, commitDetails[sha] || { files: [] });
    }

    if (path.includes('/commits')) {
      const branch = parsed.searchParams.get('sha');

      if (failures.commitList) {
        return response(failures.commitList, {});
      }

      return response(
        200,
        commitsByBranch[branch] || [],
        links.commits || ''
      );
    }

    if (path.includes('/pulls/') && path.endsWith('/files')) {
      const number = path.split('/pulls/')[1].split('/')[0];

      if (failures.prFiles) {
        return response(failures.prFiles, {});
      }

      return response(
        200,
        prFiles[number] || [],
        links.prFiles || ''
      );
    }

    throw new Error(`Unexpected test request: ${path}`);
  };

  try {
    return await getGitHubEvidence({ issueKey: 'DESIGN-8' });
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
}

test('Deep GitHub evidence retrieval tests', async t => {
  await t.test('Commit detail HTTP 403 produces partial evidence', async () => {
    const result = await runScenario({
      branches: [{ name: 'DESIGN-8-feature' }],
      commitsByBranch: {
        'DESIGN-8-feature': [sampleCommit]
      },
      failures: { commitDetails: 403 }
    });

    assert.equal(result.success, true);
    assert.equal(result.evidenceStatus, 'partial');
      assert.equal(result.coverageStatus, 'issue_linked_only');
    assert.equal(result.commits[0].retrievalStatus, 'partial');
    assert.ok(result.warnings.some(w => w.includes('changed-file details')));
  });

  await t.test('PR file HTTP 500 produces partial evidence', async () => {
    const result = await runScenario({
      pullRequests: [samplePR],
      failures: { prFiles: 500 }
    });

    assert.equal(result.success, true);
    assert.equal(result.evidenceStatus, 'partial');
      assert.equal(result.coverageStatus, 'issue_linked_only');
    assert.equal(result.pullRequests[0].retrievalStatus, 'partial');
    assert.ok(result.warnings.some(w => w.includes('Unable to retrieve files')));
  });

  await t.test('Missing commit patch produces partial evidence', async () => {
    const result = await runScenario({
      branches: [{ name: 'DESIGN-8-feature' }],
      commitsByBranch: {
        'DESIGN-8-feature': [sampleCommit]
      },
      commitDetails: {
        abc123: {
          files: [{
            filename: 'src/auth.js',
            status: 'modified',
            additions: 2,
            deletions: 1,
            changes: 3
          }]
        }
      }
    });

    assert.equal(result.success, true);
    assert.equal(result.evidenceStatus, 'partial');
      assert.equal(result.coverageStatus, 'issue_linked_only');
    assert.equal(result.commits[0].patchesAvailable, false);
    assert.equal(result.commits[0].changedFiles[0].patchAvailable, false);
  });

  await t.test('Branch pagination warning produces partial evidence', async () => {
    const result = await runScenario({
      branches: [],
      pullRequests: [],
      links: {
        branches: '<https://api.github.com/next>; rel="next"'
      }
    });

    assert.equal(result.success, true);
    assert.equal(result.evidenceStatus, 'partial');
      assert.equal(result.coverageStatus, 'issue_linked_only');
    assert.ok(result.warnings.some(w => w.includes('Branch listing may be incomplete')));
  });

  await t.test('Duplicate commit is counted once with both branch associations', async () => {
    const result = await runScenario({
      branches: [
        { name: 'DESIGN-8-feature-a' },
        { name: 'DESIGN-8-feature-b' }
      ],
      commitsByBranch: {
        'DESIGN-8-feature-a': [sampleCommit],
        'DESIGN-8-feature-b': [sampleCommit]
      },
      commitDetails: {
        abc123: {
          files: [{
            filename: 'src/auth.js',
            status: 'modified',
            additions: 2,
            deletions: 1,
            changes: 3,
            patch: '@@ -1 +1 @@'
          }]
        }
      }
    });

    assert.equal(result.success, true);
    assert.equal(result.evidenceStatus, 'complete_within_limits');
      assert.equal(result.coverageStatus, 'issue_linked_only');
    assert.equal(result.counts.commits, 1);
    assert.deepEqual(
      result.commits[0].branches.sort(),
      ['DESIGN-8-feature-a', 'DESIGN-8-feature-b']
    );
  });

  await t.test('Empty commit is retrieved metadata, not automatically partial', async () => {
    const result = await runScenario({
      branches: [{ name: 'DESIGN-8-feature' }],
      commitsByBranch: {
        'DESIGN-8-feature': [sampleCommit]
      },
      commitDetails: {
        abc123: { files: [] }
      }
    });

    assert.equal(result.success, true);
    assert.equal(result.evidenceStatus, 'complete_within_limits');
      assert.equal(result.coverageStatus, 'issue_linked_only');
    assert.equal(result.commits[0].retrievalStatus, 'retrieved');
    assert.equal(result.commits[0].hasFileChanges, false);
  });
});

