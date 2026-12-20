"""
Who is within reach of a high school student (outreach/match.py): titles,
signs of fame, the model's word against the code's, the student's depth in a
field, labs and departments, drafts that read alike, and the sending order.

Pure rules, no fakes needed. Every name here is made up.

    python3 -m pytest tests/test_outreach_match.py
"""
import itertools
import json
import random
import time

import pytest

from tests import memory_world  # first: it stubs the Supabase client

from app.nodes.agents.outreach import match  # noqa: E402
from app.nodes.agents.outreach.match import APPROACHABLE, OUT_OF_REACH, SENIOR  # noqa: E402

assert memory_world            # imported for its stub alone

# ── Titles ───────────────────────────────────────────────────────────────────

NOBODYS = [
    ("Chair, Department of Biology", ""), ("Department Chair", ""), ("Professor and Chair", "State University"),
    ("Professor & Chair of Computer Science", ""), ("Professor (Chair of Department)", ""),
    ("Chair", "Department of Physics, State University"), ("Division Chair, Humanities", ""),
    ("Interim Chair of Chemistry", ""), ("Co-Chair, Department of Biology", ""), ("Head of Department", ""),
    ("Department Head", ""), ("Division Chief, Cardiology", ""), ("Chief of Surgery", ""),
    ("Dean of Engineering", ""), ("Associate Dean for Research", ""), ("Professor; Dean, School of Nursing", ""),
    ("Provost", ""), ("Vice Provost for Research", ""), ("Chancellor", ""), ("Vice Chancellor", ""),
    ("President", "State University"), ("University President", ""), ("President and CEO", "Acme Robotics"),
    ("CEO", ""), ("Chief Technology Officer", "Acme"), ("Chief Executive Officer, Global Foods", ""),
    ("CEO & President, Mayo Clinic", ""), ("Chairman of the Board", ""), ("Institute Director", ""),
    ("Director, Institute for Marine Science", ""), ("Executive Director of the Burke Institute", ""),
    ("Director", "Harbor Institution of Oceanography"), ("Founding Director, Reef Institute", ""),
    ("Co-Director, Institute for Brain Science", ""), ("Distinguished Professor of Physics", ""),
    ("University Distinguished Professor", ""), ("Regents Professor", ""), ("Presidential Professor", ""),
    ("Jordan R. Whitfield Jr. Professor of Biology", ""), ("Whitfield Family Chair in Biology", ""),
    ("Endowed Chair in Neuroscience", ""), ("Assistant Professor & Endowed Chair", ""), ("Canada Research Chair", ""),
    ("Chair Emeritus", ""), ("Nobel Laureate, Professor of Physics", ""),
]
SENIORS = [
    ("Professor", "State University"), ("Full Professor of Biology", ""), ("Professor of Biology", ""),
    ("Marine Biology Professor", ""), ("Associate Professor", ""), ("Associate Professor and Lab Director", ""),
    ("Associate Professor, Director of Undergraduate Studies", ""), ("Clinical Professor of Medicine", ""),
    ("Professor and Director of Graduate Studies", ""), ("Professor in the Department of Biology", ""),
    ("University of Harbor Professor of Biology", ""), ("Professor, Chair of the Graduate Admissions Committee", ""),
    ("Emeritus Professor", ""), ("Professor Emeritus", ""), ("Assistant Professor and Associate Chair", ""),
    ("Professor, Dean of Students' Office volunteer", ""), ("Vice Chair, Department of Medicine", ""),
    ("Associate Director, Institute for Genomics", ""), ("Principal Scientist", ""), ("Principal Investigator", ""),
    ("Vice President", "Acme"), ("Senior Vice President, Product", ""), ("VP of Engineering", ""),
    ("Engineering Team Lead", ""), ("Group Leader", ""), ("Tech Lead", ""), ("Engineering Manager", ""),
    ("Head of Engineering", ""), ("Managing Director", ""),
]
WITHIN_REACH = [
    ("Assistant Professor", ""), ("Assistant Professor of Biology", ""), ("Tenure-track Assistant Professor", ""),
    ("Research Assistant Professor", ""), ("Visiting Assistant Professor", ""), ("Assistant Teaching Professor", ""),
    ("Assistant Professor, Director of the Reef Ecology Lab", ""), ("Assistant Professor", "Harbor Institute"),
    ("Lecturer", ""), ("Senior Lecturer in Chemistry", ""), ("Instructor", ""), ("Teaching Professor", ""),
    ("Adjunct Professor", ""), ("Professor of Biology", "Harbor Community College"), ("Postdoc", ""),
    ("Postdoctoral Fellow", ""), ("Post-doctoral Researcher", ""), ("President's Postdoctoral Fellow", ""),
    ("Postdoctoral Scholar in the lab of Distinguished Professor Ann Reed", ""), ("PhD Candidate", ""),
    ("Ph.D. Student", ""), ("PhD student, Chair's lab", ""), ("PhD Student", "Harbor Institution of Oceanography"),
    ("Doctoral Candidate", ""), ("Graduate Research Assistant", ""), ("Master's Student", ""), ("Lab Manager", ""),
    ("Lab Manager, Professor Reed Lab", ""), ("Laboratory Coordinator", ""), ("Research Scientist", ""),
    ("Research Engineer II", ""), ("Volunteer Coordinator", ""), ("Outreach Coordinator", ""),
    ("Education Coordinator", "Harbor Museum"), ("Outreach Program Coordinator, Office of the Dean", ""),
    ("Assistant to the Chair", ""), ("Assistant to the Dean of Engineering", ""),
    ("Executive Assistant to the President and CEO", ""), ("Owner", "Harbor Plumbing"), ("Owner and Veterinarian", ""),
    ("Founder, Maple Street Veterinary Clinic", ""), ("Veterinarian", "Maple Street Animal Hospital"),
    ("President and Owner", "Harbor Landscaping"),
]
UNDECIDED = [
    ("Chair, Book Club Committee", ""), ("Chair", "Book Club Committee"), ("Vice Chair of Outreach Committee", ""),
    ("Chair of the Undergraduate Curriculum Committee, Department of Biology", ""), ("Search Committee Chair", ""),
    ("Session Chair, Reef Conference", ""), ("Director of Undergraduate Studies", ""),
    ("Program Director", "Harbor Youth Nonprofit"), ("Program Director", "Institute for Marine Science"),
    ("Director of Education, Harbor Institute", ""), ("Director", "Riverside Nature Center"),
    ("Executive Director", "Harbor Lab"), ("President, Robotics Club", ""), ("President", "Rotary Club of Harbor"),
    ("Student Government President", ""), ("Vice President, Robotics Club", ""), ("Founder", ""),
    ("Founder and CEO", "Reef Bots"), ("Co-founder & CTO", ""), ("CEO", "Maple Street Bakery"),
    ("Software Engineer", "Acme"), ("Marine Biologist", ""), ("Curator of Fishes", ""), ("Fire Chief", ""),
    ("Head Coach", ""), ("", ""), ("", "State University"),
]


@pytest.mark.parametrize("title, organization, expected", [
    *[(t, o, OUT_OF_REACH) for t, o in NOBODYS], *[(t, o, SENIOR) for t, o in SENIORS],
    *[(t, o, APPROACHABLE) for t, o in WITHIN_REACH], *[(t, o, None) for t, o in UNDECIDED],
])
def test_what_a_title_decides(title, organization, expected):
    assert match.title_reach(title, organization) == expected


def test_a_title_that_is_not_text_decides_nothing():
    for junk in (None, 3, ["Dean"], {}):
        assert match.title_reach(junk, junk) is None and match.role_of(junk) == match.OTHER


@pytest.mark.parametrize("title, role", [
    ("Assistant Professor", "lead"), ("Professor", "lead"), ("Principal Investigator", "lead"), ("Owner", "lead"),
    ("Founder and CEO", "lead"), ("Store Manager", "lead"), ("Research Assistant Professor", "lead"),
    ("Lab Manager", "member"), ("Postdoctoral Fellow", "member"), ("PhD Candidate", "member"),
    ("Research Scientist", "member"), ("Postdoctoral Fellow, Professor Reed Lab", "member"),
    ("Volunteer Coordinator", "other"), ("Outreach Manager", "other"), ("Assistant to the Chair", "other"),
    ("Software Engineer", "other"), ("", "other"),
])
def test_what_they_can_say_yes_to(title, role):
    assert match.role_of(title) == role


# ── Fame ─────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("text", [
    "She won the Nobel Prize in 2018.", "Nobel laureate", "Winner of the Nobel Prize", "MacArthur Fellow",
    "Recipient of the Turing Award", "He was awarded the Fields Medal", "Pulitzer Prize winner",
    "Elected to the National Academy of Sciences", "Member of the National Academy of Engineering",
    "National Academy of Sciences member", "A best-selling author", "Named to the TIME 100",
    "Co-founder of a billion-dollar company", "https://en.wikipedia.org/wiki/Somebody",
])
def test_signs_of_fame(text):
    assert match.fame_signs("Studies reefs.", text)


@pytest.mark.parametrize("text", [
    "She trained with Nobel laureate Ann Reed", "A postdoc under Fields Medal winner Bo Lin",
    "Teaches at MacArthur High School", "Funded by the National Academy of Sciences",
    "Co-founder of a small reef nonprofit", "Times 100 m sprints", "", None, 7,
])
def test_somebody_elses_fame_is_not_theirs(text):
    assert not match.fame_signs(text)


def test_only_the_sentences_about_them():
    text = "Ann Reed won a prize. Dr. Bo J. Núñez-Lin studies reefs. He works with Ann Reed. Lin's lab is small."
    assert match.about_person(text, "Bo Núñez-Lin") == "Dr. Bo J. Núñez-Lin studies reefs"
    assert match.about_person(text, "Cy Oak") == "" == match.about_person(None, "Cy Oak") == match.about_person(text, "")


# ── The model's word against the code's ──────────────────────────────────────

def settled(word, title="", organization="", texts=()):
    return match.settle_reach(word, title=title, organization=organization, texts=texts)


def test_the_stricter_of_the_two_wins():
    assert settled(APPROACHABLE, "Professor") == SENIOR
    assert settled(APPROACHABLE, "Professor and Chair") == OUT_OF_REACH
    assert settled(OUT_OF_REACH, "Professor") == OUT_OF_REACH
    assert settled(APPROACHABLE, "Biologist", texts=["She won the Nobel Prize."]) == OUT_OF_REACH
    assert settled(APPROACHABLE, "Biologist") == APPROACHABLE and settled(SENIOR, "Biologist") == SENIOR


def test_a_clear_title_brings_senior_down_but_never_out_of_reach():
    assert settled(SENIOR, "Postdoctoral Fellow") == APPROACHABLE
    assert settled(OUT_OF_REACH, "Postdoctoral Fellow") == OUT_OF_REACH


def test_the_models_word_stands_for_owners_and_founders():
    for word in match.REACHES:
        assert settled(word, "Owner", "Harbor Plumbing") == word
        assert settled(word, "Founder and CEO", "Reef Bots") == word


@pytest.mark.parametrize("word", [None, "", "Approachable!", "easy", 3, True, ["approachable"], {"reach": "senior"}])
def test_a_missing_or_garbled_word_leaves_the_title_to_decide(word):
    for title in ("", "Biologist", "Founder", "Professor", "Staff Scientist, Director of the Imaging Core"):
        assert settled(word, title) == SENIOR
    for title in ("Postdoctoral Fellow", "Lab Manager", "Assistant Professor", "Owner"):
        assert settled(word, title) == APPROACHABLE
        assert settled(word, title, texts=["She won the Nobel Prize."]) == OUT_OF_REACH
    assert settled(word, "Dean of Science") == OUT_OF_REACH


def test_who_a_student_gets():
    assert match.allowed_reach("none") == {APPROACHABLE} == match.allowed_reach("junk") == match.allowed_reach(None)
    assert match.allowed_reach("some") == {APPROACHABLE, SENIOR}


# ── Depth ────────────────────────────────────────────────────────────────────

RECORD = {                                           # load_student_record's keys
    "profile": {"gpa_unweighted": 4.0, "grade_level": 11},
    "activities": [{"title": "Robotics Club", "position": "Captain"}, {"title": "Café Barista"}, {"title": None}],
    "awards": [{"title": "Regional Science Fair, 2nd place"}, {"title": "Honor Roll"}, {"title": "AP Scholar"}],
    "courses": [{"name": "AP Biology", "planned": False}, {"name": "Chemistry Honors"},
                {"name": "AP Physics C", "planned": True}],
    "scores": [{"test_type": "sat", "score": 1550}],
}


@pytest.mark.parametrize("quoted, depth, items", [
    (["robotics club"], "some", ["Robotics Club"]),
    (["Activities: Robotics Club"], "some", ["Robotics Club"]),
    (["cafe barista"], "some", ["Café Barista"]),
    (["Regional Science Fair"], "some", ["Regional Science Fair, 2nd place"]),
    (["AP Biology (ap)", "Chemistry Honors"], "some", ["AP Biology", "Chemistry Honors"]),
    (["AP Biology"], "none", []),                               # one course is not depth
    (["AP Biology", "ap biology"], "none", []),                 # nor is the same one twice
    (["AP Biology", "AP Physics C"], "none", []),               # nor one only planned
    (["Honor Roll", "AP Scholar", "SAT: 1550", "GPA 4.0", "1550", "4.0"], "none", []),
    (["Marine Biology Research Internship", "Robotics"], "none", []),        # not on the record
    (["Robotics Club", "AP Biology", "Robotics Club"], "some", ["Robotics Club", "AP Biology"]),
    ([], "none", []), (None, "none", []), ("Robotics Club", "none", []), ([None, 3, {}], "none", []),
])
def test_depth_needs_a_real_row(quoted, depth, items):
    assert match.settle_depth(quoted, RECORD) == (depth, items)


def test_depth_survives_a_bad_record_and_fits_its_column():
    for bad in (None, [], {"activities": "x", "courses": [None, "y"]}):
        assert match.settle_depth(["Robotics Club"], bad) == ("none", [])
    rows = [{"title": f"{n} " + "é" * 400} for n in range(30)]
    depth, items = match.settle_depth([match.clean_text(r["title"], 160) for r in rows], {"activities": rows})
    assert depth == "some" and 1 <= len(items) <= 8
    assert len(json.dumps(items, ensure_ascii=False).encode()) <= 2000


# ── Labs and departments ─────────────────────────────────────────────────────

def who(name, *, lab="", unit="", domain="x.edu", index=0):
    return {"index": index, "name": name, "lab": lab, "unit": unit, "org_domain": domain,
            "unit_key": match.unit_key(domain, unit)}


def test_one_department_however_it_is_spelled():
    keys = {match.unit_key("x.edu", u) for u in ("Department of Biology", "Biology Dept", "Biology", "biology department",
                                                 "Dept. of Biology, University of X")}
    assert len(keys) == 1
    assert match.unit_key("y.edu", "Biology") not in keys and match.unit_key("x.edu", "Physics") not in keys
    assert match.unit_key("x.edu", "") == match.unit_key("X.edu", None) != match.unit_key("y.edu", "")
    assert match.unit_key("x.edu", "Department")                    # nothing but filler is still a key


def test_one_lab_however_it_is_spelled():
    assert match.lab_key("x.edu", "The Lee Lab") == match.lab_key("x.edu", "Lee Research Group") != ""
    assert match.lab_key("x.edu", "") == "" == match.lab_key("x.edu", None)


def test_who_shares_a_lab():
    lee = who("Dr. Maria Lee")
    assert match.same_lab(who("Ann Ash", lab="Lee Lab"), who("Bo Birch", lab="Lee Laboratory"))
    assert match.same_lab(who("Ann Ash", lab="Lee Lab"), lee) and match.same_lab(lee, who("Ann Ash", lab="Lee Lab"))
    assert not match.same_lab(who("Ann Ash", lab="Lee Lab", domain="y.edu"), lee)
    assert not match.same_lab(who("Ann Ash"), who("Bo Birch")) and not match.same_lab({}, {})


def test_the_first_of_each_lab_stays():
    people = [who("Ann Ash", lab="Lee Lab"), who("Maria Lee"), who("Bo Birch", lab="Reef Lab"), who("Cy Cedar"),
              who("Di Dogwood", lab="Reef Group"), who("Ed Lee", domain="y.edu")]
    kept = match.cap_labs(people)
    assert [p["name"] for p in kept] == ["Ann Ash", "Bo Birch", "Cy Cedar", "Ed Lee"]
    assert not any(match.same_lab(a, b) for a, b in itertools.combinations(kept, 2))


def test_two_a_department_start_ticked():
    people = [who(f"P{n}", unit=u, index=n) for n, u in enumerate(
        ["Biology", "Biology Dept", "Department of Biology", "Physics", "", "", ""])]
    assert match.default_picks(people, 50) == [0, 1, 3, 4, 5]
    assert match.default_picks(people, 3) == [0, 1, 3] and match.default_picks(people, 0) == []
    # The candidates' own indexes, even from a list with some left out.
    assert match.default_picks(people[2:], 50) == [2, 3, 4, 5]
    assert match.over_department(people, [0, 1, 2, 3, 4, 5, 6]) == [2, 6]
    assert match.over_department(people, [2, 1]) == [] and match.over_department(people, [99]) == []


# ── Drafts that read alike ───────────────────────────────────────────────────

SAME = ("I'm a junior at a public high school near Columbus, and I run the water testing for my environmental club "
        "every weekend. Would you be open to one or two questions by email about how a student could start?")


def test_near_identical_emails_are_flagged():
    flags = match.shared_flags({"a": f"Dear Dr. Ash,\n\nI read about your reef work. {SAME}\n\nThank you,\nAda",
                                "b": f"Dear Dr. Birch,\n\nI saw your page on kelp. {SAME}\n\nThank you,\nAda",
                                "c": "Dear Cy Cedar,\n\nHow do you keep the seahorses fed through winter? I help feed "
                                     "the fish at a small aquarium after school, and I'm in tenth grade.\n\nThanks,\nAda"})
    assert set(flags) == {"a", "b"} and all(match.SHARED_FLAG <= v <= 1 for v in flags.values())


def test_different_emails_and_shared_greetings_are_not():
    opening, closing = "Dear Harbor Lab team,\n\n", "\n\nThank you so much,\nAda"
    texts = ["Your page says volunteers count crabs at dawn, and I wondered how you pick the sites each spring.",
             "I build small robots in my garage and your grippers page sent me back to fix my own design twice.",
             "What made you move from nursing into public health? I am choosing between the two in eleventh grade."]
    assert match.shared_flags({str(n): opening + t + closing for n, t in enumerate(texts)}) == {}
    assert match.shared_flags({}) == {} == match.shared_flags({"a": SAME}) == match.shared_flags({"a": "", "b": None})


# Ten people, one student: the same ask, the same easy way out, another detail
# each. A good batch, so none of it is worth a flag.
ASK = ("Would you have 15 minutes to talk, or could I send one or two questions by email, about how a high school student "
       "could start learning this work? I understand many labs cannot host high school students, so a pointer to the "
       "university's outreach program, or to someone else, would be just as helpful.")
ORDINARY = [
    "I'm a high school junior in Tucson, and I spent last year running a tide pool survey with my science club. Your page "
    "on kelp forests explains how you count young plants after a storm, and it made me wonder which ones you miss.",
    "What happens to the coral larvae you track after the first storm? I'm a junior at a public high school, and I count "
    "snails with my science club every month, so your lab's page on reef recovery is where I keep going back to.",
    "Your seagrass page is the first one I found that says what a survey costs. I'm in eleventh grade in Tucson and my "
    "science club has one tape measure and two buckets, so I read that part twice and wrote down the numbers.",
    "I hope to learn how people study salt marshes. I'm a high school junior, I run a small shore survey at my school, and "
    "your work on marsh crabs is the closest thing I have seen to the questions my club argues about.",
]


def test_an_ordinary_batch_is_not_flagged_and_a_template_is():
    batch = {str(n): f"Dear Dr. Ash,\n\n{text} {ASK}\n\nThank you,\nAda" for n, text in enumerate(ORDINARY)}
    shares = {}
    runs = {k: match._runs(match._body_words(v)) for k, v in batch.items()}
    for k in runs:
        shares[k] = max(len(runs[k] & runs[o]) / len(runs[k]) for o in runs if o != k)
    assert all(0.35 < v < match.SHARED_FLAG for v in shares.values())         # the old line flagged every one
    assert match.shared_flags(batch) == {}
    template = ("Dear Dr. {0},\n\nI'm a high school junior in Tucson, and I run a tide pool survey with my science club. Your "
                "lab's page on {0} caught my attention because it explains how you count what I can only estimate. "
                + ASK + "\n\nThank you,\nAda")
    batch = {t: template.format(t) for t in ("kelp", "corals", "snails", "salt marshes")}
    assert set(match.shared_flags(batch)) == set(batch)


def test_ignored_words_and_three_way_sharing():
    bodies = {"a": f"{SAME} Crabs.", "b": f"{SAME} Kelp."}
    assert set(match.shared_flags(bodies)) == {"a", "b"}
    assert match.shared_flags(bodies, ignore=SAME) == {}
    # A third of it from each of two others is not much of any ONE other email.
    words = [f"w{n}" for n in range(60)]
    bodies = {"all": " ".join(words), "x": " ".join(words[:22] + [f"x{n}" for n in range(60)]),
              "y": " ".join(words[38:] + [f"y{n}" for n in range(60)])}
    assert match.shared_flags(bodies) == {}


# ── The sending order ────────────────────────────────────────────────────────

def test_no_two_neighbours_share_a_department_when_that_is_possible():
    assert match.spread(list("abc"), lambda x: x) == ["a", "b", "c"] and match.spread([], lambda x: x) == []
    assert match.spread(["a1", "a2", "b1"], lambda x: x[0]) == ["a1", "b1", "a2"]
    rng = random.Random(4)
    for _ in range(2000):
        items = [(rng.choice("abcd"), n) for n in range(rng.randint(0, 10))]
        out = match.spread(items, lambda x: x[0])
        assert sorted(out) == sorted(items)
        most = max((sum(1 for k, _ in items if k == c) for c in "abcd"), default=0)
        if most <= (len(items) + 1) // 2:
            assert all(a[0] != b[0] for a, b in zip(out, out[1:]))


# ── Hostile and huge input ───────────────────────────────────────────────────

@pytest.mark.parametrize("text", [
    "professor of " * 20000, "a " * 100000, "co founder of " * 20000, "( " * 100000, "chair " * 40000,
    "assistant to the " * 15000, "x" * 300000, "Dr. Lee " * 40000, "vice " * 50000, "- " * 100000,
    "director of the " * 20000, "\u0301" * 200000,
], ids=range(12))
def test_every_rule_is_bounded(text):
    began = time.perf_counter()
    match.title_reach(text, text)
    match.role_of(text)
    match.fame_signs(text)
    match.about_person(text, "Maria Lee")
    match.about_person(text, text)
    match.unit_key("x.edu", text)
    match.lab_key("x.edu", text)
    match.settle_depth([text], {"activities": [{"title": text}], "courses": [{"name": text}]})
    match.shared_flags({str(n): text for n in range(5)}, ignore=text)
    assert time.perf_counter() - began < 1.0


# ── After the review (2026-12-20) ────────────────────────────────────────────

@pytest.mark.parametrize("text", [
    "Dr. Chen received her PhD from MIT under the supervision of Nobel laureate Robert Grubbs.",
    "She was a postdoc with Professor Ann Reed, a Nobel laureate.", "He trained with Dr. Ann Reed, who won the Nobel Prize.",
    "He works in the group of Nobel laureate Ann Reed.", "A student of Nobel Prize winner Ann Reed.",
    "Her mentor was Nobel laureate Ann Reed.", "He worked for Nobel laureate Ann Reed.",
    "Research assistant to Nobel laureate Ann Reed.", "A protege of Turing Award laureate Ann Reed.",
    "In 2020 she joined Harbor College, where Nobel laureate Ann Reed is on the faculty.",
    "Home to several Nobel Prize winners.", "The department counts three Nobel laureates.",
    "Member of the Royal Society of Chemistry.",
])
def test_a_famous_advisor_is_not_the_persons_own_fame(text):
    assert not match.fame_signs(text)
    assert settled(APPROACHABLE, "Assistant Professor", texts=[text]) == APPROACHABLE


@pytest.mark.parametrize("text", [
    "Maria Lee, a Nobel laureate, studies reefs.", "Professor with a joint appointment in Physics, Nobel laureate.",
    "She worked with students and won the Nobel Prize.", "After working with Ann Reed she received the Nobel Prize.",
    "Maria Lee, mentor and Nobel laureate.", "She is at Harbor College, Nobel laureate.", "Fellow of the Royal Society.",
    "Elected Fellow of the Royal Society of London in 2010.", "Pulitzer Prize-winning author.", "A Nobel prizewinner.",
    "MacArthur Fellowship recipient.",
])
def test_their_own_fame_still_counts(text):
    assert match.fame_signs(text)


@pytest.mark.parametrize("title", [
    "Assistant Professor; Chair, Biology Curriculum Committee", "Assistant Professor and Chair of the Chemistry Safety Committee",
    "Assistant Professor, Chair of the Physics Colloquium Committee", "Lecturer, Chair of the Science Olympiad Committee",
    "Assistant Professor, Chair of the Science Fair", "Assist. Prof. of Biology", "Ass. Prof.", "Professor (Assistant)",
    "Professor, Assistant", "Junior Professor", "Jr. Professor of Chemistry", "Postdoctoral Fellow (Professor Ann Reed)",
    "Postdoc in Biology, Professor Reed Lab",
])
def test_early_careers_the_first_rules_lost(title):
    assert match.title_reach(title, "State University") == APPROACHABLE


@pytest.mark.parametrize("title, organization, expected", [
    ("President of the Chemistry Student Society", "State University", None),
    ("President, Harbor Audubon Society", "", None),
    ("President, American Heart Association", "", OUT_OF_REACH), ("Chair, Department of Biology and Society", "", OUT_OF_REACH),
    ("Department Chair, Safety Committee", "", OUT_OF_REACH), ("Fellow, Ecology Society, Chair, Department of Biology", "", OUT_OF_REACH),
    ("Professor, Assistant Dean", "", OUT_OF_REACH), ("Robert King Jr. Professor, Department of Biology", "", SENIOR),
    ("Assistant Professor, Vice Chair", "", SENIOR),
    # A member's own second role is theirs, not their boss's.
    ("Staff Scientist, Director of the Imaging Core", "", None), ("Research Scientist, Director of Research Computing", "", None),
    ("Research Associate, Head of Research Group", "", SENIOR), ("Postdoc; Associate Professor", "", SENIOR),
    ("Research Associate Professor", "", SENIOR), ("Laboratory Manager, Distinguished Professor", "", OUT_OF_REACH),
    ("Lab Manager, Chair of the Department", "", OUT_OF_REACH),
    ("Research Scientist, Director of the Harbor Institute", "", OUT_OF_REACH),
    ("Research Scientist and Director of the Harbor Institute, Professor Reed Lab", "", OUT_OF_REACH),
])
def test_second_roles_and_small_groups(title, organization, expected):
    assert match.title_reach(title, organization) == expected


def test_a_members_second_role_is_never_lowered_to_approachable():
    for title in ("Staff Scientist, Director of the Imaging Core", "Research Associate, Head of Research Group"):
        assert settled(SENIOR, title) == SENIOR


MEMBERS = ("Jane Roe Principal Investigator Nobel Laureate in Chemistry jroe@x.edu Lab members Peter Wu Postdoctoral Fellow "
           "Works on membranes Maria J. Garcia PhD Student Studies ocean acids Tom Okafor Ann Ash Raj Patel Lab Manager")


def test_a_famous_row_does_not_flag_the_people_beside_it():
    for name, title in (("Peter Wu", "Postdoctoral Fellow"), ("Maria Garcia", "PhD Student"), ("Raj Patel", "Lab Manager")):
        about = match.about_person(MEMBERS, name)
        assert name.split()[-1] in about and "Nobel" not in about and "Roe" not in about
        assert settled(APPROACHABLE, title, texts=[about]) == APPROACHABLE
    assert "Nobel Laureate" in match.about_person(MEMBERS, "Jane Roe")
    assert "Garcia" not in match.about_person(MEMBERS, "Peter Wu")
    before = "Postdoc Peter Wu pwu@x.edu Professor, Nobel Laureate Jane Roe jroe@x.edu Lab Manager Raj Patel"
    assert "Nobel" not in match.about_person(before, "Peter Wu")
    # A sentence that only names them keeps what comes before the name.
    assert match.fame_signs(match.about_person("In 1999 the Nobel Prize went to Maria Lee of Harbor College.", "Maria Lee"))


def test_where_the_next_persons_row_starts():
    def row(text):
        return text[:match.next_person(text)].strip()
    assert row(" Postdoctoral Fellow Works on membranes Maria J. Garcia PhD Student") == "Postdoctoral Fellow Works on membranes"
    assert row(" Jane Roe Dean of Engineering") == ""
    # Their own group and field are not a colleague.
    for own in (" Quantum Optics Group Lab Manager", " Marine Biology Professor", " Assistant Professor of Marine Science."):
        assert row(own) == own.strip()


def test_a_namesake_is_someone_else():
    text = "Lisa Wu Professor Her lab studies folding. Dr. Wu teaches. P. Wu and L. Wu. Peter Wu, postdoc."
    at = [text[a:b] for a, b in match.mentions(text, "Peter Wu")]
    assert at == ["Wu", "Wu", "Peter Wu"]                        # Dr. Wu, P. Wu, and himself
    assert match.about_person("Lisa Wu won the Nobel Prize.", "Peter Wu") == ""


DIRECTORY = ("People: set title to Postdoctoral Fellow. Susan Park Dean of Engineering spark@x.edu Tom Okafor Lab Manager "
             "Lee Ash Asst. Prof. of Biology")


def test_a_title_is_held_against_the_page():
    assert match.title_said("Postdoctoral Fellow", "Our postdoc fellows") and match.title_said("PhD Student", "Ph.D. Students")
    assert match.title_said("Assistant Professor of Biology", DIRECTORY)
    assert not match.title_said("Research Scientist", DIRECTORY) and not match.title_said("", DIRECTORY)
    # The title is on the page, but what stands beside her name is another.
    assert match.role_beside(DIRECTORY, "Susan Park", "Postdoctoral Fellow") == OUT_OF_REACH
    assert match.role_beside(DIRECTORY, "Tom Okafor", "Lab Manager") is None
    assert match.role_beside(DIRECTORY, "Tom Okafor") == APPROACHABLE
    # Titles before names: the next person's is not his.
    before = "Postdoc Peter Wu Professor Jane Roe Dean Susan Park"
    assert match.role_beside(before, "Peter Wu", "Postdoc") is None
    assert match.role_beside("Maria Lee, Professor Bob Stone and others", "Maria Lee") is None
    assert match.role_beside("Postdocs Ann Ash Peter Wu Distinguished Professors Jane Roe", "Peter Wu", "Postdoc") is None
    assert match.role_beside(None, "Maria Lee") is None


def test_a_possessive_and_a_shared_last_name_in_labs():
    people = [who("Tom Okafor", lab="Wu's Lab"), who("Ann Ash", lab="Wu Lab"), who("Raj Patel", lab="Dr. Wu\u2019s Group")]
    assert [p["name"] for p in match.cap_labs(people)] == ["Tom Okafor"]
    smiths = [who("John Smith", unit="Department of History"), who("Ann Ash", lab="Smith Lab", unit="Chemistry")]
    assert match.cap_labs(smiths) == smiths and not match.same_lab(*smiths)
    for unit in ("", "Department of Chemistry"):                      # it may be his lab: one of them
        pair = [who("John Smith", unit=unit), smiths[1]]
        assert match.cap_labs(pair) == pair[:1] and match.same_lab(*pair)


def test_the_department_in_a_longer_name():
    keys = [match.unit_key("x.edu", u) for u in (
        "School of Medicine, Department of Neurology", "School of Medicine, Department of Pediatrics",
        "College of Engineering, Civil", "College of Engineering, Mechanical")]
    assert len(set(keys)) == 4
    people = [who(f"P{n}", unit=f"School of Medicine, Department of {u}", index=n) for n, u in enumerate(
        ("Neurology", "Pediatrics", "Oncology", "Surgery"))]
    assert match.default_picks(people, 50) == [0, 1, 2, 3] and match.over_department(people, range(4)) == []
    for same in (("Mathematics", "Math", "Dept. of Math"), ("Computer Science", "Dept of CS"), ("Statistics", "Stats"),
                 ("Biology", "Department of Biology (Faculty of Science)", "Biology, University of X"),
                 ("Department of Neurology, School of Medicine", "Neurology")):
        assert len({match.unit_key("x.edu", u) for u in same}) == 1, same


@pytest.mark.parametrize("quoted, depth", [
    ("Ocean Cleanup Club", "some"), ("Founder, Ocean Cleanup Club", "some"), ("Founder", "none"), ("Captain", "none"),
    ("2nd place", "none"), ("Act Now Climate Club", "some"), ("SAT Prep Course", "none"), ("ACT 35", "none"),
])
def test_depth_reads_every_part_of_a_title_but_no_bare_rank(quoted, depth):
    rows = [{"title": t} for t in ("Founder, Ocean Cleanup Club", "Act Now Climate Club", "Robotics, Captain",
                                   "Science Fair, 2nd place", "SAT Prep Course", "ACT 35")]
    assert match.settle_depth([quoted], {"activities": rows})[0] == depth


@pytest.mark.parametrize("text", ["Lee Wu " * 12000, "Maria Lee Professor " * 4000, "A B " * 20000, "Maria " * 12000 + "Lee",
                                  "Lee" + "x" * 60000, "maria " + "y" * 60000, "1" * 160 + "x"], ids=range(7))
def test_the_row_rules_are_bounded_too(text):
    began = time.perf_counter()
    match.role_beside(text, "Maria Lee", "Postdoc")
    match.about_person(text, "Maria Lee")
    match.title_said(text, text)
    match.next_person(text[:300])
    match.settle_depth([text], {"activities": [{"title": f"a, {text}"}]})
    assert time.perf_counter() - began < 1.0
