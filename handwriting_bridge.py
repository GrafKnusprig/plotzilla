"""Local adapter for the upstream handwriting-synthesis demo and checkpoint."""

import argparse
import json
import os
import re
import sys
import tempfile
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path


class Handler(BaseHTTPRequestHandler):
    def origin(self):
        origin = self.headers.get('Origin', '')
        if re.fullmatch(r'http://(?:localhost|127\.0\.0\.1)(?::\d+)?', origin):
            return origin
        return None

    def reply(self, status, payload=None):
        self.send_response(status)
        origin = self.origin()
        if origin:
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
            self.send_header('Access-Control-Allow-Headers', 'Content-Type')
            self.send_header('Vary', 'Origin')
        if payload is not None:
            self.send_header('Content-Type', 'application/json; charset=utf-8')
        try:
            self.end_headers()
            if payload is not None:
                self.wfile.write(json.dumps(payload).encode('utf-8'))
        except ConnectionError:
            pass  # The browser or startup probe disconnected before the response.

    def do_GET(self):
        if self.path == '/health':
            self.reply(200, {'service': 'plotzilla-handwriting'})
        else:
            self.reply(404)

    def do_OPTIONS(self):
        self.reply(204 if self.path == '/handwriting' and self.origin() else 403)

    def do_POST(self):
        if self.path != '/handwriting' or not self.origin():
            self.reply(403, {'error': 'Use Plotzilla from localhost.'})
            return
        if self.headers.get_content_type() != 'application/json':
            self.reply(415, {'error': 'Expected JSON.'})
            return
        try:
            size = int(self.headers.get('Content-Length', 0))
            if not 0 < size <= 8192:
                raise ValueError('Invalid handwriting request size.')
            data = json.loads(self.rfile.read(size).decode('utf-8'))
            if not isinstance(data, dict):
                raise ValueError('Expected a handwriting request object.')
            lines, style = data.get('lines'), data.get('style')
            if not isinstance(lines, list) or not 1 <= len(lines) <= 24 or not all(isinstance(line, str) and len(line) <= 75 for line in lines):
                raise ValueError('Use at most 24 lines of up to 75 characters each.')
            if not any(line.strip() for line in lines):
                raise ValueError('Enter some text first.')
            if type(style) is not int or style not in self.server.styles:
                raise ValueError('That style is not installed in the model checkout.')
            with tempfile.TemporaryDirectory() as directory:
                filename = str(Path(directory) / 'handwriting.svg')
                self.server.hand.write(filename, lines, biases=[0.75] * len(lines), styles=[style] * len(lines))
                root = ET.parse(filename).getroot()
            paths = [element.attrib['d'] for element in root.findall('{http://www.w3.org/2000/svg}path')]
            if len(paths) != sum(bool(line) for line in lines):
                raise RuntimeError('The model returned an unexpected number of lines.')
            paths = iter(paths)
            self.reply(200, {'lines': [next(paths) if line else '' for line in lines]})
        except ValueError as error:
            self.reply(400, {'error': str(error)})
        except Exception as error:
            print('Handwriting generation failed:', error, file=sys.stderr)
            self.reply(500, {'error': 'The model could not generate handwriting. Check the bridge terminal.'})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('model_dir', type=Path, help='Path to the handwriting-synthesis checkout')
    model = parser.parse_args().model_dir.resolve()
    if not (model / 'demo.py').is_file():
        parser.error('model_dir must contain the upstream demo.py')
    styles = {i for i in range(13) if (model / 'styles' / ('style-%d-strokes.npy' % i)).is_file()
              and (model / 'styles' / ('style-%d-chars.npy' % i)).is_file()}
    if not styles:
        parser.error('No style samples found in the model checkout')
    os.chdir(str(model))  # Upstream resolves checkpoints and style samples relative to cwd.
    sys.path.insert(0, str(model))
    os.environ['MPLBACKEND'] = 'Agg'  # Portable Python does not include Tk.
    from demo import Hand

    with HTTPServer(('127.0.0.1', 8787), Handler) as server:
        server.hand = Hand()
        server.styles = styles
        print('Handwriting ready at http://127.0.0.1:8787', flush=True)
        server.serve_forever()


if __name__ == '__main__':
    main()
