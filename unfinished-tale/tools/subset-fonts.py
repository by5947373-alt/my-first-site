"""把 Noto Serif TC 切成「展覽用字」與「其餘常用字」兩個 woff2。
用法：pip install fonttools brotli；python3 tools/subset-fonts.py NotoSerifTC[wght].ttf
修改 works.js 後不重跑也能正常顯示，只是新用字會多下載一個較大的字型檔。"""
import re, subprocess, sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
out = root / 'assets/fonts'
text = ''.join(p.read_text('utf8') for p in [root/'works.js', root/'index.html', *sorted((root/'js').glob('*.js'))])
used = {ord(c) for c in text if ord(c) >= 0x2010} | set(range(0x20, 0x7f))
big5 = set()
for hi in range(0xA1, 0xC7):
    for lo in [*range(0x40, 0x7F), *range(0xA1, 0xFF)]:
        try: big5.add(ord(bytes([hi, lo]).decode('big5')))
        except UnicodeDecodeError: pass
inst = '/tmp/noto-tc-500.ttf'
subprocess.run([sys.executable, '-m', 'fontTools.varLib.instancer', sys.argv[1], 'wght=500', '-o', inst], check=True)
css = []
for name, cps in (('noto-tc-core', used), ('noto-tc-rest', big5 - used)):
    u = ','.join(f'U+{c:X}' for c in sorted(cps))
    f = pathlib.Path('/tmp/u.txt'); f.write_text(u)
    subprocess.run([sys.executable, '-m', 'fontTools.subset', inst, f'--unicodes-file={f}', '--flavor=woff2', f'--output-file={out/name}.woff2'], check=True)
    css.append(f"@font-face{{font-family:'Tale Serif';src:url({name}.woff2) format('woff2');font-display:swap;unicode-range:{u}}}")
(out/'fonts.css').write_text('\n'.join(css) + "\n@font-face{font-family:'Fell';src:url(fell.woff2) format('woff2');font-display:swap}\n@font-face{font-family:'Fell';font-style:italic;src:url(fell-italic.woff2) format('woff2');font-display:swap}\n")
