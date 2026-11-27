"""Follow-up questions: the one piece of OpenUI the model writes.

The model sends an OpenUI Lang program against a small library:

    root = FollowUps([q1, q2], w)
    q1 = Question("What do you need help with most?", [c1, c2, c3], false)
    c1 = Choice("Money for food", "food")
    w = OwnWords()

A Question with no choices, `Question("What worries you most?", [], false)`, is answered in the
person's own words.

Code parses it, checks it against the library and the rules below, and drops it when
anything is outside them. What reaches the page is not the model's text: code writes the
program again from what it parsed, so a quote or a newline can never become a statement of
its own, and the page parses the same library (apps/web/src/openui/followups.tsx).

Plain code, not prompt rules: no phone numbers, no crisis or safety questions (V2 owns the
emergency question), no questions about immigration status or identity.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

from .openui import call, literal

MAX_QUESTIONS = 3
MIN_CHOICES, MAX_CHOICES = 2, 5
MAX_STEM, MAX_LABEL = 140, 60

#: Words that make a question V2's job or one never to ask. Matched on word starts.
FORBIDDEN = (
    "danger", "unsafe", "safe right now", "suicid", "kill", "hurt yourself", "harm", "crisis",
    "hotline", "911", "988", "abuse", "weapon",
    "immigra", "citizen", "documented", "undocumented", "visa", "green card", "social security",
    "ssn", "legal status",
)
PHONE_LIKE = re.compile(r"\d{3}")


class FollowUpError(ValueError):
    """The program is outside the library or the rules. The message is for the model."""


@dataclass
class Choice:
    label: str
    value: str


@dataclass
class Question:
    stem: str
    choices: list[Choice]
    multi: bool = False


@dataclass
class FollowUps:
    questions: list[Question]
    own_words: bool = True


@dataclass
class _Call:
    name: str
    args: list[Any] = field(default_factory=list)


@dataclass
class _Ref:
    name: str


# ---- a small parser for the OpenUI Lang subset the library needs ----

_TOKEN = re.compile(
    r"""\s*(?:
        (?P<string>"(?:[^"\\\n]|\\.)*")
      | (?P<number>-?\d+(?:\.\d+)?)
      | (?P<name>[A-Za-z_][A-Za-z0-9_]*)
      | (?P<punct>[=(),\[\]])
    )""",
    re.VERBOSE,
)


def _tokens(line: str) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    pos = 0
    while pos < len(line):
        if line[pos:].strip() == "":
            break
        match = _TOKEN.match(line, pos)
        if not match or match.end() == pos:
            raise FollowUpError(f"cannot read: {line[pos:pos + 20]!r}")
        kind = match.lastgroup or ""
        out.append((kind, match.group(kind)))
        pos = match.end()
    return out


class _Parser:
    def __init__(self, tokens: list[tuple[str, str]]):
        self.tokens = tokens
        self.i = 0

    def peek(self) -> tuple[str, str] | None:
        return self.tokens[self.i] if self.i < len(self.tokens) else None

    def take(self, value: str | None = None) -> tuple[str, str]:
        token = self.peek()
        if token is None or (value is not None and token[1] != value):
            raise FollowUpError(f"expected {value or 'a value'}")
        self.i += 1
        return token

    def expr(self) -> Any:
        kind, value = self.take()
        if kind == "string":
            return json.loads(value)
        if kind == "number":
            return float(value)
        if kind == "punct" and value == "[":
            items: list[Any] = []
            while self.peek() and self.peek()[1] != "]":
                items.append(self.expr())
                if self.peek() and self.peek()[1] == ",":
                    self.take(",")
            self.take("]")
            return items
        if kind == "name":
            if value in ("true", "false"):
                return value == "true"
            if value == "null":
                return None
            if self.peek() and self.peek()[1] == "(":
                self.take("(")
                args: list[Any] = []
                while self.peek() and self.peek()[1] != ")":
                    args.append(self.expr())
                    if self.peek() and self.peek()[1] == ",":
                        self.take(",")
                self.take(")")
                return _Call(value, args)
            return _Ref(value)
        raise FollowUpError(f"unexpected {value!r}")


def _statements(program: str) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for line in program.strip().splitlines():
        if not line.strip():
            continue
        parser = _Parser(_tokens(line))
        kind, name = parser.take()
        if kind != "name":
            raise FollowUpError("each line is: name = Component(...)")
        parser.take("=")
        out[name] = parser.expr()
        if parser.peek() is not None:
            raise FollowUpError(f"extra text after the statement for {name}")
    if "root" not in out:
        raise FollowUpError("no root")
    return out


def _resolve(value: Any, env: dict[str, Any], depth: int = 0) -> Any:
    if depth > 8:
        raise FollowUpError("too deep")
    if isinstance(value, _Ref):
        if value.name not in env:
            raise FollowUpError(f"{value.name} is not defined")
        return _resolve(env[value.name], env, depth + 1)
    if isinstance(value, list):
        return [_resolve(v, env, depth + 1) for v in value]
    if isinstance(value, _Call):
        return _Call(value.name, [_resolve(a, env, depth + 1) for a in value.args])
    return value


def _text(value: Any, what: str, limit: int) -> str:
    if not isinstance(value, str) or not value.strip():
        raise FollowUpError(f"{what} must be text")
    text = " ".join(value.split())
    if len(text) > limit:
        raise FollowUpError(f"{what} is longer than {limit} characters")
    lower = text.lower()
    if PHONE_LIKE.search(text):
        raise FollowUpError(f"{what} has a number in it; never write phone numbers")
    for word in FORBIDDEN:
        if re.search(r"\b" + re.escape(word), lower):
            raise FollowUpError(
                f"{what} touches '{word}': safety is asked by the search service, and "
                "immigration status and identity are never asked"
            )
    return text


def _choice(node: Any) -> Choice:
    if not isinstance(node, _Call) or node.name != "Choice" or len(node.args) != 2:
        raise FollowUpError("options must be Choice(label, value)")
    label = _text(node.args[0], "a choice label", MAX_LABEL)
    value = node.args[1]
    if not isinstance(value, str) or not value.strip() or len(value) > MAX_LABEL:
        raise FollowUpError("a choice value must be short text")
    return Choice(label=label, value=value.strip())


def _question(node: Any) -> Question:
    if not isinstance(node, _Call) or node.name != "Question" or len(node.args) not in (2, 3):
        raise FollowUpError("questions must be Question(stem, options, multi)")
    stem = _text(node.args[0], "a question", MAX_STEM)
    options = node.args[1]
    # No choices: the person answers in their own words.
    if not isinstance(options, list) or not (len(options) == 0 or MIN_CHOICES <= len(options) <= MAX_CHOICES):
        raise FollowUpError(f"a question has no choices, or {MIN_CHOICES} to {MAX_CHOICES}")
    choices = [_choice(o) for o in options]
    if len({c.value for c in choices}) != len(choices):
        raise FollowUpError("choice values must differ")
    multi = node.args[2] if len(node.args) == 3 else False
    if not isinstance(multi, bool):
        raise FollowUpError("multi is true or false")
    return Question(stem=stem, choices=choices, multi=multi)


def parse(program: str, max_questions: int = MAX_QUESTIONS) -> FollowUps:
    """Parse and check a follow-up program. Raises FollowUpError with a reason."""
    if not isinstance(program, str) or len(program) > 4000:
        raise FollowUpError("the program must be text, under 4000 characters")
    env = _statements(program)
    root = _resolve(env["root"], env)
    if not isinstance(root, _Call) or root.name != "FollowUps" or len(root.args) not in (1, 2):
        raise FollowUpError("root must be FollowUps([questions], OwnWords())")
    items = root.args[0]
    if not isinstance(items, list) or not items:
        raise FollowUpError("FollowUps needs at least one Question")
    if len(items) > max_questions:
        raise FollowUpError(f"at most {max_questions} questions now")
    if len(root.args) == 2 and root.args[1] is not None:
        own = root.args[1]
        if not isinstance(own, _Call) or own.name != "OwnWords" or own.args:
            raise FollowUpError("the second argument of FollowUps is OwnWords()")
    # Every question group gets the own-words box, whether the model wrote it or not.
    return FollowUps(questions=[_question(q) for q in items], own_words=True)


def write_program(followups: FollowUps) -> str:
    """The canonical program, written by code from what was parsed."""
    names = [f"q{i + 1}" for i in range(len(followups.questions))]
    lines = ["root = " + call("FollowUps", "[" + ", ".join(names) + "]", "w")]
    for qi, (name, question) in enumerate(zip(names, followups.questions)):
        choice_names = [f"c{qi + 1}_{ci + 1}" for ci in range(len(question.choices))]
        lines.append(f"{name} = " + call(
            "Question", literal(question.stem), "[" + ", ".join(choice_names) + "]",
            literal(question.multi),
        ))
        for choice_name, choice in zip(choice_names, question.choices):
            lines.append(f"{choice_name} = " + call("Choice", literal(choice.label), literal(choice.value)))
    lines.append("w = OwnWords()")
    return "\n".join(lines)
