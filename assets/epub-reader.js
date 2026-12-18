const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
const dirname = path => path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
const resolvePath = (base, target) => {
  const raw = target.split('#')[0];
  const parts = `${base}${raw}`.split('/'); const out = [];
  parts.forEach(part => { if (!part || part === '.') return; if (part === '..') out.pop(); else out.push(part); });
  return out.join('/');
};
const text = node => clean(node?.textContent || '');

async function xml(zip, path) { return new DOMParser().parseFromString(await zip.file(path).async('text'), 'application/xml'); }
function first(root, name) { return root.getElementsByTagNameNS('*', name)[0] || root.getElementsByTagName(name)[0]; }
function all(root, name) { return [...root.getElementsByTagNameNS('*', name), ...root.getElementsByTagName(name)].filter((node, i, arr) => arr.indexOf(node) === i); }

function extractBlocks(doc) {
  const blocks = [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,td,th')]
    .map(node => ({ tag: node.tagName.toLowerCase(), text: text(node) }))
    .filter(item => item.text.length > 0);
  if (!blocks.length) {
    const fallback = clean(doc.body?.textContent || doc.textContent);
    if (fallback) blocks.push({ tag: 'p', text: fallback });
  }
  return blocks;
}

function titleFromBlocks(blocks, fallback) { return blocks.find(x => /^h[1-6]$/.test(x.tag))?.text || fallback; }

export async function parseEpub(file, onProgress = () => {}) {
  if (!globalThis.JSZip) throw new Error('EPUB 解析依赖未加载，请检查网络后刷新页面。');
  const buffer = await file.arrayBuffer(); onProgress(.08);
  const zip = await JSZip.loadAsync(buffer); onProgress(.18);
  const containerPath = 'META-INF/container.xml';
  if (!zip.file(containerPath)) throw new Error('不是有效的 EPUB：缺少 container.xml。');
  const container = await xml(zip, containerPath);
  const rootfile = first(container, 'rootfile'); const opfPath = rootfile?.getAttribute('full-path');
  if (!opfPath || !zip.file(opfPath)) throw new Error('EPUB 结构不完整：找不到 OPF 文件。');
  const opf = await xml(zip, opfPath); const opfDir = dirname(opfPath);
  const metadata = first(opf, 'metadata');
  const title = text(first(metadata, 'title')) || file.name.replace(/\.epub$/i, '');
  const author = text(first(metadata, 'creator')) || '未知作者';
  const manifest = new Map(); all(opf, 'item').forEach(item => manifest.set(item.getAttribute('id'), { href: resolvePath(opfDir, item.getAttribute('href') || ''), media: item.getAttribute('media-type') || '', props: item.getAttribute('properties') || '' }));
  const spine = all(opf, 'itemref').map(item => manifest.get(item.getAttribute('idref'))).filter(item => item && /^application\/(xhtml|html)/i.test(item.media));
  if (!spine.length) throw new Error('EPUB 中没有可阅读的 XHTML 章节。');
  const chapters = [];
  for (let i = 0; i < spine.length; i += 1) {
    const item = spine[i]; const entry = zip.file(item.href); if (!entry) continue;
    const chapterDoc = new DOMParser().parseFromString(await entry.async('text'), 'text/html');
    const blocks = extractBlocks(chapterDoc); const chapterId = `chapter-${i + 1}`;
    chapters.push({ id: chapterId, href: item.href, title: titleFromBlocks(blocks, `第 ${i + 1} 章`), level: 0, paragraphs: blocks.map((block, index) => ({ id: `${chapterId}-p-${index + 1}`, ...block, index })) });
    onProgress(.2 + .6 * ((i + 1) / spine.length));
  }
  const book = { id: '', title, author, format: 'EPUB', fileName: file.name, size: file.size, chapters, chapterCount: chapters.length, wordCount: chapters.reduce((n, c) => n + c.paragraphs.reduce((m, p) => m + p.text.length, 0), 0), hash: '', importedAt: Date.now(), updatedAt: Date.now(), lastReadAt: 0, cover: '' };
  onProgress(1); return { book, buffer };
}

export function flattenToc(book) { return book.chapters.map((chapter, index) => ({ ...chapter, index })); }
export function normaliseQuery(value) { return clean(value).toLocaleLowerCase(); }
export function searchBook(book, query) {
  const q = normaliseQuery(query); if (!q) return [];
  const hits = []; book.chapters.forEach((chapter, chapterIndex) => chapter.paragraphs.forEach(paragraph => {
    const hay = normaliseQuery(paragraph.text); let from = 0; let index;
    while ((index = hay.indexOf(q, from)) >= 0) { hits.push({ chapterIndex, chapterId: chapter.id, chapterTitle: chapter.title, paragraphId: paragraph.id, text: paragraph.text, index }); from = index + Math.max(1, q.length); }
  })); return hits;
}
export function splitSentences(text, paragraphId) {
  const source = clean(text); if (!source) return [];
  const parts = []; let start = 0; const stack = [];
  const opens = new Map([['“','”'],['「','」'],['『','』'],['（','）'],['(',' )'.trim()],['【','】']]);
  const closes = new Set(['”','」','』','）',')','】']);
  const abbreviations = /(?:\\b(?:e\\.g|i\\.e|etc|mr|mrs|ms|dr|prof|fig|no|vs|approx|st|jr|sr)\\.|\\b(?:u\\.s|u\\.k))$/i;
  let i=0;
  while(i<source.length){
    const ch=source[i];
    if(opens.has(ch)) stack.push(opens.get(ch).trim());
    else if(closes.has(ch)){ const index=stack.lastIndexOf(ch); if(index>=0) stack.splice(index,1); }
    let terminal='。！？；!?;'.includes(ch);
    if(ch==='.'){
      const prev=source[i-1]||'', next=source[i+1]||'';
      const token=source.slice(Math.max(0,i-12),i+1).trim();
      terminal=!(/\\d/.test(prev)&&/\\d/.test(next))&&!abbreviations.test(token)&&(!next||/\\s|[”」』）)】]/.test(next));
    }
    if(terminal){
      let depth=stack.length, end=i+1, j=i+1;
      while(j<source.length&&closes.has(source[j])&&depth>0){depth--;end=++j;}
      if(depth===0){ while(end<source.length&&/\\s/.test(source[end])) end++; const value=source.slice(start,end); if(value.trim()) parts.push(value); start=end; i=end; stack.length=0; continue; }
    }
    i++;
  }
  const tail=source.slice(start); if(tail.trim()) parts.push(tail);
  return (parts.length?parts:[source]).map((value,index)=>({id:`${paragraphId}-s-${index+1}`,paragraphId,index,text:value}));
}
export function sentenceUnits(paragraphs, contextIds = []) {
  const context = new Set(contextIds); return paragraphs.flatMap(p => splitSentences(p.text, p.id).map(s => ({ ...s, contextOnly:context.has(s.id) })));
}
