"""Line coverage of the Python backend without another dependency.

Runs the same tests as test_python.py under the tracer of the standard library
and fails below the limits. Python 3.12 or later traces at a fraction of the cost.
"""
from concurrent.futures import ThreadPoolExecutor
import dis
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest

from test_python import PROJECT, flatten, plan

# A little below what was reached when they were introduced.
LIMITS = {"main.py": 75, "fetch_driver.py": 75, "eclipse_mod": 80, "opti": 60}
# Tables only. They would hide what the other files lack.
GENERATED = {"schema_generated.py", "constants.py"}
SOURCES = [PROJECT / "main.py", PROJECT / "fetch_driver.py", *(PROJECT / "eclipse_mod").glob("*.py"),
           PROJECT / "opti/__init__.py", *(path for path in (PROJECT / "opti/py_modules/optiscaler").glob("*.py")
                                          if path.name not in GENERATED)]


def executable_lines(path):
    lines, pending = set(), [compile(path.read_text("utf-8"), str(path), "exec")]
    while pending:
        code = pending.pop()
        lines.update(line for _, line in dis.findlinestarts(code) if line)
        pending += [value for value in code.co_consts if hasattr(value, "co_code")]
    return lines


def record(folder, file, index, parts, report):
    wanted = {os.path.normcase(str(path)): str(path.relative_to(PROJECT).as_posix()) for path in SOURCES}
    seen = {name: set() for name in wanted.values()}
    names = {}

    def start(frame, event, _):
        filename = frame.f_code.co_filename
        if filename not in names:
            names[filename] = wanted.get(os.path.normcase(os.path.abspath(filename)))
        name = names[filename]
        if not name:
            return None
        add = seen[name].add
        add(frame.f_lineno)

        def line(inner, kind, _):
            if kind == "line":
                add(inner.f_lineno)
            return line
        return line
    threading.settrace(start)
    sys.settrace(start)
    try:
        tests = list(flatten(unittest.defaultTestLoader.discover(str(PROJECT / folder), pattern=file)))
        result = unittest.TextTestRunner(verbosity=0).run(unittest.TestSuite(tests[index::parts]))
    finally:
        sys.settrace(None)
        threading.settrace(None)
    Path(report).write_text(json.dumps({name: sorted(lines) for name, lines in seen.items()}), encoding="utf-8")
    return len(result.failures) + len(result.errors)


def main():
    parts = list(plan([]))
    covered, broken = {}, []
    with tempfile.TemporaryDirectory() as temp:
        def run(number):
            report = Path(temp) / f"{number}.json"
            done = subprocess.run([sys.executable, __file__, "--part", *map(str, parts[number]), str(report)],
                                  cwd=PROJECT, capture_output=True, timeout=1200, env={**os.environ, "PYTHONUTF8": "1"})
            if not report.is_file():
                raise SystemExit(done.stderr.decode("utf-8", "replace"))
            return done.returncode, json.loads(report.read_text("utf-8"))
        with ThreadPoolExecutor(max(2, min(10, (os.cpu_count() or 2) * 2 // 3))) as pool:
            for (folder, file, *_), (failures, report) in zip(parts, pool.map(run, range(len(parts)))):
                if failures:
                    broken.append(f"{folder}/{file} ({failures})")
                for name, lines in report.items():
                    covered.setdefault(name, set()).update(lines)
    totals = {}
    for path in SOURCES:
        name = path.relative_to(PROJECT).as_posix()
        lines = executable_lines(path)
        hit = len(lines & covered.get(name, set()))
        print(f"{100 * hit / max(1, len(lines)):6.1f}%  {hit:5}/{len(lines):<5} {name}")
        group = totals.setdefault(name.split("/")[0], [0, 0])
        group[0] += hit
        group[1] += len(lines)
    low = []
    for name, (hit, lines) in totals.items():
        value = 100 * hit / lines
        print(f"{name}: {value:.1f}% (at least {LIMITS[name]}%)")
        if value < LIMITS[name]:
            low.append(name)
    if broken:  # What a failed test did not reach would be reported as untested.
        raise SystemExit("Tests failed while being traced: " + ", ".join(broken))
    if low:
        raise SystemExit("Coverage below the limit: " + ", ".join(low))


if __name__ == "__main__":
    if sys.argv[1:2] == ["--part"]:
        folder, file, index, parts, report = sys.argv[2:]
        raise SystemExit(min(100, record(folder, file, int(index), int(parts), report)))
    main()
