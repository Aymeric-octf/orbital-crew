#!/usr/bin/env python3
"""Run Orbital Crew from a checkout (or from the Claude Code plugin) without installing it."""
import os
import sys

sys.dont_write_bytecode = True     # nothing written next to the code
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'src'))
from orbital_crew.cli import main  # noqa: E402

sys.exit(main())
