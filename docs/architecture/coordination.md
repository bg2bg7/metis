# Coordination — subsystem: cross-cutting (parallel agents, ownership, handoff)

Pointer: law file is `res://AGENTS.md`. Section numbers are the monolith's, not this file's;
see the cross-reference table in `AGENTS.md`, "Reading protocol".

## Ownership
- One agent owns one subsystem at a time. Declare ownership before editing.
- Subsystems: `ruleset`, `sim`, `combat`, `logistics`, `placement`, `ai`, `net`, `persist`,
  `view`. Do not cross boundaries without coordinating.

## File discipline
- Never edit a file another agent owns. If you must, coordinate first.
- Prefer new files over editing shared ones. New tests, new modules, new data files.
- Never run a repo-wide find/replace or mass rename.

## Handoff
- When handing off a subsystem, summarize: what is done, what is tested, what is stubbed,
  what is deferred, and any deviation from this file.
- Leave no half-edits. Either commit a coherent unit or revert.

## Conflict resolution
- On a contract disagreement, the more restrictive interpretation wins until resolved.
- On a determinism disagreement, the more conservative choice wins. Always.
- Record the decision and the reasoning in the handoff summary.

## Escalation
Moved to `AGENTS.md`, under the working protocol, heading "Escalate, do not guess". It is
law, not coordination
detail, so it lives there; it is not repeated here.
