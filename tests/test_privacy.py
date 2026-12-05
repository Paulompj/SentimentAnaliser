import unittest

from analise_sentimentos.privacy import author_pseudonym


class PrivacyTests(unittest.TestCase):
    def test_code_is_stable_and_separates_channels_and_keys(self):
        key = b"a" * 32
        code = author_pseudonym("canal-1", key)
        self.assertEqual(code, author_pseudonym("canal-1", key))
        self.assertNotIn("canal-1", code)
        self.assertNotEqual(code, author_pseudonym("canal-2", key))
        self.assertNotEqual(code, author_pseudonym("canal-1", b"b" * 32))
        self.assertEqual(author_pseudonym("", key), "")


if __name__ == "__main__":
    unittest.main()
