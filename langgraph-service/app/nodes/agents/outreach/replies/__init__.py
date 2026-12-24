"""
Beaker's replies (v3 phase 2): a reply the student pasted, screened, read and
answered.

- rules.py: pure checks (the red-flag screen, what a draft must never agree
  to, the tasks each kind of reply creates, the model's read made safe).
- prompts.py: the read and the owed-message prompts and schemas.
- read.py: one Haiku call that reads a reply.
- write.py: the message the student owes back, one Sonnet 5.5 pass.

No database in any of them: replies_service.py owns the tables.
"""
