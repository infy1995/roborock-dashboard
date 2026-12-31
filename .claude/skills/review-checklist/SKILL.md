---
name: review-checklist
description: Use when reviewing a change, a branch or a pull request of this repository, also your own before opening it.
---

# Review checklist

First review the change as you normally would, for correctness and the rules in
[AGENTS.md](../../../AGENTS.md), and report whatever you find. A change in
`card/` or of what the card shows is also checked against
[FRONTEND.md](../../../FRONTEND.md), each of its numbered rules; a broken one is
a finding. Then go through
these nine checks: the kinds of problems that reviews here have passed and that
were found later. They add to the review and do not limit what you look for.

Passing tests and high coverage answer none of them. Answer each one by trying
it: run or write a throwaway case, break a line, open the browser. Where you can
only read the code, say so. A reviewer changes nothing in the branch under
review: try things in a copy, or undo them.

## The checks

### 1. Something changes while an operation is running

For every request, gesture, timer or callback the change touches, list what can
change before it ends: the entity or map, the size of the view or window, the
connection, a read, write or delete that fails, data that empties and comes
back, a stop or unmount. Try each one. The result must belong to what is
current, and a value stored at the end must be the one the user chose.

When a write or delete fails, the other steps still run, nothing is logged or
shown as done that was not, and whoever was told the tentative state hears the
real one.

Try a second party too: another vacuum, another open card, a second caller
joining the same request. Each gets its turn and the right answer.

Found before: after a failed read, the map of another floor stayed; a drag begun
on one map saved to the next; a history that could not be deleted left the
photos on disk; one of several vacuums could miss its turn for good.

### 2. What the user loses when the view is rebuilt

For every condition, key or layout switch around something with its own state,
set the state first: expand, scroll, focus, select, let an image fail. Then flip
the condition and see what is left.

Found before: the steps folded and lost focus when the map disappeared; new rows
moved what the user was reading.

### 3. Incomplete data taken as complete

For every input from a robot, from storage or from the server, feed it cut off,
empty, duplicated and with a count that does not match. Check data loaded from
storage as well as freshly read data.

Found before: an empty second page stored a cut-off timeline as the whole one.

### 4. A test that passes with the behaviour broken

For every new or changed test, break the behaviour it names (remove the line,
hard-code the value) and see it fail. Check also:

- the starting state lets the wrong thing happen (a map at 1× cannot zoom out);
- the input differs from the default the code could have hard-coded;
- it counts at the boundary the behaviour crosses (`hass.callWS`, not network
  requests);
- it reaches the limit it names, not only the middle of the range;
- it waits for a signal, not for a fixed time, and the wait has a timeout;
- its assertions run: a loop over an empty list checks nothing, nor does a list
  read before the data arrived;
- it passes on another machine: another time zone, a slow runner.

The other way round, too: a browser spec that a unit test could pin, or one per
width or condition where the layout does not differ, is a finding (move it to
a unit test), not a gap to widen; do not ask for more browser specs than the
behaviour needs a real browser for ([AGENTS.md](../../../AGENTS.md), Tests).

### 5. The extremes

Try the smallest and largest size and value, and a computation while its limit
is active: bound a result once, at the end. Check layout in a real browser, also
a fallback for older browsers; reading the style text checks nothing.

Found before: a pinch drifted because the zoom was bounded halfway; buttons were
cut off on a wide, low map.

### 6. A promise nothing keeps

For each new or changed sentence in `README.md`, `docs/`, `CHANGELOG.md`,
`ARCHITECTURE.md`, `FRONTEND.md`, a docstring or a text the card shows, find the
code that makes it true, also when something fails. A word such as "never",
"always", "saved" or "deleted" needs its limits and exceptions. Use the new
behaviour in the card demo, and run a changed script with the options it
accepts.

Found before: the changelog named a rule the card did not follow; the demo
listed a clean that could not be opened.

### 7. The boards and what the PR shows

When the change alters what the card shows, open the boards of the tabs and
widths it changes (the table of docs/design/card/README.md) and the demo in the
same state side by side, for example with `scripts/wsl_mockup_guard.sh`
([FRONTEND.md](../../../FRONTEND.md), rule 10). Every difference that the change
introduces or leaves in what it changes is fixed, or named in the pull request
with its reason; where the difference is deliberate, the board is changed in the
same pull request. Where no board shows the changed state, one is drawn or the
pull request says that none exists; a fix that changes no state of a board says
so. A difference that the change neither introduces nor touches is not a
finding. Skip a region of a board that its README marks as a later stage. The
checks above do not cover this: none of them compares the look with an approved
target.

### 8. Reuse

Does anything in the change already exist in another panel or in a shared block,
and is anything copied instead of shared ([FRONTEND.md](../../../FRONTEND.md),
rule 12)? Grep `card/src/panels` and `card/src/ui` for markup, class names and
helpers like the ones the change adds, and compare its CSS rules with those of
the shared blocks (`ui/blocks.tsx`, `Section`, `PanelLayout`, `Timeline`,
`MapPicture`): the same declarations under another selector are a copy. A panel
that needs what another panel shows gets one shared component, used by both.

### 9. Writes to the vacuum

For every change that sends, builds or triggers a command or a core service
that changes something on a vacuum ([AGENTS.md](../../../AGENTS.md), Scope and
safety), check that:

- it is in the allowlist: the command in `control.py`, for a wet-dry vacuum the message
  in `parsing/wet_dry_commands.py` (`build`, `WRITABLE`), or one of the core
  services and dock switches the card may call. A new command or action has the
  owner's yes on its row and its confirmation;
- only a user's request sends it. Try an update of core, a reconnect, a reload,
  a re-render, a retry and a second tap on the pending button: none of them
  sends it again. The one exception are the select entities of three settings of the
  dock (`select.py`): a call of their action sends it too, also by an automation, but
  none of the things above does. A refused request to a wet-dry vacuum (`not_known`) may send its
  read-only query, never the change later;
- it is pinned: the command with its builder in
  `tests/integration/test_control.py` and in `WRITES` of
  `tests/sim/commands.py`, and what the card sends on either path in a test. For a
  wet-dry vacuum: the message in `tests/parsing/test_wet_dry_commands.py`, when it goes and
  what confirms it in `tests/integration/test_wet_dry_control.py`, and who may ask for it in
  `tests/integration/test_websocket_wet_dry_control.py`. The data points that may be written are listed by number in
  `WET_DRY_WRITES` of `tests/integration/conftest.py`. A simulated one fails a test that gets a
  command and does not say so (`expects_commands`).

`WRITES` holds names only: a command listed there passes in every simulated
test, so who sends it and when needs a test of its own. Grep the change for
`command.send`, `send_command`, `async_send`, `async_call` and `callService`. A
write that fails one of these is an important finding.

## The report

Every review report ends with this table, all nine rows filled. "Does not apply"
needs its reason. A report without it is not a finished review.

| Check | What I tried | Result |
| --- | --- | --- |
| 1 Changes while running | | |
| 2 Lost on rebuild | | |
| 3 Incomplete data | | |
| 4 Tests that cannot fail | | |
| 5 Extremes | | |
| 6 Promises | | |
| 7 Boards | | |
| 8 Reuse | | |
| 9 Writes | | |

Under the table, list under **Not checked** everything you did not try and why,
such as a demo you did not open or a case you only read; write "nothing" if
there is none. Whoever asked for the review gets each item checked, or says
that it is left out.

## Keeping it useful

When a real problem gets through a review, sharpen the check that should have
caught it, in the pull request that fixes the problem. Add a new check only for
a kind none of these covers.
