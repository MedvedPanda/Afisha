import sys
import unittest
from pathlib import Path
from lxml import html

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from build import reaction_count, discussion_count

class Counts(unittest.TestCase):
    def test_reactions_ignore_emoji_content(self):
        node = html.fromstring('<div><span class="tgme_reaction"><i>1️⃣</i>5</span><span class="tgme_reaction"><i>👍</i>4</span></div>')
        self.assertEqual(reaction_count(node), 9)
        self.assertIsNone(reaction_count(html.fromstring('<div/>')))

    def test_discussion_belongs_to_requested_post(self):
        raw = b'<h3 class="tgme_post_discussion_header"><a href="https://t.me/afisha_shanghai/5504">post</a></h3><script>TWidgetDiscussion.init({"comments_cnt":0});</script>'
        self.assertEqual(discussion_count(raw,5504),0)
        self.assertIsNone(discussion_count(raw,5505))
