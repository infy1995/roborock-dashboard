"""Compare payloads as the card receives them: as JSON."""

from __future__ import annotations

import json
from typing import Any


def as_json(value: Any) -> str:
    """The JSON text of a payload, keys sorted.

    Python's ``==`` takes ``True`` for ``1`` and ``1.0`` for ``1``; the card,
    which reads JSON, does not. Comparing the text catches a flag that turned
    into a number, or a whole number that turned into a float.
    """
    return json.dumps(value, sort_keys=True, indent=1)
