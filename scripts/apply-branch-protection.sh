#!/usr/bin/env bash
# Applies the branch-protection rules from docs/git-governance.md to `main`.
# Usage: ./scripts/apply-branch-protection.sh OWNER/REPO     (needs the GitHub CLI, authenticated with repo admin rights)
set -euo pipefail
repo="${1:?usage: $0 OWNER/REPO}"

gh api --method PUT "repos/${repo}/branches/main/protection" --input - <<'JSON'
{
  "required_status_checks": {
    "strict": true,
    "contexts": [
      "Lint & typecheck",
      "API tests (PostgreSQL + real FastAPI integration)",
      "Analytics service tests",
      "Web tests & build",
      "End-to-end (Playwright, full stack)",
      "Secret scan (gitleaks)",
      "Dependency audit"
    ]
  },
  "enforce_admins": true,
  "required_pull_request_reviews": {
    "required_approving_review_count": 1,
    "dismiss_stale_reviews": true,
    "require_code_owner_reviews": true
  },
  "restrictions": null,
  "required_linear_history": true,
  "allow_force_pushes": false,
  "allow_deletions": false,
  "required_conversation_resolution": true
}
JSON
echo "Branch protection applied to ${repo}@main"
