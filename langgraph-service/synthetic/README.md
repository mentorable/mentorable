# Synthetic students

Made-up student records, and the input/output pairs the app's real prompts produce over them. Nothing here is a real student.

| Path | What it is |
|---|---|
| `students/<cohort>.jsonl` | The records, one per line: `rural`, `first_gen`, `high_achieving`, `thin_record`. Each has a portfolio (the fields the app stores) and three situations: a day in a Quest, one chat, one Talon brief. |
| `FORMAT.md` | Every field, for whoever writes records. |
| `schema.py` | The validator. `.venv/bin/python synthetic/schema.py synthetic/students/*.jsonl` |
| `run_jobs.py` | Runs the real prompts over the records and keeps what the app's own checks keep. Its docstring says exactly which code each job goes through and how the run differs from production. |
| `pairs/<job>.jsonl` | What survived: `{id, cohort, job, model, input, raw, output}`. `input.prompt` is the exact prompt, `raw` is the model's reply, `output` is the reply after the app's cleaning and checks. |
| `rejected/<job>.jsonl` | What did not, each with a `reason`. |

The jobs: `quest_task` (the daily Quest task), `extract_signals` (the chat memory note), `talon_read` (Talon reading real pages into listings, judged by `finder/rules.py`).

```bash
cd langgraph-service
.venv/bin/python synthetic/run_jobs.py                 # everything not yet run
.venv/bin/python synthetic/run_jobs.py --jobs quest --limit 5
```

A rerun skips any student a job already has a line for, in `pairs/` or `rejected/`. Delete a line (or the file) to run it again.

`talon_read.jsonl` is not committed: its prompts hold the text of other people's web pages, and it is large. It is written next to the others when you run the job.
