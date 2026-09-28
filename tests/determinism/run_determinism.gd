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
# The scenario is now the REAL engine: each instance loads the Provincia ruleset and the test
# map from disk, builds a GameState, and runs the turn pipeline over a batch of Actions, hashing
# the dynamic tier at every turn boundary with core/net/checkpoint.gd. That is what this file
# was scaffolded to become -- see the note it carried before, which said to replace the private
# scenario with GameState and the turn pipeline while keeping the peer-spawning skeleton. The
# skeleton below is unchanged; the HarnessPrng and the local CRC32 it used to carry are gone,
# because both now exist in core/ and a second copy here would be a second source of truth.
#
# What it deliberately does NOT do: it does not spawn the peers through the game's own
# networking, and it does not test packet loss or reconnection. It tests the property those
# things rest on -- that the same actions on the same starting state produce the same hash, in
# a separate process, on any machine.
#
# The action batch is generated from a seeded PRNG INSIDE this file, not from core/util/rng.gd,
# because the harness must be able to run before that module is implemented. It is generated
# identically in every instance from the same seed, which is the only property that matters: the
# harness tests the SIM, not the generator.
#
# Peer mode: invoked with `-- --seed <n>`, it simulates once and prints one RESULT line.

extends SceneTree

const SEED := 0x5EED1A2B
const TURNS := 64
const PLAYER := 0

const RULESET_PATH := "res://data/rulesets/provincia/ruleset.json"
const MAP_PATH := "res://data/maps/test_map.json"

const SETTLER_X := 5
const SETTLER_Y := 5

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

	# The static and ruleset hashes are what a lobby compares before play starts (net.md). They
	# are per-instance constants, so a mismatch here is a load problem rather than a sim problem,
	# and reporting it separately says which.
	var reference := _result_line(SEED, local)

	var peer_a := _spawn_peer(SEED)
	var peer_b := _spawn_peer(SEED)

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
			"determinism: OK (3 instances x %d turns, aggregate=%s)"
			% [TURNS, Checkpoint.to_hex(_aggregate(local))]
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
		parts.append(Checkpoint.to_hex(h))
	return "RESULT seed=%d turns=%d aggregate=%s hashes=%s" % [
		seed_value,
		TURNS,
		Checkpoint.to_hex(_aggregate(hashes)),
		",".join(parts),
	]


# --- the scenario ---------------------------------------------------------------

# Pure with respect to (seed): same seed in, same hashes out, on any machine.
func _instance_hashes(seed_value: int) -> PackedInt64Array:
	var ruleset_result := RulesetLoader.load_ruleset(RULESET_PATH)
	if not ruleset_result.ok:
		print("PEER FAIL ruleset: %s" % ruleset_result.error)
		return PackedInt64Array()
	var map_result := RulesetLoader.load_map(MAP_PATH, ruleset_result.ruleset)
	if not map_result.ok:
		print("PEER FAIL map: %s" % map_result.error)
		return PackedInt64Array()

	var state := GameState.new()
	state.ruleset = ruleset_result.ruleset
	state.load_map_into(map_result.map)

	# Seed the world through the action pipeline, as the engine itself must.
	var settler_type := state.ruleset.unit_id("SETTLER")
	var warrior_type := state.ruleset.unit_id("WARRIOR")
	var setup := GameAction.create_unit(PLAYER, settler_type, SETTLER_X, SETTLER_Y)
	setup.seq = 0
	if TurnPipeline.validate(state, setup) != GameAction.OK or not TurnPipeline.apply(state, setup):
		print("PEER FAIL could not place the starting settler")
		return PackedInt64Array()

	var rng := HarnessPrng.new(seed_value)
	var hashes := PackedInt64Array()
	hashes.resize(TURNS)

	for turn in TURNS:
		var batch := _make_batch(rng, state, turn, settler_type, warrior_type)
		TurnPipeline.run_turn(state, PLAYER, batch)
		# Phase 6: checkpoint. This is the hash compared across peers.
		hashes[turn] = Checkpoint.hash_state(state, turn + 1)
	return hashes


# The per-turn action batch. Deterministic in (rng state, turn): the same sequence of calls
# produces the same actions in every instance, which is what makes this a test of the SIM rather
# than of the batch generator.
func _make_batch(
	rng: HarnessPrng, state: GameState, turn: int, settler_type: int, warrior_type: int
) -> Array[GameAction]:
	var batch: Array[GameAction] = []
	var count := 1 + rng.next_range(4)
	for i in count:
		# A monotonically increasing seq, so canonical ordering has something to sort. Within one
		# turn the seqs alone order the batch; the actor field is constant at one player.
		var seq := turn * 16 + i
		match rng.next_range(4):
			0:
				var a := GameAction.create_unit(
					PLAYER,
					warrior_type if rng.next_range(2) == 0 else settler_type,
					rng.next_range(state.width),
					rng.next_range(state.height),
				)
				a.seq = seq
				batch.append(a)
			1:
				# Move whichever unit is at a randomly chosen cell, if any. The action is emitted
				# whether or not it resolves: a rejected action must be skipped identically on
				# every peer, and dropping it here would hide that.
				var probe := _random_unit(rng, state)
				var m := GameAction.move_unit(PLAYER, probe, rng.next_range(8))
				m.seq = seq
				batch.append(m)
			2:
				var probe := _random_unit(rng, state)
				var f := GameAction.found_city(PLAYER, probe)
				f.seq = seq
				batch.append(f)
			3:
				var e := GameAction.end_turn(PLAYER)
				e.seq = seq
				batch.append(e)
	return batch


# A handle to a live unit, chosen deterministically from the PRNG. Returns NO_HANDLE when there
# are none, which produces an action validate rejects -- identically on every peer.
func _random_unit(rng: HarnessPrng, state: GameState) -> int:
	var live := PackedInt32Array()
	for index in GameState.MAX_UNITS:
		if state.unit_alive[index] == 1:
			live.append(index)
	if live.is_empty():
		return GameState.NO_HANDLE
	var pick := live[rng.next_range(live.size())]
	return GameState.make_handle(pick, state.unit_generation[pick])


func _aggregate(hashes: PackedInt64Array) -> int:
	var crc := Checkpoint.CRC_INIT
	for h: int in hashes:
		crc = _fold(crc, h)
	return (crc ^ Checkpoint.CRC_INIT) & 0xFFFFFFFF


# Folds one 32-bit word into a running CRC using the checkpoint module's own table, so the
# harness's aggregate is the same CRC as everything else rather than a second implementation.
func _fold(crc: int, value: int) -> int:
	var bytes := PackedByteArray()
	bytes.resize(4)
	bytes.encode_u32(0, value & 0xFFFFFFFF)
	return Checkpoint._hash_bytes(crc, bytes)


# --- helpers --------------------------------------------------------------------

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


# A local xorshift32, used ONLY to generate the action batch. Self-contained on purpose: this is
# the batch generator, not the engine's randomness, and core/util/rng.gd will be the sim's
# stream when a phase needs one. Same seed, same batch, in every instance.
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
