"""Collect the Pico Lab ARM runtime from a clean Arduino build on Windows.

The inputs are Arduino CLI with rp2040:rp2040@6.4.0 installed, Adafruit
NeoPixel 1.11.0, the Pico Lab LCD header and llvm-resources.tar from
microbit-clang-wasm 21.11.0-alpha.1. No user sketch is needed.

For a new output directory, run Python 3.11+ with these options:
    python rebuild.py --cli arduino-cli.exe --neopixel Adafruit_NeoPixel.zip
        --lcd LiquidCrystal_I2C.h --resources llvm-resources.tar --out build

The output flags.json contains the arrays for commands in the sysroot
directory. Compile with clang++ <compile flags> sketch.cpp -o sketch.o
and link with ld.lld <link flags> -o sketch.elf. The compiler must support
armv6m-none-eabi and use the packaged headers instead of another C library.
The ELF loader uses physical PT_LOAD addresses for all nonempty segments.
"""
from pathlib import Path
import argparse, json, os, re, zipfile, tarfile, subprocess

options = argparse.ArgumentParser(description=__doc__)
options.add_argument('--cli', default='arduino-cli')
options.add_argument('--neopixel', required=True, type=Path)
options.add_argument('--lcd', required=True, type=Path)
options.add_argument('--resources', required=True, type=Path)
options.add_argument('--out', default='build', type=Path)
options.add_argument('--packages', type=Path, default=Path(os.environ['LOCALAPPDATA'])/'Arduino15/packages/rp2040')
args=options.parse_args()
BASE=args.out.resolve()
BASE.mkdir(exist_ok=False,parents=True)
OUT=BASE/'sysroot'
pkgs=args.packages.resolve()
plat=pkgs/'hardware/rp2040/6.4.0'
tools=pkgs/'tools/pqt-gcc/5.0.0-9576866'
build=BASE/'arduino'
project=BASE/'Runtime'
project.mkdir()
(project/'Runtime.ino').write_text("""#include <Servo.h>
#include <Wire.h>
#include <LittleFS.h>
#include <pico/time.h>
#include <algorithm>
#include <Adafruit_NeoPixel.h>
void setup() {}
void loop() {}
""")
neodir=BASE/'Adafruit_NeoPixel'
neodir.mkdir()
with zipfile.ZipFile(args.neopixel) as z:
    for info in z.infolist():
        if info.is_dir(): continue
        name=Path(info.filename).name
        if name in ('Adafruit_NeoPixel.h','Adafruit_NeoPixel.cpp','library.properties','rp2040_pio.h'):
            (neodir/name).write_bytes(z.read(info))
if 'version=1.11.0' not in (neodir/'library.properties').read_text():
    raise RuntimeError('Adafruit NeoPixel 1.11.0 expected')
subprocess.run([args.cli,'compile','--fqbn','rp2040:rp2040:rpipico:flash=2097152_65536',
                '--jobs','4','--build-path',build,'--library',neodir,project],check=True)

def write(dst,data):
    f=OUT/dst
    if isinstance(data,Path):data=data.read_bytes()
    if isinstance(data,str):data=data.encode()
    f.parent.mkdir(exist_ok=True,parents=True)
    if not f.exists() or f.read_bytes()!=data:f.write_bytes(data)
def lines(path):
    return [x.strip() for x in path.read_text().splitlines() if x.strip() and not x.startswith('#')]
def pkgpath(rel):return 'inc/rp/'+str(rel).replace('\\','/')
cmd=json.loads((build/'compile_commands.json').read_text())[0]['arguments']
cflags=['--target=armv6m-none-eabi','-mcpu=cortex-m0plus','-mthumb','-mfloat-abi=soft','-std=gnu++20','-fno-exceptions','-fno-rtti','-ffunction-sections','-fdata-sections','-fno-unwind-tables','-fno-asynchronous-unwind-tables','-Os','-nostdinc','-c','-Werror=return-type']
# Use the Arduino GCC ABI for uint32_t, e.g. NeoPixel::gamma32(unsigned long).
cflags+=['-fshort-enums']
for key,value in [('INT32_TYPE','long int'),('UINT32_TYPE','long unsigned int'),('INT_LEAST32_TYPE','long int'),('UINT_LEAST32_TYPE','long unsigned int'),('INT32_MAX','0x7fffffffL'),('UINT32_MAX','0xffffffffUL'),('INT_LEAST32_MAX','0x7fffffffL'),('UINT_LEAST32_MAX','0xffffffffUL')]:
    cflags+=['-U__'+key+'__','-D__'+key+'__='+value]
cflags.extend(x for x in cmd if x.startswith('-D'))
for p in ['lib/platform_def.txt','lib/rp2040/platform_def.txt']:cflags.extend(lines(plat/p))
includes=[x.replace('-iwithprefixbefore/','') for p in ['lib/rp2040/platform_inc.txt','lib/core_inc.txt'] for x in lines(plat/p)]
includes+=['include','cores/rp2040','variants/rpipico','libraries/Servo/src','libraries/Wire/src','libraries/LittleFS/src']
deps={Path('include/lwipopts.h'),Path('include/tusb_config.h')}
for b in (build,):
    d=next((b/'sketch').glob('*.ino.cpp.d'))
    for line in d.read_text().splitlines():
        p=Path(line.strip().rstrip(' \\'))
        if p.is_relative_to(plat) and p.is_file():deps.add(p.relative_to(plat))
for directory in ['cores/rp2040','ArduinoCore-API/api','variants/rpipico','libraries/Servo/src','libraries/Wire/src','libraries/LittleFS/src','libraries/LittleFS/lib/littlefs']:
    for f in (plat/directory).rglob('*'):
        if f.suffix in ('.h','.inc','.hpp') and f.is_file() and not set(f.parts)&{'test','examples','tests','lwip-wrappers'}:deps.add(f.relative_to(plat))
for dep in deps:
    if dep.suffix not in ('.h','.inc','.hpp'):raise RuntimeError(dep)
    write(pkgpath(dep),plat/dep)
for inc in includes:
    if (OUT/pkgpath(inc)).is_dir(): cflags+=['-isystem',pkgpath(inc)]
write('inc/LiquidCrystal_I2C/LiquidCrystal_I2C.h',args.lcd)
cflags+=['-isystem','inc/LiquidCrystal_I2C']
for header in ['Adafruit_NeoPixel.h','rp2040_pio.h']:
    write('inc/Adafruit_NeoPixel/'+header,neodir/header)
cflags+=['-isystem','inc/Adafruit_NeoPixel']
# Use only Clang's intrinsic headers from the micro:bit package, never its target libraries.
with tarfile.open(args.resources) as tf:
    for m in tf:
        if Path(m.name).name not in ('stdio.h','stdlib.h') and m.name.startswith('lib/clang/21/include/') and m.isfile() and re.fullmatch(r'(__std.*|std.*|float|limits|iso646|tgmath|unwind|arm_acle|arm_cmse)\.h',Path(m.name).name):
            write('inc/builtin/'+Path(m.name).name,tf.extractfile(m).read())
newlib=tools/'arm-none-eabi/include'
for p in newlib.rglob('*'):
    if not p.is_file():continue
    rel=p.relative_to(newlib)
    if rel.parts[0]=='c++':
        rel=p.relative_to(newlib/'c++/16.1.0')
        if rel.parts[0]=='arm-none-eabi':
            if rel.parts[1]!='thumb' or rel.parts[2]=='autofp': continue
            write('inc/machine/'+rel.relative_to('arm-none-eabi/thumb').as_posix(),p)
        elif rel.parts[0] not in ('experimental','parallel','tr2','debug_disabled','profile') and 'pb_ds' not in rel.parts:write('inc/cxx/'+rel.as_posix(),p)
    elif p.suffix in ('.h','.inc'):write('inc/newlib/'+rel.as_posix(),p)
for file in (OUT/'inc/rp').rglob('*'):
    if not file.is_file():continue
    def normalize(match):
        target=(file.parent/match[1].decode()).resolve()
        if not target.is_file() or not target.is_relative_to(OUT/'inc/rp'):return match[0]
        return b'#include <'+target.relative_to(OUT/'inc/rp').as_posix().encode()+b'>'
    raw=file.read_bytes()
    raw0=raw.replace(b'#include <../include/time.h>',b'#include <time.h>')
    amended=re.sub(rb'#\s*include\s*["<](\.[^">]+)[">]',normalize,raw0)
    if amended!=raw:
        file.write_bytes(b'// Pico Lab, 2026-12-13. Adjusted include paths for the browser filesystem.\n'+amended)
cflags+=['-isystem','inc/rp']
for inc in ['cxx','machine','cxx/backward','builtin','newlib']: cflags+=['-isystem','inc/'+inc]
cflags+=['-include','Arduino.h']
ld=['--gc-sections','--script=lib/memmap.ld','--undefined=_printf_float','--undefined=_scanf_float']
lt=(plat/'platform.txt').read_text()
ld+=list(dict.fromkeys(re.findall(r'-Wl,(--undefined=[\w_]+)',lt)))
for path in re.findall(r'@\{runtime.platform.path\}/([^"]+)',re.search(r'^compiler.wrap=(.+)$',lt,re.M)[1]):
    for w in lines(plat/path.replace('{build.chip}','rp2040')):
        assert w.startswith('-Wl,--wrap='),w
        ld.append(w[4:])
ld=list(dict.fromkeys(ld))
libs={}
for line in next(build.glob('*.map')).read_text().splitlines():
    if not line.startswith('LOAD ') or not line.endswith(('.o','.a')):continue
    p=Path(line[5:]).resolve()
    if p.name.endswith('.ino.cpp.o'):continue
    if p.name in {'crti.o','crtbegin.o','crt0.o','Servo.a','Wire.a','LittleFS.a','core.a','boot2.o','ota.o','libpico.a','libstdc++.a','libm.a','libc.a','libgcc.a','crtend.o','crtn.o','Adafruit_NeoPixel.cpp.o'}:
        libs[p.name]=p
write('lib/memmap.ld',build/'memmap_default.ld')
ld+=['lib/crti.o','lib/crtbegin.o','lib/crt0.o','--start-group','sketch.o']
for name in ['Servo.a','Wire.a','LittleFS.a','NeoPixel.a','core.a','boot2.o','ota.o','libpico.a','libstdc++.a','libm.a','libc.a','libgcc.a']:ld.append('lib/'+name)
ld+=['--end-group','lib/crtend.o','lib/crtn.o']
flags=dict(compile=cflags,link=ld)
(BASE/'flags.json').write_text(json.dumps(flags,indent=2)+'\n')
(OUT/'lib').mkdir(exist_ok=True,parents=True)
for name,p in libs.items():
    dest=OUT/'lib'/name
    if name=='Adafruit_NeoPixel.cpp.o':dest=BASE/name
    subprocess.run([tools/'bin/arm-none-eabi-objcopy.exe','--strip-debug','--remove-section=.comment',p,dest],check=True)
    buf=dest.read_bytes()
    for directory in [str(plat),plat.as_posix()]:
        buf=buf.replace(directory.encode(),b'RP2040_6.4.0'.ljust(len(directory),b'_'))
    dest.write_bytes(buf)
    if name=='Adafruit_NeoPixel.cpp.o':
        archive='NeoPixel.a'
        subprocess.run([tools/'bin/arm-none-eabi-ar.exe','rcsD',OUT/'lib'/archive,dest],check=True)
# GNU objcopy can stamp each archive member with the time of this run.
# Reset the standard ar mtime field to make rebuilds deterministic.
for archive in (OUT/'lib').glob('*.a'):
    buf=bytearray(archive.read_bytes())
    assert buf[:8]==b'!<arch>\n'
    pos=8
    while pos<len(buf):
        assert buf[pos+58:pos+60]==b'\x60\n'
        size=int(buf[pos+48:pos+58])
        buf[pos+16:pos+28]=b'0'.ljust(12)
        pos+=60+size+(size%2)
    assert pos==len(buf)
    archive.write_bytes(buf)
files=sorted(p for p in OUT.rglob('*') if p.is_file())
print('files',len(files),'bytes',sum(p.stat().st_size for p in files))
for p in files:
    if re.search(rb'(?:[A-Za-z]:[\\/](?:Users|Documents)|\.ino\b)',p.read_bytes(),re.I):raise RuntimeError('Review unexpected path in '+str(p.relative_to(OUT)))

for item in ld:
    if item.startswith('lib/') and not (OUT/item).is_file():
        raise FileNotFoundError(item)
