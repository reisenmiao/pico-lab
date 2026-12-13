import {createSession, setAssetLoader} from './llvm.js';
import {toUF2} from './uf2.js';

const packs = {
  llvm: '6ad02a2d7c3c31e23f78b34f51f40b92388cd2388f7de9635a901415f0d3b3ff',
  pico: 'ba7fa3929605e4470efdbfbd3df1381e27c31d7f4c29f4f5e747de26ffe261f5'
};
const decoder = new TextDecoder();

async function unpack(name) {
  const url = new URL(name + '.bin?v=' + packs[name].slice(0, 12), import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw Error('Could not load ' + name + ' compiler files. Check your connection and retry.');
  const bytes = await response.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(hash, n => n.toString(16).padStart(2, '0')).join('') !== packs[name]) {
    throw Error('The ' + name + ' compiler files are out of date or incomplete. Refresh and retry.');
  }
  const inflated = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const buffer = await new Response(inflated).arrayBuffer();
  let offset = 4 + new DataView(buffer).getUint32(0, true);
  const index = JSON.parse(decoder.decode(new Uint8Array(buffer, 4, offset - 4)));
  const files = new Map();
  for (const [path, size] of index) {
    files.set(path, new Uint8Array(buffer, offset, size));
    offset += size;
  }
  return files;
}

// Simple Arduino-style prototypes for helpers declared below setup()/loop().
// More complex C++ signatures should have explicit forward declarations.
function sketchSource(text) {
  const prototypes = [];
  const plain = text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  const helpers = /^(void|int|bool|long|unsigned|float|double|u?int(?:8|16|32|64)_t)\s+(\w+)\s*\(([\w\s,*&]*)\)\s*\{/gm;
  for (const [, type, name, args] of plain.matchAll(helpers)) {
    if (name === 'setup' || name === 'loop') continue;
    if (!args.split(',').every(arg => !arg.trim() || /^(const\s+)?(void|byte|size_t|char|short|int|long|unsigned|signed|bool|float|double|u?int(?:8|16|32|64)_t)\b/.test(arg.trim()))) continue;
    prototypes.push(type + ' ' + name + '(' + args + ');');
  }
  return prototypes.join('\n') + '\n#line 1 "sketch.ino"\n' + text + '\n';
}

export async function createCompiler(status) {
  status('Loading the Pico compiler and libraries (23 MB)…');
  const [wasm, files] = await Promise.all([unpack('llvm'), unpack('pico')]);
  status('Preparing the compiler…');
  // Use Clang/LLD with the Pico SDK instead of the bundled Cortex-M4 sysroot.
  setAssetLoader(name => name === 'llvm-resources.tar' ? new Uint8Array(1024) : wasm.get(name));
  const session = createSession();
  const flags = JSON.parse(decoder.decode(files.get('flags.json')));
  files.delete('flags.json');
  for (const [name, data] of files) await session.writeFile(name, data);
  wasm.clear();
  files.clear();

  return async function compile(source, progress) {
    let output = '';
    function report(bytes) {
      if (bytes && output.length < 8192) output += decoder.decode(bytes);
    }
    async function run(args) {
      const code = await session.run(args, {stdout:report, stderr:report});
      if (code !== 0) throw Error(output.trim() || args[0] + ' failed (' + code + ').');
    }

    progress('Compiling for Raspberry Pi Pico…');
    await session.remove('sketch.o');
    await session.remove('sketch.elf');
    await session.writeFile('sketch.cpp', sketchSource(source));
    await run(['clang++', ...flags.compile, 'sketch.cpp', '-o', 'sketch.o']);
    progress('Linking the RP2040 firmware…');
    await run(['ld.lld', ...flags.link, '-o', 'sketch.elf']);
    const elf = await session.readFile('sketch.elf');
    if (!elf) throw Error('The linker did not produce firmware.');
    return {uf2: toUF2(elf), diagnostics: output.trim()};
  };
}
