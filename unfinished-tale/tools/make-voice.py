"""用 works.js 的文字產生語音導覽 assets/voice/*.mp3。文字或語氣改過後重跑即可，只重做有變動的段落。
需要 qwen-tts、opencc-python-reimplemented、ffmpeg，以及 Qwen3-TTS-12Hz-1.7B-VoiceDesign 模型（Apache-2.0）。
用法：python3 tools/make-voice.py 模型資料夾 [只做這些段落 id …]；環境變數 SEED 可換一種念法。
注意：一定要餵簡體字，繁體字會被念成粵語。"""
import hashlib, json, os, pathlib, subprocess, sys
import numpy as np, torch
from opencc import OpenCC
from qwen_tts import Qwen3TTSModel

WHO = '四十多岁的男性，说普通话（国语），带自然的台湾腔。声音低沉温暖，略带沙哑，像说书人在烛光旁对身边的人讲故事。感情充沛，节奏有轻重快慢，会停顿、会叹息，咬字放松自然，口语化，绝对不要播音腔、不要字正腔圆。'
MOOD = {
    'prologue': '这一段：神秘而温柔，像轻轻翻开一本旧书，邀请人走进来，说到遗憾时声音放轻。',
    'chapter-1': '这一段：带着渴望和怅惘，像隔着玻璃望着得不到的东西。',
    'match-girl': '这一段：非常心疼、怜惜，声音微微发颤，说到只隔一层玻璃时几乎哽咽。',
    'mermaid': '这一段：哀伤而深情，越说越轻，最后的问句带着真心的困惑和不舍。',
    'pea': '这一段：先是带一点调侃的笑意，后来转为感叹和疼惜，问句意味深长。',
    'mirror': '这一段：温柔地心疼一个受过伤的孩子，说到天鹅时语气亮起来，最后又低下去。',
    'chapter-2': '这一段：压抑、沉重，像在说一个挣不脱的命运。',
    'red-shoes': '这一段：紧张急促，呼吸起伏，像停不下来的舞步，最后疲惫地慢下来发问。',
    'shadow': '这一段：阴沉、不安，压低声音像在说一个可怕的秘密，最后带着寒意发问。',
    'emperor': '这一段：带着讽刺和冷笑，夸张地说起国王，说到小孩时忽然认真，最后沉重。',
    'chapter-3': '这一段：神秘、狐疑，像在揭穿一个美丽的谎言。',
    'chapter-4': '这一段：沉痛而敬重，像在悼念无声付出的人。',
    'finale': '这一段：感慨万千，非常轻、非常慢，像依依不舍地合上书，留下一声叹息。',
}
root = pathlib.Path(__file__).parent.parent; out = root / 'assets/voice'; out.mkdir(exist_ok=True)
items = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', "import {script} from './js/script.js'; console.log(JSON.stringify(script))"], cwd=root))
simple = OpenCC('tw2sp').convert; only = sys.argv[2:]; seed = int(os.environ.get('SEED', 7))
note = out / 'made.json'; made = json.loads(note.read_text()) if note.exists() else {}
tts = None
for it in items:
    f = out / f"{it['id']}.mp3"; how = WHO + MOOD.get(it['id'], '这一段：真挚动情，像在说自己亲身的遗憾。')
    h = hashlib.sha1((it['text'] + how).encode()).hexdigest()[:12]
    if it['id'] not in only if only else made.get(it['id']) == h and f.exists(): continue
    tts = tts or Qwen3TTSModel.from_pretrained(sys.argv[1], device_map='cpu', dtype=torch.float32)
    torch.manual_seed(seed); text = simple(it['text']).replace('「', '').replace('」', '').replace('〈', '，').replace('〉', '')
    wav, sr = tts.generate_voice_design(text=text, language='Chinese', instruct=how)
    if os.environ.get('RAW'): np.save(f"{os.environ['RAW']}/{it['id']}-{seed}.npy", wav[0])
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'f32le', '-ar', str(sr), '-ac', '1', '-i', '-', '-af', 'highpass=f=55,loudnorm=I=-17:TP=-1.5:LRA=14,apad=pad_dur=0.5', '-ar', '44100', '-b:a', '80k', str(f)], input=np.asarray(wav[0], 'f4').tobytes(), check=True)
    made[it['id']] = h; note.write_text(json.dumps(made, indent=1)); print(it['id'], round(len(wav[0]) / sr, 1), 's', flush=True)
