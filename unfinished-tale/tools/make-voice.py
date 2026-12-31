"""用 works.js 的文字產生語音導覽 assets/voice/*.mp3。文字或語氣改過後重跑即可，只重做有變動的段落。
需要 qwen-tts、opencc-python-reimplemented、ffmpeg，以及 Qwen3-TTS-12Hz-1.7B-VoiceDesign 模型（Apache-2.0）。
用法：python3 tools/make-voice.py 模型資料夾 [只做這些段落 id …]；環境變數 SEED 可換一種念法。
注意：一定要餵簡體字，繁體字會被念成粵語。"""
import hashlib, json, os, pathlib, subprocess, sys
import numpy as np, torch
from opencc import OpenCC
from qwen_tts import Qwen3TTSModel

# 情緒要寫在最前面，聲線放後面，念出來才有感情
WHO = '中年男性，台湾国语，温暖磁性、略带沙哑的嗓音，像深夜电台里动了真情的说故事人。忽轻忽重，语调高低起伏明显，句尾带着叹息，说得很口语，不要播音腔。'
MOOD = {
    'prologue': '用神秘而深情的语气说，像翻开一本旧书、邀请人走进来，说到遗憾时声音发颤。',
    'chapter-1': '用充满渴望又惆怅的语气说，像隔着玻璃望着得不到的东西，几乎叹息。',
    'match-girl': '用非常感伤、心疼怜惜的语气说，声音发颤，说到隔着玻璃时几乎哽咽。',
    'mermaid': '用非常哀伤而深情的语气说，越说越不舍，最后的问句带着哽咽。',
    'pea': '先带着调侃的笑意说，后来转为心疼和感叹，最后的问句意味深长。',
    'mirror': '用非常怜惜的语气说，心疼一个受过伤的孩子，说到天鹅时激动起来，最后难过地低下去。',
    'chapter-2': '用沉痛压抑的语气说，像在说一个挣不脱的命运，带着不甘。',
    'red-shoes': '用焦急、激动的语气说，呼吸急促，像停不下来的舞步，最后疲惫而悲伤地发问。',
    'shadow': '用恐惧不安的语气说，压低声音像在说一个可怕的秘密，最后带着颤抖发问。',
    'emperor': '用讽刺、夸张的语气说，带着冷笑，说到小孩时忽然认真，最后沉重难过。',
    'nightingale': '用怀念而惋惜的语气说，说到金鸟时略带嘲讽，说到窗外的夜莺时温柔下来、充满不舍，最后的问句轻轻叹息。',
    'chapter-3': '用神秘、狐疑的语气说，像在揭穿一个美丽的谎言，语调起伏大。',
    'chapter-4': '用沉痛而敬重的语气说，像在悼念默默付出的人，声音哽咽。',
    'finale': '用感慨万千、依依不舍的语气说，很轻很慢，像舍不得合上书，声音发颤。',
}
root = pathlib.Path(__file__).parent.parent; out = root / 'assets/voice'; out.mkdir(exist_ok=True)
items = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', "import {script} from './js/script.js'; console.log(JSON.stringify(script))"], cwd=root))
simple = lambda t: OpenCC('tw2sp').convert(t).replace('擡', '抬').replace('牠', '它'); only = sys.argv[2:]; seed = int(os.environ.get('SEED', 11))
note = out / 'made.json'; made = json.loads(note.read_text()) if note.exists() else {}
todo = []
for it in items:
    how = MOOD.get(it['id'], '用非常真挚动情的语气说，像在说自己亲身的遗憾，声音发颤。') + WHO; h = hashlib.sha1((it['text'] + how).encode()).hexdigest()[:12]
    if it['id'] in only if only else made.get(it['id']) != h or not (out / f"{it['id']}.mp3").exists(): todo.append((it['id'], simple(it['text']).replace('「', '').replace('」', '').replace('〈', '，').replace('〉', ''), how, h))
todo.sort(key=lambda t: len(t[1]))  # 長度相近的一起錄，較快
tts = Qwen3TTSModel.from_pretrained(sys.argv[1], device_map='cpu', dtype=torch.float32) if todo else None
for n in range(0, len(todo), 2):  # 一次兩段，再多會用完 16 GB 記憶體
    part = todo[n:n + 2]; torch.manual_seed(seed)
    wavs, sr = tts.generate_voice_design(text=[t[1] for t in part], language=['Chinese'] * len(part), instruct=[t[2] for t in part], temperature=1.0)
    for (id, _, _, h), wav in zip(part, wavs):
        if os.environ.get('RAW'): np.save(f"{os.environ['RAW']}/{id}-{seed}.npy", wav)
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'f32le', '-ar', str(sr), '-ac', '1', '-i', '-', '-af', 'highpass=f=55,loudnorm=I=-17:TP=-1.5:LRA=14,apad=pad_dur=0.5', '-ar', '44100', '-b:a', '80k', str(out / f'{id}.mp3')], input=np.asarray(wav, 'f4').tobytes(), check=True)
        made[id] = h; note.write_text(json.dumps(made, indent=1)); print(id, round(len(wav) / sr, 1), 's', flush=True)
