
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
      message: 'Provide a valid Jira issue key, such as DESIGN-8.'
    };
  }

  const owner = 'harishragavvv';
  const repo = 'DecisionGuardPro';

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
        throw new Error(`GitHub API returned HTTP ${response.status}.`);
      }

      return response.json();
    };

    const [branches, pullRequests] = await Promise.all([
      githubRequest(
        `/repos/${owner}/${repo}/branches?per_page=100`
      ),
      githubRequest(
        `/repos/${owner}/${repo}/pulls?state=all&per_page=50`
      )
    ]);

    const relatedBranches = branches.filter((branch) =>
      branch.name.toUpperCase().includes(issueKey)
    );

    const relatedPullRequests = pullRequests.filter((pr) => {
      const searchableText = [
        pr.title,
        pr.body || '',
        pr.head?.ref || '',
        pr.base?.ref || ''
      ].join(' ').toUpperCase();

      return searchableText.includes(issueKey);
    });


    const commitResults = await Promise.all(
      relatedBranches.slice(0, 5).map(async (branch) => {
        const branchCommits = await githubRequest(
          `/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch.name)}&per_page=10`
        );

        return Promise.all(
          branchCommits
            .filter((commit) =>
              commit.commit?.message?.toUpperCase().includes(issueKey)
              || branch.name.toUpperCase().includes(issueKey)
            )
            .map(async (commit) => {
              const details = await githubRequest(
                `/repos/${owner}/${repo}/commits/${commit.sha}`
              );

              const files = details.files || [];

              return {
                sha: commit.sha,
                message: commit.commit?.message || '',
                author: commit.commit?.author?.name || 'Unknown',
                date: commit.commit?.author?.date || null,
                url: commit.html_url,
                branch: branch.name,
                changedFiles: files.map((file) => ({
                  filename: file.filename,
                  status: file.status,
                  additions: file.additions,
                  deletions: file.deletions,
                  changes: file.changes,
                  patch: file.patch || null
                })),
                hasFileChanges: files.length > 0,
                filesComplete: files.length < 300
              };
            })
        );
      })
    );

    const commits = commitResults
      .flat()
      .filter((commit) => commit.hasFileChanges);


    const pullRequestEvidence = await Promise.all(
      relatedPullRequests.slice(0, 10).map(async (pr) => {
        try {
          const files = await githubRequest(
            `/repos/${owner}/${repo}/pulls/${pr.number}/files?per_page=100`
          );

          return {
            number: pr.number,
            title: pr.title,
            state: pr.state,
            merged: Boolean(pr.merged_at),
            headBranch: pr.head?.ref || '',
            baseBranch: pr.base?.ref || '',
            url: pr.html_url,
            files: files.map((file) => ({
              filename: file.filename,
              status: file.status,
              additions: file.additions,
              deletions: file.deletions,
              changes: file.changes,
              patch: file.patch || null
            })),
            filesComplete: files.length < 100
          };
        } catch (error) {
          console.error(
            `Unable to retrieve files for PR ${pr.number}:`,
            error
          );

          return {
            number: pr.number,
            title: pr.title,
            url: pr.html_url,
            files: [],
            filesComplete: false,
            error: 'Unable to retrieve pull request files.'
          };
        }
      })
    );

    return {
      success: true,
      repository: `${owner}/${repo}`,
      issueKey,
      counts: {
        branches: relatedBranches.length,
        commits: commits.length,
        pullRequests: relatedPullRequests.length
      },
      branches: relatedBranches.map((branch) => ({
        name: branch.name,
        url: `https://github.com/${owner}/${repo}/tree/${encodeURIComponent(branch.name)}`
      })),
      commits,
      pullRequests: pullRequestEvidence,
      evidenceLimitations: [
        'An empty commit is not proof of implementation.',
        'A branch name or commit message alone is not proof of implementation.',
        'A pull request is not proof of merged or deployed code.',
        'Changed-file patches must be inspected against the approved decision.',
        'This search only checks branch names, commit messages on matching branches, and pull request text.'
      ],
      message: 'GitHub evidence retrieved. Assess implementation using actual changed-file evidence; do not infer implementation from metadata alone.'
    };
  } catch (error) {
    console.error('GitHub evidence retrieval error:', error);

    return {
      success: false,
      issueKey,
      repository: `${owner}/${repo}`,
      message: error.message || 'Unable to retrieve GitHub evidence.'
    };
  }
}
