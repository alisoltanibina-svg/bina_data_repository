"""Make the Nginx error document self-contained from the shared maintenance UI."""

import base64
from pathlib import Path
import re
from urllib.parse import urlsplit


def standalone_maintenance_html(source_root: Path) -> str:
    template = 'html/maintenance.html'
    page = (source_root / template).read_text(encoding='utf-8')
    # Discard inactive markup before looking for dependencies.
    page = re.sub(r'<!--.*?-->|<script\b[^>]*>.*?</script>\s*', '', page, flags=re.DOTALL | re.I)
    mime_types = {'.webp': 'image/webp', '.png': 'image/png',
                  '.svg': 'image/svg+xml', '.woff2': 'font/woff2'}

    def embedded_url(url: str, source: str) -> str:
        parts = urlsplit(url)
        asset = source_root / parts.path.lstrip('/')
        try:
            encoded = base64.b64encode(asset.read_bytes()).decode('ascii')
        except FileNotFoundError:
            raise FileNotFoundError(
                f'{source} references missing asset {parts.path}. '
                'Remove or update the reference, or restore the asset.'
            ) from None
        fragment = f'#{parts.fragment}' if parts.fragment else ''
        return f'data:{mime_types[asset.suffix.lower()]};base64,{encoded}{fragment}'

    page = re.sub(r'(\bsrc|<link\s+rel="icon"\s+href)="(/assets/[^"]+)"',
                  lambda match: f'{match[1]}="{embedded_url(match[2], template)}"', page)
    for source in ('css/theme.css', 'css/maintenance.css'):
        link = f'<link rel="stylesheet" href="/{source}">'
        if link not in page:
            continue
        css = (source_root / source).read_text(encoding='utf-8')
        # Match comments first so a commented-out url() never reads a file.
        css = re.sub(r"/\*.*?\*/|url\(\s*['\"]?(/assets/[^)'\"]+?)['\"]?\s*\)",
                     lambda match: f'url("{embedded_url(match[1], source)}")' if match[1] else match[0],
                     css, flags=re.DOTALL | re.I)
        page = page.replace(link, f'<style>\n{css}\n</style>')
    return page.replace('<!DOCTYPE html>',
                        '<!DOCTYPE html>\n<!-- Generated from html/maintenance.html and css/maintenance.css. -->', 1)
