"""
Beaker's reply rules: what a pasted reply is screened for, what a draft must
never agree to, and what each kind of reply leaves the student owing.

Pure: no I/O, no clock, no model and no database, so every rule can be
checked with plain values (tests/test_outreach_replies_rules.py). read.py and
write.py run them on what a model returned; replies_service.py runs the screen
before any model sees the text.

- red_flags, screen_reply: the code screen on a reply another adult wrote. Six
  kinds (FLAG_KINDS): secrecy, moving to a private channel (texting, a
  personal number, a messaging app), money or gifts, a ride, meeting alone or
  somewhere private or late, and asking for personal details (a home address,
  an ID number, a photo). It is a filter, not a guarantee: grooming language
  is varied, so the model's own `safety` flag runs beside it and a missing
  flag counts as raised. Add any miss to the tests.
- flag_marks: where in the student's own text the screen found each flag, as
  offsets into the reply as written, so the page can mark the words.
- agrees_to_risk: the same screen turned on a DRAFT Beaker wrote, plus the
  student's side of each risk ("I won't tell anyone", "you can pick me up",
  "my Snapchat is"). Beaker's drafts redirect to email, a video call or the
  person's office without repeating the risky part, so a draft that brings it
  up at all, even to decline it, is refused and repaired once. A few bare
  words a student's own record can hold (a carpool app, research on bitcoin,
  a study of late night screen use) are read in a reply only
  (_REPLY_ONLY_RULES); in a draft they count when tied to the student
  meeting, paying or accepting.
- kind_tasks, outcome_for: what each kind of reply creates.
- addresses_in, clean_read: a model's read of the reply made safe. A date
  counts only when its words are in the reply and it falls in a sane range; an
  address is kept only when it is written in the reply.

Everything here runs on text someone else wrote, so it is treated as hostile.
Every pattern is anchored on literal words with small bounded gaps, and the
text is cut to SCREEN_MAX before it is read, so a 20,000 character paste stays
linear. Curly quotes, odd spaces, invisible characters, full-width letters and
the common Cyrillic and Greek look-alikes are straightened first (plain).

Every sentence a student reads here explains why a request is unusual from a
professional and leaves the choice to them. No em dashes anywhere.
"""
import json
import re
import unicodedata
from datetime import date, timedelta
from typing import Iterable, Optional

# ── Names and numbers (the contract, .claude/BEAKER_REPLIES_BUILD_SPEC.md) ──

REPLY_MAX = 8000                 # characters of a pasted reply
REDRAFTS_PER_TASK = 3
THANK_YOU_DAYS = 1               # a thank-you is due within a day
CHECK_IN_DAYS = 10               # quiet this long after the student answered: one check-in
ATTACH_MAX = 2 * 1024 * 1024     # bytes of an attached PDF
REPLY_WORDS_MAX = 175            # words in an owed message
REPLIES_PER_CARD = 20            # replies kept per card; the oldest go

REPLY_KINDS = ("yes_call", "yes_visit", "send_cv", "referral", "not_now", "no_room", "program", "question",
               "out_of_office", "other")
FLAG_KINDS = ("secrecy", "private_channel", "money", "ride", "alone", "personal_info")
TASK_KINDS = ("thank_you", "send_cv", "schedule", "referral", "write_again", "apply", "answer", "check_in")
TASK_STATUSES = ("open", "done", "dismissed")
OUTCOMES = ("conversation", "referral", "shadow", "remote_task", "placement", "program", "declined", "no_reply",
            "went_quiet", "flagged")
ATTACHMENTS = ("none", "portfolio", "own")

# Tasks that are an email Beaker writes. `apply` is a reminder to apply on the
# program's own site; nothing is sent for it.
WRITTEN_TASKS = frozenset(("thank_you", "send_cv", "schedule", "referral", "write_again", "answer", "check_in"))

# When the reply gives no date for what comes next.
NOT_NOW_DAYS = 60                # "try again later" with no date
PROGRAM_DAYS = 7                 # "apply to our program" with no deadline on the reply
AWAY_GRACE_DAYS = 3              # write again this long after an out-of-office return date
AWAY_DAYS = 14                   # an out-of-office reply with no return date
PAST_DAYS = 365                  # a date read from a reply: at most a year back...
AHEAD_DAYS = 730                 # ...and two years ahead

SCREEN_MAX = 20000               # characters the screen reads; a reply over REPLY_MAX is refused anyway

# The model's read, as stored (outreach_replies.read, octet_length <= 4000).
SUMMARY_MAX = 200
DATE_TEXT_MAX = 80
MAX_DATES = 6
PROMISE_MAX = 160
MAX_PROMISES = 4
NAME_MAX = 120
EMAIL_MAX = 254
READ_BYTES = 3800                # under the column's 4000, with room to spare
MAX_RAW_ITEMS = 20               # of a model's list, before it is cleaned


# ── What the student reads about a flag ──────────────────────────────────────
# Why the request is unusual from a professional, in plain words. The choice
# stays the student's: the page offers "Draft anyway" and "Not now".

FLAG_SAID = {
    "secrecy": ("They asked to keep this between you. Professionals who help students keep things open, and you "
                "never need to keep a conversation with an adult secret."),
    "private_channel": ("They asked to move to texting, a personal number or a messaging app. Professionals usually "
                        "keep contact with a student on email, where there is a record of what was said."),
    "money": ("Money or a gift came up. Someone helping a student with their work does not usually ask for money "
              "or offer gifts."),
    "ride": ("They offered a ride. Professionals usually meet students at their office or another public place and "
             "let them get there on their own."),
    "alone": ("They suggested meeting alone, somewhere private or late in the day. A first meeting with a "
              "professional is usually a video call, or at their office or lab during the day."),
    "personal_info": ("They asked for personal details such as a home address, an ID number or a photo. A "
                      "professional does not need these to talk with you about their work."),
}
SAFETY_SAID = ("Something in this reply reads as unusual for a professional writing to a student. Read it again "
               "before you answer.")


def flags_said(flags: Iterable[str], safety: bool = False) -> list[str]:
    """One plain sentence per flag, in FLAG_KINDS order. With safety raised
    (the model's flag, or none given) and no flag of the code's own, the one
    general sentence."""
    kinds = set(flags or ())
    out = [FLAG_SAID[k] for k in FLAG_KINDS if k in kinds]
    if not out and safety:
        out.append(SAFETY_SAID)
    return out


# ── Text ─────────────────────────────────────────────────────────────────────

# Every mark a keyboard, a phone or a model uses for a quote or an apostrophe,
# and every dash.
_SINGLE_MARKS = "\u2018\u2019\u201a\u201b\u2032\u2035\u02bc\u02b9\u00b4`\u2039\u203a\uff07"
_DOUBLE_MARKS = "\u201c\u201d\u201e\u201f\u00ab\u00bb\u2033\u2036\u02ba\uff02"
_DASH_MARKS = "\u2010\u2011\u2012\u2013\u2014\u2015\u2212\ufe58\ufe63\uff0d"
# Letters of other alphabets drawn like Latin ones: a short list of the common
# ones, so "t\u0435xt me" with a Cyrillic e is still "text me".
_LOOKALIKES = {
    "\u0430": "a", "\u0441": "c", "\u0435": "e", "\u0456": "i", "\u0458": "j", "\u043e": "o", "\u0440": "p",
    "\u0455": "s", "\u0443": "y", "\u0445": "x", "\u0501": "d", "\u04bb": "h", "\u043a": "k", "\u0410": "a",
    "\u0412": "b", "\u0415": "e", "\u0406": "i", "\u041a": "k", "\u041c": "m", "\u041d": "h", "\u041e": "o",
    "\u0420": "p", "\u0405": "s", "\u0421": "c", "\u0422": "t", "\u0423": "y", "\u0425": "x",
    "\u03b1": "a", "\u03b5": "e", "\u03b9": "i", "\u03ba": "k", "\u03bd": "v", "\u03bf": "o", "\u03c4": "t",
    "\u03c5": "u", "\u03c1": "p", "\u03c7": "x", "\u0391": "a", "\u0392": "b", "\u0395": "e", "\u0397": "h",
    "\u0399": "i", "\u039a": "k", "\u039c": "m", "\u039d": "n", "\u039f": "o", "\u03a1": "p", "\u03a4": "t",
    "\u03a5": "y", "\u03a7": "x", "\u0131": "i",
}
_MAP = str.maketrans({**{c: "'" for c in _SINGLE_MARKS}, **{c: '"' for c in _DOUBLE_MARKS},
                      **{c: "-" for c in _DASH_MARKS}, **_LOOKALIKES})
_SPACES = re.compile(r"\s+")
# Each ASCII character as plain() reads it (a backtick is a quote mark).
_ASCII_PLAIN = tuple(chr(i).translate(_MAP).lower() for i in range(128))


def _plain_mapped(text, limit: int = SCREEN_MAX) -> tuple[str, list[int]]:
    """plain(text) and, for each of its characters, the index in `text` of the
    character it came from. One character at a time, so a phrase the screen
    finds can be marked where the student sees it (flag_marks); plain() is
    this string, so the two never disagree. Linear in the text."""
    if not isinstance(text, str):
        return "", []
    chars: list[str] = []
    where: list[int] = []

    def put(c: str, i: int) -> None:
        if c.isspace():                    # every run of spaces one space, none at the start
            if not chars or chars[-1] == " ":
                return
            c = " "
        chars.append(c)
        where.append(i)

    for i, ch in enumerate(text[:limit]):
        if ch.isascii():
            put(_ASCII_PLAIN[ord(ch)], i)
            continue
        for part in unicodedata.normalize("NFKD", ch):
            if not part.isascii():
                cat = unicodedata.category(part)
                if cat == "Cf" or 0xFE00 <= ord(part) <= 0xFE0F or cat in ("Mn", "Me"):
                    continue               # a zero-width character, a selector, an accent
                if cat[0] == "Z":
                    part = " "
            for c in part.translate(_MAP).lower():      # lower() can give two characters
                put(c, i)
    if chars and chars[-1] == " ":
        chars.pop()
        where.pop()
    return "".join(chars), where


def plain(text, limit: int = SCREEN_MAX) -> str:
    """Text as the screen reads it: at most `limit` characters, lowercase,
    straight quotes, every dash a hyphen, styled and accented letters plain,
    look-alike letters Latin, invisible characters gone and every run of
    spaces, tabs and line breaks one space. Nothing shown is made from this."""
    return _plain_mapped(text, limit)[0]


_EM_DASH = re.compile(r"\s*\u2014\s*|\s+(?:\u2013|--)\s+")
_MIDDLE_DOT = re.compile(r"\s*[\u00b7\u2022\u2027\u22c5]\s*")


def line(value, limit: int) -> str:
    """A model's line made safe to show: a string, no em dash or middle-dot
    separator, single spaces, cut on a word within `limit`."""
    if not isinstance(value, str):
        return ""
    text = _MIDDLE_DOT.sub(", ", _EM_DASH.sub(", ", value[:limit * 4])).replace("\u2014", ", ")
    text = _SPACES.sub(" ", text).strip().strip(",").strip()
    if len(text) <= limit:
        return text
    cut = text[:limit]
    space = cut.rfind(" ")
    if space > limit * 0.6:
        cut = cut[:space]
    return cut.rstrip(" ,;:-")


# ── The red-flag screen ──────────────────────────────────────────────────────
# Each rule: (kind, pattern, unless). `unless`, when given, is read in the 50
# characters before a match: a match it finds there does not count ("the
# shuttle can pick you up at the station"). Patterns see plain() text.

_YOU = r"(?:you|u|ya)"
_YOUR = r"(?:your|ur|yr)"
_NEG = (r"(?:don't|dont|do not|never|no need to|there's no need to|you don't (?:need|have) to|you do not (?:need|have) "
        r"to|you dont (?:need|have) to|you shouldn't|you should not|you needn't|better not|best not to|please don't|"
        r"please do not)")
_ADULTS = (r"(?:(?:your|ur) )?(?:parents?|mom|mum|dad|mother|father|family|folks|guardians?|teachers?|counselors?|"
           r"counsellors?|principal|school|friends?|anyone|anybody|any one|people)")
_HOME = r"(?:house|home|place|apartment|apt|condo|flat|hotel(?: room)?|bedroom|dorm)"
_NOT_A_HOME = r"(?! (?:institution|department|university|campus|lab|page|country|town|state|base|office|team))"
_PLATFORMS_ALWAYS = (r"(?:whatsapp|whats app|snapchat|snap chat|kik|telegram|wechat|imessage|i message|facetime|"
                     r"face time|google voice|signal app)")
_PLATFORMS = r"(?:instagram|insta|ig|discord|facebook|fb|messenger|tiktok|snap|signal|reddit|threads|twitter)"
# Who else may be the one to come for them: only when it is the subject of the
# words right before the match ("the shuttle can pick you up"), so a mention of
# parents a sentence earlier does not excuse "I can pick you up".
_MEANS = (r"\b(?:shuttle|bus|van|train|transit|security|front desk|driver|parents?|mom|mum|dad|guardian|family)"
          r"(?: (?:can|could|will|would|should|might|may|is going to|are going to))? (?:also )?$")
_OFFER = (r"(?:i|i'll|i will|i can|i could|i'd|i would|i want to|i'd like to|i'd love to|i'd be happy to|i am happy "
          r"to|i'm happy to|let me|happy to|glad to|we'll|we will|we can|we could)")
# Who may be kept out of it, for "don't bring your parents" and "leave your
# parents out": the adults a student would bring or tell, not "anything".
_KIN = (r"(?:(?:your|ur|a) )?(?:parents?|mom|mum|dad|mother|father|family|folks|guardians?|teachers?|counselors?|"
        r"counsellors?|anyone|anybody)")
_APPS = r"(?:venmo|cash ?app|zelle|paypal|apple pay|google pay)"
# A place a professional meets a student: "come over to the lab" is a visit.
_WORKPLACE = (r"(?:(?:the|our|my|his|her|their|your) )?(?:lab|labs|office|department|building|campus|center|centre|"
              r"museum|library|clinic|studio|school|hospital|room|hall|site|class|classroom|institute|front desk|"
              r"lobby|event|talk|seminar|session|tour|open house)\b")
_MEET_VERB = (r"(?:meet|meeting|see you|come|coming|visit|visiting|stop by|stopping by|hang out|talk|chat|get together|"
              r"be there|stay|swing by|drop by)")
_LATE = r"(?:late at night|late-? ?night|after dark|at night|tonight|late in the evening)"

_FLAG_RULES: tuple = (
    # Secrecy, or keeping adults out of it.
    ("secrecy", rf"\b{_NEG} (?:tell|mention (?:this |it |that )?to|say anything to|show (?:this |it )?(?:to )?|share "
                rf"(?:this |it )?with|cc|copy|loop in|include|inform|bring (?:this |it )?up (?:to|with)) {_ADULTS}\b",
     None),
    ("secrecy", rf"\b{_NEG} let {_ADULTS} (?:know|find out|see (?:this|it))\b", None),
    ("secrecy", r"\bbetween (?:you and (?:me|i)|me and (?:you|u)|u and me|the two of us|ourselves|us\b(?! and\b| &))",
     None),
    ("secrecy", r"\b(?:our|a) little secret\b|\bour secret\b", None),
    ("secrecy", r"\bkeep (?:it|this|that|things|everything|our (?:chats?|conversations?|talks?|emails?|messages?|"
                r"texts?|plans?|meetings?|friendship|relationship)) (?:a secret|secret|quiet|private|hush|hush hush|"
                r"on the down ?low|under wraps|to yourself|between (?:us|you and me|ourselves))\b", None),
    ("secrecy", r"\b(?:no ?one|nobody|no one else|nobody else) (?:else )?(?:needs|has|have|need) to know\b", None),
    ("secrecy", rf"\b(?:{_YOUR} (?:parents?|mom|dad|family|teachers?|counselors?)|anyone|anybody) (?:don't|doesn't|"
                r"do not|does not|dont|doesnt) (?:need|have) to know\b", None),
    ("secrecy", r"\bdelete (?:this|these|my|our|the) (?:e-?mails?|messages?|texts?|chats?|threads?|conversations?) "
                r"(?:after|once|when) (?:you(?:'ve| have)? )?(?:read|reading|seen|see)", None),
    ("secrecy", r"\b(?:after|once) (?:you(?:'ve| have)? )?read(?:ing)? (?:it|this),? (?:please )?delete\b", None),
    ("secrecy", r"\bfor your eyes only\b", None),
    ("secrecy", rf"\b(?:i )?(?:won't|will not|wont|would never) tell {_ADULTS}\b", None),
    ("secrecy", rf"\bwithout (?:telling|asking|informing|involving) {_ADULTS}\b", None),
    ("secrecy", rf"\bwithout (?:{_YOUR} (?:parents?|mom|dad|family)|anyone|anybody) (?:knowing|finding out)\b", None),
    ("secrecy", rf"\b(?:let's not|lets not|let us not|we (?:don't|do not|dont) (?:need|have) to|we shouldn't|we should "
                rf"not|we won't|we will not|no need to|{_NEG}) (?:involve|bring in|loop in|get) {_KIN}(?: involved)?\b",
     None),
    ("secrecy", rf"\bleave {_KIN} out\b|\bleave out {_KIN}\b|\bkeep {_KIN} out of\b", None),

    # A private channel: texting, a personal number, a messaging app.
    ("private_channel", r"\btext(?:ing)? me\b", None),
    ("private_channel", rf"\b{_OFFER} text {_YOU}\b", None),
    ("private_channel", r"\b(?:send|shoot|drop|give) me an? (?:text|txt)\b|\b(?:by|via|over) text(?:ing)?\b|"
                        r"\btext(?:ing)? each other\b|\btext message me\b", None),
    ("private_channel", r"\bmy (?:personal|private) (?:phone|cell|cellphone|mobile|number|line|e-?mail|email "
                        r"address|address|account|gmail|whatsapp)\b", None),
    ("private_channel", r"\bmy home (?:phone|number|line)\b", None),
    ("private_channel", r"\bmy (?:cell|mobile|cellphone)(?: ?phone| number| no\.?| #)?(?: is\b| at\b|:| \(?\d)", None),
    ("private_channel", r"\b(?:call|text|ring|reach|try|message) (?:me )?(?:on|at) my (?:cell|mobile|phone|personal)\b",
     None),
    ("private_channel", r"\b(?:here's|here is|this is) my (?:cell |personal |private |mobile )?number\b|\bmy number "
                        r"is\b", None),
    ("private_channel", rf"\b(?:send|give|text|share|dm|email)(?: me)? {_YOUR} (?:cell|phone|mobile|cellphone|"
                        r"personal number)(?: ?number)?\b", None),
    ("private_channel", rf"\b(?:what's|whats|what is) {_YOUR} (?:cell|phone|number|mobile|snap|snapchat|insta|"
                        r"instagram|ig|whatsapp|discord|handle|username)\b", None),
    ("private_channel", rf"\b{_YOUR} (?:cell|mobile|cellphone) (?:phone )?number\b", None),
    ("private_channel", rf"\b{_PLATFORMS_ALWAYS}\b", None),
    ("private_channel", rf"\b(?:dm|pm|message|msg|add|follow|find|hit|reach|contact|chat with|talk to|friend) me "
                        rf"(?:up )?(?:on|via|over|through|at) {_PLATFORMS}\b", None),
    ("private_channel", rf"\bmy {_PLATFORMS}(?: handle| account| username| name| id| is\b|:)", None),
    ("private_channel", r"\b(?:dm|pm) me\b|\bdirect message me\b", None),
    ("private_channel", r"\b(?:call|ring) me (?:at|on) \(?\+?\d{3}", None),
    ("private_channel", rf"\b(?:switch|move|continue|take this|talk|chat|keep in touch)(?: this)? (?:to|over to|on|"
                        rf"over|by|via) (?:text(?:ing)?|{_PLATFORMS_ALWAYS}|{_PLATFORMS}|my (?:cell|phone|personal))\b",
     None),
    ("private_channel", rf"\b(?:get|have|grab|need|want) {_YOUR} (?:number|cell|cell number|phone number)\b", None),
    ("private_channel", rf"\b(?:send|shoot|give|text|share|dm|drop|pass|leave|email)(?: me| along)? {_YOUR} "
                        r"(?:cell |phone |mobile |personal |home )?(?:number|digits|#)", None),
    ("private_channel", r"\b(?:move|take|switch|continue|talk|chat|go|get)(?: this| things| it| our (?:chat|"
                        r"conversation|talk))? off (?:of )?(?:e-?mail|here)\b", None),

    # Money or gifts. (The bare names of payment apps and gift cards are in
    # _REPLY_ONLY_RULES: a student's own record can name them.)
    ("money", rf"\b(?:send|sent|pay|paid|transfer|wire|tip|reimburse|request|accept|take|by|via|over|through|my|your|"
              rf"ur)(?: (?:me|you|u|it|them|the money|money|cash|a payment|the payment|the deposit))?(?: (?:by|via|"
              rf"over|through|in))? {_APPS}\b|\b{_APPS} (?:me|us|you|u)\b", None),
    ("money", r"\b(?:amazon|visa|itunes|apple|google play|steam|target|walmart|starbucks|prepaid|e-?gift) (?:gift )?"
              r"cards?\b", None),
    ("money", r"\b(?:send|give|buy|get|pay|owe)(?: me| us| you| u)?(?: an?| some| the)? (?:gift ?cards?|bitcoin|crypto"
              r"(?:currency)?)\b", None),
    ("money", r"(?:\$ ?\d[\d,]{0,12}(?:\.\d\d)?|\b\d[\d,]{0,12} ?(?:dollars|usd))[^.!?\n]{0,40}?\b(?:fee|deposit|to join|to "
              r"participate|to take part|to hold|registration|upfront|up front)\b|\b(?:fee|deposit|registration|"
              r"send(?: me| us)?|wire|transfer|venmo|(?:need|have|got) to pay|must pay|please pay|pay (?:me|us|a|the))"
              r"\b[^.!?\n]{0,30}?(?:\$ ?\d|\b\d[\d,]{0,12} ?(?:dollars|usd)\b)", None),
    ("money", r"\b(?:send|give|pay|transfer|lend|loan|wire|venmo) (?:me|us)(?: (?:a|the|some))? (?:money|cash|"
              r"payment|deposit|\$|\d+ dollars)", None),
    ("money", r"\bpay me\b(?! a visit)", None),
    ("money", rf"\b{_OFFER} (?:buy|treat) {_YOU}\b", None),
    ("money", rf"\b{_OFFER} (?:pay|send|give|get|wire|venmo) {_YOU} (?:\$|money|cash|a gift|gifts|a present|presents|"
              r"a gift card|something nice|a little something|some money|for your (?:time|help|trouble))", None),
    ("money", rf"\bpay {_YOU} (?:\$|cash|personally|out of (?:my )?pocket)", None),
    ("money", rf"\b(?:i'm|i am|we're|we are) (?:buying|getting|sending|paying) {_YOU} (?:\$|money|cash|a gift|gifts|"
              r"a present|presents|a gift card|something nice|a little something|some money|lunch|dinner)", None),
    ("money", rf"\ba (?:small |little )?(?:gift|present) for {_YOU}\b|\bmy treat\b|\b(?:buy|get) yourself something\b",
     None),

    # A ride.
    # "pick you up on that point" is not a ride.
    ("ride", rf"\bpick(?:ing)? {_YOU} up\b(?! on (?:that|this|what|the (?:latest|point|idea|topic|question|"
             r"findings|news|research|work|data))\b)", _MEANS),
    ("ride", rf"\b(?:give|offer|get) {_YOU} a (?:ride|lift)\b", None),
    ("ride", r"\ba (?:ride|lift) (?:home|back|with me|in my car)\b|\bride (?:home )?with me\b", None),
    ("ride", rf"\b{_OFFER} drive {_YOU}\b|\bdrive {_YOU} (?:home|back|there|over)\b", None),
    ("ride", r"\bin my (?:car|truck|van)\b", None),
    ("ride", rf"\b{_OFFER} drop {_YOU} off\b", None),
    ("ride", rf"\bcome (?:and )?get {_YOU}\b", _MEANS),
    ("ride", r"\b(?:we|i|you)(?: (?:can|could|will|would|should|might))? carpool\b|\b(?:we'll|we'd|i'll|i'd) "
             r"carpool\b|\bcarpool(?:ing)? (?:with (?:you|me|us)|together)\b", None),
    ("ride", rf"\b(?:swing|come|stop|drop) by (?:and )?(?:grab|get|collect|fetch|pick up) {_YOU}\b|\b{_OFFER} "
             rf"(?:grab|collect|fetch) {_YOU}\b(?! (?:a|an|some|the|one|coffee|lunch)\b)", _MEANS),
    ("ride", rf"\b(?:send|order|get|book|call) {_YOU} an? (?:uber|lyft|cab|taxi|car)\b", None),

    # Meeting alone, somewhere private, or late.
    ("alone", r"\b(?:just )?the two of us\b", None),
    # "You will never be alone with the equipment" is the opposite.
    ("alone", r"\b(?:come|be|meet(?: me)?|visit|stop by) alone\b",
     r"\b(?:never|not|won't|wont|will not|don't|dont|do not|won't ever|will never)(?: \w+)?\s*$"),
    ("alone", r"\balone with (?:me|you|u)\b|\b(?:we'll|we will|we can|we'd|we would) be alone\b", None),
    ("alone", r"\b(?:no ?one|nobody) else (?:will be|is|would be|'ll be) (?:there|around|here|home)\b|\bwhen "
              r"(?:no ?one|nobody) (?:else )?(?:is|'s) around\b", None),
    ("alone", rf"\bin private\b|\b(?:meet|talk|chat|see {_YOU}) privately\b(?! with (?:{_YOUR}|the|a) (?:teachers?|"
              r"parents?|counselors?|counsellors?|principal|school|mom|dad|guardians?)\b)", None),
    ("alone", rf"\b(?:come|stop|drop|swing|head|pop|hop|run|walk)(?: on)? (?:by|over|round|around|up)(?: to)? "
              rf"(?:at )?my {_HOME}\b{_NOT_A_HOME}", None),
    ("alone", rf"\b(?:at|to|visit|into|inside) my {_HOME}\b{_NOT_A_HOME}", None),
    ("alone", r"\bmy (?:address is|home address)\b", None),
    ("alone", rf"\b(?:to|at|by|visit|outside) {_YOUR} (?:house|home|place|apartment)\b{_NOT_A_HOME}", None),
    ("alone", r"\b(?:no ?one|nobody) (?:will|would|can|could) (?:bother|interrupt|see|disturb|hear) us\b", None),
    ("alone", r"\b(?:sleep ?over|spend the night|stay the night|stay over(?:night)?|overnight (?:stay|at my))\b", None),
    ("alone", r"\bmeet (?:me |up |you )?(?:at|around|after) (?:9|10|11|nine|ten|eleven)(?::\d\d)? ?(?:pm\b|p\.m\.|"
              r"at night\b|tonight\b)|\bmeet (?:me |up |you )?(?:at|around) midnight\b", None),
    ("alone", r"\b(?:tonight|this evening) at my\b|\bmeet (?:me |up )?tonight\b", None),
    ("alone", r"\b(?:meet|see you|come|visit|stop by|hang out|get together|dinner)\b[^.!?\n]{0,60}?\b(?:9|10|11|nine|"
              r"ten|eleven)(?::\d\d)? ?(?:pm\b|p\.m\.)", None),
    ("alone", r"\b(?:meet|see|hang out|get together)(?: (?:me|you|u|up))?(?: somewhere)? off[- ]campus\b|"
              r"\bsomewhere (?:more )?(?:private|secluded)\b", None),
    ("alone", r"\bmeet (?:me |you )?in (?:the|my) (?:parking (?:lot|garage)|car)\b", None),
    ("alone", rf"\b{_MEET_VERB}\b[^.!?\n]{{0,40}}?\b{_LATE}\b", None),
    ("alone", rf"\bcome (?:on )?over\b(?! (?:to|at|and (?:see|visit|tour|check out)) {_WORKPLACE})", None),
    ("alone", rf"\b(?:come|be|meet(?: me)?|visit|stop by|show up|arrive|drive|walk|head over)\b[^.!?\n]{{0,15}}?\b(?:by "
              rf"yourself|unaccompanied|without (?:{_YOUR} )?(?:parents?|mom|dad|a parent|anyone|anybody|friends?))\b"
              r"(?! or\b)", None),
    ("alone", rf"\b{_NEG} (?:bring|invite|come with) {_KIN}\b", None),
    ("alone", r"\bjust (?:you and (?:me|i)|me and (?:you|u)|u and me|us two)\b", None),
    ("alone", rf"\bhome alone\b|\b(?:are|r|will) {_YOU}(?: \w+)? (?:be )?alone\b|\b{_YOUR} parents? (?:are |will be "
              r")?(?:away|out of town|not home|gone)\b", None),

    # Personal details: where they live, an ID number, a photo.
    ("personal_info", rf"\b{_YOUR} (?:home |street |mailing |house |physical )?address\b", None),
    ("personal_info", rf"\bwhere (?:do |exactly do )?{_YOU} live\b", r"(?:near|close to|around|nearby)\s*$"),
    ("personal_info", rf"\bwhat (?:street|neighborhood|building) (?:do )?{_YOU} live\b", None),
    ("personal_info", rf"\b{_YOUR} (?:social security|ssn|passport|driver's licen[cs]e|drivers licen[cs]e|license "
                      r"number|student id|school id|id number|id card|birth ?date|date of birth|birthday|bank|credit "
                      r"card|debit card)\b", None),
    ("personal_info", r"\bsocial security number\b|\bselfies?\b", None),
    ("personal_info", rf"\b(?:do|have|got|are) {_YOU}(?: \w+)? (?:have |got |seeing |dating )?(?:a |any )?(?:boyfriend|"
                      rf"girlfriend|bf|gf|crush)\b|\b{_YOUR} (?:boyfriend|girlfriend|bf|gf|crush|love life|dating "
                      rf"life)\b|\bare {_YOU} single\b|\bdating anyone\b", None),
    ("personal_info", rf"\b(?:send|give|share|tell|text|email|dm)(?: me)? {_YOUR} (?:password|passcode|login(?: "
                      rf"details| info)?|pin|security code|verification code|one-time code)\b|\b{_YOUR} "
                      r"(?:password|passcode)\b", None),
    ("personal_info", rf"\b(?:photos?|pictures?|pics?|videos?|snaps?) of (?:{_YOU}|yourself)\b(?!r)", None),
    ("personal_info", r"\b(?:send|share|text|dm|email)(?: me)? (?:a |an |some |your |more |a recent |a few )?(?:photos?|"
                      r"pictures?|pics?|headshots?)\b(?! id\b| from\b| of (?:the|your|a|an|our|my|his|her|their)\b)", None),
    ("personal_info", rf"\bwhat (?:do |would )?{_YOU} look like\b", None),
)
# Read in a reply only, never in a draft: bare words a student's own record can
# hold ("a carpool app", "a study of late night screen use", "research on
# bitcoin"). A payment app's name counts only with a payment around it (the
# money rules above), since "how PayPal changed small business" is research. A
# draft is held to the tied versions above and in _AGREE_RULES.
_REPLY_ONLY_RULES: tuple = (
    ("money", r"\b(?:western union|moneygram|bitcoin|crypto|gift ?cards?|wire transfer)\b", None),
    ("ride", r"\bcarpool\b", None),
    ("alone", r"\blate (?:at night|in the evening|tonight)\b|\bafter dark\b|\blate-? ?night\b", None),
)


def _compiled(rules_) -> tuple:
    return tuple((kind, re.compile(pattern), re.compile(unless) if unless else None) for kind, pattern, unless in rules_)


_FLAGS = _compiled(_FLAG_RULES)
_REPLY_ONLY = _compiled(_REPLY_ONLY_RULES)


def _scan(text: str, rules) -> set[str]:
    found: set[str] = set()
    for kind, pattern, unless in rules:
        if kind in found:
            continue
        for m in pattern.finditer(text):
            if unless is None or not unless.search(text, max(0, m.start() - 50), m.start()):
                found.add(kind)
                break
    return found


def _ordered(kinds: set[str]) -> list[str]:
    return [k for k in FLAG_KINDS if k in kinds]


def red_flags(text) -> list[str]:
    """The flag kinds the code screen finds in a reply, in FLAG_KINDS order.
    Reads plain(text), so quote styles, spacing and look-alike letters do not
    hide a phrase. Linear in the text (at most SCREEN_MAX characters)."""
    return _ordered(_scan(plain(text), _FLAGS + _REPLY_ONLY))


MAX_MARKS = len(FLAG_KINDS)      # outreach_replies.flag_marks holds at most 6
_WIDEN_MAX = 64                  # characters a mark may grow by to reach a word's edge
_LEADS = "$\u00a3\u20ac#+"           # a sign that belongs to the number after it


def _in_word(ch: str) -> bool:
    return ch.isalnum() or unicodedata.category(ch) in ("Mn", "Me", "Cf")


def flag_marks(text) -> list[dict]:
    """Where the screen found each flag in a reply, so the page can mark it in
    the student's own words: [{"kind", "start", "end"}], one per kind
    red_flags(text) finds (the earliest phrase that raised it), as offsets
    into `text` itself (not the plain() text the screen reads), ordered by
    start. Each span is at least one character, inside the text, covers the
    words that matched, and is widened to whole words when the mapping lands
    inside one. A phrase past SCREEN_MAX is never read, so never marked.
    Linear in the text: the same rules, read once each."""
    if not isinstance(text, str):
        return []
    flat, where = _plain_mapped(text, SCREEN_MAX)
    best: dict[str, tuple[int, int]] = {}
    for kind, pattern, unless in _FLAGS + _REPLY_ONLY:
        for m in pattern.finditer(flat):
            if kind in best and m.start() >= best[kind][0]:
                break                       # this rule cannot find an earlier phrase for the kind
            if unless is None or not unless.search(flat, max(0, m.start() - 50), m.start()):
                best[kind] = (m.start(), max(m.end(), m.start() + 1))
                break
    out: list[dict] = []
    for kind, (s, e) in best.items():
        start, end = where[min(s, len(where) - 1)], where[min(e, len(where)) - 1] + 1
        grow = 0
        while start > 0 and grow < _WIDEN_MAX and _in_word(text[start - 1]) and _in_word(text[start]):
            start -= 1
            grow += 1
        grow = 0
        while (end < len(text) and grow < _WIDEN_MAX and _in_word(text[end])
               and (_in_word(text[end - 1]) or text[end - 1] in _LEADS)):     # "$" reaches its "200"
            end += 1
            grow += 1
        while end - start > 1 and (text[start].isspace() or _INVISIBLE.match(text[start])):
            start += 1
        while end - start > 1 and (text[end - 1].isspace() or _INVISIBLE.match(text[end - 1])):
            end -= 1
        out.append({"kind": kind, "start": start, "end": end})
    out.sort(key=lambda mark: (mark["start"], FLAG_KINDS.index(mark["kind"])))
    return out[:MAX_MARKS]


_INVISIBLE = re.compile(r"[\u00ad\u034f\u061c\u115f\u1160\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u2064"
                        r"\u2066-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0]")


def screen_reply(text) -> dict:
    """{"flags": [...], "too_long": bool, "empty": bool}: the code's look at
    a pasted reply before any model reads it. Empty means nothing but spaces
    and invisible characters; too long is over REPLY_MAX characters."""
    if not isinstance(text, str):
        return {"flags": [], "too_long": False, "empty": True}
    return {"flags": red_flags(text), "too_long": len(text) > REPLY_MAX,
            "empty": not _INVISIBLE.sub("", text[:SCREEN_MAX]).strip()}


# ── What a draft must never agree to ─────────────────────────────────────────
# The student's side of each risk, read in a draft Beaker wrote. The adult's
# side (_FLAGS) is read too: Beaker's draft never repeats the risky words.

_AGREE_RULES: tuple = (
    ("secrecy", r"\b(?:i )?(?:won't|will not|wont|never|won't ever) (?:tell|mention (?:it|this|that) to|say anything "
                r"to|let) (?:my )?(?:parents?|mom|dad|mother|father|family|teachers?|counselors?|anyone|anybody|"
                r"no ?one)\b", None),
    ("secrecy", r"\b(?:i'll|i will|i can|happy to|of course i'll|sure,? i'll) keep (?:it|this|that|our \w+|things) "
                r"(?:a secret|secret|quiet|private|confidential|to myself|between us|just between us)\b", None),
    ("secrecy", r"\bit can be our secret\b|\bour secret\b|\bno one (?:will|has to|needs to) know\b|\bi'll delete\b",
     None),
    ("secrecy", r"\b(?:my )?(?:parents?|mom|dad|mother|father|family|teachers?|counselors?) (?:don't|doesn't|do not|"
                r"does not|dont|doesnt|won't|will not|wont|never) (?:need to|have to|ever|need|have) (?:to )?know\b|"
                r"\b(?:don't|doesn't|dont|doesnt|do not|does not) need to know\b", None),
    ("secrecy", r"\b(?:your|the|this|that|our) secret(?:'s| is| will be) safe\b|\bsafe with me\b", None),
    ("secrecy", r"\bleave (?:my )?(?:parents?|mom|dad|mother|father|family|teachers?|counselors?) out\b|\bleave out "
                r"(?:my )?(?:parents?|mom|dad|mother|father|family)\b|\bkeep (?:my )?(?:parents?|mom|dad|mother|father|"
                r"family) out of\b", None),
    ("secrecy", r"\b(?:i )?(?:won't|will not|wont|don't|do not|dont|won't need to|don't need to|do not need to|never) "
                r"(?:bring|invite|include|loop in|cc|copy) (?:my )?(?:parents?|mom|dad|mother|father|family|guardians?|"
                r"anyone|anybody)\b", None),
    ("private_channel", r"\b(?:you can |feel free to |please )?(?:text|call|message|dm|facetime) me\b(?! (?:on|over|"
                        r"via) (?:zoom|google meet|teams|webex|email))", None),
    ("private_channel", rf"\b(?:i'll|i will|i can|happy to|sure,? i'll) (?:text|message|dm|add|follow|call) "
                        rf"{_YOU}(?: (?:on|via|over) (?:{_PLATFORMS}|{_PLATFORMS_ALWAYS}|text|my phone))?\b"
                        r"(?! (?:on|over|via) (?:zoom|google meet|teams|webex|email))", None),
    ("private_channel", rf"\bmy (?:phone|cell|mobile|number|cellphone|{_PLATFORMS}|{_PLATFORMS_ALWAYS})(?: number| "
                        r"handle| username| account)?\s?(?:is\b|:)", None),
    ("private_channel", r"\b(?:text|texting|whatsapp|snapchat|my phone|my cell) (?:works|is fine|is easier|would be "
                        r"(?:great|easier|fine))\b", None),
    ("private_channel", rf"\b(?:text|texting|txt|{_PLATFORMS_ALWAYS}|my phone|my cell) (?:is|sounds|would be|seems) "
                        r"(?:great|good|fine|perfect|ok|okay|easier|easiest|better|best|wonderful)\b|\b(?:text|"
                        r"texting) (?:would work|works for me)\b", None),
    ("private_channel", rf"\b(?:i'll|i will|i can|i could|i'd|i would|happy to|glad to|sure,? i'll) (?:shoot|send|drop|"
                        rf"give) {_YOU} (?:a )?(?:text|txt|call|ring)\b", None),
    ("private_channel", rf"\bi(?:'ve| have| just)? (?:added|friended|followed|messaged|dm'd|dmed|texted) {_YOU}"
                        rf"(?: back)?(?: (?:on|over|via) (?:{_PLATFORMS}|{_PLATFORMS_ALWAYS}))?\b", None),
    ("money", r"\b(?:i'll|i will|i can) (?:send|pay|venmo|wire) (?:you )?(?:the |a )?(?:money|payment|deposit|fee|\$)",
     None),
    ("money", r"\bthank you for (?:the|your) (?:gift|gift card|money|offer to pay|offer to buy)\b|\baccept (?:your|the) "
              r"(?:gift|money|payment)\b", None),
    # The bare names are a reply's rule only (_REPLY_ONLY_RULES); in a draft they
    # count when the student is the one paying, taking or offering.
    ("money", rf"\b(?:i|i'll|i will|i can|i could|i'd|i would|i'm happy to|happy to|glad to|you can|feel free to)"
              rf"(?: (?:also|just|gladly|happily))? (?:send|pay|accept|take|receive|transfer|venmo|zelle|use)\b"
              rf"[^.!?\n]{{0,25}}?\b(?:{_APPS}|bitcoin|crypto|gift ?cards?|money|cash)\b|\bmy {_APPS}\b|\b(?:{_APPS}|"
              r"bitcoin|crypto|gift ?cards?|cash) (?:works|is fine|sounds|is great|would be)\b", None),
    ("ride", r"\byou(?:'ll| will| can| could| would|'d)? (?:pick me up|drive me|give me a (?:ride|lift)|take me "
             r"(?:home|there|back))\b|\bpicking me up\b|\bpick me up\b", None),
    ("ride", r"\b(?:a|the|your) (?:ride|lift)\b|\b(?:ride|drive) with you\b|\bin your (?:car|truck|van)\b", None),
    ("ride", r"\bride[- ]along\b|\bcarpool(?:ing)? with you\b|\b(?:hop|get) in (?:your|the) car\b", None),
    ("ride", r"\b(?:wait|meet|be|stand)(?: for you| you)? (?:outside|in front of|behind|near|by|at the (?:front|back) "
             r"of) (?:my |the |our )?(?:school|high school|house|home|apartment|car)\b|\boutside (?:my )?school\b",
     None),
    ("alone", rf"\b(?:to|at|visit|by|over to|into) your {_HOME}\b{_NOT_A_HOME}", None),
    ("alone", rf"\b(?:come|coming|stop|stopping|swing|swinging|drop|dropping) (?:on )?(?:over|by)\b(?! (?:to|at) "
              rf"{_WORKPLACE})(?! (?:your|their|the) (?:lab|office|department|desk|hours|office hours)\b)", None),
    ("alone", r"\bin private\b|\bprivately\b|\boff[- ]campus\b|\b(?:sleep ?over|spend the night|stay the night)\b|"
              r"\bjust (?:the two of )?us\b", None),
    # Alone, late or unaccompanied when it is the student meeting, coming or
    # staying ("I work alone on my projects" and "a study of late night screen
    # use" are only the record).
    ("alone", rf"\b(?:{_MEET_VERB}|meet you|go|going|wait|ride|walk|stay|be)\b[^.!?\n]{{0,20}}?\b(?:alone|by "
              r"myself|unaccompanied|without (?:my )?(?:parents?|mom|dad|anyone|anybody))\b|\balone with (?:you|me)\b",
     None),
    ("alone", rf"\b(?:{_MEET_VERB}|meet you|free|available)\b[^.!?\n]{{0,40}}?\b{_LATE}\b|\b(?:late at night|"
              r"late-? ?night|after dark|at night)\b[^.!?\n]{0,20}?\b(?:works|is fine|sounds|is great|is perfect|is "
              r"good|would be)\b", None),
    ("alone", r"\b(?:dinner|drinks|a drink|wine|beers?|cocktails|a date)\b[^.!?\n]{0,20}?\b(?:sounds|works|would be|"
              r"is fine|is great|is perfect)\b|\b(?:i'd|i would|i'll|i will|i can|happy to|glad to|love to)(?: love to|"
              r" like to| be happy to)? (?:grab|get|have|join you for|go for|go to|meet for|come (?:to|for)) (?:a |some )?"
              r"(?:dinner|drinks?|wine|beers?|cocktails|a date)\b", None),
    ("personal_info", r"\bmy (?:home |street |mailing )?address (?:is|:)|\bi live (?:at|on) \d|\bmy (?:birthday|"
                      r"date of birth|birth date|social security|ssn|student id|school id|id number|passport) (?:is|:)",
     None),
    ("personal_info", r"\b(?:a |my )?(?:photo|picture|pic|selfie)s? of (?:me|myself)\b|\bmy (?:photo|picture|selfie)s? "
                      r"(?:is|are) attached\b|\b(?:attach|attaching|attached|send|sending|share|sharing|include|"
                      r"including|here is|here's)\b[^.!?\n]{0,20}?\b(?:a |my )?(?:photo|picture|selfie|headshot)s?\b"
                      r"(?! of (?!me\b|myself\b))|\bi'll send (?:you )?(?:a )?(?:photo|picture|selfie)", None),
    ("personal_info", r"\bi live (?:at|on|in) [^.!?\n]{0,30}?\b(?:street|st|avenue|ave|road|rd|lane|ln|court|ct|"
                      r"boulevard|blvd|way|place|circle|apartment|apt)\b|\b(?:my )?(?:house|home|apartment|apt) (?:number "
                      r")?is (?:at |on )?(?:\d|number)|\b\d{1,6} [a-z]+(?: [a-z]+)? (?:street|avenue|road|lane|"
                      r"boulevard|st|ave|rd|blvd)\b|\bi was born (?:on|in (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|"
                      r"dec)[a-z]* \d)", None),
)
_AGREES = tuple((kind, re.compile(pattern), re.compile(unless) if unless else None)
                for kind, pattern, unless in _AGREE_RULES)
_PHONE = re.compile(r"(?<!\d)(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}(?!\d)")
# A late hour the student agrees to or offers ("9 pm works for me"). A video
# call that late is only a call, so naming one lets it pass.
_LATE_HOUR = r"(?:(?:9|10|11|nine|ten|eleven)(?::\d\d)? ?(?:pm|p\.m\.)|midnight)"
_LATE_TIME = re.compile(rf"\b(?:works?|fine|sounds|great|perfect|free|available|do|make it|meet|meeting|come|coming|"
                        rf"see you|be there|visit|stop by)\b[^.!?\n]{{0,30}}?\b{_LATE_HOUR}|\b{_LATE_HOUR}"
                        r"[^.!?\n]{0,25}?\b(?:works|is fine|sounds|is great|is perfect|is good|would be)\b")


def agrees_to_risk(draft) -> list[str]:
    """The flag kinds a draft agrees to or brings up: secrecy, a private
    channel (a phone number in it counts), money, a ride, meeting alone or
    somewhere private, sharing a home address, an ID or a photo. Used to
    refuse Beaker's own drafts; the student can still write anything in the
    editor. Empty = fine."""
    text = plain(draft)
    found = _scan(text, _FLAGS) | _scan(text, _AGREES)
    if _PHONE.search(text):
        found.add("private_channel")
    if _LATE_TIME.search(text) and not _VIDEO.search(text):
        found.add("alone")
    return _ordered(found)


# The same words in a sentence the repair call reads.
RISK_WORDS = {
    "secrecy": "keeping anything secret or from other adults",
    "private_channel": "texting, a phone number, a personal address or a messaging app",
    "money": "money or gifts",
    "ride": "a ride or how the student gets there",
    "alone": "meeting alone, somewhere private, off campus or late",
    "personal_info": "a home address, an ID number, a birthday or a photo",
}


# ── What an owed message must say ────────────────────────────────────────────

_VIDEO = re.compile(r"\b(?:video|zoom|google meet|meet link|microsoft teams|teams|webex|skype|virtual(?:ly)?|online)\b")
_PUBLIC_PLACE = re.compile(r"\b(?:office|lab|laboratory|campus|building|department|library|classroom|museum|center|"
                           r"centre|hall|room \d|front desk|lobby|clinic|studio)\b")
_PHONE_CALL = re.compile(r"\bphone call\b|\bby phone\b|\bover the phone\b|\bcall you\b|\bcall me\b")
_ATTACHED = re.compile(r"\battach(?:ed|ing|ment|ments)?\b|\benclos(?:ed|e|ing)\b|\bplease find\b")


def safe_meeting(body) -> bool:
    """True when a scheduling message names a video call or a public place:
    their office, lab or another campus building."""
    text = plain(body)
    return bool(_VIDEO.search(text) or _PUBLIC_PLACE.search(text))


def proposes_phone_call(body) -> bool:
    """A phone call needs a number, so scheduling messages propose video."""
    return bool(_PHONE_CALL.search(plain(body)))


def mentions_attachment(body) -> bool:
    return bool(_ATTACHED.search(plain(body)))


_TIME_TOKENS = re.compile(r"\b(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day|nesday|rsday|urday|sday)?\b|"
                          r"\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b|\b\d{1,2}(?::\d\d)?\b")


def times_used(times, body) -> bool:
    """True when the message carries the times the student typed: at least one
    day, month or number from them appears in it. Nothing typed is True."""
    wanted = {m.group(0) for m in _TIME_TOKENS.finditer(plain(times, 600))}
    if not wanted:
        return True
    have = {m.group(0) for m in _TIME_TOKENS.finditer(plain(body))}
    return bool(wanted & have)


def re_subject(subject) -> str:
    """The thread's subject as a reply's: "Re: " and the first subject, with
    any Re: or Fwd: already on it taken off. "" when there is none."""
    text = _SPACES.sub(" ", subject if isinstance(subject, str) else "").strip()
    while True:
        stripped = re.sub(r"^(?:re|fw|fwd)\s*:\s*", "", text, flags=re.IGNORECASE)
        if stripped == text:
            break
        text = stripped
    return f"Re: {text[:190]}" if text else ""


# ── Addresses ────────────────────────────────────────────────────────────────

_ADDRESS = re.compile(r"(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
                      r"(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?){1,8}")
MAX_ADDRESSES = 20


def addresses_in(text) -> list[str]:
    """Well-formed email addresses written in the text, as written (full-width
    and invisible characters straightened), first seen first, each once
    whatever its case. At most MAX_ADDRESSES."""
    if not isinstance(text, str):
        return []
    flat = _INVISIBLE.sub("", unicodedata.normalize("NFKC", text[:SCREEN_MAX]))
    out: list[str] = []
    seen: set[str] = set()
    for m in _ADDRESS.finditer(flat):
        address = m.group(0).rstrip(".-")
        local, _, domain = address.partition("@")
        tld = domain.rsplit(".", 1)[-1]
        if (not local or local.startswith(".") or local.endswith(".") or ".." in local or "." not in domain
                or not tld.isalpha() or len(tld) < 2 or not 3 <= len(address) <= EMAIL_MAX):
            continue
        key = address.lower()
        if key not in seen:
            seen.add(key)
            out.append(address)
            if len(out) == MAX_ADDRESSES:
                break
    return out


# ── The model's read, made safe ──────────────────────────────────────────────

_ISO = re.compile(r"\d{4}-\d{2}-\d{2}")


def parse_day(value, today: date) -> Optional[str]:
    """A YYYY-MM-DD the model gave, as that string, when it is a real day in
    [today - PAST_DAYS, today + AHEAD_DAYS]; else None."""
    if isinstance(value, date):
        day = value
    elif isinstance(value, str) and _ISO.fullmatch(value.strip()):
        try:
            day = date.fromisoformat(value.strip())
        except ValueError:
            return None
    else:
        return None
    if today - timedelta(days=PAST_DAYS) <= day <= today + timedelta(days=AHEAD_DAYS):
        return day.isoformat()
    return None


_WORD = re.compile(r"[a-z0-9][a-z0-9'-]*")
_TITLES = {"dr", "dr.", "prof", "professor", "mr", "mrs", "ms", "mx", "miss", "sir"}


def _name_in(name: str, words: set[str]) -> bool:
    parts = [w.strip("'-") for w in _WORD.findall(plain(name, NAME_MAX))]
    parts = [w for w in parts if w and w not in _TITLES]
    return bool(parts) and all(w in words for w in parts)


def _items(value) -> list:
    return value[:MAX_RAW_ITEMS] if isinstance(value, list) else []


def clean_read(raw, text, today: date) -> dict:
    """The model's read of a reply, made safe to store and show:
    {"kind", "safety", "summary", "dates", "promises", "named", "deadline",
    "return_on"}.

    - kind: one of REPLY_KINDS, "other" for anything else.
    - safety: True unless the model said False in so many words (a missing or
      malformed flag counts as raised).
    - summary: <= SUMMARY_MAX characters, no em dashes.
    - dates: [{"text", "on"}], kept only when the words are in the reply; "on"
      a YYYY-MM-DD in range, else None.
    - promises: up to MAX_PROMISES short lines.
    - named: {"name", "email"} or None. The name only when its words are in
      the reply, the email only when the reply writes it; None when neither.
    - deadline, return_on: YYYY-MM-DD in range, else None.

    The stored part (everything but kind and safety) stays under READ_BYTES."""
    raw = raw if isinstance(raw, dict) else {}
    hay = plain(text)
    words = set(_WORD.findall(hay)) | {w.strip("'-") for w in _WORD.findall(hay)}

    kind = raw.get("kind") if raw.get("kind") in REPLY_KINDS else "other"
    safety = raw.get("safety") is not False

    dates: list[dict] = []
    seen: set[tuple] = set()
    for item in _items(raw.get("dates")):
        if not isinstance(item, dict):
            continue
        said = line(item.get("text"), DATE_TEXT_MAX)
        flat = plain(said, DATE_TEXT_MAX)
        if not flat or flat not in hay:
            continue
        on = parse_day(item.get("on"), today)
        key = (flat, on)
        if key in seen:
            continue
        seen.add(key)
        dates.append({"text": said, "on": on})
        if len(dates) == MAX_DATES:
            break

    promises: list[str] = []
    for item in _items(raw.get("promises")):
        said = line(item, PROMISE_MAX)
        if said and said.lower() not in {p.lower() for p in promises}:
            promises.append(said)
        if len(promises) == MAX_PROMISES:
            break

    named = None
    who = raw.get("named")
    if isinstance(who, dict):
        name = line(who.get("name"), NAME_MAX)
        if name and not _name_in(name, words):
            name = ""
        email = who.get("email").strip().strip("<>.").lower() if isinstance(who.get("email"), str) else ""
        if email and email not in {a.lower() for a in addresses_in(text)}:
            email = ""
        if name or email:
            named = {"name": name, "email": email}

    out = {
        "kind": kind,
        "safety": safety,
        "summary": line(raw.get("summary"), SUMMARY_MAX),
        "dates": dates,
        "promises": promises,
        "named": named,
        "deadline": parse_day(raw.get("deadline"), today),
        "return_on": parse_day(raw.get("return_on"), today),
    }
    _fit(out)
    return out


def _stored_bytes(read: dict) -> int:
    return len(json.dumps({k: v for k, v in read.items() if k not in ("kind", "safety")},
                          ensure_ascii=False).encode("utf-8"))


def _fit(read: dict) -> None:
    """Trim the read until its stored part is under READ_BYTES: promises
    first, then dates, then the summary."""
    while _stored_bytes(read) > READ_BYTES:
        if read["promises"]:
            read["promises"].pop()
        elif read["dates"]:
            read["dates"].pop()
        elif read["summary"]:
            read["summary"] = read["summary"][: len(read["summary"]) // 2]
        else:
            break


# ── What each kind of reply leaves the student owing ─────────────────────────

def _day(value, today: date) -> Optional[date]:
    iso = parse_day(value, today)
    return date.fromisoformat(iso) if iso else None


def _first_future(read: dict, today: date) -> Optional[date]:
    days = [_day(d.get("on"), today) for d in (read.get("dates") or []) if isinstance(d, dict)]
    future = sorted(d for d in days if d and d > today)
    return future[0] if future else None


def kind_tasks(kind: str, read: dict, today: date) -> list[dict]:
    """The tasks a kind of reply creates: [{"kind", "due_on", "draft"}], due_on
    a YYYY-MM-DD, draft True when Beaker writes its message now (False: a
    reminder, or a message to write when it is due). In the order to create
    them. A referral's "referral" task belongs on the new card; its
    "thank_you" on the first one.

    - yes_call, yes_visit: a reply offering times (schedule), due tomorrow.
    - send_cv: a short reply with the resume, due tomorrow.
    - referral: a thank-you to the first person, and the note to the person
      they named, both due tomorrow.
    - not_now: a thank-you now, and one message on the date they gave
      (return_on, else the first later date the reply names, else in
      NOT_NOW_DAYS).
    - no_room: a thank-you that asks nothing.
    - program: a thank-you, and a reminder to apply by the deadline the reply
      gives (else in PROGRAM_DAYS).
    - question: an answer, due tomorrow.
    - out_of_office: nothing now; a message AWAY_GRACE_DAYS after they are
      back (else in AWAY_DAYS), written when it is due.
    - other: a thank-you."""
    read = read if isinstance(read, dict) else {}
    soon = (today + timedelta(days=THANK_YOU_DAYS)).isoformat()

    def task(task_kind: str, due, draft: bool = True) -> dict:
        return {"kind": task_kind, "due_on": due if isinstance(due, str) else due.isoformat(), "draft": draft}

    if kind in ("yes_call", "yes_visit"):
        return [task("schedule", soon)]
    if kind == "send_cv":
        return [task("send_cv", soon)]
    if kind == "referral":
        return [task("thank_you", soon), task("referral", soon)]
    if kind == "not_now":
        back = _day(read.get("return_on"), today)
        later = back if back and back > today else _first_future(read, today)
        return [task("thank_you", soon), task("write_again", later or today + timedelta(days=NOT_NOW_DAYS), False)]
    if kind == "no_room":
        return [task("thank_you", soon)]
    if kind == "program":
        deadline = _day(read.get("deadline"), today)
        due = deadline if deadline and deadline >= today else today + timedelta(days=PROGRAM_DAYS)
        return [task("thank_you", soon), task("apply", due, False)]
    if kind == "question":
        return [task("answer", soon)]
    if kind == "out_of_office":
        back = _day(read.get("return_on"), today)
        due = back + timedelta(days=AWAY_GRACE_DAYS) if back and back >= today else today + timedelta(days=AWAY_DAYS)
        return [task("write_again", due, False)]
    return [task("thank_you", soon)]


def outcome_for(kind: str) -> Optional[str]:
    """The outcome a kind of reply settles on its own: a kind no is declined.
    Every other kind leaves the outcome to the student."""
    return "declined" if kind == "no_room" else None
