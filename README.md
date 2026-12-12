# Decision Guard Pro

### From Architectural Decisions to Verified Implementation

**An AI-powered architecture consistency assistant built with Atlassian Forge and Rovo.**

Decision Guard Pro connects approved architectural decisions in Confluence, implementation proposals in Jira, and source-code evidence in GitHub to help engineering teams detect architectural drift.

It helps answer three important questions:

- Does the proposed work follow approved architectural decisions?
- Do candidate changes introduce potential violations?
- Does the actual implementation in the default branch contradict those decisions?

## The Problem

Software teams document important architectural and security decisions, but those decisions often become disconnected from everyday development.

For example:

An approved architecture decision prohibits storing sensitive access tokens in browser `localStorage`.

A developer creates a Jira issue proposing that exact approach. The implementation may eventually introduce the prohibited pattern into the codebase.

Without connecting organizational decisions to engineering work and source code, these inconsistencies can remain unnoticed.

## Our Solution

Decision Guard Pro uses an Atlassian Rovo agent to connect Confluence, Jira and GitHub context.

It retrieves approved decisions, identifies relevant Jira issues, gathers repository evidence and assesses consistency across proposals, candidate changes and production-branch code.

The goal is to help teams identify architectural drift earlier and make better-informed engineering decisions.

## Key Features

### 1. Confluence Decision Analysis
- Search recorded architectural decisions.
- Retrieve decision content and approval information.
- Compare the latest two versions of a decision.
- Identify meaningful additions and removals.
- Distinguish approved decisions from draft or proposed changes.

### 2. Jira Issue Analysis
- Retrieve Jira issue details.
- Identify potentially affected work items.
- Compare documented implementation proposals against approved requirements.
- Separate proposals from verified implementation evidence.

### 3. GitHub Evidence Retrieval

Uses a GitHub App with read-only repository permissions to retrieve available:

- Repository metadata
- Branches
- Commits
- Pull requests
- Changed filenames
- File patches and relevant source evidence

Repository selection is restricted using an issue-specific mapping and configured allowlist.

### 4. Evidence Classification

The analysis distinguishes between:

- Production candidate files
- Test files
- Fixtures
- Documentation
- Examples
- Infrastructure files
- Unknown file classifications

File classification is preliminary and does not independently prove runtime execution.

### 5. Three-Tier Consistency Assessment

| Assessment | What it evaluates |
|---|---|
| Jira Proposal | Whether the documented implementation plan contradicts the approved decision |
| Candidate Implementation | Evidence from unmerged feature branches and pull requests |
| Production Implementation | Relevant evidence from the repository's default branch |

### 6. Evidence-Based Verdicts

**CONFLICT** — Retrieved production source evidence establishes a contradiction with the approved decision.

**GAP** — Implementation alignment cannot be established because relevant evidence is missing, incomplete or insufficient.

**ALIGNED** — Retrieved implementation evidence supports the approved decision.

Candidate and test-only findings are reported separately and cannot independently establish a production conflict.

### 7. Evidence Transparency

The agent reports:
- Repository and branches inspected
- Relevant commits and pull requests
- Files used as evidence
- Retrieval limitations
- Deployment verification status

Missing evidence is not treated as proof that a violation does not exist.

## How It Works

1. Retrieve an approved architectural decision from Confluence.
2. Identify relevant requirements and constraints.
3. Search Jira for potentially affected implementation issues.
4. Retrieve GitHub branches, commits, pull requests and source evidence.
5. Classify evidence into production candidates and non-production categories.
6. Evaluate proposal, candidate and production findings separately.
7. Present the verdict with supporting evidence and limitations.

## Architecture

```mermaid
flowchart TD
    A[Approved Architecture Decision] --> B[Confluence]
    C[Jira Issues] --> D[Rovo Agent]
    B --> D
    D --> E[GitHub Evidence Action]
    E --> F[GitHub App]
    F --> G[Branches and Commits]
    F --> H[Pull Requests and Patches]
    F --> I[Relevant Source Files]
    G --> J[Evidence Classification]
    H --> J
    I --> J
    J --> K[Verdict Assessment]
    K --> L[Conflict / Gap / Aligned]
    L --> M[Evidence and Audit Explanation]
```

## Demonstration Scenarios

The project includes three controlled regression scenarios.

### Scenario 1 — DESIGN-8: Proposal Conflict, Production Gap

**Repository:** `harishragavvv/DecisionGuardPro`

- Jira proposes storing OAuth tokens in browser `localStorage`.
- An unmerged branch contains conflicting fixture evidence.
- The default branch does not establish the prohibited production implementation.

**Overall verdict: GAP**

### Scenario 2 — DESIGN-11: Candidate Security Conflict

**Repository:** `harishragavvv/SecureAuthDemo`

- Jira proposes server-side token storage.
- An unmerged pull request contains a hardcoded fallback session secret.
- The implementation is not present on the default branch.
- Tests demonstrate intended cookie and token-handling behavior.

**Overall verdict: GAP**

The candidate security finding is reported separately because the pull request is unmerged.

### Scenario 3 — DESIGN-12: Production Conflict

**Repository:** `harishragavvv/DecisionGuardScenario3`

- Jira proposes storing access tokens in browser `localStorage`.
- The default branch contains relevant source code using `localStorage.setItem` and `localStorage.getItem`.
- The source file is classified as a production candidate.

**Overall verdict: CONFLICT**

## Technology Stack

| Technology | Purpose |
|---|---|
| Atlassian Forge | Serverless app platform |
| Atlassian Rovo | Context-aware agent and reasoning |
| Jira | Engineering work-item context |
| Confluence | Approved architectural decisions |
| GitHub API | Repository and implementation evidence |
| GitHub App | Read-only repository authentication |
| Node.js | Backend implementation |
| YAML | Forge manifest and agent configuration |

## Security and Access

- GitHub integration uses a GitHub App.
- Repository permissions are read-only for Contents, Pull Requests and Metadata.
- GitHub credentials are stored as encrypted Forge environment variables.
- Repository access is restricted through configured mappings and an allowlist.
- Private keys and credentials must never be committed to the repository.

## Limitations

Decision Guard Pro is an evidence-assisted architecture consistency tool, not a formal security verifier.

- Verdict aggregation uses Rovo instructions and model reasoning rather than a deterministic formal verification engine.
- File-path classification cannot independently prove runtime execution.
- GitHub retrieval is bounded by configured inspection limits.
- Missing patches and inaccessible branches can reduce evidence coverage.
- An unmerged pull request does not prove production implementation.
- A merged pull request does not independently prove deployment.
- Deployment status is reported as UNVERIFIED when sufficient deployment evidence is unavailable.

## Installation and Configuration

Decision Guard Pro is built on Atlassian Forge.

To evaluate the application:

1. Obtain the public Atlassian installation link from the project submission.
2. Install the app on an eligible Jira site.
3. Connect the required Confluence context.
4. Configure the GitHub App integration and approved repository access.
5. Configure the encrypted Forge environment variables.
6. Invoke the Decision Guard Pro Rovo agent and run an assessment against a relevant Jira issue.

Required encrypted Forge environment variables:

- `GITHUB_APP_PRIVATE_KEY`
- `GITHUB_APP_ID`
- `GITHUB_INSTALLATION_ID`

Never publish their values.

## Project Links

- [Main GitHub Repository](https://github.com/harishragavvv/DecisionGuardPro)
- [Privacy Policy](https://harishragavvv.github.io/decision-guard-pro-privacy/)
- [Codegeist 2026](https://codegeist2026.devpost.com/)

## Our Vision

Architectural decisions should not remain forgotten documents.

They should stay connected to the work teams propose, the code they write and the systems they deliver.

**Decision Guard Pro — Keep engineering decisions connected to implementation.**
