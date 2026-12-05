# Test fixtures

`websocket/` holds one example of each websocket payload. The integration tests
compare what the commands send with these files, and the card's tests and demo
use the same ones (`scripts/card_common.sh` copies them), so a change of format
has to change them.

Policy, enforced by `tests/repo/test_fixtures_policy.py`:

- Only simulator-generated or sanitized data.
- No real map blobs.
- No app or plugin extracts.
- No account ids, device ids, tokens or other personal data.
- Only `.json`, `.yaml` and `.txt` files, each under 64 KiB.
