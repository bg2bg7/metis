# Smoke suite entry point. Cheap load-and-tick checks, run on every change.
#
# Run:  godot --headless --script tests/smoke/run_smoke.gd
# Exit 0 = pass, nonzero = fail. Failures print as "smoke: FAIL <what>  (<file>:<line>)".
#
# Scope today: nothing in core/ has an implementation, so there is no simulation to tick.
# These checks guard the scaffold's shape and the doc invariants that AGENTS.md relies on.
# Every check is cheap and must stay cheap.

extends SceneTree

const REQUIRED_DIRS: Array[String] = [
	"res://core",
	"res://core/util",
	"res://core/ruleset",
	"res://core/sim",
	"res://core/combat",
	"res://core/logistics",
	"res://core/placement",
	"res://core/ai",
	"res://core/net",
	"res://core/persist",
	"res://view",
	"res://view/ui",
	"res://view/input",
	"res://data",
	"res://data/maps",
	"res://data/rulesets",
	"res://data/rulesets/provincia",
	"res://tests",
]

const TEST_ENTRY_POINTS: Array[String] = [
	"res://tests/run_all.gd",
	"res://tests/smoke/run_smoke.gd",
	"res://tests/subsystem/run_subsystem.gd",
	"res://tests/subsystem/run_city_founding.gd",
	"res://tests/subsystem/run_view.gd",
	"res://tests/determinism/run_determinism.gd",
]

var _checks: int = 0
var _failures: int = 0


func _init() -> void:
	_check_layout()
	_check_entry_points()
	_check_docs()
	if _failures == 0:
		print("smoke: OK (%d checks)" % _checks)
	quit(1 if _failures > 0 else 0)


# --- checks ---------------------------------------------------------------------

func _check_layout() -> void:
	for path: String in REQUIRED_DIRS:
		var dir := DirAccess.open(path)
		_check(dir != null, "directory missing: %s" % path)
		if dir == null:
			continue
		var entries: int = dir.get_files().size() + dir.get_directories().size()
		_check(entries > 0, "directory is empty and will not survive git: %s" % path)


func _check_entry_points() -> void:
	for path: String in TEST_ENTRY_POINTS:
		var text := FileAccess.get_file_as_string(path)
		_check(text != "", "test entry point missing or unreadable: %s" % path)
		if text == "":
			continue
		_check(text.begins_with("#"), "%s must open with a documentation comment" % path)
		_check(text.contains("extends SceneTree"), "%s must extend SceneTree" % path)
		_check(text.contains("quit("), "%s must end by calling quit(code)" % path)


func _check_docs() -> void:
	var law := FileAccess.get_file_as_string("res://AGENTS.md")
	_check(law != "", "AGENTS.md missing")
	_check(law.contains("## 0. Non-negotiables"), "AGENTS.md lost its non-negotiables")
	_check(law.contains("Reading protocol"), "AGENTS.md lost the reading protocol")
	_check(
		law.contains("ruleset-json.md"),
		"AGENTS.md must route to the ruleset JSON schema doc, or it is unreachable",
	)
	_check(law.contains("rulesets/provincia/"), "AGENTS.md must name the default ruleset dir")
	_check(not law.contains("rulesets/base"), "AGENTS.md still names a stale ruleset dir")
	_check(
		law.contains("7. Ratio + resolution (single floor)"),
		"AGENTS.md lost the canonical modifier order",
	)
	_check(
		law.contains("godot --headless --script"),
		"AGENTS.md testing protocol must give a runnable command, not a bare path",
	)
	_check_routed_docs_exist(law)

	# The single source of truth for the ruleset JSON many core/ files must agree on.
	_check(
		FileAccess.file_exists("res://docs/architecture/ruleset-json.md"),
		"ruleset JSON schema doc missing: docs/architecture/ruleset-json.md",
	)
	_check(
		FileAccess.file_exists("res://data/rulesets/provincia/ruleset.json"),
		"default ruleset manifest missing: data/rulesets/provincia/ruleset.json",
	)
	# This directory uses AGENTS.md rather than README.md on purpose: an agent working in a
	# ruleset's data directory should auto-load its provenance and schema pointer. The three
	# placeholder directories under view/ and data/maps use README.md instead.
	_check(
		FileAccess.file_exists("res://data/rulesets/provincia/AGENTS.md"),
		"default ruleset must carry a provenance note: data/rulesets/provincia/AGENTS.md",
	)


func _check_routed_docs_exist(law: String) -> void:
	# Both directions, because a regex that matches nothing passes vacuously -- the exact
	# way an earlier `git grep` version of this suite reported clean while a doc was wrong.
	# (a) every `docs/architecture/<file>.md` the reading protocol routes to must exist.
	var regex := RegEx.new()
	var err := regex.compile("docs/architecture/([a-z-]+\\.md)")
	_check(err == OK, "could not compile the routing pattern")
	if err != OK:
		return
	var routed := {}
	for found: RegExMatch in regex.search_all(law):
		routed[found.get_string(1)] = true
	_check(routed.size() >= 10, "reading protocol routes to only %d docs" % routed.size())
	for name: String in routed:
		_check(
			FileAccess.file_exists("res://docs/architecture/%s" % name),
			"reading protocol routes to a missing doc: docs/architecture/%s" % name,
		)
	# (b) every detail file must be reachable from the law file, or it is an orphan no agent
	# reading the protocol will ever open.
	var dir := DirAccess.open("res://docs/architecture")
	_check(dir != null, "cannot open docs/architecture")
	if dir == null:
		return
	var names := dir.get_files()
	names.sort()
	var detail_count := 0
	for file_name: String in names:
		if not file_name.ends_with(".md"):
			continue
		detail_count += 1
		_check(
			routed.has(file_name),
			"orphan detail file: docs/architecture/%s is routed from nowhere in AGENTS.md" % file_name,
		)
	_check(detail_count >= 10, "docs/architecture holds only %d detail files" % detail_count)


# --- assertion helpers ----------------------------------------------------------

func _check(condition: bool, what: String) -> void:
	_checks += 1
	if condition:
		return
	_failures += 1
	print("smoke: FAIL %s  (%s)" % [what, _caller()])


func _caller() -> String:
	var frames: Array = get_stack()
	if frames.size() >= 3:
		return "%s:%d" % [frames[2]["source"], frames[2]["line"]]
	return "<unknown>"