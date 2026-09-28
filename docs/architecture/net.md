# Networking — subsystem: net (lockstep protocol, command stream, checkpoint exchange)

Pointer: law file is `res://AGENTS.md`. Section numbers are the monolith's, not this file's;
see the cross-reference table in `AGENTS.md`, "Reading protocol".

## 10. Networking

Command broadcast lockstep.

```
Lobby: exchange map blob + ruleset hash + player list. Verify hashes match.
Each turn:
  clients -> host: action batches
  host: validate, canonicalize order
  host -> all: ordered command batch
  all: apply, run turn pipeline
  host -> all: checkpoint hash; peers compare
```

AI runs host-side only and emits Actions into the same stream. AI scripts are never executed
on clients. Reconnect = latest snapshot + trailing command log.

Save format: `{schema_version, ruleset_hash, map_hash, snapshot, command_log}`.
Add a migrator per schema version. Never mutate old saves in place.
