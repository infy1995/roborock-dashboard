#!/usr/bin/env bash
# Run the test suite with coverage in WSL, from a copy on the Linux disk.
# Usage: wsl -- bash -l scripts/wsl_test.sh [pytest args]
# The working tree is copied fresh before every run (reading it from /mnt/c is
# several times slower) and nothing is written back. Paths in the arguments are
# relative to the repository root. Only one run at a time: runs share the copy,
# so a second one waits (scripts/wsl_snapshots.sh uses the same copy and lock).
# A run without arguments is the whole suite and also checks the coverage
# minimums (scripts/check_coverage.py); a run of a part of it does not.
# The whole suite runs in several processes (pytest-xdist), three for every four
# cores; set WORKERS to change that (0: one process, for a debugger). A part runs
# in one, unless its arguments say otherwise (-n 8).
# Set REFRESH=1 to rebuild the venv with the pinned dev dependencies from
# requirements_test.txt, e.g. after changing the pins. The venv is recreated so
# that packages the pins no longer name (such as an old test plugin) are gone.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
BUILD="$HOME/.cache/wsl-builds/roborock-dashboard-py"
# A caller's git variables would point the commands below at the real repository.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY

mkdir -p "$(dirname "$BUILD")"
# Held until pytest ends; wsl_snapshots.sh takes it itself, and says so.
if [ "${ROBOROCK_BUILD_LOCKED:-}" != "1" ]; then
  exec 9>"$BUILD.lock"
  if ! flock -n 9; then
    echo "waiting for another run of the tests"
    flock 9
  fi
fi
rm -rf "$BUILD"
mkdir -p "$BUILD"
# Left out: git data, local tooling, dependencies, caches, build and test output,
# and the state of the development Home Assistant.
(cd "$REPO" && tar \
  --exclude=./.git --exclude=./.superpowers --exclude=./.claude \
  --exclude=node_modules --exclude=.venv --exclude=venv \
  --exclude=__pycache__ --exclude=.pytest_cache --exclude=.ruff_cache \
  --exclude=.mypy_cache --exclude=.coverage --exclude='.coverage.*' \
  --exclude=./coverage.json \
  --exclude=htmlcov --exclude=./card/coverage --exclude=./card/dist \
  --exclude=./dev/config \
  -cf - .) | tar -xf - -C "$BUILD"
if [ -f "$REPO/dev/config/configuration.yaml" ]; then
  mkdir -p "$BUILD/dev/config"
  cp "$REPO/dev/config/configuration.yaml" "$BUILD/dev/config/"
fi
cd "$BUILD"
# Some tests list the files with git; a fresh index of the copy serves them.
git init -q
git add -A

export UV_PROJECT_ENVIRONMENT="$HOME/.venvs/roborock-dashboard"
VENV="$UV_PROJECT_ENVIRONMENT"
PYTHON_VERSION="${PYTHON_VERSION:-3.14}"
if [ ! -x "$VENV/bin/python" ] || [ "${REFRESH:-0}" = "1" ]; then
  uv venv -q --clear --python "$PYTHON_VERSION" "$VENV"
  uv pip install --python "$VENV/bin/python" -q -r requirements_test.txt
fi
if [ "$#" -gt 0 ]; then
  # A part of the suite: its coverage is shown, but no minimum applies.
  exec "$VENV/bin/python" -m pytest -p no:cacheprovider \
    --cov --cov-report=term-missing "$@"
fi
WORKERS="${WORKERS:-$(($(nproc) * 3 / 4))}"
"$VENV/bin/python" -m pytest -p no:cacheprovider -n "$WORKERS" --dist worksteal \
  --cov --cov-report=term-missing --cov-report=json
exec "$VENV/bin/python" scripts/check_coverage.py coverage.json
