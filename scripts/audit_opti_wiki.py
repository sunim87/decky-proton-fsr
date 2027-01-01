#!/usr/bin/env python3
"""Compare every bundled game with a downloaded OptiScaler wiki snapshot.

Refresh inputs first with --source-dir DIR (a local wiki checkout).
The default audits the shipped snapshot without networking.
"""
import tempfile
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1] / 'opti'
sys.path.insert(0, str(ROOT / 'py_modules'))
from optiscaler import autoplan, schema, wiki


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-dir', type=Path)
    args = parser.parse_args()
    seed_path = ROOT / 'defaults/compat-list.json'
    pages = ROOT / 'defaults/wiki-pages'
    if args.source_dir:
        source = args.source_dir
        compatibility_list = (source / 'Compatibility-List.md').read_bytes()
        entries = wiki.parse_compat_list(compatibility_list.decode('utf-8'))
        if not entries:
            raise SystemExit('The compatibility list parsed to zero entries.')
        requested = {e['page'] for e in entries if e.get('page')}
        upstream_pages = {path.stem: path for path in source.glob('*.adoc')}
        upstream_pages.update({path.stem: path for path in source.glob('*.asciidoc')})
        stems = {page: unquote(page).replace('/', '_') for page in requested}
        missing = sorted(p for p, stem in stems.items() if stem not in upstream_pages)
        if missing:
            raise SystemExit(f'Missing linked pages: {missing}')
        filenames = {page: re.sub(r'[^A-Za-z0-9._-]', '_', page) + '.adoc' for page in requested}
        if len(set(filenames.values())) != len(requested):
            raise SystemExit("Wiki pages collide on disk")
        if len(entries) < 700 or len(requested) < 200:
            raise SystemExit("Incomplete wiki checkout, existing data retained")
        pages.mkdir(exist_ok=True)
        for page, filename in filenames.items():
            (pages / filename).write_bytes(upstream_pages[stems[page]].read_bytes())
        for old in pages.glob('*.adoc'):
            if old.name not in filenames.values():
                old.unlink()
        for name in ("FSR4-Compatibility-List.md", "Unreal-Engine-Tweaks.md"):
            if (source / name).is_file():
                (seed_path.parent / ("wiki-" + name)).write_bytes((source / name).read_bytes())
        captured = datetime.now(timezone.utc)
        seed_path.write_text(json.dumps({'fetched_at': captured.timestamp(), 'parser_version': wiki.PARSER_VERSION,
                                        'entries': entries}, ensure_ascii=False) + '\n', encoding='utf-8', newline='\n')
        (seed_path.parent / 'wiki-Compatibility-List.md').write_bytes(compatibility_list)
        commit = subprocess.run(['git', '-C', str(source), 'log', '-1', '--format=%H%n%cI'],
                                capture_output=True, text=True, check=False).stdout.splitlines()
        snapshot = {
            'captured_at': captured.isoformat(),
            'wiki_commit': commit[0] if commit else None,
            'wiki_commit_date': commit[1] if len(commit) > 1 else None,
            'compatibility_list_sha256': hashlib.sha256(compatibility_list).hexdigest(),
            'raw_row_count': len(wiki.parse_compat_list(compatibility_list.decode('utf-8'), deduplicate=False)),
            'entry_count': len(entries),
            'unique_title_count': len({entry['name'] for entry in entries}),
            'detail_page_count': len(requested),
            'source': 'https://github.com/optiscaler/OptiScaler/wiki/Compatibility-List',
        }
        (seed_path.parent / 'wiki-snapshot.json').write_text(
            json.dumps(snapshot, indent=2) + '\n', encoding='utf-8', newline='\n')
    entries = json.loads(seed_path.read_text(encoding='utf-8'))['entries']
    rows = []
    with tempfile.TemporaryDirectory() as scratch:
        client = wiki.WikiClient(Path(scratch), seed_path)
        for entry in entries:
            page = entry.get('page')
            rec = client.recommend_entry(entry)
            detail = rec['detail']
            auto = client.recommend(entry['name'])
            plan = autoplan.build(rec)
            if (auto['game'] != entry['name'] or autoplan.build(auto) != plan
                    or auto['inputs'] != rec['inputs'] or (page and not detail)):
                raise ValueError(f"Invalid recommendation for {entry['name']}")
            changes = autoplan.setting_changes(plan) + autoplan.framegen_changes(plan)
            if plan["blocked_reason"] and (plan["available"] or changes or plan["launch_options"] or plan["optipatcher"]):
                raise ValueError(f"Blocked game received automatic settings: {entry['name']}")
            if not plan["available"] and not plan["blocked_reason"]:
                raise ValueError(f"Missing installation decision for {entry['name']}")
            for setting in changes:
                meta = schema.option(setting['section'], setting['key'])
                if not meta or not schema.valid(meta, setting['value']):
                    raise ValueError((entry['name'], setting))
            rows.append({'game': entry['name'], 'wiki_url': 'https://github.com/optiscaler/OptiScaler/wiki/' + (page or 'Compatibility-List'),
                         'compatibility': entry['compatibility'], 'has_detail': bool(detail),
                         'available': plan['available'], 'blocked_reason': plan['blocked_reason'],
                         'optipatcher': plan['optipatcher'], 'inputs': rec['inputs'], 'notes': entry['notes'],
                         'filename': plan['filename'], 'launch_options': plan['launch_options'],
                         'settings': plan['settings'], 'framegen': plan['framegen'],
                         'reframework': plan['reframework'], 'unresolved': plan['unresolved'], 'warnings': plan['warnings']})
    manifest = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(pages.glob('*.adoc'))}
    report = {'source': 'https://github.com/optiscaler/OptiScaler/wiki/Compatibility-List',
              'snapshot_sha256': hashlib.sha256(seed_path.read_bytes()).hexdigest(),
              'entry_count': len(rows), 'detail_page_count': len(manifest), 'pages_sha256': manifest,
              'auto_available_count': sum(r['available'] for r in rows),
              'auto_blocked_count': sum(bool(r['blocked_reason']) for r in rows),
              'scope': 'Static installation-plan audit; no game runtime or Steam Deck performance verification.',
              'games': rows}
    provenance = ROOT / 'defaults/wiki-snapshot.json'
    if provenance.is_file():
        report['provenance'] = json.loads(provenance.read_text(encoding='utf-8'))
    output = ROOT / 'docs/wiki-audit.json'
    output.parent.mkdir(exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')
    print(f"Validated {len(rows)} game entries / {len(manifest)} linked detail pages; all emitted INI keys validate.")
    print(f"{sum(bool(r['unresolved']) for r in rows)} entries retain conditional, obsolete or external settings for manual review.")


if __name__ == '__main__':
    main()

