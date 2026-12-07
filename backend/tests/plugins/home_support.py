"""The home folder a path that is `~`, starts with `~/` or is relative needs (REQ-3.4.3.12)."""

import os
import pwd
from pathlib import Path

import pytest

from wavecore.plugins import _file_paths

# Taken at import, before the suite-wide fixture replaces the lookup with a temp folder.
_REAL_HOME_FOLDER = _file_paths.home_folder

# The two ways the account WAVE runs as has no home folder: none named, or the named one missing.
NO_HOME_KINDS = ["home-unnamed", "home-missing"]


def no_home_message(path: str) -> str:
    """The exact message a path that needs the missing home folder fails with."""
    return (
        "A relative path needs a home folder, and the user WAVE runs as has none: "
        f"{path}. Use an absolute path, artifact:// or testdata://."
    )


def own_user_name() -> str:
    """The account name of this process, so `~<name>` names a real account."""
    return pwd.getpwuid(os.getuid()).pw_name


def home_is(monkeypatch: pytest.MonkeyPatch, folder: Path) -> Path:
    """HOME names `folder`, the same folder the WAVE home lookup returns in the suite."""
    monkeypatch.setenv("HOME", str(folder))
    return folder


def _no_account_entry(uid: int) -> pwd.struct_passwd:
    raise KeyError(f"getpwuid(): uid not found: {uid}")


def take_home_away(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, kind: str) -> Path | None:
    """The real home lookup with no home behind it; the missing folder when one is named."""
    monkeypatch.setattr(_file_paths, "home_folder", _REAL_HOME_FOLDER)
    if kind == "home-unnamed":
        monkeypatch.delenv("HOME", raising=False)
        monkeypatch.setattr(pwd, "getpwuid", _no_account_entry)
        assert os.path.expanduser("~") == "~"
        return None
    missing = tmp_path / "gone-home"
    monkeypatch.setenv("HOME", str(missing))
    assert os.path.expanduser("~") == str(missing)
    assert not missing.exists()
    return missing
