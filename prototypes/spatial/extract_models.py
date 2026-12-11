"""Compatibility entrypoint for the documented prototype export command.

The selected production exporter owns the extraction algorithm and checks.
This entrypoint keeps the original two-fixture output path for existing notes.
"""

import runpy
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
EXPORTER = ROOT / "scripts" / "spatial-assets" / "extract_selected.py"


def main() -> None:
    arguments = sys.argv[1:]
    if not any(argument == "--fixture-id" or argument.startswith("--fixture-id=")
               for argument in arguments):
        arguments.extend(["--fixture-id", "7", "--fixture-id", "15"])
    if not any(argument == "--output" or argument.startswith("--output=")
               for argument in arguments):
        arguments.extend(["--output", str(ROOT / "prototypes" / "spatial" / "assets")])
    sys.argv = [str(EXPORTER), *arguments]
    runpy.run_path(str(EXPORTER), run_name="__main__")


if __name__ == "__main__":
    main()
