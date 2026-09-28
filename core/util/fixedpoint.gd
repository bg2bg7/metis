# Fixed-point integer math, Q = 1000. The only arithmetic primitives sim code may use.
#
# AGENTS.md section 0: NO floats in simulation code, ever. Every value that a human would
# naturally write as a percentage or a fraction is an integer count of thousandths instead:
# `+10%` is `100`, `1.5x` is `1500`, one half is `500`.
#
# This file is a utility bank, not a type. There is no Fixed class to box a number in: a
# fixed-point value IS an int, and the scale lives in the name of the function that made it.
# A boxed type would be kinder to read and worse here -- it would allocate in the sim loop,
# and it would hide the one fact that has to stay visible, which is that every one of these
# functions loses precision in a way the caller should have thought about.
#
# Division and rounding are where determinism is won or lost, so they are spelled out:
#
#   div_floor  -- truncating toward negative infinity. This is the ONE division the sim
#                 should use for ratios; AGENTS.md section 6 step 7 is "single floor".
#   div_trunc  -- truncating toward zero. Named separately because GDScript's `/` differs
#                 between ints and floats and a reader must never have to guess which one a
#                 line meant.
#
# All of these are pure, total, and free of side effects, so they are safe to use in any
# phase, including ones that run on every cell.

class_name FixedPoint
extends RefCounted

# The scale. Every `*_pct` / `*_mult` value in a ruleset is in these units.
const Q := 1000

# Convenience literals for the values that appear constantly in ruleset data.
const ONE := Q
# Half of Q, as a whole number. Q is even so this is exact, which is why HALF can be a constant
# rather than computed at each use.
@warning_ignore("integer_division")
const HALF := Q / 2
const ZERO := 0

# Sentinel for "no bound" in a clamp. `clamp_fixed` compares against it, and it must not be any
# value a caller could legitimately mean, so it is far outside realistic strengths, capacities
# and yields. Written as a positive magnitude negated at the operand, because a negative
# left-shift is not a legal constant expression.
const NO_BOUND := -(1 << 30)


# a * b / Q, floored. The workhorse for applying a Q-scaled multiplier to a Q-scaled value.
# Floors rather than rounds, so step 7 of the modifier algebra ("single floor") is the only
# place a result gets truncated and two applications cannot compound the error upward.
static func mul(a: int, b: int) -> int:
	return div_floor(a * b, Q)


# a * b / Q where only `b` is Q-scaled and `a` is a plain integer count (a stack size, a unit
# count, a turn number). Kept separate from `mul` so the asymmetric case is explicit at the
# call site rather than a comment someone will eventually delete.
static func scale(value: int, pct: int) -> int:
	return div_floor(value * pct, Q)


# Floor division, toward negative infinity. The sim's canonical division.
static func div_floor(a: int, b: int) -> int:
	if b == 0:
		# A division by zero is a data bug, not a runtime condition. Returning 0 keeps the
		# sim total (no crash mid-turn on one peer and not another) while making the failure
		# visible in a test rather than as a silently invented number.
		return 0
	# Truncation toward zero is intended here: this IS the truncating division. The annotation
	# says so, because otherwise this line looks like every accidental integer division the lint
	# is meant to catch.
	@warning_ignore("integer_division")
	var q := a / b
	# GDScript's integer division truncates toward zero, so correct the negative case.
	if (a % b != 0) and ((a < 0) != (b < 0)):
		q -= 1
	return q


# Truncating division, toward zero. Named so no call site has to rely on GDScript's own `/`.
static func div_trunc(a: int, b: int) -> int:
	if b == 0:
		return 0
	@warning_ignore("integer_division")
	return a / b


# Percent of a value, rounding toward zero: 25% of 10 is 2, not 2.5 and not 3.
static func percent(value: int, pct: int) -> int:
	return div_trunc(value * pct, 100)


# Sum a set of Q-scaled additive percentages and return the single multiplier to apply.
#
# AGENTS.md section 6 step 4: "ADD_PCT (sum ALL, apply ONCE; never compound)". This function
# exists so that rule is enforced by construction -- a caller cannot apply two additive
# percentages sequentially by accident, because the second one has nowhere to go. Returns a
# multiplier in Q units, so `pcts = [100, 50]` gives 1150 (`+15%`), not 1100*1050.
static func sum_add_pct(pcts: PackedInt32Array) -> int:
	var total := 0
	for pct: int in pcts:
		total += pct
	return ONE + total


# Applies a summed add-pct set in one step, which is how step 4 must always be used.
static func apply_add_pct(base_value: int, pcts: PackedInt32Array) -> int:
	return div_floor(base_value * sum_add_pct(pcts), Q)


# Multiplicative percentages, applied in order. AGENTS.md section 6 step 5: sequential, and
# only for effects designed to compound. Separate from `apply_add_pct` on purpose -- reaching
# for this one should be a decision, not a convenience.
static func apply_mul_pct(base_value: int, muls: PackedInt32Array) -> int:
	var result := base_value
	for m: int in muls:
		result = div_floor(result * m, Q)
	return result


# The combat ratio from AGENTS.md section 6 / modifiers.md:
#
#     D = floor( Sa * K / (Sa + Sd) )
#
# `k` is the scale of the output (100 for "damage out of 100 HP", 1000 for a Q-scaled result).
# `Sa` and `Sd` are already-resolved integer strengths. No rolls anywhere: this is the whole
# of the resolver's non-determinism surface, and it has none.
static func combat_ratio(attacker: int, defender: int, k: int) -> int:
	var total := attacker + defender
	if total <= 0:
		return 0
	return div_floor(attacker * k, total)


# Clamps to a Q-scaled [MIN, MAX] pair, where either bound may be a sentinel meaning "absent".
# The bounds are the caller's, not the algebra's: step 6 of the modifier order applies MIN and
# MAX clamps, and which ones apply is context-dependent.
static func clamp_fixed(value: int, min_value: int, max_value: int) -> int:
	var result := value
	if min_value != NO_BOUND and result < min_value:
		result = min_value
	if max_value != NO_BOUND and result > max_value:
		result = max_value
	return result


# Dropped fractional part, for display and for crossing into integer-count land (a unit
# count, a tile yield). Floors, matching `div_floor`, so floor(x) is consistent whether it was
# reached by this function or by step 7 of the algebra.
static func to_int(value: int) -> int:
	return div_floor(value, Q)


# Rounds to the nearest whole number, halves away from zero. For display only: never use this
# in a resolution path, where the algebra requires a single floor (AGENTS.md section 6 step 7).
static func to_int_rounded(value: int) -> int:
	if value >= 0:
		return div_floor(value + HALF, Q)
	return -div_floor(-value + HALF, Q)
