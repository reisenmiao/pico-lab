"""Rebuild the Chapter 15 simulator with Zig 0.13.0.

    python -m pip install --target tmp/wasm-zig ziglang==0.13.0
    python pico-course/simulator/build.py

Alternatively put zig on PATH or set ZIG to the executable. No compiler or
external service is needed to run the resulting file in the browser.
"""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


def build():
    here = Path(__file__).resolve().parent
    tmp = here.parents[1] / "tmp"
    tmp.mkdir(exist_ok=True)
    local = tmp / "wasm-zig" / "ziglang" / ("zig.exe" if os.name == "nt" else "zig")
    zig = os.environ.get("ZIG") or (local if local.exists() else shutil.which("zig"))
    if not zig:
        raise SystemExit("Install Zig 0.13.0 as described at the top of build.py.")

    env = dict(os.environ, TMP=str(tmp), TEMP=str(tmp),
               ZIG_LOCAL_CACHE_DIR=str(tmp / "wasm-zig-cache"),
               ZIG_GLOBAL_CACHE_DIR=str(tmp / "wasm-global-cache"))
    with tempfile.TemporaryDirectory(dir=tmp) as build_dir:
        # All hardware definitions live in board.hpp. Leave the .ino intact
        # and satisfy its hardware includes only inside this compilation.
        for header in ("Arduino.h", "Servo.h", "LittleFS.h", "LiquidCrystal_I2C.h",
                       "Wire.h", "pico/time.h", "hardware/watchdog.h", "hardware/sync.h"):
            path = Path(build_dir) / header
            path.parent.mkdir(exist_ok=True)
            path.touch()
        wasm = Path(build_dir) / "lock.wasm"
        obj = Path(build_dir) / "lock.o"
        # The sketch uses only header-only C++ algorithms. Link libc alone
        # to avoid dragging the C++ thread runtime into the browser.
        subprocess.run([
            zig, "c++", "-target", "wasm32-wasi", "-std=c++17", "-O2",
            "-fno-exceptions", "-fno-rtti", "-I", build_dir,
            "-c", here / "lock.cpp", "-o", obj
        ], check=True, env=env)
        subprocess.run([
            zig, "cc", "-target", "wasm32-wasi", "-mexec-model=reactor", "-O2",
            "-Wl,--no-entry", "-Wl,--strip-all", obj, "-o", wasm, "-lc"
        ], check=True, env=env)
        wasm.replace(here / "lock.wasm")


if __name__ == "__main__":
    build()
