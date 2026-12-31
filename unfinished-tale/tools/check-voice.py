"""檢查 assets/voice/*.mp3：是不是國語、有沒有念錯、起伏夠不夠、有沒有雜音。
需要 sherpa-onnx、pypinyin、opencc-python-reimplemented、ffmpeg，以及 SenseVoice 模型資料夾（model.int8.onnx、tokens.txt）。
用法：python3 tools/check-voice.py 模型資料夾 [段落 id …]
合格：語言全是 zh（yue 是粵語）、差異只剩同音近音、起伏約 3 半音以上、停頓 15% 以上（過低常是底噪）。不合格就換 SEED 重錄。"""
import difflib, json, pathlib, re, subprocess, sys
import numpy as np, sherpa_onnx as so
from opencc import OpenCC
from pypinyin import lazy_pinyin

root = pathlib.Path(__file__).parent.parent; M = sys.argv[1]
items = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', "import {script} from './js/script.js'; console.log(JSON.stringify(script))"], cwd=root))
asr = so.OfflineRecognizer.from_sense_voice(model=f'{M}/model.int8.onnx', tokens=f'{M}/tokens.txt', num_threads=2, language='auto', use_itn=False)
simple = OpenCC('tw2sp').convert; sound = lambda t: lazy_pinyin(re.sub(r'[^\u4e00-\u9fff]', '', simple(t)))
for it in items:
    if sys.argv[2:] and it['id'] not in sys.argv[2:]: continue
    f = root / f"assets/voice/{it['id']}.mp3"
    if not f.exists(): print(it['id'], '沒有錄音'); continue
    a = np.frombuffer(subprocess.check_output(['ffmpeg', '-v', 'error', '-i', str(f), '-f', 'f32le', '-ac', '1', '-ar', '16000', '-']), 'f4')
    text, lang, p = '', [], 0
    while p < len(a):
        e = min(len(a), p + 224000)
        if e < len(a):  # 在最安靜的地方切開
            w = a[e - 64000:e]; k = min(range(0, 59200, 800), key=lambda j: float((w[j:j + 4800] ** 2).mean())); e += k - 61600
        q = asr.create_stream(); q.accept_waveform(16000, a[p:e]); asr.decode_stream(q); text += q.result.text; lang.append(q.result.lang.strip('<|>')); p = e
    pitch, loud = [], []
    for i in range(0, len(a) - 1024, 160):
        x = a[i:i + 1024]; r = float(np.sqrt((x ** 2).mean())); loud.append(r)
        if r < .015: continue
        c = np.fft.irfft(abs(np.fft.rfft(x - x.mean(), 4096)) ** 2)[:1024]; k = 40 + c[40:230].argmax()
        if c[k] > .55 * c[0]: pitch.append(16000 / k)
    st = 12 * np.log2(np.array(pitch) / np.median(pitch)); A, B = sound(it['text']), sound(text)
    diff = [(' '.join(A[a1:a2]), ' '.join(B[b1:b2])) for o, a1, a2, b1, b2 in difflib.SequenceMatcher(None, A, B, autojunk=False).get_opcodes() if o != 'equal']
    print(it['id'], f'{len(a) / 16000:.1f}s', ' '.join(lang), f'起伏 {st[abs(st) < 12].std():.1f} 半音', f'停頓 {100 * (np.array(loud) < .01).mean():.0f}%', '差異', diff, flush=True)
