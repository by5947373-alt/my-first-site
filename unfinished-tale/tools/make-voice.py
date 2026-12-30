"""用 works.js 的文字產生語音導覽 assets/voice/*.mp3。文字改過後重跑即可，只重做有變動的段落。
需要 sherpa-onnx、opencc-python-reimplemented、ffmpeg，以及 kokoro-multi-lang-v1_1 模型（Apache-2.0，見 sherpa-onnx 的 tts-models 發佈頁）。
用法：python3 tools/make-voice.py 模型資料夾"""
import hashlib, json, pathlib, subprocess, sys
import numpy as np, sherpa_onnx as so
from opencc import OpenCC

root = pathlib.Path(__file__).parent.parent; M = sys.argv[1]; out = root / 'assets/voice'; out.mkdir(exist_ok=True)
items = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', "import {script} from './js/script.js'; console.log(JSON.stringify(script))"], cwd=root))
tts = so.OfflineTts(so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(num_threads=4, kokoro=so.OfflineTtsKokoroModelConfig(model=f'{M}/model.onnx', voices=f'{M}/voices.bin', tokens=f'{M}/tokens.txt', data_dir=f'{M}/espeak-ng-data', dict_dir=f'{M}/dict', lexicon=f'{M}/lexicon-us-en.txt,{M}/lexicon-zh.txt'))))
simple = OpenCC('tw2s').convert  # 模型只認得簡體字，畫面上的文字不受影響
note = out / 'made.json'; made = json.loads(note.read_text()) if note.exists() else {}
for it in items:
    f = out / f"{it['id']}.mp3"; h = hashlib.sha1(it['text'].encode()).hexdigest()[:12]
    if made.get(it['id']) == h and f.exists(): continue
    parts = []
    for p in it['text'].split('\n'):
        a = tts.generate(simple(p).replace('「', '').replace('」', '').replace('〈', '，').replace('〉', ''), sid=10, speed=.9); parts += [np.asarray(a.samples, 'f4'), np.zeros(int(a.sample_rate * .6), 'f4')]
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'f32le', '-ar', str(a.sample_rate), '-ac', '1', '-i', '-', '-af', 'highpass=f=70,loudnorm=I=-17:TP=-1.5', '-ar', '44100', '-b:a', '72k', str(f)], input=np.concatenate(parts).tobytes(), check=True)
    made[it['id']] = h; note.write_text(json.dumps(made, indent=1)); print(it['id'], round(sum(map(len, parts)) / a.sample_rate, 1), 's')
