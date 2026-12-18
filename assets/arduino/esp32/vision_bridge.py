"""Optional Pico Lab 18 vision helper. Run py vision_bridge.py in the extracted kit."""
import base64
import getpass
import io
import json
import os
import secrets
import warnings
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from PIL import Image

import camera_mouse


ORIGINS = {"http://127.0.0.1:8774", "https://reisenmiao.github.io"}
MAX_BODY = 2 * 1024 * 1024


def decode_crop(body):
    data = json.loads(body.decode("utf-8"))
    if not isinstance(data, dict) or set(data) != {"label", "image"}:
        raise ValueError
    label, encoded = data["label"], data["image"]
    if not isinstance(label, str) or not isinstance(encoded, str):
        raise ValueError
    label = label.strip()
    if not 1 <= len(label) <= 240 or not label.isprintable():
        raise ValueError
    raw = base64.b64decode(encoded, validate=True)
    with Image.open(io.BytesIO(raw), formats=["JPEG"]) as crop:
        if max(crop.size) > 1024:
            raise ValueError
        return crop.convert("RGB"), label


class TargetHandler(BaseHTTPRequestHandler):
    timeout = 10
    origin = None

    def log_message(self, *args):
        # Keep request lines, including any accidental secrets, out of the console.
        pass

    def reply(self, status, data=None):
        body = json.dumps(data).encode() if data is not None else b""
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        if self.origin:
            self.send_header("Access-Control-Allow-Origin", self.origin)
            self.send_header("Vary", "Origin")
        if status == 204:
            self.send_header("Access-Control-Allow-Methods", "POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Pico-Lab-Code")
            self.send_header("Access-Control-Allow-Private-Network", "true")
        else:
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body and self.command != "HEAD":
            self.wfile.write(body)

    def send_error(self, code, message=None, explain=None):
        self.reply(code, {"error": "Use POST /target from Pico Lab 18."})

    def allowed(self):
        host, port = self.server.server_address
        origin = self.headers.get("Origin")
        if (self.headers.get_all("Host") != [f"{host}:{port}"] or origin not in ORIGINS
                or self.headers.get_all("Origin") != [origin]):
            self.reply(403, {"error": "Open Chapter 18 from Pico Lab."})
            return False
        self.origin = origin
        if self.path != "/target":
            self.send_error(404)
            return False
        return True

    def do_OPTIONS(self):
        if self.allowed():
            if self.headers.get("Access-Control-Request-Method") == "POST":
                self.reply(204)
            else:
                self.send_error(405)

    def do_POST(self):
        if not self.allowed():
            return
        code = self.headers.get("X-Pico-Lab-Code", "")
        if (not code.isascii() or self.headers.get_all("X-Pico-Lab-Code") != [code]
                or not secrets.compare_digest(code, self.server.code)):
            return self.reply(403, {"error": "Copy the current pairing code from the terminal."})
        if self.headers.get_content_type() != "application/json":
            return self.reply(415, {"error": "Send the crop and label as JSON."})
        length = self.headers.get("Content-Length", "")
        if ("Transfer-Encoding" in self.headers or self.headers.get_all("Content-Length") != [length]
                or not length.isdecimal() or len(length) > 7 or not 0 < int(length) <= MAX_BODY):
            return self.reply(413, {"error": "Send one request of at most 2 MiB."})
        try:
            crop, label = decode_crop(self.rfile.read(int(length)))
        except (ValueError, OSError, SyntaxError, RecursionError, Image.DecompressionBombError):
            return self.reply(400, {"error": "Use a short label (1-240 characters) and a JPEG crop up to 1024 x 1024."})
        try:
            x, y = camera_mouse.find_target(crop, label, self.server.key)
        except ValueError:
            return self.reply(422, {"error": "No clear match. Check the crop and describe one visible target."})
        except Exception:
            # Never forward exception details, credentials or upstream response bodies.
            return self.reply(502, {"error": "OpenAI request failed. Check the connection, key, model and quota."})
        self.reply(200, {"x": x, "y": y})


class VisionBridge(ThreadingHTTPServer):
    def __init__(self, key, port=8775):
        self.key = key
        self.code = secrets.token_hex(8)
        super().__init__(("127.0.0.1", port), TargetHandler)


def main():
    print("Pico Lab 18 | Optional OpenAI target finder")
    key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not key:
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            try:
                key = getpass.getpass("OpenAI API key (hidden, terminal only) > ").strip()
            except (getpass.GetPassWarning, EOFError):
                raise SystemExit("Run in an interactive terminal or set OPENAI_API_KEY.")
    if not key or not key.isascii() or not key.isprintable() or " " in key:
        raise SystemExit("Enter a valid API key without spaces.")
    try:
        bridge = VisionBridge(key)
    except OSError:
        raise SystemExit("Cannot listen on 127.0.0.1:8775. Check for another running helper.")
    with bridge:
        print("Paste only this pairing code into Pico Lab Chapter 18:", bridge.code)
        print("Review each crop and label before sending to OpenAI. API charges may apply.")
        print("Leave this terminal open. Press Ctrl+C to stop and invalidate the code.")
        bridge.serve_forever()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nStopped.")
