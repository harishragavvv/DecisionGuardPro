
import api, { route } from '@forge/api';
import { createSign, createPrivateKey } from 'node:crypto';
/**
 * Converts Jira rich-text document content into readable text.
 */
function extractText(node) {
  if (!node) return '';

  if (Array.isArray(node)) {
    return node.map(extractText).join(' ');
  }

  if (typeof node === 'string') {
    return node;
  }

  const ownText = typeof node.text === 'string' ? node.text : '';
  const children = node.content ? extractText(node.content) : '';

  return `${ownText} ${children}`.trim();
}

/**
 * Converts Confluence storage-format XHTML into readable text.
 */
function storageToText(html) {
  if (!html) return '';

  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|tr|li|blockquote)>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) =>
      String.fromCodePoint(Number(code))
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      String.fromCodePoint(parseInt(code, 16))
    )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Normalizes text for comparison.
 * Ignores formatting, capitalization, whitespace and trailing punctuation.
 */
function normalizeLine(line) {
  return line
    .replace(/^\s*(?:[-*•]\s+|\d+[.)]\s+)/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.!?;:,]+$/, '')
    .trim();
}

/**
 * Retrieves the full content of a Confluence page.
 */
async function getConfluencePageContent(page) {
  try {
    const response = await api
      .asApp()
      .requestConfluence(
        route`/wiki/api/v2/pages/${page.id}?body-format=storage`
      );

    if (!response.ok) {
      console.error(
        `Confluence page ${page.id} error: ${response.status}`
      );

      return {
        contentAvailable: false,
        content: '',
        contentError: `Unable to retrieve full page content. HTTP ${response.status}.`
      };
    }

    const data = await response.json();
    const html = data.body?.storage?.value || '';
    const content = storageToText(html);

    return {
      contentAvailable: Boolean(content),
      content,
      contentError: content
        ? null
        : 'The page returned no readable storage content.'
    };
  } catch (error) {
    console.error('Confluence page retrieval error:', error);

    return {
      contentAvailable: false,
      content: '',
      contentError: 'Unable to retrieve full page content.'
    };
  }
}

/**
 * Searches Confluence and retrieves full content for matching pages.
 */
export async function searchConfluenceDecisions(payload) {
  const keyword = String(payload?.keyword || '').trim();

  if (!keyword) {
    return {
      success: false,
      message: 'Please provide a keyword to search for.'
    };
  }

  const safeKeyword = keyword
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');

  const cql = `type = page AND text ~ "${safeKeyword}" ORDER BY lastmodified DESC`;

  try {
    const response = await api
      .asApp()
      .requestConfluence(
        route`/wiki/rest/api/content/search?cql=${cql}&limit=10&expand=space,version`
      );

    if (!response.ok) {
      console.error(`Confluence error: ${response.status}`);

      return {
        success: false,
        message: `Confluence returned HTTP ${response.status}.`
      };
    }

    const data = await response.json();

    const decisions = await Promise.all(
      (data.results || []).map(async (page) => {
        const fullPage = await getConfluencePageContent(page);

        return {
          id: page.id,
          title: page.title,
          space: page.space?.name || 'Unknown space',
          excerpt: page.excerpt || '',
          contentAvailable: fullPage.contentAvailable,
          content: fullPage.content,
          contentError: fullPage.contentError,
          url: page._links?.webui
            ? `${data._links?.base || ''}${page._links.webui}`
            : null,
          lastModified: page.version?.when || null
        };
      })
    );

    return {
      success: true,
      keyword,
      count: decisions.length,
      decisions
    };
  } catch (error) {
    console.error('Confluence search error:', error);

    return {
      success: false,
      message: 'Unable to search Confluence. Check the Forge logs.'
    };
  }
}

/**
 * Retrieves one Jira issue using its issue key.
 */
export async function getJiraIssue(payload) {
  const issueKey = String(payload?.issueKey || '').trim().toUpperCase();

  if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(issueKey)) {
    return {
      success: false,
      message: 'Please provide a valid Jira issue key, such as DESIGN-9.'
    };
  }

  try {
    const response = await api
      .asApp()
      .requestJira(
        route`/rest/api/3/issue/${issueKey}?fields=summary,description,status,priority,assignee,project,issuetype,updated`
      );

    if (!response.ok) {
      console.error(`Jira error: ${response.status}`);

      return {
        success: false,
        message: `Jira returned HTTP ${response.status} for ${issueKey}. Check permissions and issue access.`
      };
    }

    const issue = await response.json();
    const fields = issue.fields || {};

    return {
      success: true,
      issue: {
        key: issue.key,
        summary: fields.summary || '',
        description: extractText(fields.description),
        status: fields.status?.name || 'Unknown',
        priority: fields.priority?.name || 'Unknown',
        project: fields.project?.name || 'Unknown',
        issueType: fields.issuetype?.name || 'Unknown',
        assignee: fields.assignee?.displayName || 'Unassigned',
        updated: fields.updated || null,
        url: `https://one-atlas-pesc.atlassian.net/browse/${issue.key}`
      }
    };
  } catch (error) {
    console.error('Jira issue retrieval error:', error);

    return {
      success: false,
      message: 'Unable to retrieve the Jira issue. Check the Forge logs.'
    };
  }
}

/**
 * Retrieves Confluence page versions and compares the latest two.
 */
export async function getDecisionChanges(payload) {
  const pageId = String(payload?.pageId || '').trim();

  if (!/^\d+$/.test(pageId)) {
    return {
      success: false,
      message: 'Please provide a valid numeric Confluence page ID.'
    };
  }

  try {
    const response = await api
      .asApp()
      .requestConfluence(
        route`/wiki/api/v2/pages/${pageId}/versions?limit=50&body-format=storage`
      );

    if (!response.ok) {
      console.error(`Version history error: ${response.status}`);

      return {
        success: false,
        message: `Unable to retrieve page versions. HTTP ${response.status}.`
      };
    }

    const data = await response.json();

    const versions = (data.results || [])
      .slice()
      .sort((a, b) => Number(b.number) - Number(a.number));

    if (versions.length < 2) {
      return {
        success: false,
        message: 'At least two page versions are required.',
        versionsFound: versions.length
      };
    }

    const latest = versions[0];
    const previous = versions[1];

    const latestHtml = latest.page?.body?.storage?.value || '';
    const previousHtml = previous.page?.body?.storage?.value || '';

    if (!latestHtml || !previousHtml) {
      return {
        success: false,
        message: 'Version content was not available. No comparison was performed.',
        latestVersion: latest.number,
        previousVersion: previous.number
      };
    }

    const latestText = storageToText(latestHtml);
    const previousText = storageToText(previousHtml);

    const oldLines = previousText
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean);

    const newLines = latestText
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean);

    const oldCounts = new Map();
    const newCounts = new Map();

    for (const line of oldLines) {
      const key = normalizeLine(line);
      oldCounts.set(key, (oldCounts.get(key) || 0) + 1);
    }

    for (const line of newLines) {
      const key = normalizeLine(line);
      newCounts.set(key, (newCounts.get(key) || 0) + 1);
    }

    const removed = [];
    const added = [];

    const oldSeen = new Map();

    for (const line of oldLines) {
      const key = normalizeLine(line);
      const occurrence = (oldSeen.get(key) || 0) + 1;
      oldSeen.set(key, occurrence);

      if (occurrence > (newCounts.get(key) || 0)) {
        removed.push(line);
      }
    }

    const newSeen = new Map();

    for (const line of newLines) {
      const key = normalizeLine(line);
      const occurrence = (newSeen.get(key) || 0) + 1;
      newSeen.set(key, occurrence);

      if (occurrence > (oldCounts.get(key) || 0)) {
        added.push(line);
      }
    }

    return {
      success: true,
      pageId,
      title: latest.page?.title || 'Unknown page',
      previousVersion: previous.number,
      latestVersion: latest.number,
      changesDetected: added.length > 0 || removed.length > 0,
      added,
      removed,
      message: added.length || removed.length
        ? 'Text changes detected between the latest two page versions.'
        : 'No meaningful textual differences detected after normalization.'
    };
  } catch (error) {
    console.error('Decision change detection error:', error);

    return {
      success: false,
      message: 'Unable to compare page versions. Check the Forge logs.'
    };
  }
}

/**
 * Searches Jira for candidate issues related to decision requirements.
 * Retrieves multiple pages and reports whether the search was truncated.
 * Read-only: does not modify Jira issues.
 */
export async function searchAffectedJiraIssues(payload) {
  const keyword = String(payload?.keyword || '').trim();

  if (keyword.length < 2) {
    return {
      success: false,
      message: 'Please provide a meaningful search keyword.'
    };
  }

  const escapeJql = (value) =>
    value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

  const safeKeyword = escapeJql(keyword);
  const jql = `project = DESIGN AND text ~ "${safeKeyword}" ORDER BY updated DESC`;

  const maxResultsPerPage = 25;
  const maxPages = 4;

  try {
    let nextPageToken = null;
    let pagesFetched = 0;
    let hasMore = false;

    const issueMap = new Map();

    do {
      const response = nextPageToken
        ? await api.asApp().requestJira(
          route`/rest/api/3/search/jql?jql=${jql}&maxResults=${maxResultsPerPage}&fields=summary,description,status,issuetype,updated&nextPageToken=${nextPageToken}`
        )
        : await api.asApp().requestJira(
          route`/rest/api/3/search/jql?jql=${jql}&maxResults=${maxResultsPerPage}&fields=summary,description,status,issuetype,updated`
        );

      if (!response.ok) {
        console.error(`Jira search error: ${response.status}`);

        return {
          success: false,
          keyword,
          pagesFetched,
          count: issueMap.size,
          message: `Jira search returned HTTP ${response.status}. Results may be incomplete.`
        };
      }

      const data = await response.json();
      pagesFetched++;

      for (const issue of data.issues || []) {
        const fields = issue.fields || {};

        issueMap.set(issue.key, {
          key: issue.key,
          summary: fields.summary || '',
          description: extractText(fields.description),
          status: fields.status?.name || 'Unknown',
          issueType: fields.issuetype?.name || 'Unknown',
          updated: fields.updated || null,
          url: `https://one-atlas-pesc.atlassian.net/browse/${issue.key}`
        });
      }

      nextPageToken = data.nextPageToken || null;
      hasMore = Boolean(nextPageToken);

    } while (hasMore && pagesFetched < maxPages);

    const issues = Array.from(issueMap.values());
    const truncated = hasMore;

    return {
      success: true,
      keyword,
      project: 'DESIGN',
      count: issues.length,
      pagesFetched,
      maxPages,
      truncated,
      hasMore,
      nextPageToken: truncated ? nextPageToken : null,
      issues,
      message: truncated
        ? `Retrieved ${issues.length} unique candidate issues across ${pagesFetched} pages. More results may exist; the scan is incomplete.`
        : issues.length
          ? `Retrieved all available candidate issues for this search: ${issues.length} unique issues across ${pagesFetched} pages.`
          : 'No matching Jira issues were found.'
    };
  } catch (error) {
    console.error('Affected Jira issue search error:', error);

    return {
      success: false,
      keyword,
      message: 'Unable to search Jira issues. Check the Forge logs.'
    };
  }
}

/**
 * Creates a GitHub App JWT and exchanges it for a short-lived
 * installation access token.
 */
async function getGitHubInstallationToken() {
  const appId = process.env.GITHUB_APP_ID;
  const installationId = process.env.GITHUB_INSTALLATION_ID;
  const privateKeyRaw = process.env.GITHUB_APP_PRIVATE_KEY;

  const privateKey = privateKeyRaw
    ?.replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!appId || !installationId || !privateKey) {
    throw new Error('GitHub App configuration is incomplete.');
  }

  const now = Math.floor(Date.now() / 1000);

  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');

  const header = encode({ alg: 'RS256', typ: 'JWT' });
  const payload = encode({
    iat: now - 60,
    exp: now + 540,
    iss: appId
  });

  const unsignedToken = `${header}.${payload}`;

  const keyObject = createPrivateKey(privateKey); const signer = createSign('RSA-SHA256');
  signer.update(unsignedToken);
  signer.end();

  const signature = signer.sign(keyObject, 'base64url');
  const jwt = `${unsignedToken}.${signature}`;

  const response = await api.fetch(
    `https://api.github.com/app/installations/${installationId}/access_tokens`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      }
    }
  );

  if (!response.ok) {
    throw new Error(
      `GitHub installation authentication failed: HTTP ${response.status}`
    );
  }

  const data = await response.json();

  if (!data.token) {
    throw new Error('GitHub did not return an installation token.');
  }

  return data.token;
}

/**
 * Reads GitHub repository evidence associated with a Jira issue.
 * Read-only. Never modifies GitHub or Jira.
 */

export async function getGitHubEvidence(payload) {
  const issueKey = String(payload?.issueKey || '')
    .trim()
    .toUpperCase();

  if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(issueKey)) {
    return {
      success: false,
      evidenceStatus: 'unavailable',
      coverageStatus: 'unavailable',
      message: 'Provide a valid Jira issue key, such as DESIGN-8.'
    };
  }

  const owner = 'harishragavvv';
  const repo = 'DecisionGuardPro';
  const repository = `${owner}/${repo}`;

  const warnings = [];

  const limitations = [
    'An empty commit is not proof of implementation.',
    'A branch name or commit message alone is not proof of implementation.',
    'A pull request is not proof of merged or deployed code.',
    'Changed-file patches must be inspected against the approved decision.',
    'This search only checks branch names, commit messages on matching branches, and pull request text.',
    'This is targeted issue-linked evidence retrieval, not a repository-wide audit.',
    'Merged code is not proof of deployment.'
  ];

  const emptyResult = {
    success: false,
    evidenceStatus: 'unavailable',
    coverageStatus: 'unavailable',
    repository,
    issueKey,
    counts: {
      branches: 0,
      commits: 0,
      pullRequests: 0,
      commitsWithPatches: 0,
      pullRequestsWithPatches: 0
    },
    branches: [],
    commits: [],
    pullRequests: [],
    warnings,
    evidenceLimitations: limitations,
    coverage: {
      scope: 'issue-linked-only',
      repositoryWide: false
    }
  };

  try {
    const token = await getGitHubInstallationToken();

    const githubRequest = async (path) => {
      const response = await api.fetch(
        `https://api.github.com${path}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28'
          }
        }
      );

      if (!response.ok) {
        throw new Error(
          `GitHub API returned HTTP ${response.status}.`
        );
      }

      return response.json();
    };

    const githubListRequest = async (path) => {
      const response = await api.fetch(
        `https://api.github.com${path}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28'
          }
        }
      );

      if (!response.ok) {
        throw new Error(
          `GitHub API returned HTTP ${response.status}.`
        );
      }

      const data = await response.json();
      const linkHeader = response.headers?.get('link') || '';

      return {
        data,
        hasNextPage: /rel="next"/i.test(linkHeader)
      };
    };

    // Retrieve branch and pull-request listings independently.
    const [branchResult, pullRequestResult] =
      await Promise.allSettled([
        githubListRequest(
          `/repos/${owner}/${repo}/branches?per_page=100`
        ),
        githubListRequest(
          `/repos/${owner}/${repo}/pulls?state=all&per_page=50`
        )
      ]);

    const branchesAvailable =
      branchResult.status === 'fulfilled';

    const pullRequestsAvailable =
      pullRequestResult.status === 'fulfilled';

    if (!branchesAvailable) {
      warnings.push(
        `Branch listing failed: ${branchResult.reason?.message || 'Unknown error.'}`
      );
    }

    if (!pullRequestsAvailable) {
      warnings.push(
        `Pull request listing failed: ${pullRequestResult.reason?.message || 'Unknown error.'}`
      );
    }

    if (!branchesAvailable && !pullRequestsAvailable) {
      return {
        ...emptyResult,
        message:
          'GitHub evidence is unavailable because both branch and pull request retrieval failed.',
        warnings
      };
    }

    const branchData = branchesAvailable
      ? branchResult.value.data
      : [];

    const pullRequestData = pullRequestsAvailable
      ? pullRequestResult.value.data
      : [];

    // Identify issue-related branches.
    const relatedBranches = branchData.filter((branch) =>
      branch.name.toUpperCase().includes(issueKey)
    );

    // Identify issue-related pull requests.
    const relatedPullRequests = pullRequestData.filter((pr) => {
      const searchableText = [
        pr.title,
        pr.body || '',
        pr.head?.ref || '',
        pr.base?.ref || ''
      ].join(' ').toUpperCase();

      return searchableText.includes(issueKey);
    });

    // Detect incomplete listing results.
    if (
      branchesAvailable &&
      (branchResult.value.hasNextPage || branchData.length >= 100)
    ) {
      warnings.push(
        'Branch listing may be incomplete: additional pages may contain branches not inspected.'
      );
    }

    if (
      pullRequestsAvailable &&
      (
        pullRequestResult.value.hasNextPage ||
        pullRequestData.length >= 50
      )
    ) {
      warnings.push(
        'Pull request listing may be incomplete: additional pages may contain relevant pull requests.'
      );
    }

    // Inspect up to five related branches.
    const branchesToInspect = relatedBranches.slice(0, 5);

    if (relatedBranches.length > 5) {
      warnings.push(
        'Only the first five matching branches were inspected for commits.'
      );
    }

    const commitResults = await Promise.all(
      branchesToInspect.map(async (branch) => {
        try {
          const result = await githubListRequest(
            `/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch.name)}&per_page=10`
          );

          if (
            result.hasNextPage ||
            result.data.length >= 10
          ) {
            warnings.push(
              `Commit history for branch ${branch.name} may be incomplete; only the first ten commits were inspected.`
            );
          }

          const matchingCommits = result.data.filter((commit) =>
            commit.commit?.message?.toUpperCase().includes(issueKey) ||
            branch.name.toUpperCase().includes(issueKey)
          );

          return Promise.all(
            matchingCommits.map(async (commit) => {
              try {
                const details = await githubRequest(
                  `/repos/${owner}/${repo}/commits/${commit.sha}`
                );

                const files = details.files || [];

                const changedFiles = files.map((file) => ({
                  filename: file.filename,
                  status: file.status,
                  additions: file.additions,
                  deletions: file.deletions,
                  changes: file.changes,
                  patch: file.patch || null,
                  patchAvailable: Boolean(file.patch)
                }));

                const patchesAvailable = changedFiles.every(
                  (file) => file.patchAvailable
                );

                if (
                  !patchesAvailable &&
                  changedFiles.length > 0
                ) {
                  warnings.push(
                    `One or more file patches are unavailable for commit ${commit.sha}.`
                  );
                }

                const filesComplete = files.length < 300;

                if (!filesComplete) {
                  warnings.push(
                    `Commit ${commit.sha} may have truncated file details.`
                  );
                }

                return {
                  sha: commit.sha,
                  message: commit.commit?.message || '',
                  author: commit.commit?.author?.name || 'Unknown',
                  date: commit.commit?.author?.date || null,
                  url: commit.html_url,
                  branch: branch.name,
                  changedFiles,
                  hasFileChanges: files.length > 0,
                  patchesAvailable,
                  filesComplete,
                  retrievalStatus: 'retrieved'
                };
              } catch (error) {
                warnings.push(
                  `Unable to retrieve changed-file details for commit ${commit.sha}: ${error.message}`
                );

                return {
                  sha: commit.sha,
                  message: commit.commit?.message || '',
                  author: commit.commit?.author?.name || 'Unknown',
                  date: commit.commit?.author?.date || null,
                  url: commit.html_url,
                  branch: branch.name,
                  changedFiles: [],
                  hasFileChanges: false,
                  patchesAvailable: false,
                  filesComplete: false,
                  retrievalStatus: 'partial',
                  error: 'Unable to retrieve commit file details.'
                };
              }
            })
          );
        } catch (error) {
          warnings.push(
            `Unable to retrieve commits for branch ${branch.name}: ${error.message}`
          );

          return [];
        }
      })
    );

    // Deduplicate commits by SHA and preserve every branch association.
    const commitMap = new Map();

    for (const commit of commitResults.flat()) {
      const existingCommit = commitMap.get(commit.sha);

      if (existingCommit) {
        if (!existingCommit.branches.includes(commit.branch)) {
          existingCommit.branches.push(commit.branch);
        }

        // Prefer successfully retrieved details over failed retrievals.
        if (
          existingCommit.retrievalStatus !== 'retrieved' &&
          commit.retrievalStatus === 'retrieved'
        ) {
          const branches = existingCommit.branches;

          commitMap.set(commit.sha, {
            ...commit,
            branches
          });
        }
      } else {
        commitMap.set(commit.sha, {
          ...commit,
          branches: [commit.branch]
        });
      }
    }

    const commits = Array.from(commitMap.values()).map(
      (commit) => ({
        ...commit,
        branch: commit.branches[0]
      })
    );

    // Retrieve changed-file details for up to ten related PRs.
    const pullRequestsToInspect =
      relatedPullRequests.slice(0, 10);

    if (relatedPullRequests.length > 10) {
      warnings.push(
        'Only the first ten matching pull requests were inspected for changed files.'
      );
    }

    const pullRequestEvidence = await Promise.all(
      pullRequestsToInspect.map(async (pr) => {
        try {
          const result = await githubListRequest(
            `/repos/${owner}/${repo}/pulls/${pr.number}/files?per_page=100`
          );

          const files = result.data || [];

          const mappedFiles = files.map((file) => ({
            filename: file.filename,
            status: file.status,
            additions: file.additions,
            deletions: file.deletions,
            changes: file.changes,
            patch: file.patch || null,
            patchAvailable: Boolean(file.patch)
          }));

          const patchesAvailable = mappedFiles.every(
            (file) => file.patchAvailable
          );

          if (
            !patchesAvailable &&
            mappedFiles.length > 0
          ) {
            warnings.push(
              `One or more file patches are unavailable for pull request #${pr.number}.`
            );
          }

          const filesComplete =
            !result.hasNextPage && files.length < 100;

          if (!filesComplete) {
            warnings.push(
              `Changed-file details for pull request #${pr.number} may be incomplete.`
            );
          }

          return {
            number: pr.number,
            title: pr.title,
            state: pr.state,
            merged: Boolean(pr.merged_at),
            headBranch: pr.head?.ref || '',
            baseBranch: pr.base?.ref || '',
            url: pr.html_url,
            files: mappedFiles,
            patchesAvailable,
            filesComplete,
            retrievalStatus: 'retrieved'
          };
        } catch (error) {
          warnings.push(
            `Unable to retrieve files for pull request #${pr.number}: ${error.message}`
          );

          return {
            number: pr.number,
            title: pr.title,
            state: pr.state,
            merged: Boolean(pr.merged_at),
            headBranch: pr.head?.ref || '',
            baseBranch: pr.base?.ref || '',
            url: pr.html_url,
            files: [],
            patchesAvailable: false,
            filesComplete: false,
            retrievalStatus: 'partial',
            error: 'Unable to retrieve pull request files.'
          };
        }
      })
    );

    // Count unique commits with usable file patches.
    const commitsWithPatches = commits.filter(
      (commit) =>
        commit.hasFileChanges &&
        commit.patchesAvailable &&
        commit.filesComplete &&
        commit.retrievalStatus === 'retrieved'
    ).length;

    const pullRequestsWithPatches =
      pullRequestEvidence.filter(
        (pr) =>
          pr.files.length > 0 &&
          pr.patchesAvailable &&
          pr.filesComplete &&
          pr.retrievalStatus === 'retrieved'
      ).length;

    // Empty commits are successfully retrieved metadata,
    // not failed evidence retrieval.
    const hasIncompleteCommitEvidence = commits.some(
      (commit) =>
        commit.retrievalStatus !== 'retrieved' ||
        (
          commit.hasFileChanges &&
          (
            !commit.patchesAvailable ||
            !commit.filesComplete
          )
        )
    );

    const hasIncompletePullRequestEvidence =
      pullRequestEvidence.some(
        (pr) =>
          !pr.filesComplete ||
          !pr.patchesAvailable ||
          pr.retrievalStatus !== 'retrieved'
      );

    const evidenceIsPartial =
      warnings.length > 0 ||
      hasIncompleteCommitEvidence ||
      hasIncompletePullRequestEvidence;

    const evidenceStatus = evidenceIsPartial
      ? 'partial'
      : 'complete_within_limits';

    return {
      success: true,
      evidenceStatus,
      coverageStatus: 'issue_linked_only',
      repository,
      issueKey,

      counts: {
        branches: relatedBranches.length,
        commits: commits.length,
        pullRequests: relatedPullRequests.length,
        commitsWithPatches,
        pullRequestsWithPatches
      },

      branches: relatedBranches.map((branch) => ({
        name: branch.name,
        url: `https://github.com/${owner}/${repo}/tree/${encodeURIComponent(branch.name)}`
      })),

      commits,
      pullRequests: pullRequestEvidence,
      warnings,
      evidenceLimitations: limitations,

      coverage: {
        scope: 'issue-linked-only',
        repositoryWide: false,
        branchListingAvailable: branchesAvailable,
        pullRequestListingAvailable: pullRequestsAvailable,
        branchesInspectedForCommits: branchesToInspect.length,
        branchListingLimit: 100,
        commitsPerBranchLimit: 10,
        pullRequestListingLimit: 50,
        pullRequestsInspectedForFiles:
          pullRequestsToInspect.length,
        pullRequestFilesPerPageLimit: 100
      },

      message: evidenceIsPartial
        ? 'GitHub evidence was partially retrieved. Review warnings and missing patches before assessing implementation.'
        : 'GitHub evidence was retrieved within the declared search limits. This is not a repository-wide audit.'
    };
  } catch (error) {
    console.error('GitHub evidence retrieval error:', error);

    return {
      ...emptyResult,
      message: 'GitHub evidence retrieval failed.',
      retrievalError:
        error.message || 'Unknown GitHub retrieval error.'
    };
  }
}
