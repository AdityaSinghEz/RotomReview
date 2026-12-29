"""Runs the poke-engine search on exported positions.

Usage:
    python tools/engine/search.py data/engine-states.jsonl data/engine-results.jsonl --iterations 100000

Each input line is one position written by `npm run engine:export`. For every
position the engine's Monte Carlo tree search plays both sides at once, which
gives, for each legal choice, how often the search picked it (visits) and the
average result it led to (a win score from that side's point of view, 0 to 1).

poke-engine is MIT licensed. This script uses only its public Python API.
"""

import argparse
import json
import math
import multiprocessing
import os
import sys
import threading
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from concurrent.futures.process import BrokenProcessPool

from poke_engine import (
    Move,
    Pokemon,
    Side,
    SideConditions,
    State,
    VolatileStatusDurations,
    generate_instructions,
    iterative_deepening_expectiminimax,
    monte_carlo_tree_search,
)


def build_pokemon(p):
    moves = [Move(id=m["id"], pp=m["pp"], disabled=m["disabled"]) for m in p["moves"]]
    while len(moves) < 4:
        moves.append(Move(id="none", pp=32, disabled=False))
    types = tuple(p["types"])
    stats = p["stats"]
    return Pokemon(
        id=p["id"],
        level=p["level"],
        types=types,
        base_types=types,
        hp=p["hp"],
        maxhp=p["maxhp"],
        ability=p["ability"],
        base_ability=p["ability"],
        item=p["item"],
        attack=stats["atk"],
        defense=stats["def"],
        special_attack=stats["spa"],
        special_defense=stats["spd"],
        speed=stats["spe"],
        status=p["status"],
        weight_kg=p["weightKg"],
        terastallized=p["terastallized"],
        tera_type=p["teraType"],
        moves=moves,
    )


def build_side(s):
    mons = [build_pokemon(p) for p in s["pokemon"]]
    while len(mons) < 6:
        mons.append(Pokemon.create_fainted())
    b = s["boosts"]
    return Side(
        pokemon=mons,
        active_index=str(s["activeIndex"]),
        side_conditions=SideConditions(**s["sideConditions"]),
        volatile_status_durations=VolatileStatusDurations(taunt=s["taunt"], yawn=s["yawn"]),
        volatile_statuses=set(s["volatileStatuses"]),
        substitute_health=s["substituteHealth"],
        attack_boost=b["atk"],
        defense_boost=b["def"],
        special_attack_boost=b["spa"],
        special_defense_boost=b["spd"],
        speed_boost=b["spe"],
        accuracy_boost=b["accuracy"],
        evasion_boost=b["evasion"],
    )


def build_state(d):
    return State(
        side_one=build_side(d["sideOne"]),
        side_two=build_side(d["sideTwo"]),
        weather=d["weather"],
        weather_turns_remaining=d["weatherTurns"],
        terrain=d["terrain"],
        terrain_turns_remaining=d["terrainTurns"],
        trick_room=d["trickRoom"],
        trick_room_turns_remaining=d["trickRoomTurns"],
    )


def summarize(side_results):
    return [
        {"engine": r.move_choice, "visits": r.visits, "score": r.total_score}
        for r in side_results
    ]


# A turn can split into dozens of outcomes (every damage roll, crit and extra hit). Only the
# likeliest ones, covering about 97% of the chance, are searched, which keeps the pass fast.
MAX_BRANCHES = 5

# Replies tested per choice. Too few and the opponent looks weaker than it is, because a reply it
# rarely plays can still be its best answer to a particular move.
MAX_REPLIES = 7



# The search scores a position as sigmoid(ENGINE_SCALE * (evaluation at the leaf - evaluation where the
# search started)). Its score therefore says how a position is expected to change, not who is ahead:
# an even game and a three-against-one both come out near 0.5. Adding back the starting position's own
# evaluation turns it into a win chance.
ENGINE_SCALE = 0.0125

# Win-chance logits per evaluation point. An estimate: one healthy Pokemon is about 140 points, and the
# project's trained model gives losing one about 1.12 logits.
WIN_SCALE = 0.008

# Points for a status on a Pokemon that is still alive, as in poke-engine's evaluate.rs.
STATUS_POINTS = {"brn": -25, "frz": -40, "slp": -25, "par": -25, "tox": -30, "psn": -10}
STATUS_NAMES = {"burn": "brn", "freeze": "frz", "sleep": "slp", "paralyze": "par", "toxic": "tox", "poison": "psn"}
# Abilities that make a status a help instead of a harm.
STATUS_ABILITIES = {"guts", "marvelscale", "quickfeet"}
BOOST_STEPS = [0, 1.0, 2.0, 2.5, 3.0, 3.15, 3.3]
BOOST_POINTS = {
    "attack_boost": 30,
    "defense_boost": 15,
    "special_attack_boost": 30,
    "special_defense_boost": 15,
    "speed_boost": 30,
}
VOLATILE_POINTS = {"leechseed": -30, "substitute": 40, "confusion": -20}
CONDITION_POINTS = {"reflect": 20, "light_screen": 20, "aurora_veil": 40, "safeguard": 5, "tailwind": 7, "healing_wish": 30}


def pokemon_points(mon, conditions):
    """What one living Pokemon is worth to its side, including how much the side's hazards cost it."""
    ability, item = mon.ability.lower(), mon.item.lower()
    status = mon.status.lower()
    status = STATUS_NAMES.get(status, status)
    score = 100.0 * mon.hp / mon.maxhp
    points = STATUS_POINTS.get(status, 0)
    if status == "brn":
        # A burn mostly hurts physical attackers.
        points = 2 * 25 if ability in STATUS_ABILITIES else points * (2 if mon.attack >= mon.special_attack else 0.5)
    elif status in ("psn", "tox"):
        if ability == "poisonheal":
            points = 15
        elif ability in STATUS_ABILITIES or ability in ("toxicboost", "magicguard"):
            points = 10
    score += points
    if item != "none":
        score += 10
    score = max(score, 0.0) + 30

    if item != "heavydutyboots":
        grounded = item == "ironball" or not (
            "flying" in (t.lower() for t in mon.types) or ability == "levitate" or item == "airballoon"
        )
        if ability != "magicguard":
            score -= 10 * conditions.stealth_rock
            if grounded:
                score -= 7 * (conditions.spikes + conditions.toxic_spikes)
        if grounded:
            score -= 25 * conditions.sticky_web
    return score


def side_points(side):
    """The material, boosts and field effects of one side.

    Follows poke-engine's evaluate.rs, without its penalty for having used Tera: grading already
    charges for Tera (see TERA_COST in lib/review/engine-results.ts).
    """
    score = 0.0
    for index, mon in enumerate(side.pokemon):
        if mon.hp <= 0:
            continue
        score += pokemon_points(mon, side.side_conditions)
        if index == int(side.active_index):
            volatiles = {v.lower() for v in side.volatile_statuses}
            score += sum(points for name, points in VOLATILE_POINTS.items() if name in volatiles)
            for name, points in BOOST_POINTS.items():
                boost = getattr(side, name)
                score += math.copysign(BOOST_STEPS[min(abs(boost), 6)], boost) * points
    for name, points in CONDITION_POINTS.items():
        score += getattr(side.side_conditions, name) * points
    return score


def anchored_value(state, for_side_one, score):
    """Turns a search score for `state` into a win chance that reflects who is already ahead."""
    lead = side_points(state.side_one) - side_points(state.side_two)
    if not for_side_one:
        lead = -lead
    score = min(max(score, 0.005), 0.995)
    logit = WIN_SCALE * lead + math.log(score / (1 - score)) * WIN_SCALE / ENGINE_SCALE
    return 1 / (1 + math.exp(-logit))


def side_value(state, for_side_one, iterations, threads):
    """A side's win chance in a position, from a search of its own.

    A position where one side has no Pokemon left is decided and needs no search.
    """
    if all(p.hp <= 0 for p in state.side_two.pokemon):
        return 1.0 if for_side_one else 0.0
    if all(p.hp <= 0 for p in state.side_one.pokemon):
        return 0.0 if for_side_one else 1.0
    result = monte_carlo_tree_search(state, iterations=iterations, threads=threads)
    options = result.side_one if for_side_one else result.side_two
    # The value of the most-visited choice, not the average over all of them: the average includes
    # every weaker choice the search tried while exploring, which pulls a good position down.
    best = max(options, key=lambda o: o.visits, default=None)
    score = best.total_score / best.visits if best is not None and best.visits else 0.5
    return anchored_value(state, for_side_one, score)


def engine_move(choice):
    """Turns a search result's choice into the text `generate_instructions` accepts.

    The search prints a switch as "switch <pokemon>", but `generate_instructions` wants only the
    Pokemon's name, so the prefix is dropped. Moves, including "<move>-tera", are unchanged.
    """
    return choice[len("switch "):] if choice.startswith("switch ") else choice


def q_table(state, for_side_one, own, theirs, actual_reply, iterations, threads, include_tera=True, max_replies=MAX_REPLIES, all_replies=False, max_branches=MAX_BRANCHES):
    """Values every choice of one side against the opponent's likely replies, with equal effort.

    The main search gives most of its tries to the move it likes best, so the other
    moves are valued from very few tries and look worse than they are. Here each
    choice is played out one turn against each likely reply, and the position that
    results is searched with the same effort every time, so the values can be compared.

    all_replies  test every legal reply, however rarely the search played it. The eval bar needs
             this: leaving out a reply the opponent could have made raises the side's value, because
             the opponent is then missing its best answer.

    rows     every choice the side had
    cols     the opponent's likely replies (enough to cover 95% of its mix, at most `max_replies`),
             plus the reply that was actually played
    weights  how often the opponent's search played each reply (0 for a reply included
             only because it was played)
    values   values[i][j] is the side's own win score for rows[i] against cols[j], or None
             when the turn could not be simulated
    """
    rows = []
    for option in own:
        if not include_tera and option.move_choice.endswith("-tera"):
            continue
        if option.move_choice not in rows:
            rows.append(option.move_choice)
    mix = {}
    for option in theirs:
        mix[option.move_choice] = mix.get(option.move_choice, 0) + option.visits
    total = sum(mix.values())
    cols, weights, covered = [], [], 0
    for choice in sorted(mix, key=lambda c: -mix[c]):
        if not all_replies and (len(cols) >= max_replies or (total and covered / total >= 0.95)):
            break
        cols.append(choice)
        share = mix[choice] / total if total else 0.0
        # A reply must keep a positive weight to count in the opponent's mix.
        weights.append(max(share, 0.001) if all_replies else share)
        covered += mix[choice]
    if actual_reply is not None and actual_reply not in cols:
        cols.append(actual_reply)
        weights.append(0.0)
    values = []
    errors = []
    for mine in rows:
        line = []
        for reply in cols:
            move_one, move_two = (mine, reply) if for_side_one else (reply, mine)
            move_one, move_two = engine_move(move_one), engine_move(move_two)
            try:
                branches = sorted(generate_instructions(state, move_one, move_two), key=lambda b: -b.percentage)
                kept, mass = [], 0.0
                for branch in branches:
                    if len(kept) >= max_branches or (kept and mass >= 95.0):
                        break
                    kept.append(branch)
                    mass += branch.percentage
                value = 0.0
                for branch in kept:
                    after = state.apply_instructions(branch)
                    value += branch.percentage / mass * side_value(after, for_side_one, iterations, threads)
                line.append(value)
            except BaseException as error:  # a choice the engine cannot play out
                line.append(None)
                text = f"{mine} vs {reply}: {str(error)[:100]}"
                if len(errors) < 3 and not any(e.split(': ', 1)[-1] == text.split(': ', 1)[-1] for e in errors):
                    errors.append(text)
        values.append(line)
    return {"rows": rows, "cols": cols, "weights": weights, "values": values, "errors": errors}


def payoff_matrix(state, milliseconds):
    """Runs the expectiminimax pass and returns the payoff table.

    Rows are side one's choices and columns side two's, scored from side one's
    point of view in the engine's own evaluation units. Cells the search pruned
    are returned as None.
    """
    result = iterative_deepening_expectiminimax(state, duration_ms=milliseconds)
    values = [None if v != v else v for v in result.matrix]  # NaN marks a pruned cell
    return {
        "p1": list(result.side_one),
        "p2": list(result.side_two),
        "values": values,
        "depth": result.depth_searched,
    }


def search_row(row, args):
    """Searches one exported position and returns its result record."""
    try:
        # Each side is judged from what it could see: `state` hides side two's
        # unrevealed Tera types and `stateP2` hides side one's.
        state = build_state(row["state"])
        result = monte_carlo_tree_search(state, iterations=args.iterations, threads=args.threads)
        p2_options = result.side_two
        state_two = state
        result_two = result
        if "stateP2" in row:
            state_two = build_state(row["stateP2"])
            result_two = monte_carlo_tree_search(state_two, iterations=args.iterations, threads=args.threads)
            p2_options = result_two.side_two
        record = {
            "id": row["id"],
            "turn": row["turn"],
            "total": result.total_visits,
            "p1": summarize(result.side_one),
            "p2": summarize(p2_options),
        }
        if args.matrix_ms > 0:
            record["matrix"] = payoff_matrix(state, args.matrix_ms)
        if args.q_iterations > 0:
            played = row.get("played") or {}
            record["q"] = {
                "p1": q_table(state, True, result.side_one, result.side_two, played.get("p2"), args.q_iterations, args.threads),
                "p2": q_table(state_two, False, p2_options, result_two.side_one, played.get("p1"), args.q_iterations, args.threads),
            }
            if "stateFull" in row:
                # The bar uses everything in the battle, hidden Tera types included.
                state_full = build_state(row["stateFull"])
                result_full = monte_carlo_tree_search(state_full, iterations=args.iterations, threads=args.threads)
                record["bar"] = {
                    "p1": q_table(state_full, True, result_full.side_one, result_full.side_two, played.get("p2"), max(1, args.q_iterations // 2), args.threads, include_tera=True, all_replies=True, max_branches=3),
                }
    except BaseException as error:  # the engine reports bad input as a panic
        record = {"id": row["id"], "turn": row["turn"], "error": str(error)[:120]}
    return record


def default_workers():
    """Half of the processor's cores, between 1 and 8, so the computer stays usable during a review."""
    return max(1, min(8, (os.cpu_count() or 2) // 2))


def silence_stderr():
    """Discards the long message the Rust engine prints for every position it cannot handle."""
    devnull = os.open(os.devnull, os.O_WRONLY)
    os.dup2(devnull, 2)


def start_worker():
    """Prepares a worker process, and ends it if the search that started it is cancelled."""
    silence_stderr()
    parent = multiprocessing.parent_process()

    def watch():
        parent.join()
        os._exit(1)

    threading.Thread(target=watch, daemon=True).start()


def indexed_search(job):
    index, row, args = job
    return index, search_row(row, args)


def search_all(rows, args, workers):
    """Yields (index, record) for every position, in the order they finish.

    If the worker processes cannot run on this computer, the positions that are left are searched one
    at a time in this process.
    """
    jobs = [(index, row, args) for index, row in enumerate(rows)]
    finished = set()
    if workers > 1:
        try:
            with ProcessPoolExecutor(workers, initializer=start_worker) as pool:
                for future in as_completed([pool.submit(indexed_search, job) for job in jobs]):
                    index, record = future.result()
                    finished.add(index)
                    yield index, record
        except (BrokenProcessPool, OSError, ImportError):
            pass
    for job in jobs:
        if job[0] not in finished:
            yield indexed_search(job)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source")
    parser.add_argument("out")
    parser.add_argument("--iterations", type=int, default=100000)
    parser.add_argument("--threads", type=int, default=1, help="engine threads per position, used only with --workers 1")
    parser.add_argument("--workers", type=int, default=0, help="positions searched at once (0 chooses from the number of cores)")
    parser.add_argument(
        "--q-iterations",
        type=int,
        default=4000,
        help="search effort used to value each choice one turn ahead (0 turns the equal-effort values off)",
    )
    parser.add_argument(
        "--matrix-ms",
        type=int,
        default=0,
        help="also run a timed expectiminimax pass of this many milliseconds to record the payoff table",
    )
    args = parser.parse_args()

    # Progress goes to a saved copy of stderr, since stderr itself is discarded.
    log = os.fdopen(os.dup(2), "w")
    silence_stderr()

    with open(args.source) as src:
        rows = [json.loads(line) for line in src if line.strip()]
    workers = min(args.workers or default_workers(), max(1, len(rows)))
    if workers > 1:
        # One thread each: the positions already share the cores between them.
        args.threads = 1
    print(f"Searching {len(rows)} positions, {workers} at a time", file=log, flush=True)

    done = failed = 0
    started = time.time()
    records = [None] * len(rows)
    for index, record in search_all(rows, args, workers):
        records[index] = record
        done += 1
        failed += "error" in record
        print(f"{done} positions done ({failed} failed, {(time.time() - started) / done:.1f}s each)", file=log, flush=True)

    temp_out = f"{args.out}.{os.getpid()}.tmp"
    with open(temp_out, "w") as out:
        for record in records:
            out.write(json.dumps(record) + "\n")
    os.replace(temp_out, args.out)
    print(f"Searched {done} positions, {failed} failed. Wrote {args.out}", file=log, flush=True)


if __name__ == "__main__":
    sys.exit(main())
