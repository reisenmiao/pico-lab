"""Pack microbit-clang-wasm's gen folder or the exported Pico SDK directory."""
import gzip
import hashlib
import json
from pathlib import Path
import shutil
import struct
import sys

here = Path(__file__).resolve().parent

def pack(name, files):
    # A short index followed by the bytes of each file, compressed together.
    index = json.dumps([(p, len(b)) for p, b in files], separators=(',', ':')).encode()
    output = here / (name + '.bin')
    with output.open('wb') as stream, gzip.GzipFile(
            filename='', mode='wb', fileobj=stream, compresslevel=6, mtime=0) as archive:
        archive.write(struct.pack('<I', len(index)))
        archive.write(index)
        for _, body in files:
            archive.write(body)
    print(output.name, output.stat().st_size, hashlib.sha256(output.read_bytes()).hexdigest())

def main(mode, folder):
    if mode == 'llvm':
        shutil.copyfile(folder / 'bundle.js', here / 'llvm.js')
        pack('llvm', [(p.name, p.read_bytes()) for p in sorted(folder.glob('llvm.core*.wasm'))])
    elif mode == 'pico':
        root = folder / 'sysroot'
        files = [('flags.json', (folder / 'flags.json').read_bytes())]
        for path in sorted(root.rglob('*')):
            if path.is_file():
                files.append((path.relative_to(root).as_posix(), path.read_bytes()))
        if len(files) < 10:
            raise ValueError('Missing RP2040 headers and libraries')
        pack('pico', files)
    else:
        raise ValueError('Use llvm or pico')

if __name__ == '__main__':
    main(sys.argv[1], Path(sys.argv[2]))
