#!/usr/bin/env python3
"""Build a test-only image preview for a selected score without modifying the PDF."""
import argparse
import hashlib
import json
import subprocess
import tempfile
from pathlib import Path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--song', required=True)
    parser.add_argument('--web-dir', required=True, type=Path)
    parser.add_argument('--manifest', type=Path, help='Alternative repertoire manifest (default: web-dir/repertoire.json)')
    args = parser.parse_args()
    web = args.web_dir.resolve()
    manifest = json.loads((args.manifest or (web / 'repertoire.json')).read_text())
    entry = next((entry for entry in manifest if entry.get('song') == args.song), None)
    if not entry or not entry.get('score'):
        raise SystemExit('Song or score not found in repertoire manifest')
    score = entry['score']
    pdf = (web / score['url']).resolve()
    if not pdf.is_file():
        raise SystemExit('Score file does not exist')
    info = subprocess.check_output(['pdfinfo', str(pdf)], text=True)
    pages = int(next(line.split(':', 1)[1] for line in info.splitlines() if line.startswith('Pages:')))
    digest = hashlib.sha256((score['url'] + '\0' + score['fingerprint']).encode()).hexdigest()[:20]
    output = web / 'score-previews' / digest
    output.mkdir(parents=True, exist_ok=True)
    images = []
    with tempfile.TemporaryDirectory(prefix='choir-preview-') as tmp:
        prefix = str(Path(tmp) / 'page')
        subprocess.run(['pdftoppm', '-png', '-scale-to-x', '1600', '-scale-to-y', '-1', str(pdf), prefix], check=True)
        for page, source in enumerate(sorted(Path(tmp).glob('page-*.png')), 1):
            target = output / f'page-{page:03}.webp'
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(source), '-c:v', 'libwebp', '-quality', '82', str(target)], check=True)
            metadata = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', str(target)]))['streams'][0]
            images.append({'url': f'./score-previews/{digest}/{target.name}', 'width': metadata['width'], 'height': metadata['height']})
    if len(images) != pages:
        raise SystemExit(f'Expected {pages} pages, got {len(images)}')
    index = web / 'score-previews' / 'index.json'
    current = json.loads(index.read_text()) if index.exists() else {}
    current[score['url']] = {'fingerprint': score['fingerprint'], 'pages': images}
    staging = index.with_suffix('.tmp')
    staging.write_text(json.dumps(current, ensure_ascii=False))
    staging.replace(index)
    print(f'{args.song}: {pages} pages; first {output.joinpath("page-001.webp").stat().st_size} bytes; total {sum(p.stat().st_size for p in output.glob("*.webp"))} bytes')

if __name__ == '__main__':
    main()
