"""Offline tests. Run py -B -m unittest -v test_vision_bridge in the kit folder."""
import base64
import http.client
import io
import json
import threading
import unittest
from unittest.mock import patch

from PIL import Image

import vision_bridge as bridge


def picture(size=(301, 601), fmt="JPEG"):
    buf = io.BytesIO()
    Image.new("RGB", size, "gold").save(buf, fmt)
    return base64.b64encode(buf.getvalue()).decode()


class StartupTests(unittest.TestCase):
    def test_only_pairing_code_is_printed(self):
        for key in ("offline-key", ""):
            with self.subTest(env=bool(key)), patch.dict(bridge.os.environ, OPENAI_API_KEY=key), \
                    patch("getpass.getpass", return_value="offline-key") as prompt, \
                    patch("vision_bridge.VisionBridge") as server, \
                    patch("sys.stdout", new_callable=io.StringIO) as output:
                server.return_value.code = "0123456789abcdef"
                bridge.main()
                self.assertEqual(prompt.called, not key)
                server.assert_called_once_with("offline-key")
                self.assertIn(server.return_value.code, output.getvalue())
                self.assertNotIn("offline-key", output.getvalue())


class BridgeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = bridge.VisionBridge("offline-key", port=0)
        worker = threading.Thread(target=cls.server.serve_forever, daemon=True)
        worker.start()
        cls.addClassCleanup(cls.server.server_close)
        cls.addClassCleanup(worker.join)
        cls.addClassCleanup(cls.server.shutdown)
        cls.photo = picture()

    def setUp(self):
        # Exercise the real find_target conversion but never contact the API.
        patcher = patch("camera_mouse.http.client.HTTPSConnection")
        self.https = patcher.start()
        self.addCleanup(patcher.stop)
        self.headers = {"Origin": "http://127.0.0.1:8774", "X-Pico-Lab-Code": self.server.code,
                        "Content-Type": "application/json"}
        self.payload = {"label": "Star", "image": self.photo}

    def request(self, method="POST", path="/target", body=None):
        if body is None:
            body = json.dumps(self.payload)
        conn = http.client.HTTPConnection(*self.server.server_address, timeout=3)
        try:
            conn.request(method, path, body, self.headers)
            reply = conn.getresponse()
            self.cors = reply.getheader("Access-Control-Allow-Origin")
            self.private = reply.getheader("Access-Control-Allow-Private-Network")
            raw = reply.read()
            self.assertNotIn(b"offline-key", raw)
            self.assertNotIn(self.server.code.encode(), raw)
            if reply.status >= 400:
                self.assertEqual(set(json.loads(raw)), {"error"})
            return reply.status, json.loads(raw) if raw else None
        finally:
            conn.close()

    def test_browser_preflight_does_not_send_photo(self):
        self.headers = {"Access-Control-Request-Method": "POST",
                        "Access-Control-Request-Headers": "content-type,x-pico-lab-code",
                        "Access-Control-Request-Private-Network": "true"}
        for origin in ("http://127.0.0.1:8774", "https://reisenmiao.github.io"):
            self.headers["Origin"] = origin
            self.assertEqual(self.request("OPTIONS", body=""), (204, None))
            self.assertEqual((self.cors, self.private), (origin, "true"))
        self.https.assert_not_called()

    def test_reject_other_clients_and_routes(self):
        for header, value in (("Host", "example.com"), ("Origin", "https://reisenmiao.github.io.example.com"),
                              ("Origin", "null"), ("Origin", None), ("X-Pico-Lab-Code", None),
                              ("X-Pico-Lab-Code", "wrong")):
            with self.subTest(header=header, value=value), patch.dict(self.headers):
                if value is None:
                    self.headers.pop(header)
                else:
                    self.headers[header] = value
                self.assertEqual(self.request()[0], 403)
                if header != "X-Pico-Lab-Code":
                    self.assertIsNone(self.cors)
                    self.assertEqual(self.request("OPTIONS")[0], 403)
        self.assertEqual(self.request(path="/target?code=secret")[0], 404)
        self.assertGreaterEqual(self.request("GET")[0], 400)
        self.https.assert_not_called()

    def test_reject_invalid_images_labels_and_body(self):
        for image in ("bad!", "data:image/jpeg;base64," + self.photo, picture(fmt="PNG"),
                      picture((1025, 1)), picture((1, 1025)), self.photo[:400]):
            self.payload["image"] = image
            self.assertEqual(self.request()[0], 400)
        self.payload["image"] = self.photo
        for label in (" ", "x" * 241, None, 123, ["Star"]):
            self.payload["label"] = label
            self.assertEqual(self.request()[0], 400)
        for body in ("[", "[]", "{}", b"\xff", '{"command":"CLICK"}'):
            self.assertEqual(self.request(body=body)[0], 400)
        self.headers["Content-Length"] = str(bridge.MAX_BODY + 1)
        self.assertEqual(self.request()[0], 413)
        self.headers["Content-Type"] = "text/plain"
        self.assertEqual(self.request()[0], 415)
        self.https.assert_not_called()

    def test_return_only_crop_coordinates(self):
        reply = self.https.return_value.getresponse.return_value
        reply.status = 200
        part = {"type": "output_text", "text": '{"found":true,"x":250,"y":1000}'}
        reply.read.return_value = json.dumps({"status": "completed", "output": [
            {"type": "message", "content": [part]}]}).encode()
        self.assertEqual(self.request(), (200, {"x": 75, "y": 600}))
        self.assertEqual(self.cors, self.headers["Origin"])
        self.https.assert_called_once()

    def test_errors_do_not_expose_secrets(self):
        self.https.return_value.getresponse.return_value.status = 401
        self.assertEqual(self.request()[0], 502)
        self.https.side_effect = ValueError("offline-key")
        self.assertEqual(self.request()[0], 422)
        self.https.side_effect = OSError(self.server.code)
        self.assertEqual(self.request()[0], 502)


if __name__ == "__main__":
    unittest.main()
