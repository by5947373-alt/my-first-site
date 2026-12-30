// 語音導覽的段落與講稿。文字取自 works.js；錄音由 tools/make-voice.py 依這份講稿產生
import data from './data.js';

const cn = (n) => { const d = '零一二三四五六七八九'; return n < 10 ? d[n] : (n > 19 ? d[n / 10 | 0] : '') + '十' + (n % 10 ? d[n % 10] : ''); };
export const script = [
  { id: 'prologue', hash: 'book', name: '序章　關於《未竟之書》', text: `歡迎來到，未竟之書。\n${data.tagline}\n${data.concept.map((c) => c.text).join('\n')}` },
  ...data.chapters.flatMap((c, i) => [
    { id: `chapter-${i + 1}`, hash: `chapter-${i + 1}`, name: `${c.no}　${c.name}`, chapter: c, text: `${c.no}，${c.name}。\n${c.intro}` },
    ...c.works.filter((w) => !w.blank).map((w) => ({ id: w.id, hash: `work-${String(w.no).padStart(2, '0')}`, name: `${String(w.no).padStart(2, '0')}　${w.title}`, work: w, text: `第${cn(w.no)}幅，${w.title}。${w.source ? w.source + '。' : ''}\n${w.description}` })),
  ]),
  { id: 'finale', hash: 'finale', name: '終章　最後一頁', text: `終章，最後一頁。\n${data.closing.join('\n')}` },
];
