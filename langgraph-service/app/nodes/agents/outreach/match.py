"""
Who is within reach of a high school student, and who goes in one batch.

Pure: no I/O, no model, no database. A model suggests how reachable a person
is (discover.py from the search results, facts.py again from their own page,
reach.py for a person the student named); the rules here decide. Three levels:

- approachable: early-career faculty, postdocs, PhD students, lab managers,
  program staff, owners of small businesses. Everyone gets these.
- senior: established professors, vice presidents, team leads. Only for a
  student whose record shows work in the goal's field (settle_depth).
- out_of_reach: department chairs, deans, institute heads, chief officers,
  holders of named chairs, the famous. Nobody gets these.

A title is messy text ("Professor, Dean of Students' Office volunteer"), so
title_reach reads it in order: other people's roles are taken out first ("in
the lab of Professor ...", "assistant to the dean"), then the titles nobody
gets, then the ones everybody does, then the senior ones. When nothing in a
title decides, it says so (None) and the model's word stands; when the
model's word is missing or garbled too, they count as senior, so a student
without the depth for it does not get that person.

It is a list of titles, not a judgement of fame: a famous person with a plain
title is only caught by the model's word or by fame_signs.

Pages that list people arrive as one line with no full stops (pages.py), so
what is about one person is their row: from their name to the next person's
(next_person). It is a guess by shape (two capitalised words and a role soon
after), good enough to keep a neighbour's prize or job out, not a parser.

Also here: one department however it is spelled (unit_key), one person per lab
(cap_labs), two people per department (default_picks, over_department), drafts
that read too much alike (shared_flags) and the sending order (spread).

Every input is clipped before any pattern runs on it, and every pattern is
bounded, so all of this is linear in the size of its input.
"""
import heapq
import json
import re
import unicodedata
from collections import Counter, defaultdict
from typing import Callable, Iterable, Optional

from app.nodes.common import clean_text

APPROACHABLE = "approachable"
SENIOR = "senior"
OUT_OF_REACH = "out_of_reach"
REACHES = (APPROACHABLE, SENIOR, OUT_OF_REACH)
LEAD, MEMBER, OTHER = "lead", "member", "other"
ROLES = (LEAD, MEMBER, OTHER)

PER_DEPARTMENT = 2              # first emails to one department in one batch
PER_LAB = 1                     # people from one lab on one list
SHINGLE = 6                     # words in a run, when two drafts are compared
# The share of a draft's runs also in one other draft that is worth a flag. Ten
# ordinary emails by one student (same ask, same easy way out, another detail
# each) share 0.34 to 0.63 with their nearest, so a lower line flags nearly
# all of a good batch. One email with only the name and the topic swapped
# shares 0.91 or more. Measured on written samples, not yet on real drafts.
SHARED_FLAG = 0.7

TITLE_READ = 300                # characters of a title or an organization that are read
TEXT_READ = 4000                # of any other text
ABOUT_READ = 60_000             # of a page, when looking for the sentences about one person
ABOUT_PIECE = 600               # a longer "sentence" is a list, not prose
ABOUT_AFTER = 200               # of a list, after a person's name: their row at most
BESIDE_AFTER = 80               # after a name, where a page writes the role
MENTIONS_READ = 40              # places a page names someone that are looked at
DEPTH_ITEMS_MAX = 8             # outreach_finds.depth_items' own limits
DEPTH_ITEMS_BYTES = 1900
DEPTH_ITEM_CHARS = 160


# ── Words ────────────────────────────────────────────────────────────────────

def _ascii(text, limit: int, *, lower: bool = True) -> str:
    """Lowercase, accents and apostrophes gone ("Students'" is "students")."""
    text = unicodedata.normalize("NFKD", text[:limit] if isinstance(text, str) else "")
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"['\u2018\u2019`]", "", text.lower() if lower else text)


def _plain(text, limit: int = TITLE_READ, *, lower: bool = True) -> str:
    """Words and commas only, single spaced: hyphens become spaces, "&" is
    "and", and everything that separates two roles becomes a comma."""
    text = _ascii(text, limit, lower=lower).replace("&", " and ")
    text = re.sub(r"[;|/()\[\]:\n\u2022\u00b7]| [-\u2013\u2014]+ |\u2014", " , ", text)
    text = re.sub(r"[^A-Za-z0-9,]", " ", text)
    return re.sub(r"(?: ?, ?)+", " , ", re.sub(r" +", " ", text)).strip(" ,")


def _words(text, limit: int = TEXT_READ) -> list[str]:
    return re.findall(r"[a-z0-9]+", _ascii(text, limit))


def folded(text: str) -> str:
    """The text without accents, every character still in its place, so a
    match in it is a match in the text itself."""
    odd = {c for c in set(text) if ord(c) > 127}
    return text.translate({ord(c): (unicodedata.normalize("NFKD", c) or c)[0] for c in odd}) if odd else text


def squash(text, limit: int = TEXT_READ) -> str:
    """A text as its bare words, single spaced, to look one up in another."""
    return " ".join(_words(text, limit))


_NOT_A_NAME = frozenset({"dr", "prof", "professor", "mr", "mrs", "ms", "mx", "miss", "phd", "md", "dvm", "dds", "jr",
                         "sr", "ii", "iii", "iv", "dphil", "esq", "the"})


def last_name(name) -> str:
    """The last word of a person's name, without titles and initials."""
    words = [w.replace("-", "") for w in re.findall(r"[a-z][a-z-]*", _ascii(name, 160))]
    words = [w for w in words if len(w) > 1 and w not in _NOT_A_NAME]
    return words[-1] if words else ""


# ── Titles ───────────────────────────────────────────────────────────────────

_MEMBER_WORDS = (
    r"post ?doc(?:s|toral|torate)?(?: (?:fellow|researcher|scholar|associate|research))?"
    r"|post doctoral|ph ?d (?:student|candidate|researcher|fellow)|doctoral (?:student|candidate|researcher|fellow)"
    r"|(?:graduate|grad|masters|mphil|msc|ms) (?:student|researcher|assistant|research assistant|fellow)"
    r"|graduate (?:student )?(?:teaching|research) (?:assistant|fellow)"
    r"|lab(?:oratory)? (?:manager|coordinator|technician|tech|assistant|specialist|member)"
    r"|research (?:technician|assistant|associate|specialist|coordinator|engineer|scientist|staff|programmer|analyst)"
    r"|staff (?:scientist|researcher)"
)
_MEMBER = re.compile(rf"\b(?:{_MEMBER_WORDS})\b")
# A research scientist who runs things or has been at it for decades: not decided by the title.
_SENIOR_STAFF = re.compile(r"\b(?:senior|principal|distinguished|chief|lead|head)(?: (?:staff|research))? "
                           r"(?:research |staff )?(?:scientist|engineer|researcher|associate)\b")

_TOP_WORDS = (r"professor|prof|chair|chairman|chairwoman|chairperson|dean|provost|chancellor|president|director"
              r"|ceo|head|pi")
# "Assistant to the Chair", "Office of the Dean": the person works for them.
_WORKS_FOR = re.compile(
    rf"\b(?:assistant|secretary|aide|advis[eo]r|liaison|scheduler|support|reporting|reports|coordinator|analyst"
    rf"|office|staff|chief of staff)"
    rf" (?:to|for|of) (?:the |our )?(?:[a-z]+ ){{0,3}}?(?:{_TOP_WORDS})s?\b(?: (?:and|of|for) (?!of\b)[a-z]+){{0,3}}")
# "Dean of Students Office volunteer", "Chancellors Office".
_THEIR_OFFICE = re.compile(
    r"\b(?:dean|provost|chancellor|president|chair|director)s?(?: of(?: the)?(?: [a-z]+){1,3}?)? office\b"
    r"|\b(?:deans|provosts|chancellors|presidents|chairs|directors)\b(?! (?:professor|chair))")
# "... in the lab of Distinguished Professor X", after a member's own role. A
# role after a bare comma is their own second one ("Staff Scientist, Director
# of the Imaging Core"), unless it is somebody's name or somebody's lab.
_ANY_WORD, _NO_ROLE = r"(?: [a-z0-9]+| ,)", rf"(?!(?:{_TOP_WORDS})s?\b)"
_IN_THEIR_LAB = re.compile(
    rf"(?:, )?(?:(?:(?:in|at|from|of) )?(?:the |our )?(?:[a-z0-9]+ ){{0,2}}?(?:lab|laboratory|group) of|with|under|by"
    rf"|advis[eo]r|supervisor|mentor|pi|advised|supervised|mentored)\b{_ANY_WORD}{{0,6}}? (?:{_TOP_WORDS})s?\b"
    rf"|(?:in|of|for|lab|laboratory|group)\b(?: [a-z0-9]+){{0,6}}? (?:{_TOP_WORDS})s?\b"
    rf"|(?:{_NO_ROLE}[a-z0-9]+ ){{0,6}}?, (?:(?:distinguished|associate|assistant|full) )?(?:{_TOP_WORDS})s? "
    rf"(?!(?:of|for|in|and|at) )(?:[a-z0-9]+ ){{1,3}}?(?:lab|laboratory|group)\b"
    r"|, (?:professor|prof|dr) (?!(?:of|for|in|and|at|emerit[a-z]+)\b)[a-z]+(?: [a-z]+)?(?= ,|$)")

# What a chair, a president or a dean of something small leads: a committee, a club.
_SMALL_GROUP = (r"committee|subcommittee|committees|club|clubs|chapter|task force|working group|conference|session|track"
                r"|symposium|workshop|panel|event|events|fundraiser|gala|search|program chair|parent|parents|pta|pto"
                r"|alumni|student body|student government|class|team|society chapter|troop|league|fraternity|sorority"
                r"|rotary|homeowners|hoa|neighborhood")
_SMALL_GROUP_RE = re.compile(rf"\b(?:{_SMALL_GROUP})\b")
# A learned society or a science fair is small too, by the last word of its
# name, unless it is a whole country's.
_SMALL_NAME = re.compile(rf"\b(?:{_SMALL_GROUP}|fair|olympiad|society|association|council)$")
_NATIONWIDE = re.compile(r"\b(?:american|national|international|european|world|global|royal|federal|united)\b"
                         r".*\b(?:society|association|council)$")
_BIG_UNIT = re.compile(r"\b(?:department|dept|division|school|college|university|faculty|board|institute|hospital|"
                       r"biology|chemistry|physics|medicine|surgery|engineering|sciences?|mathematics|history|english|"
                       r"economics|psychology|computer|statistics|neuroscience|pediatrics)\b")
# A business small enough that its owner answers the phone.
_SMALL_PLACE = re.compile(
    r"\b(?:clinic|veterinary|vet|animal hospital|dental|dentistry|orthodontics|bakery|cafe|coffee|restaurant|salon"
    r"|barbershop|studio|shop|boutique|florist|nursery|daycare|preschool|tutoring|gym|yoga|pilates|plumbing"
    r"|landscaping|roofing|construction|catering|photography|kennel|orchard|winery|brewery|bookstore|law office"
    r"|family practice|private practice|physical therapy|chiropractic|optometry|local|family owned|small business"
    r"|freelance|self employed|sole proprietor|consulting|charters|dive center)\b")
_BIG_PLACE = re.compile(
    r"\b(?:mayo clinic|cleveland clinic|health system|healthcare system|global|worldwide|international|corporation"
    r"|multinational|fortune \d{2,4}|publicly traded|nasdaq|nyse|holdings|billion)\b")
_OWNER = re.compile(r"\b(?:co ?)?(?:owner|proprietor|founder|cofounder)s?\b|\bfounding (?:partner|member)\b"
                    r"|\b(?:self employed|sole proprietor|freelance)\b")
_OWNS = re.compile(r"\b(?:co ?)?(?:owner|proprietor)s?\b|\b(?:self employed|sole proprietor|freelance)\b")

_CHIEF = re.compile(r"\b(?:ceo|cto|cfo|coo|cio|cmo|cso|cpo|ciso)\b|\bchief (?:[a-z]+ ){0,3}officer\b"
                    r"|\bchief (?:executive|scientist|economist|architect)\b|\bchairman of the board\b")
_DIVISION_HEAD = re.compile(
    r"\b(?:(?:department|dept|division|school|section) (?:chief|head|chairman|chairperson|chairwoman)"
    r"|(?:chief|head)(?: ,| of)(?: the)? (?:(?:[a-z]+ )?(?:department|dept|division|school|college|faculty|section)"
    r"|surgery|medicine|cardiology|pediatrics|neurology|oncology|psychiatry|radiology))\b")
_LESSER = r"(?:vice|associate|assistant|deputy|co vice)"
_CHAIR = re.compile(r"\b(chair|chairman|chairwoman|chairperson)\b")
_NAMED_CHAIR = re.compile(
    r"\b(?:endowed|distinguished|named|presidential|regents?|trustee|eminent|research) (?:[a-z]+ ){0,3}?chair\b"
    r"|\bchair (?:in|emeritus|emerita)\b|\bendowed (?:[a-z]+ ){0,3}?professor(?:ship)?\b"
    r"|\b(?:distinguished|presidential|presidents|regents?|chancellors|eminent|institute|trustee) "
    r"(?:[a-z]+ ){0,3}?professor\b|\bprofessor laureate\b")
_GOVERNS = re.compile(r"\b(?:provost|chancellor|rector|director general|surgeon general)\b"
                      r"|\b(?:us|u s|united states|state) senator\b|\bcongress(?:man|woman|person)\b"
                      r"|\bsupreme court justice\b")
_DEAN = re.compile(r"\bdean\b")
_PRESIDENT = re.compile(r"\bpresident\b")
_VICE_PRESIDENT = re.compile(r"\b(?:vice president|vp|svp|evp|avp)\b")

_INSTITUTE = re.compile(r"\b(?:institute|institution|national lab(?:oratory)?|observatory)\b(?! of technology)")
_BIG_CENTER = re.compile(r"\b(?:research cent(?:er|re)|cent(?:er|re) for|national cent(?:er|re))\b")
_HEAD = re.compile(r"\b(director|head|leader|president|chief)\b")
# What may stand before "director" when it is the whole place they direct.
_HEAD_PREFIX = frozenset({"", "founding", "executive", "co", "acting", "interim", "managing", "general", "scientific",
                          "and", "the", "institute", "institution", "center", "centre", "current", "its", "observatory",
                          "laboratory"})

# An endowed professorship by its shape: "<somebody> Professor of Biology".
_PROFESSOR_OF = re.compile(r"(?:^|, |\band )((?:[a-z0-9]+ ){1,6})professor (?:of|in|for)\b")
_PLAIN_BEFORE_PROFESSOR = frozenset("""
a an the and full adjunct visiting clinical research teaching emeritus emerita tenured tenure track acting interim
affiliate affiliated courtesy honorary part time senior junior jr dr core joint contract founding current former now
college community university state faculty member term in residence practice science sciences marine biology chemistry
physics engineering math mathematics history english psychology music art law business nursing medicine education
""".split())
# Not "... Whitfield Jr. Professor": that "jr" is a donor's.
_EARLY_PROFESSOR = re.compile(r"\b(?:assistant|asst|assist) (?:[a-z]+ ){0,2}?prof(?:essor)?\b"
                              r"|(?:^|, |\band )(?:ass|jr|junior) (?:[a-z]+ )?prof(?:essor)?\b"
                              r"|\bprof(?:essor)? , (?:assistant|asst)(?= ,|$)")
_TEACHES = re.compile(r"\b(?:teaching prof(?:essor)?|adjunct(?: (?:[a-z]+ )?(?:prof(?:essor)?|faculty|instructor|lecturer))?"
                      r"|(?:[a-z]+ )?lecturer|instructor)\b")
_PROFESSOR = re.compile(r"\bprof(?:essor)?\b")
_COMMUNITY_COLLEGE = re.compile(r"\b(?:community|technical|junior|two year) college\b")
_SENIOR = re.compile(
    r"\b(?:principal (?:research |staff )?(?:scientist|investigator|engineer|researcher)"
    r"|distinguished (?:scientist|engineer|fellow|investigator|researcher)"
    r"|(?:team|group|tech|technical|engineering|research|project team) lead(?:er)?|lead of|head of|(?:group|lab) head"
    r"|lab(?:oratory)? director|director of (?:the )?(?:[a-z]+ ){0,3}?lab(?:oratory)?"
    r"|senior director|managing director|general manager|engineering manager|senior manager"
    r"|(?:vice|associate|deputy) chair(?:man|woman|person)?|(?:associate|deputy) director of (?:the )?institute)\b")
_PROGRAM_STAFF = re.compile(
    r"\b(?:(?:assistant|secretary|aide) staff|(?:[a-z]+ )?coordinator|volunteer (?:[a-z]+ )?(?:manager|leader|director)"
    r"|volunteer"
    r"|(?:outreach|education|community engagement) (?:[a-z]+ )?(?:manager|specialist|officer|associate|educator|assistant)"
    r"|administrative assistant|executive assistant|office (?:manager|assistant)|technician|naturalist|docent)\b")
_FAME = re.compile(
    r"\bnobel(?:ist\b| (?:memorial )?(?:prize(?:winner)?\b(?! (?:winners|laureates|recipients))|laureate\b|winner\b|winning\b))"
    r"|\bturing (?:award\b(?! (?:winners|laureates|recipients))|laureate\b)"
    r"|\bfields medal(?:ist)?\b(?! (?:winners|recipients))|\babel prize\b|\bpulitzer\b(?! (?:prize )?winners)"
    r"|\blasker award|\bbreakthrough prize|\bnational medal of (?:science|technology)"
    r"|\bmacarthur (?:fellow(?:ship)?|genius|grant|foundation fellow|award)\b"
    r"|\b(?:time|time magazine|times) 100\b(?! (?:m|meter|percent))|\btime magazines? (?:[a-z0-9]+ ){0,4}?most influential"
    r"|\bbest ?selling author|\b(?:world|internationally) (?:renowned|famous) (?:[a-z]+ ){0,2}?"
    r"(?:scientist|researcher|expert|professor|author|scholar|surgeon|physicist|biologist|economist|engineer)\b"
    r"|\b(?:member of|elected to|fellow of|inducted into) the (?:[a-z]+ )?(?:national academy|national academies"
    r"|royal society\b(?! (?:of (?!london)|for |open ))|american academy of arts)"
    r"|\bnational academy of (?:[a-z]+ ){1,3}?(?:, )?member\b"
    r"|\bco ?founder (?:and [a-z]+ )?of (?:[a-z0-9]+ ){0,8}?(?:billion|unicorn|fortune \d{2,4}|publicly traded|nasdaq"
    r"|nyse|multinational)", re.IGNORECASE)
_WIKIPEDIA = re.compile(r"\bwikipedia\.org/wiki/", re.IGNORECASE)
# Somebody else's prize, by the words just before it: "trained with Nobel
# laureate ...", "under the supervision of Nobel laureate ...", "a postdoc with
# Professor Ann Reed, a Nobel laureate". Read with its capitals, so a name is
# told from plain words.
_SOMEONE = (r"(?:(?:the|late) ){0,2}(?:(?:Professor|Prof|Dr)(?: [A-Z][A-Za-z]*){1,4}"
            r"|(?!(?:The|A|An)\b)[A-Z][A-Za-z]*(?: (?!(?:University|Institute|College|School|Center|Lab|Laboratory"
            r"|Department|Hospital)\b)[A-Z][A-Za-z]*){1,4})")
_NOT_THEIR_FAME = re.compile(
    r"\b(?i:with|under|by|alongside|about|where|home to|named (?:after|for)|nomin(?:ated|ee|ated [a-z]+) for"
    r"|work(?:ed|s|ing)? for"
    r"|(?:lab|laboratory|group|team|supervision|guidance|direction|mentorship|students?|postdoc|protege|mentee|assistant"
    r"|colleagues?) (?:of|to|for)"
    r"|(?:mentors?|advis[eo]rs?|supervisors?|colleagues?)(?: (?:was|is|were|are|included?|includes))?)"
    r"(?:(?: (?!(?i:won|is|was|received|has|had|and|in|at|on|from|to|of|who|she|he|awarded|earned|shared)\b)[A-Za-z0-9]+)"
    r"{0,2}"
    r"| (?:the )?(?:winner|recipient) of(?: the| a)?"
    rf"| {_SOMEONE}(?: ,)?(?: who(?: [a-z]+)?(?: won| is| was| received| shared))?(?: (?:a|an|the|winner|recipient|of)){{0,4}}"
    r") $")
_SENTENCE_END = re.compile(r"(?<![ .][A-Z])(?<!^[A-Z])(?<!\bDr)(?<!\bProf)(?<!\bMr)(?<!\bMs)(?<!\bMrs)[.!?;]\s+")


def _own_roles(title: str) -> str:
    """The title without the roles of the people they work for or with."""
    title = _WORKS_FOR.sub(lambda m: m.group(0).split(" ", 1)[0] + " staff", title)
    title = _THEIR_OFFICE.sub("office", title)
    member = _MEMBER.search(title)
    if member:
        if _IN_THEIR_LAB.match(title[member.end():].strip()):
            title = title[:member.end()]
    return title


def _leads_small_group(before: str, after: str) -> bool:
    """Whether what surrounds "chair" (or "president") names a committee or a
    club rather than a department: the name right beside it when that ends in
    one ("Biology Curriculum Committee"), else the nearer of the two."""
    if re.search(r"\b(?:department|departmental|dept|division)$", before):
        return False
    if _SMALL_GROUP_RE.search(" ".join(before.split()[-4:])):
        return True
    beside = re.split(r" , | and ", f"{after.strip(' ,')} , ", maxsplit=1)[0]
    if any(_SMALL_NAME.search(name) and not _NATIONWIDE.search(name)
           for name in (before.rsplit(",", 1)[-1].strip(), beside)):
        return True
    near = " ".join(after.split()[:12])
    small, big = _SMALL_GROUP_RE.search(near), _BIG_UNIT.search(near)
    return bool(small) and (big is None or small.start() < big.start() or small.start() - big.end() <= 2)


def _chairs_a_department(title: str, where: str) -> bool:
    whole = f"{title} , {where}" if where else title
    for m in _CHAIR.finditer(title):
        before = title[:m.start()].strip()
        if re.search(rf"\b{_LESSER}$", before):
            continue                                        # a vice or associate chair: senior, not the chair
        if not _leads_small_group(before, whole[m.end():]):
            return True
    return False


def _heads_an_institute(title: str, where: str) -> Optional[str]:
    """OUT_OF_REACH for the head of an institute, SENIOR for the head of a
    research center or an institute's deputy, None for anyone else (a program
    director, a director of undergraduate studies)."""
    for m in _HEAD.finditer(title):
        clause = title[:m.start()].rsplit(",", 1)[-1].split()
        before = clause[-1] if clause else ""
        if before in ("vice",):
            continue
        rest = title[m.end():].strip()
        first = rest.split(" , ")[0].strip(" ,") if not rest.startswith(",") else ""
        if not first:                                       # "Director, X Institute", or the organization says it
            first = (rest.strip(" ,").split(" , ")[0] if rest.strip(" ,") else where)
        own = " ".join(clause[-4:])
        place = None
        if _INSTITUTE.search(first) or (m.group(1) != "president" and _INSTITUTE.search(own)):
            place = OUT_OF_REACH
        elif _BIG_CENTER.search(first):
            place = SENIOR
        if place is None:
            continue
        if before in _HEAD_PREFIX:
            return place
        if before in ("associate", "deputy", "vice"):
            return SENIOR
    return None


def _named_professor(title: str) -> bool:
    """"<Somebody> Professor of Biology": a professorship with a name on it."""
    for m in _PROFESSOR_OF.finditer(title):
        words = m.group(1).split()
        # An earlier rank is handled below; "University of X Professor of ..." names a place, not a donor.
        if {"assistant", "associate", "asst", "assoc", "university", "college"} & set(words):
            continue
        if any(w not in _PLAIN_BEFORE_PROFESSOR for w in words):
            return True
    return False


def title_reach(title: str, organization: str = "") -> Optional[str]:
    """How reachable a title says someone is, or None when nothing in it
    decides. organization is where they work: it tells a chief officer of a
    bakery from one of a corporation, and a department chair from a book
    club's."""
    if fame_signs(title):
        return OUT_OF_REACH
    text, where = _own_roles(_plain(title)), _plain(organization)
    if not text:
        return None
    place = f"{text} , {where}"
    small = bool(_SMALL_PLACE.search(place)) and not _BIG_PLACE.search(place)

    # Nobody's: whoever else they also are.
    if (_GOVERNS.search(text) or _DEAN.search(text) or _NAMED_CHAIR.search(text) or _DIVISION_HEAD.search(text)
            or _named_professor(text) or _chairs_a_department(text, where)):
        return OUT_OF_REACH
    institute = _heads_an_institute(text, where)
    if institute == OUT_OF_REACH:
        return OUT_OF_REACH
    president = False
    for m in _PRESIDENT.finditer(text):
        before, after = text[:m.start()].strip(), f"{text[m.end():]} , {where}"
        if not before.endswith("vice") and not _leads_small_group(before, after):
            president = True
    if _CHIEF.search(text) or president:
        # The head of a small place, or a founder of one nobody sized, is the model's call.
        if _OWNS.search(text) and not _BIG_PLACE.search(place):
            return APPROACHABLE
        if small or (_OWNER.search(text) and not _BIG_PLACE.search(place)):
            return None
        return OUT_OF_REACH

    if re.search(r"\b(?:vice|associate|deputy) chair(?:man|woman|person)?\b", text) and not _leads_small_group(
            "", text.split("chair", 1)[1] + " , " + where):
        return SENIOR
    if _EARLY_PROFESSOR.search(text) or _TEACHES.search(text):
        return APPROACHABLE
    if _PROFESSOR.search(text):
        return APPROACHABLE if _COMMUNITY_COLLEGE.search(place) else SENIOR
    if _VICE_PRESIDENT.search(text):
        m = _VICE_PRESIDENT.search(text)
        return None if _leads_small_group(text[:m.start()], f"{text[m.end():]} , {where}") else SENIOR
    if institute == SENIOR or _SENIOR.search(text.replace("vice chair", "").replace("associate chair", "")):
        return SENIOR
    if _SENIOR_STAFF.search(text):
        return None
    member = _MEMBER.search(text)
    if member and _HEAD.search(text, member.end()):
        return None                     # "Staff Scientist, Director of the Imaging Core": they run something too
    if member or _OWNS.search(text) or _PROGRAM_STAFF.search(text):
        return APPROACHABLE
    if small:
        return APPROACHABLE
    return None


def fame_signs(*texts: str) -> bool:
    """Whether a text about one person says they are famous: a Nobel, a
    national academy, a best-selling author, a Wikipedia page of their own (as
    a source link). Give it only text about that person (about_person), never
    a whole page that also names others."""
    for text in texts:
        if not isinstance(text, str) or not text:
            continue
        if _WIKIPEDIA.search(text[:TEXT_READ]):
            return True
        # Sentence by sentence, so "with" in one does not excuse the next.
        for sentence in _SENTENCE_END.split(text[:TEXT_READ]):
            plain = _plain(sentence, TEXT_READ, lower=False)
            for m in _FAME.finditer(plain):
                if not _NOT_THEIR_FAME.search(plain[max(0, m.start() - 120):m.start()]):
                    return True
    return False


# ── One person on a page that names many ─────────────────────────────────────

_ROW_ROLE = re.compile(
    r"(?:professor|prof|lecturer|instructor|post-?doc[a-z]*|student|candidate|fellow|scholar|manager|coordinator|director"
    r"|scientist|researcher|technician|specialist|educator|curator|engineer|founder|owner|assistant|associate|chair"
    r"|dean|president|provost|chancellor|investigator|head|chief|laureate|intern|teacher|coach|counselor|officer"
    r"|administrator|analyst)s?", re.IGNORECASE)
# Capitalised words that are not part of a name: places to work, fields, menus.
_NOT_NAMES = frozenset("""
the a an and of in at for by with from to our about contact email phone office room hall building read more view profile
lab labs laboratory group team program programs project center centre institute university college school department dept
division faculty staff people members member core unit section phd md ms ma ba bs msc mph dvm dr mr mrs mx jr sr
lead senior junior principal visiting adjunct clinical research teaching graduate undergraduate doctoral emeritus emerita
marine molecular cell cellular computer data applied human public health mechanical electrical civil social political
quantum machine plant animal earth ocean coral reef climate art arts law music nursing science sciences history english
materials state north south east west new san santa los united gulf bay national international award prize nobel
""".split())
_FIELDLIKE = re.compile(r"(?:ology|ologies|ography|istry|onomy|onomics|omics|etics|amics|anics|atics|tics|sics|tion|tions"
                        r"|ences?|ment|ism|ical|ional|ural|olding|eering|uting|earning|maging|odeling|odelling)$")
_ADJECTIVES = frozenset("lab laboratory assistant associate distinguished senior junior principal visiting adjunct clinical "
                        "research teaching graduate doctoral phd staff full the an a is".split())


def _bare(word: str) -> str:
    return word.strip(".,;:()[]|/\"'\u2018\u2019\u201c\u201d").lower()


def _name_like(word: str) -> bool:
    bare = _bare(word)
    return bool(re.fullmatch(r"[(\"]?[A-Z][A-Za-z'\u2019-]+[.,)\"]?", word)) and not (
        bare in _NOT_NAMES or _ROW_ROLE.fullmatch(bare) or _FIELDLIKE.search(bare))


def next_person(text: str) -> int:
    """Where somebody else's row starts in what follows one person's name on
    a page that lists people, or the text's length: two words that look like
    a name with a role within three words. Before this person's own role has
    come, only with the role right after it, so "Quantum Optics Group Lab
    Manager" is not taken for a colleague. `text` is folded and short."""
    words = [(m.start(), m.group()) for m in re.finditer(r"\S+", text)]
    role_seen = False
    for i, (at, word) in enumerate(words):
        if _ROW_ROLE.fullmatch(_bare(word)):
            role_seen = True
            continue
        j = i + 2 if i + 1 < len(words) and len(_bare(words[i + 1][1])) == 1 else i + 1      # a middle initial
        if j >= len(words) or word.endswith(".") or not _name_like(word) or not _name_like(words[j][1]):
            continue
        ahead = [_bare(w) for _, w in words[j + 1:j + 4]]
        roles = [n for n, w in enumerate(ahead) if _ROW_ROLE.fullmatch(w)]
        if roles and (role_seen or all(w in _ADJECTIVES for w in ahead[:roles[0]])):
            return at
    return len(text)


def _last_word(name) -> str:
    """The last name as written (folded), to look for on a page."""
    words = [w.strip(".,()") for w in folded(name[:160] if isinstance(name, str) else "").replace(",", " ").split()]
    words = [w for w in words if len(re.sub(r"[^A-Za-z]", "", w)) > 1
             and re.sub(r"[^a-z]", "", w.lower()) not in _NOT_A_NAME]
    return words[-1] if words else ""


def mentions(text: str, name: str, *, whole: bool = False) -> list[tuple[int, int]]:
    """(start, end) of each place a folded text names this person: by their
    first and last name, or (not with whole) by the last name alone when the
    word before it is not somebody else's first name."""
    last, first = _last_word(name), ""
    if not last:
        return []
    for word in folded(name).split():
        bare = re.sub(r"[^a-z]", "", word.lower())
        if len(bare) > 1 and bare not in _NOT_A_NAME:
            first = re.escape(word.strip(".,()"))
            break
    surname = re.escape(last).replace(r"\-", "[- ]?")
    out: list[tuple[int, int]] = []
    if first and first != re.escape(last):
        both = re.compile(rf"\b{first}\b(?:[ .-]{{1,3}}\w{{1,40}}){{0,2}}?[ .-]{{1,3}}{surname}\b|\b{surname}, *{first}\b", re.IGNORECASE)
        for m in both.finditer(text):
            out.append(m.span())
            if len(out) == MENTIONS_READ:
                return out
        if whole:
            return out
    taken = {end for _, end in out}
    for m in re.finditer(rf"\b{surname}\b", text, re.IGNORECASE):
        if m.end() in taken or any(a <= m.start() < b for a, b in out):
            continue
        before = re.search(r"(\S+)\s+$", text[max(0, m.start() - 30):m.start()])
        word = before.group(1) if before else ""
        initial = re.fullmatch(r"([A-Z])\.?", word)
        if first and (_name_like(word) and not word.endswith((",", ".")) or (
                initial and initial.group(1).lower() != first[0].lower())):
            continue                        # "Lisa Wu" on a page read for Peter Wu
        out.append(m.span())
        if len(out) >= MENTIONS_READ:
            break
    return sorted(out)


def about_person(text, name, *, limit: int = 12) -> str:
    """What a text says about this person and not about whoever else is on the
    page: the sentences that name them, or, where people are listed one after
    another with no full stops, their own row. "" when there is none."""
    if not _last_word(name) or not isinstance(text, str):
        return ""
    text = text[:ABOUT_READ]
    plain = folded(text)
    out: list[str] = []
    spots = mentions(plain, name)
    ends = [(m.start(), m.end()) for m in _SENTENCE_END.finditer(plain)] + [(len(plain), len(plain))]
    begin = 0
    for stop, after in ends:
        here = [(a, b) for a, b in spots if begin <= a < stop] if spots else []
        if here and stop - begin <= ABOUT_PIECE and not _lists_others(plain[begin:stop], here[0][0] - begin,
                                                                     here[0][1] - begin):
            out.append(text[begin:stop].strip())
        elif here:
            upto = begin
            for a, b in here:
                if a >= upto:
                    upto = min(stop, b + ABOUT_AFTER)
                    upto = b + next_person(plain[b:upto])
                    address = re.search(r"\S+@", plain[b:upto])     # a row's address ends it
                    upto = b + address.start() if address else upto
                    out.append(text[a:upto].strip())
        if len(out) >= limit:
            break
        spots = [s for s in spots if s[0] >= after]
        if not spots:
            break
        begin = after
    return ". ".join(out[:limit])


def _lists_others(sentence: str, start: int, end: int) -> bool:
    """Whether a sentence is a run of rows: someone else's starts before or
    after this person's name."""
    return next_person(sentence[:start]) < start or next_person(sentence[end:]) < len(sentence) - end


_SAME_WORD = {"prof": "professor", "asst": "assistant", "assist": "assistant", "assoc": "associate", "mgr": "manager",
              "coord": "coordinator", "dir": "director", "sr": "senior", "jr": "junior", "laboratory": "lab",
              "laboratorie": "lab", "postdoctoral": "postdoc", "grad": "graduate", "phd": "graduate",
              "doctoral": "graduate", "doctorate": "graduate"}
_TITLE_FILLER = frozenset("the a an of and in at for to on with is i ii iii".split())


def _title_words(text: str) -> list[str]:
    text = f" {text} ".replace(" ph d ", " phd ").replace(" post doc", " postdoc")
    words = [_singular(w) for w in text.split() if w not in _TITLE_FILLER]
    return [_SAME_WORD.get(w, w) for w in words]


def title_said(title: str, text: str) -> bool:
    """Whether every word of a title is in a page's text, abbreviations and
    plurals aside ("Asst. Prof.", a heading "PhD Students"). False for none."""
    words = _title_words(squash(title))
    return bool(words) and set(words) <= set(_title_words(squash(text, ABOUT_READ)))


def role_beside(text, name: str, title: str = "", organization: str = "") -> Optional[str]:
    """How within reach the role is that a page writes right after this
    person's name ("Susan Park Dean of Engineering"), the strictest when it
    names them more than once. None when it writes none there, or when the
    title given is the one beside the name: a title that is only somewhere
    else on the page (a neighbour's, or a line put there to mislead) does not
    stand against it. Only a role that starts straight after the name counts,
    so a list without titles does not lend the next person's."""
    plain = folded(text[:ABOUT_READ]) if isinstance(text, str) else ""
    found: list[str] = []
    for start, end in mentions(plain, name, whole=True)[:6]:
        after = plain[end:end + BESIDE_AFTER]
        after = re.split(r"\S+@|[.!?]\s+(?=[A-Z][a-z])", after[:next_person(after)], maxsplit=1)[0]
        lead = plain[max(0, start - len(title) - 8):start].rstrip(" ,:|-\u2013\u2014")
        if title and (title_said(title, after) or (squash(lead).endswith(squash(title)) and lead[-1:] not in ".!?;")):
            return None
        words = [w for w in after.split() if _bare(w)]
        while words and _bare(words[0]).replace(".", "") in ("phd", "md", "is", "a", "an", "the", "our", "jr", "sr"):
            words.pop(0)
        at = next((n for n, w in enumerate(words[:4]) if _ROW_ROLE.fullmatch(_bare(w))), None)
        if at is None or not all(w[:1].isupper() for w in words[:at]):
            continue
        if any(_ROW_ROLE.fullmatch(_bare(w)) and _bare(w).endswith("s") for w in words[:4]):
            continue                        # "Associate Professors": the next section's heading
        if len(words) > at + 2 and _name_like(words[at + 1]) and _name_like(words[at + 2]):
            continue                        # "Maria Lee, Professor Bob Stone": his
        reach = title_reach(" ".join(words), organization)
        if reach:
            found.append(reach)
    return stricter(*found) if found else None


def stricter(*reaches: str) -> str:
    """The least reachable of these levels."""
    return max(reaches, key=REACHES.index)


def settle_reach(model: object, *, title: str, organization: str, texts: Iterable[str] = ()) -> str:
    """The stricter of the model's word and the code's. Three exceptions:
    - a clearly approachable title brings a model's "senior" down, but never
      its "out_of_reach";
    - for an owner or a founder the model's word stands, because only the size
      of the business tells (unless the title itself is out of reach);
    - a word that is missing or not one of the three leaves the title to
      decide: approachable when it clearly is, senior when it is not clear."""
    texts = [t for t in (texts or ()) if isinstance(t, str)]
    code = title_reach(title, organization)
    if code == OUT_OF_REACH or fame_signs(*texts):
        return OUT_OF_REACH
    word = model if isinstance(model, str) and model in REACHES else None
    if word is None:
        return APPROACHABLE if code == APPROACHABLE else SENIOR
    if word == OUT_OF_REACH:
        return OUT_OF_REACH
    if code is None or (_OWNER.search(_plain(title)) and code == APPROACHABLE):
        return word
    return code


def allowed_reach(depth: str) -> frozenset:
    """Who a student gets: the approachable, and the senior too once their own
    record shows work in the goal's field."""
    return frozenset({APPROACHABLE, SENIOR}) if depth == "some" else frozenset({APPROACHABLE})


_LEADS = re.compile(r"\b(?:prof(?:essor)?|principal investigator|pi|faculty|lecturer|instructor|owner|co ?owner"
                    r"|proprietor|(?:co ?)?founder|manager|director|head|chair|president|partner|chief|ceo)\b")
_STAFF_ROLE = re.compile(r"\b(?:volunteer|outreach|education|program|community|communications|office|visitor|events?)"
                         r" (?:[a-z]+ )?(?:manager|director|coordinator|specialist|officer|lead)\b")


def role_of(title: str) -> str:
    """What they can say yes to: "lead" runs the lab or the place (faculty, a
    principal investigator, an owner, a manager), "member" works in it (a
    postdoc, a PhD student, a lab manager, research staff), "other" is anyone
    else (program staff, a professional, a team)."""
    text = _own_roles(_plain(title))
    member, leads = _MEMBER.search(text), _LEADS.search(_EARLY_PROFESSOR.sub("professor", text))
    if _EARLY_PROFESSOR.search(text) or _PROFESSOR.search(text):
        return LEAD
    if member:
        return MEMBER
    if _STAFF_ROLE.search(text):
        return OTHER
    return LEAD if leads else OTHER


# ── The student's depth in this field ────────────────────────────────────────

# A grade or a score under another name.
_ONLY_GRADES = re.compile(r"\b(?:gpa|honou?rs? roll|honor list|deans list|principals list|ap scholar|national merit"
                          r"|psat|(?:sat|act) (?:scores?|prep|tests?|exams?|subject)|(?:sat|act)(?: ,)? \d{2,4}"
                          r"|\d{2,4} (?:on (?:the )?)?(?:sat|act)|(?:perfect|top|high|highest) (?:sat|act)"
                          r"|test scores?|perfect score|straight as?|class rank|valedictorian"
                          r"|salutatorian|academic excellence|high honors|perfect attendance)\b|^(?:sat|act)$")
# Words that name no work on their own: a place taken, a post held, a year.
_VAGUE_WORDS = frozenset("""
first second third fourth fifth top grand gold silver bronze honorable regional state national local junior senior
varsity jv co vice team club founding lead head the and of in at a place places prize medal medalist mention award winner
finalist semifinalist runner up participant captain founder cofounder president secretary treasurer leader member officer
editor manager volunteer intern assistant coach mentor tutor chair director organizer coordinator grade level year years
""".split())


def _vague(key: str) -> bool:
    """Whether a part of a title ("2nd place", "Captain") names no work."""
    return all(w in _VAGUE_WORDS or w[0].isdigit() for w in key.split())


def _item_key(value) -> str:
    """One spelling for a title the model quoted and the record's own:
    "Activities: Robotics Club" and "AP Biology (ap)" lose what the prompt
    wrapped them in."""
    text = _ascii(value, 300).strip()
    text = re.sub(r"^(?:activit(?:y|ies)|awards?|courses?) ?: ?", "", text)
    text = re.sub(r" ?\([^()]{0,40}\)$", "", text.strip(" .,\"\u201c\u201d"))
    return " ".join(re.findall(r"[^\W_]+", text))


def settle_depth(raw_items: object, record: dict) -> tuple[str, list[str]]:
    """("some" or "none", the record's own wording of what shows it). A title
    the model quoted counts only when it is a real row: an activity, an award,
    or a course not merely planned. One activity or award is enough, or two
    courses; grades and scores never count. Nothing is kept for "none"."""
    record = record if isinstance(record, dict) else {}
    work: dict[str, str] = {}
    courses: dict[str, str] = {}
    for table in ("activities", "awards"):
        for row in record.get(table) if isinstance(record.get(table), list) else []:
            title = clean_text(row.get("title"), DEPTH_ITEM_CHARS) if isinstance(row, dict) else ""
            if not title or _ONLY_GRADES.search(_plain(title)):
                continue
            work.setdefault(_item_key(title), title)
            # The record is shown as a comma separated line, so "Founder, Ocean
            # Cleanup Club" can come back as one of its parts.
            for part in title.split(",") if "," in title else ():
                key = _item_key(part)
                if len(key) > 3 and not _vague(key):
                    work.setdefault(key, title)
    for row in record.get("courses") if isinstance(record.get("courses"), list) else []:
        if isinstance(row, dict) and not row.get("planned"):
            name = clean_text(row.get("name"), DEPTH_ITEM_CHARS)
            if name:
                courses.setdefault(_item_key(name), name)
    work.pop("", None)
    courses.pop("", None)

    did: list[str] = []
    took: list[str] = []
    for item in (raw_items if isinstance(raw_items, list) else [])[:40]:
        key = _item_key(item)
        if key in work and work[key] not in did:
            did.append(work[key])
        elif key not in work and key in courses and courses[key] not in took:
            took.append(courses[key])
    if not did and len(took) < 2:
        return "none", []
    kept = (did + took)[:DEPTH_ITEMS_MAX]
    while len(kept) > 1 and len(json.dumps(kept, ensure_ascii=False).encode("utf-8")) > DEPTH_ITEMS_BYTES:
        kept.pop()
    return "some", kept


# ── Departments and labs ─────────────────────────────────────────────────────

_UNIT_FILLER = frozenset("the of and for in at a an department dept departments division school college faculty program "
                         "programme unit section office".split())
_LAB_FILLER = frozenset("the of and for in at a an lab labs laboratory laboratories group research team dr prof "
                        "professor".split())


# One field under two names.
_SAME_FIELD = {"mathematic": "math", "maths": "math", "statistic": "stat", "cs": "computer science", "econ": "economic",
               "psych": "psychology", "bio": "biology", "chem": "chemistry"}


def _singular(word: str) -> str:
    return word[:-1] if len(word) > 4 and word.endswith("s") and not word.endswith("ss") else word


def _key_words(text, filler: frozenset) -> str:
    words = _words(text, TITLE_READ)
    kept = [_singular(w) for w in words if w not in filler]
    return " ".join(kept or words)


_A_DEPARTMENT = re.compile(r"\b(?:department|dept)\b", re.IGNORECASE)
_A_UNIT = re.compile(r"\b(?:division|program|programme|section|center|centre|lab|laboratory)\b", re.IGNORECASE)
_A_SCHOOL = re.compile(r"\b(?:school|college|faculty|university|institute)\b", re.IGNORECASE)


def _unit_part(unit) -> str:
    """The part of a unit's name that says which department: "Department of
    Neurology" of "School of Medicine, Department of Neurology", and the
    whole without what is in brackets when it has one part."""
    text = re.sub(r"\([^()]{0,200}\)", " ", unit[:TITLE_READ] if isinstance(unit, str) else "")
    parts = [p.strip() for p in text.split(",") if p.strip()]
    for kind in (_A_DEPARTMENT, _A_UNIT):
        for part in parts:
            if kind.search(part):
                return part
    # "School of Engineering, Civil", but not "Biology, University of X".
    plain = [p for p in parts if not _A_SCHOOL.search(p)]
    return (plain or parts or [""])[0]


def _domain(value) -> str:
    return value.strip().lower() if isinstance(value, str) else ""


def unit_key(org_domain: str, unit: str) -> str:
    """One key per department: "Department of Biology", "Biology Dept" and
    "Biology" at one organization are the same. With no unit the organization
    itself is the one department."""
    words = _key_words(_unit_part(unit), _UNIT_FILLER).split()
    return f"{_domain(org_domain)}|{' '.join(_SAME_FIELD.get(w, w) for w in words)}"


def _lab_name(lab) -> str:
    """"Dr. Wu's Lab" without the possessive, which would make it another lab
    than "Wu Lab"."""
    return re.sub(r"['\u2018\u2019`]s\b", "", lab[:TITLE_READ]) if isinstance(lab, str) else ""


def lab_key(org_domain: str, lab: str) -> str:
    """One key per lab ("The Lee Lab" and "Lee Research Group" are the same),
    or "" when there is no lab."""
    words = _key_words(_lab_name(lab), _LAB_FILLER)
    return f"{_domain(org_domain)}|{words}" if words else ""


def _lab_parts(candidate: dict) -> tuple[str, str, set[str], str, str]:
    """(domain, lab key, the lab's words, their last name, their department's
    key or "")."""
    domain = _domain(candidate.get("org_domain"))
    lab, unit = _lab_name(candidate.get("lab")), candidate.get("unit")
    return (domain, lab_key(domain, lab), {w for w in _words(lab, TITLE_READ) if w not in _LAB_FILLER},
            last_name(candidate.get("name")), unit_key(domain, unit) if isinstance(unit, str) and unit.strip() else "")


def same_lab(a: dict, b: dict) -> bool:
    """Two people of one lab: the same lab by name, or one's lab carries the
    other's last name, at one organization. A shared last name says nothing
    when they are known to be in two departments (a Smith in History, the
    Smith Lab in Chemistry)."""
    domain_a, key_a, words_a, last_a, unit_a = _lab_parts(a)
    domain_b, key_b, words_b, last_b, unit_b = _lab_parts(b)
    if not domain_a or domain_a != domain_b:
        return False
    if key_a and key_a == key_b:
        return True
    apart = bool(unit_a and unit_b and unit_a != unit_b)
    return not apart and bool((last_b and last_b in words_a) or (last_a and last_a in words_b))


def cap_labs(candidates: list[dict]) -> list[dict]:
    """The list with PER_LAB people per lab (same_lab), the first of each:
    the list is already in rank order."""
    kept: list[dict] = []
    labs: Counter = Counter()                               # lab keys kept
    words: dict[tuple, Counter] = defaultdict(Counter)      # (domain, a word of a kept lab) -> departments
    names: dict[tuple, Counter] = defaultdict(Counter)      # (domain, a kept person's last name) -> departments

    def near(units: Counter, unit: str) -> int:
        """Of these, the ones that may be in this department."""
        return sum(units.values()) if not unit else units[unit] + units[""]

    for candidate in candidates:
        domain, key, lab_words, last, unit = _lab_parts(candidate)
        if domain:
            seen = [labs[key]] if key else []
            seen += [near(names[(domain, w)], unit) for w in lab_words if (domain, w) in names]
            if last and (domain, last) in words:
                seen.append(near(words[(domain, last)], unit))
            if seen and max(seen) >= PER_LAB:
                continue
            if key:
                labs[key] += 1
            for w in lab_words:
                words[(domain, w)][unit] += 1
            if last:
                names[(domain, last)][unit] += 1
        kept.append(candidate)
    return kept


def _department(candidate: dict) -> str:
    key = candidate.get("unit_key")
    return key if isinstance(key, str) and key else unit_key(candidate.get("org_domain"), candidate.get("unit"))


def _index(candidate: dict, position: int) -> int:
    index = candidate.get("index")
    return index if isinstance(index, int) and not isinstance(index, bool) else position


def default_picks(candidates: list[dict], limit: int) -> list[int]:
    """Who starts ticked: in list order, PER_DEPARTMENT per department, at
    most `limit`. The candidates' own indexes."""
    out: list[int] = []
    taken: Counter = Counter()
    for position, candidate in enumerate(candidates):
        if len(out) >= limit:
            break
        department = _department(candidate)
        if taken[department] < PER_DEPARTMENT:
            taken[department] += 1
            out.append(_index(candidate, position))
    return out


def over_department(candidates: list[dict], indexes: Iterable[int]) -> list[int]:
    """The picks past PER_DEPARTMENT in one department, in the order given.
    An index that is nobody's is ignored (the caller has checked them)."""
    by_index = {_index(c, n): c for n, c in enumerate(candidates)}
    taken: Counter = Counter()
    over: list[int] = []
    for index in indexes:
        candidate = by_index.get(index)
        if candidate is None:
            continue
        department = _department(candidate)
        taken[department] += 1
        if taken[department] > PER_DEPARTMENT:
            over.append(index)
    return over


# ── Drafts that read alike ───────────────────────────────────────────────────

_GREETING = re.compile(r"\s*(?:dear|hi|hello|good (?:morning|afternoon|evening))\b[^\n,:]{0,120}[,:\n]", re.IGNORECASE)
_SIGN_OFF_WORDS = 5


def _body_words(body) -> list[str]:
    """An email's words between the greeting and the sign off."""
    text = body[:TEXT_READ] if isinstance(body, str) else ""
    greeting = _GREETING.match(text)
    if greeting:
        text = text[greeting.end():]
    lines = [line for line in text.split("\n") if line.strip()]
    for _ in range(3):                  # "Thank you for your time," then "Ada", perhaps with a line between
        if len(lines) > 1 and len(lines[-1].split()) <= _SIGN_OFF_WORDS and not lines[-1].rstrip().endswith("?"):
            lines.pop()
    return _words("\n".join(lines))


def _runs(words: list[str]) -> set[tuple]:
    return {tuple(words[i:i + SHINGLE]) for i in range(len(words) - SHINGLE + 1)}


def shared_flags(bodies: dict[str, str], *, ignore: str = "") -> dict[str, float]:
    """{id: share} for each email that reads too much like another in the
    batch: the largest share of its SHINGLE-word runs that are also in one
    other body, when that is SHARED_FLAG or more. Greetings and sign offs are
    left out, and so is any run in `ignore` (words every email may share)."""
    common = _runs(_words(ignore))
    runs = {key: _runs(_body_words(body)) - common for key, body in bodies.items()}
    holders: dict[tuple, list[str]] = defaultdict(list)
    for key, mine in runs.items():
        for run in mine:
            holders[run].append(key)
    shared: dict[str, Counter] = {key: Counter() for key in runs}
    for keys in holders.values():
        if len(keys) > 1:
            for key in keys:
                shared[key].update(keys)
    out: dict[str, float] = {}
    for key, mine in runs.items():
        most = max((n for other, n in shared[key].items() if other != key), default=0)
        if mine and most / len(mine) >= SHARED_FLAG:
            out[key] = round(most / len(mine), 3)
    return out


def spread(items: list, key: Callable) -> list:
    """The same items with no two neighbours sharing a key, whenever any order
    does that; otherwise the ones that cannot be kept apart come last. The
    largest group is drawn from first, and ties keep the list's own order."""
    groups: dict = {}
    for position, item in enumerate(items):
        groups.setdefault(key(item), []).append((position, item))
    heap = [(-len(group), group[0][0], n) for n, group in enumerate(groups.values())]
    queues = [list(reversed(group)) for group in groups.values()]
    heapq.heapify(heap)
    out: list = []
    held = None                         # the group just drawn from waits one turn
    while heap or held:
        if not heap:
            out += [item for _, item in reversed(queues[held[2]])]
            break
        count, _, n = heapq.heappop(heap)
        out.append(queues[n].pop()[1])
        if held:
            heapq.heappush(heap, held)
        held = (count + 1, queues[n][-1][0], n) if queues[n] else None
    return out
