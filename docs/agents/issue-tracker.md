# GitHub Issues

Track issues and specs in `shaadahmmed/mlwbd-dl` using `gh`. Pass `--repo shaadahmmed/mlwbd-dl` when a command needs to select the repo explicitly.

## Issue operations

- Publish a spec or ticket with `gh issue create --title "..." --body-file <file>`.
- Read a ticket with `gh issue view <number> --json number,title,body,labels,comments`.
- List open tickets with `gh issue list --state open --json number,title,body,labels,comments`. Use `--label` and `--state` as needed.
- Add or remove triage labels with `gh issue edit <number> --add-label "..."` or `--remove-label "..."`.
- Record a comment with `gh issue comment <number> --body-file <file>`. To close an issue, post the explanation first, then run `gh issue close <number>`.

## Sub-issues and dependencies

- Create a sub-issue with `gh issue create --parent <parent> ...` or link an existing one with `gh issue edit <parent> --add-sub-issue <child>`. Where sub-issues are unavailable, use a task list on the parent and add `Part of #<parent>` to the child body.
- Use GitHub's issue dependencies to record blockers. Set them with `gh issue create --blocked-by <number>,<number> ...` or `gh issue edit <child> --add-blocked-by <blocker>`. Where dependencies are unavailable, put `Blocked by: #<number>, #<number>` at the top of the issue body.
- A ticket is unblocked when every blocker is closed. Count open native blockers with `gh issue view <number> --json blockedBy --jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`. For blockers recorded in the body, check the state of each referenced issue.

## Pull request triage

**PRs as a request surface: no.**

If this flag is set to `yes`, use the same labels and states for external pull requests. Read the body and comments with `gh pr view <number>` and `gh pr view <number> --comments`. Review changes with `gh pr diff <number>`. Use `gh pr comment`, `gh pr edit`, and `gh pr close` for triage actions. Issues and pull requests share a number space, so try `gh pr view <number>` first for a bare number in the triage queue.

## Wayfinding

- Use a single issue labelled `wayfinder:map` for the map's Notes, Decisions-so-far, and Fog.
- Link each ticket as a child issue. Label it with the relevant type, `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling`, or `wayfinder:task`.
- Pick the first open, unblocked, unassigned child in map order. Claim it with `gh issue edit <number> --add-assignee @me` before beginning work.
- Resolve the ticket by commenting with the answer and closing it. Add a short summary and a link to the ticket under Decisions-so-far on the map.
