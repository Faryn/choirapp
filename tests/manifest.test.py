import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from build_repertoire_manifest import build_manifest


class ManifestTest(unittest.TestCase):
    def test_builds_audio_scores_and_authored_metadata(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            song = root / 'Song'; song.mkdir()
            (song / 'voice.mp3').write_bytes(b'audio')
            (song / 'Noten.pdf').write_bytes(b'score')
            (song / 'lead sheet.pdf').write_bytes(b'score')
            (song / 'sections.json').write_text(json.dumps({'sections': [{'name': 'B', 'start': 12}, {'name': 'A', 'start': 0}], 'timelineOffsets': {'voice.mp3': 1.5}}))
            (song / 'version-groups.json').write_text(json.dumps({'voice.mp3': 'slow'}))
            (root / 'empty').mkdir()
            manifest = build_manifest(root, 'data/repertoire/test')
            self.assertEqual(len(manifest), 1)
            item = manifest[0]
            self.assertEqual(item['song'], 'Song')
            self.assertEqual(item['scoreCount'], 2)
            self.assertEqual(item['score']['name'], 'Noten.pdf')
            self.assertEqual(item['sections'], [{'name': 'A', 'start': 0.0}, {'name': 'B', 'start': 12.0}])
            self.assertEqual(item['files'][0]['timelineOffset'], 1.5)
            self.assertEqual(item['files'][0]['versionGroup'], 'slow')
            self.assertEqual(item['files'][0]['url'], 'data/repertoire/test/Song/voice.mp3')


if __name__ == '__main__':
    unittest.main()
