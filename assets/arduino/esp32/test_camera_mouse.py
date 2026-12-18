"""Run with python -B -m unittest -v test_camera_mouse in the extracted kit.

All tests use synthetic images. No phone, serial device or API key is needed.
"""
import base64
import io
import json
import unittest
from unittest.mock import Mock, call, patch

from PIL import Image

import camera_mouse as mouse


def response(**point):
    part = {"type": "output_text", "text": json.dumps(point)}
    return {"status": "completed", "output": [{"type": "message", "content": [part]}]}


class VisionTests(unittest.TestCase):
    @patch("camera_mouse.http.client.HTTPSConnection")
    def test_only_the_reviewed_crop_is_sent(self, https):
        desk = mouse.Desk.__new__(mouse.Desk)  # Exercise framing without opening Tk.
        desk.full = Image.new("RGB", (1024, 768), "red")
        desk.turns, desk.box = 0, (200, 150, 501, 751)
        desk.full.paste("white", desk.box)
        desk.frame()
        connection = https.return_value
        reply = connection.getresponse.return_value
        reply.status = 200
        reply.read.return_value = json.dumps(response(found=True, x=250, y=1000)).encode()
        self.assertEqual(mouse.find_target(desk.view, "Star", "offline"), (75, 600))
        connection.close.assert_called_once()
        method, path, body, _ = connection.request.call_args.args
        self.assertEqual((method, path), ("POST", "/v1/responses"))
        request = json.loads(body)
        self.assertFalse(request["store"])
        self.assertNotIn("tools", request)
        fmt = request["text"]["format"]
        self.assertTrue(fmt["strict"])
        self.assertFalse(fmt["schema"]["additionalProperties"])
        self.assertCountEqual(fmt["schema"]["required"], ("found", "x", "y"))
        text, photo = request["input"][0]["content"]
        self.assertEqual(text, {"type": "input_text", "text": "Star"})
        prefix, encoded = photo["image_url"].split(",")
        self.assertEqual(prefix, "data:image/jpeg;base64")
        with Image.open(io.BytesIO(base64.b64decode(encoded))) as crop:
            self.assertEqual(crop.size, (301, 601))
            self.assertEqual(crop.getpixel((0, 0)), (255, 255, 255))

    def test_reject_incomplete_ambiguous_or_unsafe_answers(self):
        cases = [{"status": "incomplete"}, {"status": "completed", "output": []},
                 response(found=False, x=0, y=0), response(found=True, x=-1, y=1),
                 response(found=True, x=True, y=10), response(found=True, x=0, y=1001),
                 response(found=True, x=0, y=0, command="CLICK")]
        for data in cases:
            with self.subTest(data=data), self.assertRaises(ValueError):
                mouse.target_from_response(data, (100, 200))


class BoardTests(unittest.TestCase):
    def setUp(self):
        serial = Mock()
        self.link = serial.Serial.return_value
        self.link.readline.return_value = b"CAM18 1 WAIT\n"
        with patch.dict("sys.modules", {"serial": serial}), patch("camera_mouse.time.sleep"):
            self.board = mouse.Camera("mock")
        self.addCleanup(self.board.close)
        self.link.write.assert_called_once_with(b"HELLO\n")
        self.link.write.reset_mock()

    def test_camera_and_mouse_commands_are_separate(self):
        buffer = io.BytesIO()
        Image.new("RGB", (1024, 768)).save(buffer, "JPEG")
        raw = buffer.getvalue()
        self.link.read.return_value = raw
        ready = b"CAM18 1 READY\n"
        self.link.readline.side_effect = [f"JPEG {len(raw)}\n".encode(), ready, b"OK\n", ready, b"OK\n"]
        self.assertEqual(self.board.snapshot().size, (1024, 768))
        self.link.read.assert_called_once_with(len(raw))
        self.board.move(-8, 24)
        self.assertEqual(self.link.write.call_args_list, [call(b"SHOT\n"), call(b"HELLO\n"),
                                                        call(b"MOVE -8 24\n")])
        self.board.click()
        self.assertEqual(self.link.write.call_args_list[-2:], [call(b"HELLO\n"), call(b"CLICK\n")])

    def test_waiting_mouse_sends_no_motion_or_click(self):
        with self.assertRaises(RuntimeError):
            self.board.move(10, 0)
        with self.assertRaises(RuntimeError):
            self.board.click()
        self.assertEqual(self.link.write.call_args_list, [call(b"HELLO\n")] * 2)

    def test_bad_frame_or_timeout(self):
        self.link.read.return_value = b"short"
        for header in (b"", b"ERR Camera failed\n", b"JPEG 999999\n", b"JPEG 1000\n"):
            self.link.readline.return_value = header
            with self.subTest(header=header), self.assertRaises(RuntimeError):
                self.board.snapshot()
        self.link.read.assert_called_once_with(1000)


class PointerTests(unittest.TestCase):
    def test_measure_move_then_click_in_demo(self):
        board = mouse.Demo()
        width, _ = board.snapshot().size
        before = board.x, board.y
        board.move(-36, 0)
        after = board.x, board.y
        scale = mouse.scale_from_motion(before, after, -36, width)
        self.assertEqual(scale, 1)
        target = board.find("the gold star")
        previous = board.last
        board.move(*mouse.motion(after, target, scale))
        self.assertEqual(board.last, previous)
        board.click()
        self.assertEqual(board.last, "Hit Star")
        with self.assertRaises(ValueError):
            board.find("Star or Moon")

    def test_reject_bad_calibration_and_overshoot(self):
        for after in ((102, 50), (64, 50), (136, 80), (419, 50)):
            with self.subTest(after=after), self.assertRaises(ValueError):
                mouse.scale_from_motion((100, 50), after, 36, 420)
        with self.assertRaises(ValueError):
            mouse.motion((0, 0), (600, 700), 0.1)


if __name__ == "__main__":
    unittest.main()
