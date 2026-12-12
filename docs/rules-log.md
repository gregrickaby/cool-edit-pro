# Rules log

One entry per rule added to `AGENTS.md` after a mistake or correction. Format and statuses: `~/.claude/rules-log.md`.

## Issue work ships as a PR

- Rule: Work on a GitHub issue (start-work) goes on an issue-<n> branch and a PR, not a push to main.
- Where: AGENTS.md ## Commits. Scope: cool-edit-pro
- Added 2026-12-12. Status: changed. Last checked: 2026-12-12. Evidence: 8 other repos' AGENTS.md also say push to `main`, so the conflict would recur. Moved to the global `start-work` preflight and removed here.
- Incident: start-work on #12 conflicted with the push-to-main rule; Greg chose a PR on 2026-12-12.
