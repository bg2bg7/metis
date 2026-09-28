# Test entry point for all suites. Runs smoke, subsystem and determinism harnesses headlessly.
#
# Run:  godot --headless --script tests/run_all.gd
# Exit 0 = every suite passed. Otherwise the failing suite names are printed and this exits 1.
#
# The suites are run as child processes rather than imported, because each one must be able
# to be run alone and to `quit()` on its own -- and because the determinism harness spawns
# additional engine processes of its own.
#
# Note on the testing protocol (AGENTS.md): on a single-suite run, report only the exit code
# and, on failure, the first failing assertion with its file:line. This wrapper is the coarse
# "did everything pass" gate, not a replacement for reading one suite's output when it fails.

extends SceneTree

const SUITES: Array[String] = [
	"res://tests/smoke/run_smoke.gd",
	"res://tests/subsystem/run_subsystem.gd",
	"res://tests/subsystem/run_city_founding.gd",
	"res://tests/subsystem/run_view.gd",
	"res://tests/determinism/run_determinism.gd",
]

var _failed := PackedStringArray()


func _init() -> void:
	var executable := OS.get_executable_path()
	var project_dir := ProjectSettings.globalize_path("res://")

	for path: String in SUITES:
		var args := PackedStringArray(
			[
				"--headless",
				"--path",
				project_dir,
				"--script",
				ProjectSettings.globalize_path(path),
			]
		)
		var captured: Array = []
		var code := OS.execute(executable, args, captured, true, false)
		var label := path.get_file()
		if code == 0:
			print("PASS  %s" % label)
			continue
		_failed.append(label)
		print("FAIL  %s  (exit %d)" % [label, code])
		for line: Variant in captured:
			var text := str(line).strip_edges()
			if text != "":
				print("      %s" % text)

	if _failed.is_empty():
		print("all suites passed (%d)" % SUITES.size())
		quit(0)
		return
	print("failed suites: %s" % ", ".join(_failed))
	quit(1)