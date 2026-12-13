"""A simulated vacuum that core's real Roborock integration runs on.

`vacuum.py` extends python-roborock's `V1VacuumSimulator` with the commands
core and we send, `commands.py` lists the read-only commands it may receive,
and `core.py` sets core's `roborock` entry and ours up on it. Every value is
made up. Private members of `roborock.testing` are used only in this package.
"""
