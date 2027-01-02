"""Run all Python tests at once in separate processes.

Each process starts clean, so no test can depend on what another one left
behind. A skipped test is a test that was not done: it is listed, and one that
should have run on this system fails the run.
"""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import unittest

PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT))
FOLDERS = ("tests", "eclipse_mod/tests")
TIMEOUT = 600
# Only Linux, where the plugin is used, can run everything.
EXPECTED_SKIPS = {
    "Windows needs a privilege to create symbolic links",
    "Windows requires symlink privileges",
    "Windows does not delete the lock while it is open",
    "needs the file locks of Linux",
} if os.name == "nt" else set()


def flatten(suite):
    for item in suite:
        if isinstance(item, unittest.TestSuite):
            yield from flatten(item)
        else:
            yield item


def run_part(folder, file, index, parts, report):
    """Run every ``parts``-th test of a file in this process."""
    tests = list(flatten(unittest.defaultTestLoader.discover(str(PROJECT / folder), pattern=file)))
    chosen = tests[index::parts]
    result = unittest.TextTestRunner(verbosity=1).run(unittest.TestSuite(chosen))
    Path(report).write_text(json.dumps(dict(
        found=len(tests), chosen=len(chosen), run=result.testsRun, ok=result.wasSuccessful(),
        failed=len(result.failures) + len(result.errors) + len(result.unexpectedSuccesses),
        skipped=[[test.id(), reason] for test, reason in result.skipped])), encoding="utf-8")
    return 0 if result.wasSuccessful() else 1


def plan(only):
    for folder in FOLDERS:
        files = sorted((PROJECT / folder).glob("test_*.py"))
        if not files:
            raise SystemExit(f"No tests in {folder}")
        for path in files:
            if only and not any(part in path.name for part in only):
                continue
            count = len(re.findall(r"^\s+(?:async )?def test_", path.read_text("utf-8"), re.M))
            parts = min(8, max(1, count // 12))
            for index in range(parts):
                yield folder, path.name, index, parts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("only", nargs="*", help="parts of test file names")
    parser.add_argument("--jobs", type=int, default=max(2, min(10, (os.cpu_count() or 2) * 2 // 3)))
    parser.add_argument("--part", nargs=5, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.part:
        folder, file, index, parts, report = args.part
        raise SystemExit(run_part(folder, file, int(index), int(parts), report))

    sys.stdout.reconfigure(errors="replace")  # Windows consoles lack some characters.
    parts = list(plan(args.only))
    if not parts:
        raise SystemExit("No matching test files")
    started = time.monotonic()
    found, run, failed, skipped, problems = {}, 0, 0, [], []

    with tempfile.TemporaryDirectory() as temp:
        def start(number):
            report = Path(temp) / f"{number}.json"
            try:
                done = subprocess.run([sys.executable, __file__, "--part", *map(str, parts[number]), str(report)],
                                      cwd=PROJECT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=TIMEOUT,
                                      env={**os.environ, "PYTHONUTF8": "1"})
                output, code = done.stdout, done.returncode
            except subprocess.TimeoutExpired as exc:
                output, code = (exc.stdout or b"") + b"\nTimed out", 1
            try:
                return code, output, json.loads(report.read_text("utf-8"))
            except (OSError, ValueError):
                return code, output, None

        with ThreadPoolExecutor(args.jobs) as pool:
            for (folder, file, _, _), (code, output, report) in zip(parts, pool.map(start, range(len(parts)))):
                name = f"{folder}/{file}"
                if report:
                    found[name] = report["found"]
                    run += report["run"]
                    failed += report["failed"]
                    skipped += report["skipped"]
                if code or not report or report["run"] != report["chosen"]:
                    problems.append(name)
                    print(f"\n===== {name}\n" + output.decode("utf-8", "replace"))
    for name, count in found.items():
        if not count:
            problems.append(name + " contains no test")
    reasons = Counter(reason for _, reason in skipped)
    for reason, count in reasons.items():
        print(f"Skipped {count}: {reason}")
    unexpected = [f"{name}: {reason}" for name, reason in skipped if reason not in EXPECTED_SKIPS]
    problems += ["Unexpected skip " + entry for entry in unexpected]
    print(f"Python: {len(found)} files, {run} tests, {run - failed - len(skipped)} passed, {failed} failed, "
          f"{len(skipped)} skipped in {time.monotonic() - started:.0f} s")
    if run != sum(found.values()) and not problems:
        problems.append("Some tests were not run")
    if problems:
        raise SystemExit("\n".join(sorted(set(problems))))


if __name__ == "__main__":
    main()
