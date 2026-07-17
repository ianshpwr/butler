"""
Extraction eval harness — PERMANENT infrastructure, not a one-off.

Every change to the extraction prompts must be re-run against this suite
before it ships. Cases live in eval/cases/*.json: a realistic messy
transcript plus hand-written expected output with per-record attribute
checks. The pipeline runs WITHOUT the writer node, so no database is needed
— only GEMINI_API_KEY.

Usage (from apps/agent-server):
    .venv/bin/python eval/run_eval.py             # all cases
    .venv/bin/python eval/run_eval.py case03      # substring filter

Raw model outputs are dumped to eval/results/<case>.actual.json for
inspection when a check fails.

Scoring:
- An expected record matches an actual one when every keyword in its
  "match" list appears (case-insensitive substring) in the actual record's
  title+context (mood+context for moods; "match_any" = any keyword).
- Unmatched expected records are misses (recall); unmatched actual records
  are spurious (precision).
- Matched tasks are then checked attribute-by-attribute:
    project_any / priority / priority_any / effort_any — value checks
    due_day / due_day_any ("null" = must have NO due date)
    has_reminder / remind_day / remind_day_any
    blocked — blocked_by must be non-empty
- "must_not_tasks": keyword groups that must not appear in any task —
  explicit traps (venting, walked-back items, over-splitting).
"""

import asyncio
import json
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent))

from dotenv import load_dotenv

load_dotenv(HERE.parent / ".env")

from extraction import run_extraction_pure  # noqa: E402

CASES_DIR = HERE / "cases"
RESULTS_DIR = HERE / "results"


def _text_of(record: dict, category: str) -> str:
    primary = record.get("mood") if category == "moods" else record.get("title")
    return f"{primary or ''} {record.get('context') or ''}".lower()


def _matches(expected: dict, record: dict, category: str) -> bool:
    text = _text_of(record, category)
    if "match" in expected:
        return all(kw.lower() in text for kw in expected["match"])
    if "match_any" in expected:
        return any(kw.lower() in text for kw in expected["match_any"])
    return False


def _local_day(dt: datetime | None, tz: str) -> str | None:
    if dt is None:
        return None
    return dt.astimezone(ZoneInfo(tz)).date().isoformat()


def _check_attrs(expected: dict, actual: dict, tz: str) -> list[tuple[str, bool, str]]:
    """Returns (field, passed, detail) per declared check."""
    checks: list[tuple[str, bool, str]] = []

    if "project_any" in expected:
        proj = (actual.get("project") or "").lower()
        ok = any(c in proj or proj in c for c in expected["project_any"] if c)
        checks.append(("project", ok, f"got {proj!r}, want any of {expected['project_any']}"))

    if "priority" in expected:
        ok = actual.get("priority") == expected["priority"]
        checks.append(("priority", ok, f"got {actual.get('priority')!r}, want {expected['priority']!r}"))
    elif "priority_any" in expected:
        ok = actual.get("priority") in expected["priority_any"]
        checks.append(("priority", ok, f"got {actual.get('priority')!r}, want any of {expected['priority_any']}"))

    if "effort_any" in expected:
        ok = actual.get("effort") in expected["effort_any"]
        checks.append(("effort", ok, f"got {actual.get('effort')!r}, want any of {expected['effort_any']}"))

    if "due_day" in expected or "due_day_any" in expected:
        want = expected.get("due_day_any") or [expected.get("due_day")]
        got = _local_day(actual.get("due_at"), tz)
        ok = got in want
        checks.append(("due_day", ok, f"got {got!r}, want any of {want}"))

    if "has_reminder" in expected:
        got = actual.get("remind_at") is not None
        ok = got == expected["has_reminder"]
        checks.append(("has_reminder", ok, f"got {got}, want {expected['has_reminder']}"))

    if "remind_day" in expected or "remind_day_any" in expected:
        want = expected.get("remind_day_any") or [expected.get("remind_day")]
        got = _local_day(actual.get("remind_at"), tz)
        ok = got in want
        checks.append(("remind_day", ok, f"got {got!r}, want any of {want}"))

    if "blocked" in expected:
        got = bool((actual.get("blocked_by") or "").strip())
        ok = got == expected["blocked"]
        checks.append(("blocked", ok, f"blocked_by={actual.get('blocked_by')!r}, want blocked={expected['blocked']}"))

    return checks


CATEGORIES = ["tasks", "events", "reminders", "ideas", "moods"]


def score_case(case: dict, actual: dict) -> dict:
    tz = case["timezone"]
    expected = case["expected"]
    out = {"name": case["name"], "categories": {}, "attr_checks": [], "must_not_violations": []}

    for cat in CATEGORIES:
        exp_list = list(expected.get(cat, []))
        act_list = list(actual.get(cat, []))
        matched_actual: set[int] = set()
        misses = []
        for exp in exp_list:
            hit = None
            for i, act in enumerate(act_list):
                if i in matched_actual:
                    continue
                if _matches(exp, act, cat):
                    hit = i
                    break
            if hit is None:
                misses.append(exp)
            else:
                matched_actual.add(hit)
                if cat == "tasks":
                    for field, ok, detail in _check_attrs(exp, act_list[hit], tz):
                        out["attr_checks"].append(
                            {"case": case["name"], "task": act_list[hit].get("title"),
                             "field": field, "ok": ok, "detail": detail}
                        )
                elif cat in ("events", "reminders"):
                    for field, ok, detail in _check_attrs(exp, act_list[hit], tz):
                        out["attr_checks"].append(
                            {"case": case["name"], "task": act_list[hit].get("title"),
                             "field": field, "ok": ok, "detail": detail}
                        )
        spurious = [a for i, a in enumerate(act_list) if i not in matched_actual]
        out["categories"][cat] = {
            "tp": len(matched_actual),
            "fn": len(misses),
            "fp": len(spurious),
            "misses": misses,
            "spurious": spurious,
        }

    for group in expected.get("must_not_tasks", []):
        for act in actual.get("tasks", []):
            # Title only: a trap phrase appearing in context is fine (context
            # SHOULD carry surrounding detail); it becoming the task is not.
            text = (act.get("title") or "").lower()
            if all(kw.lower() in text for kw in group):
                out["must_not_violations"].append(
                    {"case": case["name"], "trap": group, "task": act.get("title")}
                )

    return out


def _prf(tp: int, fp: int, fn: int) -> tuple[float, float, float]:
    p = tp / (tp + fp) if tp + fp else 1.0
    r = tp / (tp + fn) if tp + fn else 1.0
    f1 = 2 * p * r / (p + r) if p + r else 0.0
    return p, r, f1


async def main():
    name_filter = sys.argv[1] if len(sys.argv) > 1 else ""
    case_paths = sorted(CASES_DIR.glob("*.json"))
    if name_filter:
        case_paths = [p for p in case_paths if name_filter in p.stem]
    if not case_paths:
        print(f"No cases matching {name_filter!r}")
        sys.exit(1)

    RESULTS_DIR.mkdir(exist_ok=True)
    results = []

    for path in case_paths:
        case = json.loads(path.read_text())
        print(f"Running {case['name']} ...", flush=True)
        actual = await run_extraction_pure(
            case["transcript"],
            datetime.fromisoformat(case["started_at"]),
            case["timezone"],
        )
        serializable = {
            cat: [
                {k: (v.isoformat() if isinstance(v, datetime) else v) for k, v in rec.items()}
                for rec in actual.get(cat, [])
            ]
            for cat in CATEGORIES
        }
        (RESULTS_DIR / f"{case['name']}.actual.json").write_text(
            json.dumps(serializable, indent=2, ensure_ascii=False)
        )
        results.append(score_case(case, actual))

    # ---------------- report ----------------
    print("\n" + "=" * 72)
    print("EXTRACTION EVAL REPORT")
    print("=" * 72)

    totals = {cat: {"tp": 0, "fp": 0, "fn": 0} for cat in CATEGORIES}
    all_attr = []
    all_violations = []

    for res in results:
        print(f"\n{res['name']}")
        for cat in CATEGORIES:
            c = res["categories"][cat]
            totals[cat]["tp"] += c["tp"]
            totals[cat]["fp"] += c["fp"]
            totals[cat]["fn"] += c["fn"]
            if c["tp"] + c["fp"] + c["fn"] == 0:
                continue
            line = f"  {cat:10s} tp={c['tp']} fp={c['fp']} fn={c['fn']}"
            print(line)
            for m in c["misses"]:
                print(f"      MISS  expected {m.get('match') or m.get('match_any')}")
            for s in c["spurious"]:
                label = s.get("title") or s.get("mood")
                print(f"      EXTRA {label!r}")
        all_attr.extend(res["attr_checks"])
        all_violations.extend(res["must_not_violations"])

    print("\n" + "-" * 72)
    print("PER-CATEGORY TOTALS")
    for cat in CATEGORIES:
        t = totals[cat]
        p, r, f1 = _prf(t["tp"], t["fp"], t["fn"])
        print(f"  {cat:10s} P={p:.2f} R={r:.2f} F1={f1:.2f}   (tp={t['tp']} fp={t['fp']} fn={t['fn']})")

    if all_attr:
        print("\nTASK ATTRIBUTE ACCURACY (on correctly matched tasks)")
        by_field: dict[str, list[bool]] = {}
        for chk in all_attr:
            by_field.setdefault(chk["field"], []).append(chk["ok"])
        for field, oks in sorted(by_field.items()):
            print(f"  {field:14s} {sum(oks)}/{len(oks)}")
        failures = [c for c in all_attr if not c["ok"]]
        if failures:
            print("\n  attribute failures:")
            for c in failures:
                print(f"    [{c['case']}] {c['task']!r} {c['field']}: {c['detail']}")

    if all_violations:
        print("\nMUST-NOT VIOLATIONS (traps that became tasks)")
        for v in all_violations:
            print(f"  [{v['case']}] trap {v['trap']} -> task {v['task']!r}")
    else:
        print("\nMUST-NOT VIOLATIONS: none")

    attr_ok = sum(1 for c in all_attr if c["ok"])
    grand = {
        "tp": sum(t["tp"] for t in totals.values()),
        "fp": sum(t["fp"] for t in totals.values()),
        "fn": sum(t["fn"] for t in totals.values()),
    }
    p, r, f1 = _prf(grand["tp"], grand["fp"], grand["fn"])
    print("\nOVERALL")
    print(f"  records:    P={p:.2f} R={r:.2f} F1={f1:.2f}")
    if all_attr:
        print(f"  attributes: {attr_ok}/{len(all_attr)} ({attr_ok / len(all_attr):.0%})")
    print(f"  traps:      {len(all_violations)} violation(s)")


if __name__ == "__main__":
    asyncio.run(main())
