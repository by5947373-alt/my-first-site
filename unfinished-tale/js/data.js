// 依「第幾章、第幾幅」排好作品：每章 perChapter 幅，尚未提供的位置補上空框
import data from '../works.js';

export const label = (w) => `${w.chapter}-${w.no}　${w.title}`;
data.chapters.forEach((c, i) => {
  const chapter = i + 1;
  c.works = Array.from({ length: data.perChapter }, (_, k) => {
    const no = k + 1;
    return data.works.find((w) => w.chapter === chapter && w.no === no)
      || { chapter, no, id: `blank-${chapter}-${no}`, title: '尚未寫下', description: '本章的故事仍在書寫中。', blank: true };
  });
});
export default data;
