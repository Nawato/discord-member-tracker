# AGENTS.md — discord-member-tracker

## Project

Discord bot that tracks member lifecycle events: joins, leaves, kicks, bans,
profile changes, roles, timeouts, boosts, screening, and invite sources.

Stack: TypeScript, Node.js 26, discord.js v14, Vitest, SQLite (`node:sqlite`).

## Goal

Keep changes small, reviewed, and safe.

## Workflow

1. Split work into small slices: one event, command, repository, or fix per run.
2. Implement each slice in a fresh low-context subagent. Give it only:
   - the task and acceptance criteria
   - relevant files, interfaces, and schema
   - naming rules and test command
   Do not pass the full conversation. Low context means focused, not incomplete.
3. The implementer writes code and tests, runs the gates, and reports the diff.
4. Independent subagents review the diff. The implementer never reviews its own work:
   - Security review
   - Quality review
   - Correctness review
5. Fix every blocker and major finding. Re-run the affected reviewers. Minor
   findings may be deferred only with a written reason.
6. Only the orchestrator commits. Subagents never commit, push, or change git state.
7. Commit only when reviews are clean and the gates pass.

## Review focus

Security:
- token and secret handling; `.env` ignored
- least privilege and permission checks
- parameterized SQL; no string-built queries
- untrusted names, nicknames, and reasons escaped
- no mass mentions or embed injection
- audit-log and rate-limit abuse
- dependency and supply-chain risk
- no message content or unnecessary PII in logs

Quality:
- types, boundaries, duplication, readability
- naming follows this file
- tests cover new behavior
- no dead code, debug logs, or commented-out code

Correctness:
- event ordering and dedupe (leave vs ban)
- partial and uncached members
- missing permissions or deleted channel
- migrations, retention, restart safety
- rate limits and queue behavior

## Review output

Keep it short:
- verdict: approve / changes required
- findings by severity: blocker / major / minor
- file:line references

## Naming

Identifiers: short, precise, behavior-focused. No filler or repeated context.

Methods:
- Good: `logJoin`, `buildLeave`, `findKick`, `sendEmbed`, `loadSettings`
- Bad: `handleGuildMemberAddEventAndSendLogMessage`

Tests:
- Use `describe` + `it`.
- Use `should` style: `it('should log member')`, `it('should skip bot')`.
- Keep it short: no `successfully`, no long `when ...` clauses.
- Do not repeat the `describe` context.
- One style per suite; do not mix styles.

Files:
- `join.ts`, `leave.ts`, `profile.ts`, `moderation.ts`, `settings.ts`

Types:
- `JoinEvent`, `LeaveEvent`, `GuildSettings`

Database:
- `guild_id`, `log_channel_id`, `joined_at`

Rules:
- Prefer `config` over `cfg`; short must stay clear.
- Follow discord.js names for gateway events; use short local names elsewhere.
- New behavior needs a test with a terse, behavior-focused name.

## Gates

- `npm run typecheck`
- `npm run lint`
- `npm test`

No commit with failures.
