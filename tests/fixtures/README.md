# Test fixtures

`websocket/` holds one example of each websocket payload. The integration tests
compare what the commands send with these files, as JSON, and the card's tests
and demo use the same ones (`scripts/card_common.sh` copies them), so a change
of format has to change them. `websocket/commands.json` holds the requests
exactly as the card sends them, the refusal codes the card handles and, for
the control command, every answer code and refusal reason with examples of the
answers; both sides test against it. `websocket/once_dates.json` is no payload but a
table that both sides work out alike: for a wall time of the vacuum, on which date a
clean that runs once is stored, and how many days ahead a stored date is (null: it has
passed).

The scenario snapshots of the card demo have a policy of their own
(`card/demo/scenarios/README.md`).

Policy, enforced by `tests/repo/test_fixtures_policy.py`:

- Only simulator-generated or sanitized data.
- No real map blobs.
- No app or plugin extracts.
- No account ids, device ids, tokens or other personal data.
- Only `.json`, `.yaml` and `.txt` files, each under 64 KiB.
