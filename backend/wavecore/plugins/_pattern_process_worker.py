"""The program that matches patterns for one Block, outside WAVE's own process (REQ-3.3.1.2).

Each input line is a JSON pair, the patterns and the texts; each output line is the first text
that matches and the pattern it matched, both by index, or null.
"""

import json
import re
import sys
from typing import IO


def first_match(patterns: list[str], texts: list[str]) -> list[int] | None:
    """The indexes of the first text any pattern matches and of that pattern."""
    searches = [re.compile(pattern).search for pattern in patterns]
    for text_index, text in enumerate(texts):
        for pattern_index, search in enumerate(searches):
            if search(text):
                return [text_index, pattern_index]
    return None


def serve(requests: IO[bytes], answers: IO[bytes]) -> None:
    """Answer each request until WAVE closes its end."""
    for request in requests:
        answers.write(json.dumps(first_match(*json.loads(request))).encode() + b"\n")
        answers.flush()


if __name__ == "__main__":
    serve(sys.stdin.buffer, sys.stdout.buffer)
