# Determinism harness entry point. Three independent instances (one in-process + two spawned
# peers) must produce byte-identical per-turn hashes. Three rather than two so that a mistake
# in the code the two spawned peers share cannot pass as agreement between them.
#
# Run:  godot --headless --script tests/determinism/run_determinism.gd
# Exit 0 = pass, nonzero = fail.
#
# This is NOT run in a loop (AGENTS.md, testing protocol); it is run before commit and on
# any change to core/sim, core/net, core/persist.
#
# What it does, and what it deliberately does not do:
#
#   No subsystem in core/ has an implementation yet, so there is no engine simulation to
#   hash. This harness therefore exercises the *method* AGENTS.md section 9 specifies, on a
#   self-contained scenario built here: each instance simulates the same fixed seed and
#   prints a CRC32 checkpoint hash per turn. All three must agree byte-for-byte.
#
#   It is a scaffold-stage witness, not the real harness. Its scenario lives in this file.
#   When core/sim lands, the scenario is replaced by GameState + the turn pipeline and the
#   spawning skeleton below is kept unchanged. Do not let this file's private PRNG and CRC
#   leak into core/; core/util/rng.gd and the real checkpoint hash supersede them.
#
# Peer mode: invoked with `-- --seed <n>`, it simulates once and prints one RESULT line.

extends SceneTree

const SEED := 0x5EED1A2B
const TURNS := 64
const UNIT_COUNT := 8

# A deliberately small grid: the harness is a witness of the ordering and hash contract, not
# of the production map size. Keeps the three-instance run comfortably under a second.
const HARNESS_W := 16
const HARNESS_H := 12
const HARNESS_PAD := 4
const PADDED_W := HARNESS_W + 2 * HARNESS_PAD
const PADDED_H := HARNESS_H + 2 * HARNESS_PAD
const CELLS := PADDED_W * PADDED_H

const SENTINEL := -1
const PLAYER_COUNT := 4

# 8 directions, row-major, matching a padded square grid. Index = packed dir code.
const DIR_DX: Array[int] = [0, 1, 1, 1, 0, -1, -1, -1]
const DIR_DY: Array[int] = [-1, -1, 0, 1, 1, 1, 0, -1]

const CRC_POLY := 0xEDB88320
const CRC_INIT := 0xFFFFFFFF

var _checks: int = 0
var _failures: int = 0


func _init() -> void:
	var peer_seed := _parse_seed(OS.get_cmdline_user_args())
	if peer_seed >= 0:
		_run_peer(peer_seed)
		return
	_run_parent()


# --- parent: three instances, byte-compared -------------------------------------

func _run_parent() -> void:
	var local := _instance_hashes(SEED)
	_check(local.size() == TURNS, "local instance produced %d turn hashes" % local.size())

	var peer_a := _spawn_peer(SEED)
	var peer_b := _spawn_peer(SEED)

	var reference := _result_line(SEED, local)
	_check(peer_a != "", "peer A produced no RESULT line")
	_check(peer_b != "", "peer B produced no RESULT line")
	_check(
		peer_a == reference,
		"peer A diverged from the in-process instance\n  a: %s\n  b: %s" % [peer_a, reference],
	)
	_check(
		peer_b == peer_a,
		"peer B diverged from peer A\n  a: %s\n  b: %s" % [peer_a, peer_b],
	)

	if _failures == 0:
		print(
			"determinism: OK (3 instances x %d turns, aggregate=%08X)"
			% [TURNS, _aggregate(local)]
		)
	quit(1 if _failures > 0 else 0)


# Spawns one more headless engine running this same file in peer mode. Its stdout is read
# back; a nonzero exit or a missing RESULT line is a failure, reported with its stderr.
func _spawn_peer(seed_value: int) -> String:
	var executable := OS.get_executable_path()
	var script_path := ProjectSettings.globalize_path("res://tests/determinism/run_determinism.gd")
	var project_dir := ProjectSettings.globalize_path("res://")
	var args := PackedStringArray(
		[
			"--headless",
			"--path",
			project_dir,
			"--script",
			script_path,
			"--",
			"--seed",
			str(seed_value),
		]
	)
	var captured: Array = []
	var code := OS.execute(executable, args, captured, true, false)
	var text := ""
	for line: Variant in captured:
		text += str(line)

	if code != 0:
		_check(false, "peer exited %d\n%s" % [code, text.strip_edges()])
		return ""
	_check(
		not text.contains("PEER FAIL"),
		"peer reported an internal failure\n%s" % text.strip_edges(),
	)

	for line: String in text.split("\n"):
		var trimmed := line.strip_edges()
		if trimmed.begins_with("RESULT "):
			return trimmed
	_check(false, "peer printed no RESULT line (exit %d)\n%s" % [code, text.strip_edges()])
	return ""


# --- peer: simulate once, print one RESULT line ---------------------------------

func _run_peer(seed_value: int) -> void:
	var hashes := _instance_hashes(seed_value)
	if hashes.size() != TURNS:
		print("PEER FAIL turn count %d" % hashes.size())
		quit(1)
		return
	print(_result_line(seed_value, hashes))
	quit(0)


func _result_line(seed_value: int, hashes: PackedInt64Array) -> String:
	var parts := PackedStringArray()
	for h: int in hashes:
		parts.append("%08X" % h)
	return "RESULT seed=%d turns=%d aggregate=%08X hashes=%s" % [
		seed_value,
		hashes.size(),
		_aggregate(hashes),
		",".join(parts),
	]


# --- the scenario ---------------------------------------------------------------

# Pure with respect to (seed): same seed in, same hashes out, on any machine.
func _instance_hashes(seed_value: int) -> PackedInt64Array:
	var rng := HarnessPrng.new(seed_value)

	var owner := PackedInt32Array()
	var improvement := PackedInt32Array()
	var occupancy := PackedInt32Array()
	var unit_cell := PackedInt32Array()
	var unit_hp := PackedInt32Array()
	owner.resize(CELLS)
	improvement.resize(CELLS)
	occupancy.resize(CELLS)
	unit_cell.resize(CELLS)
	unit_hp.resize(CELLS)
	owner.fill(SENTINEL)
	improvement.fill(SENTINEL)
	occupancy.fill(0)
	unit_cell.fill(SENTINEL)
	unit_hp.fill(0)

	var unit_x := PackedInt32Array()
	var unit_y := PackedInt32Array()
	var unit_alive := PackedInt32Array()
	unit_x.resize(UNIT_COUNT)
	unit_y.resize(UNIT_COUNT)
	unit_alive.resize(UNIT_COUNT)
	for u in UNIT_COUNT:
		unit_x[u] = rng.next_range(HARNESS_W)
		unit_y[u] = rng.next_range(HARNESS_H)
		unit_alive[u] = 1
		unit_cell[_cell(unit_x[u], unit_y[u])] = u
		unit_hp[u] = 100

	# Phase 1 of the build order: static-ish layers built from the seed once, then hashed
	# identically by every instance.
	for c in CELLS:
		owner[c] = SENTINEL if rng.next_range(3) == 0 else rng.next_range(PLAYER_COUNT)
		if rng.next_range(4) == 0:
			improvement[c] = rng.next_range(8)

	var hashes := PackedInt64Array()
	hashes.resize(TURNS)
	for turn in TURNS:
		# Phase 2-3: collect this turn's orders, then apply host-side canonical ordering
		# (sort by actor, then seq) before anything touches state.
		var keys := _collect_order_keys(rng, turn)
		keys.sort()
		for key: int in keys:
			_apply_order(
				key,
				owner,
				improvement,
				occupancy,
				unit_cell,
				unit_hp,
				unit_x,
				unit_y,
				unit_alive,
			)
		# Phase 5b: per-tile occupancy. In the real sim this is a stored dynamic layer
		# (layers.md: `cell_first_unit` / `unit_next`); the harness re-derives it from unit
		# positions only because it has no GameState to store it in.
		occupancy.fill(0)
		for u in UNIT_COUNT:
			if unit_alive[u] == 1:
				occupancy[_cell(unit_x[u], unit_y[u])] += 1
		# Phase 6: checkpoint.
		hashes[turn] = _turn_hash(
			turn, owner, improvement, occupancy, unit_cell, unit_hp
		)
	return hashes


# Orders are packed into one int as (actor, seq, unit, dir, improvement), so a plain
# ascending integer sort IS the canonical ordering and no comparator can introduce a tie
# or a hash-order dependence.
func _collect_order_keys(rng: HarnessPrng, turn: int) -> PackedInt32Array:
	var keys := PackedInt32Array()
	var order_count := UNIT_COUNT + rng.next_range(UNIT_COUNT)
	for i in order_count:
		var actor := rng.next_range(PLAYER_COUNT)
		# Monotonic within the actor's own batch; the actor field is the primary key, so
		# the full packed int sorts by (actor, seq) exactly.
		var seq := ((turn + 1) * order_count + i) & 0xFFF
		var unit := rng.next_range(UNIT_COUNT)
		var dir := rng.next_range(8)
		var imp := rng.next_range(8)
		keys.append((actor << 20) | (seq << 8) | (unit << 5) | (dir << 2) | (imp >> 1))
	return keys


func _apply_order(
	key: int,
	owner: PackedInt32Array,
	improvement: PackedInt32Array,
	occupancy: PackedInt32Array,
	unit_cell: PackedInt32Array,
	unit_hp: PackedInt32Array,
	unit_x: PackedInt32Array,
	unit_y: PackedInt32Array,
	unit_alive: PackedInt32Array,
) -> void:
	var actor := (key >> 20) & 0xF
	var unit := (key >> 5) & 0x7
	var dir := (key >> 2) & 0x7
	var imp := key & 0x3
	if unit_alive[unit] != 1:
		return
	var from := _cell(unit_x[unit], unit_y[unit])
	var nx := clampi(unit_x[unit] + DIR_DX[dir], 0, HARNESS_W - 1)
	var ny := clampi(unit_y[unit] + DIR_DY[dir], 0, HARNESS_H - 1)
	var to := _cell(nx, ny)
	unit_cell[from] = SENTINEL
	unit_cell[to] = unit
	unit_x[unit] = nx
	unit_y[unit] = ny
	# Integer-only, purely arithmetic "combat" so the harness exercises hp mutation without
	# a ruleset. Replaced by the real resolver at build-order phase 7.
	unit_hp[unit] = maxi(0, unit_hp[unit] - (1 + ((imp + dir) % 3)))
	if unit_hp[unit] == 0:
		unit_alive[unit] = 0
		unit_cell[to] = SENTINEL
	occupancy[to] += 1
	owner[to] = actor
	improvement[to] = imp


# --- hashing (AGENTS.md section 9) ----------------------------------------------

func _turn_hash(
	turn: int,
	owner: PackedInt32Array,
	improvement: PackedInt32Array,
	occupancy: PackedInt32Array,
	unit_cell: PackedInt32Array,
	unit_hp: PackedInt32Array,
) -> int:
	var crc := CRC_INIT
	crc = _crc32_ints(crc, owner)
	crc = _crc32_ints(crc, improvement)
	crc = _crc32_ints(crc, occupancy)
	crc = _crc32_ints(crc, unit_cell)
	crc = _crc32_ints(crc, unit_hp)
	crc = _crc32_int(crc, turn)
	return (crc ^ CRC_INIT) & 0xFFFFFFFF


func _aggregate(hashes: PackedInt64Array) -> int:
	var crc := CRC_INIT
	for h: int in hashes:
		crc = _crc32_int(crc, h)
	return (crc ^ CRC_INIT) & 0xFFFFFFFF


func _crc32_ints(crc: int, values: PackedInt32Array) -> int:
	for v: int in values:
		crc = _crc32_int(crc, v)
	return crc


func _crc32_int(crc: int, value: int) -> int:
	crc = _crc32_byte(crc, value & 0xFF)
	crc = _crc32_byte(crc, (value >> 8) & 0xFF)
	crc = _crc32_byte(crc, (value >> 16) & 0xFF)
	crc = _crc32_byte(crc, (value >> 24) & 0xFF)
	return crc


func _crc32_byte(crc: int, byte_value: int) -> int:
	crc ^= byte_value
	for _i in 8:
		if crc & 1:
			crc = (crc >> 1) ^ CRC_POLY
		else:
			crc >>= 1
	return crc & 0xFFFFFFFF


# --- helpers --------------------------------------------------------------------

func _cell(x: int, y: int) -> int:
	return (y + HARNESS_PAD) * PADDED_W + (x + HARNESS_PAD)


func _parse_seed(args: PackedStringArray) -> int:
	for i in args.size():
		if args[i] == "--seed" and i + 1 < args.size():
			return maxi(0, args[i + 1].to_int())
	return -1


func _check(condition: bool, what: String) -> void:
	_checks += 1
	if condition:
		return
	_failures += 1
	print("determinism: FAIL %s  (%s)" % [what, _caller()])


func _caller() -> String:
	var frames: Array = get_stack()
	if frames.size() >= 3:
		return "%s:%d" % [frames[2]["source"], frames[2]["line"]]
	return "<unknown>"


# A local xorshift32. Self-contained on purpose: the harness must not depend on
# core/util/rng.gd, which is still a stub, and nothing here may reach into core/.
class HarnessPrng:
	var _state: int

	func _init(seed_value: int) -> void:
		_state = seed_value & 0xFFFFFFFF
		if _state == 0:
			_state = 0x9E3779B9

	func next_u32() -> int:
		_state ^= (_state << 13) & 0xFFFFFFFF
		_state ^= _state >> 17
		_state ^= (_state << 5) & 0xFFFFFFFF
		_state &= 0xFFFFFFFF
		return _state

	func next_range(bound: int) -> int:
		if bound <= 0:
			return 0
		return next_u32() % bound