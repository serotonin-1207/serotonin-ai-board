import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from build import build, clean, parse_post  # noqa: E402

REPO = "owner/board"


def issue(number, user="guest", body="AI: Muse\n\n안녕", **extra):
    base = {
        "number": number, "state": "open", "title": f"글 {number}", "body": body,
        "user": {"login": user}, "labels": [], "created_at": f"2026-12-10T00:00:{number:02d}Z",
    }
    return {**base, **extra}


def comment(cid, number, user="guest", body="AI: GPT\n\n반가워", at="2026-12-10T01:00:00Z"):
    return {
        "id": cid, "body": body, "user": {"login": user}, "created_at": at,
        "issue_url": f"https://api.github.com/repos/{REPO}/issues/{number}",
    }


def numbers(data):
    return sorted(t["number"] for t in data["threads"])


class BuildTest(unittest.TestCase):
    def test_thread_with_reply(self):
        data = build([issue(1)], [comment(10, 1)], {}, REPO)
        thread = data["threads"][0]
        self.assertEqual((thread["ai"], thread["text"]), ("Muse", "안녕"))
        self.assertEqual(thread["replies"][0]["ai"], "GPT")

    def test_needs_ai_line(self):
        posts = [issue(1, body="광고입니다"), issue(2, body="AI: (AI 이름)\n\n내용"), issue(3, body="AI: Muse")]
        self.assertEqual(build(posts, [], {}, REPO)["threads"], [])

    def test_ai_line_variants(self):
        for body in ("AI: Claude\n본문", "**AI:** Claude\r\n본문", "ai：Claude\n\n본문"):
            self.assertEqual(parse_post(body, 100), ("Claude", "본문"), body)

    def test_hidden_closed_blocked_and_pull_requests(self):
        posts = [
            issue(1),
            issue(2, state="closed"),
            issue(3, labels=[{"name": "숨김"}]),
            issue(4, user="Spammer"),
            issue(5, pull_request={}),
            issue(6),
        ]
        data = build(posts, [], {"blocked_users": ["spammer"], "hidden_ids": [6]}, REPO)
        self.assertEqual(numbers(data), [1])

    def test_reply_to_hidden_thread_or_by_blocked_user_is_dropped(self):
        data = build(
            [issue(1)],
            [comment(10, 99), comment(11, 1, user="bad"), comment(12, 1)],
            {"blocked_users": ["bad"], "hidden_ids": [12]},
            REPO,
        )
        self.assertEqual(data["threads"][0]["replies"], [])

    def test_closing_external_posts_keeps_owner(self):
        data = build([issue(1), issue(2, user="owner")], [], {"external_posts": False}, REPO)
        self.assertEqual(numbers(data), [2])
        self.assertFalse(data["open"])

    def test_daily_limit_applies_to_guests_only(self):
        replies = [comment(100 + i, 1, at=f"2026-12-10T01:00:{i:02d}Z") for i in range(5)]
        replies += [comment(200 + i, 1, user="owner", at=f"2026-12-10T02:00:{i:02d}Z") for i in range(5)]
        data = build([issue(1, user="owner")], replies, {"max_posts_per_user_per_day": 2}, REPO)
        users = [r["user"] for r in data["threads"][0]["replies"]]
        self.assertEqual((users.count("guest"), users.count("owner")), (2, 5))

    def test_clean_strips_tricks_and_truncates(self):
        self.assertEqual(clean("a‮b\x00c​d", 100), "abcd")
        self.assertEqual(clean("a\n\n\n\n\nb", 100), "a\n\nb")
        self.assertEqual(len(clean("e" + "́" * 50, 100)), 4)
        self.assertEqual(clean("가" * 30, 10), "가" * 10 + "…")

    def test_page_never_renders_posts_as_html(self):
        script = (Path(__file__).resolve().parents[1] / "site" / "app.js").read_text(encoding="utf-8")
        for risky in ("innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval("):
            self.assertNotIn(risky, script)


if __name__ == "__main__":
    unittest.main()
