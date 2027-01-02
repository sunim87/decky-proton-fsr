"""Ends a process in the middle of its work, for tests of what it leaves behind.

Linux forks a real one. Elsewhere an exception nobody handles unwinds the code,
and from then on every call that would change a file fails, so no cleanup runs.
"""
import os
from pathlib import Path
import shutil

FORK = hasattr(os, "fork")


class Vanished(BaseException):
    """Stands for the end of the process where no second one can be forked."""


def vanish():
    """End the process at once. Nothing it had planned to clean up is done."""
    if FORK:
        os._exit(9)

    def gone(*args, **kwargs):
        raise Vanished
    # Code unwinding from here must not change a file anymore.
    for module, names in ((os, ("replace", "rename", "unlink", "remove", "rmdir", "mkdir", "link", "symlink",
                                "chmod", "utime", "truncate")),
                          (shutil, ("move", "rmtree", "copyfile", "copyfileobj", "copytree")),
                          (Path, ("unlink", "rename", "replace", "rmdir", "mkdir", "touch", "chmod",
                                  "write_bytes", "write_text", "symlink_to", "hardlink_to"))):
        for name in names:
            setattr(module, name, gone)
    raise Vanished


def vanishes(operation, prepare, *changed):
    """Whether the process running this ended early. Its patches never reach the test.

    ``changed`` lists the other modules that ``prepare`` patches.
    """
    if FORK:
        pid = os.fork()
        if not pid:
            try:
                prepare()
                operation()
            finally:
                os._exit(0)
        return os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]) == 9
    saved = [(module, dict(vars(module))) for module in (os, shutil, Path, *changed)]
    try:
        prepare()
        operation()
    except Vanished:
        return True
    except Exception:
        pass  # The other process would have ended on its own too.
    finally:
        for module, names in saved:
            for name, value in names.items():
                if vars(module).get(name) is not value:
                    setattr(module, name, value)
    return False
