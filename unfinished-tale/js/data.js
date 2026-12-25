// 依作品編號（檔名前的 01、02…）分配章節：每章 perChapter 幅，尚未提供的位置補上空框
import data from '../works.js';

const n = data.perChapter;
export const label = (w) => `${String(w.no).padStart(2, '0')}　${w.title}`;
const byNo = new Map(data.works.map((w) => [w.no, w]));
data.chapters.forEach((c, i) => {
  c.works = Array.from({ length: n }, (_, k) => {
    const no = i * n + k + 1;
    return byNo.get(no) || { no, id: `blank-${no}`, title: '尚未寫下', description: '本章的故事仍在書寫中。', blank: true };
  });
});
export default data;
