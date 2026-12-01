import http.client
import tempfile
import unittest
from pathlib import Path


class RangeServerTest(unittest.TestCase):
    def test_pdf_ranges_and_fallbacks(self):
        with tempfile.TemporaryDirectory() as root:
            data = bytes(range(256)) * 4
            Path(root, 'sample.pdf').write_bytes(data)
            import importlib.util, sys
            sys.path.insert(0, str(Path('server/test').resolve()))
            spec = importlib.util.spec_from_file_location('test_server', 'server/test/serve_static.py')
            module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
            from functools import partial
            from threading import Thread
            server = module.ThreadingHTTPServer(('127.0.0.1', 0), partial(module.ChoirStaticHandler, directory=root))
            thread = Thread(target=server.serve_forever, daemon=True); thread.start()
            try:
                def request(value, method='GET', extra=None):
                    conn = http.client.HTTPConnection('127.0.0.1', server.server_port)
                    headers = {'Range': value, **(extra or {})}; conn.request(method, '/sample.pdf', headers=headers)
                    response = conn.getresponse(); result = (response.status, dict(response.getheaders()), response.read()); conn.close(); return result
                status, headers, body = request('bytes=10-19')
                self.assertEqual((status, body), (206, data[10:20])); self.assertEqual(headers['Content-Range'], 'bytes 10-19/1024')
                self.assertEqual(request('bytes=-7')[2], data[-7:])
                self.assertEqual(request('bytes=1024-')[0], 416)
                self.assertEqual(request('bytes=3-5', 'HEAD')[2], b'')
                self.assertEqual(request('bytes=0-4', extra={'If-Range':'old'})[0], 200)
                self.assertEqual(request('bytes=0-1,4-5')[0], 200)
            finally:
                server.shutdown(); server.server_close(); thread.join()

if __name__ == '__main__': unittest.main()
