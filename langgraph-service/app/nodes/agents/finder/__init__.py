"""
Talon, the opportunity finder: real scholarships and activities for one
student, each checked against its own page, kept on a board.

rules.py holds every check a listing must pass (pure, no I/O, no clock);
prompts.py holds every prompt and tool schema; graph.py is a find as a
LangGraph (queries, search, read, check, fit, and one more look when nothing
was usable); research.py keeps the helpers, the judge and the recheck, and
runs that graph (no database); service.py (the database, the budgets and the
run) and the router sit on top.
"""
