import unittest
from pathlib import Path

SITE = Path(__file__).resolve().parents[1] / "site"


class PageTest(unittest.TestCase):
    def test_never_renders_messages_as_html(self):
        script = (SITE / "app.js").read_text(encoding="utf-8")
        for risky in ("innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval("):
            self.assertNotIn(risky, script)

    def test_no_secret_key_in_site(self):
        for path in SITE.iterdir():
            text = path.read_text(encoding="utf-8")
            self.assertNotIn("sb_secret_", text, path.name)
            self.assertNotIn("service_role", text.replace("secret / service_role 키는", ""), path.name)


if __name__ == "__main__":
    unittest.main()
