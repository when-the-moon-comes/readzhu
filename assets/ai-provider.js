const DEFAULTS = { baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiKey: '', enabled: false, rememberKey: false };

export function loadProviderConfig() {
  try { return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem('duzhu-provider') || '{}')) }; }
  catch { return { ...DEFAULTS }; }
}
export function saveProviderConfig(config) {
  const safe = { ...DEFAULTS, ...config };
  const sessionConfig = { ...safe };
  if (!safe.rememberKey) { safe.apiKey = ''; }
  localStorage.setItem('duzhu-provider', JSON.stringify(safe));
  return sessionConfig;
}
export function clearProviderConfig() { localStorage.removeItem('duzhu-provider'); }
export function providerReady(config) { return Boolean(config?.enabled && config.baseUrl && config.model && config.apiKey); }
export function responseUrl(baseUrl) { return `${String(baseUrl || '').replace(/\/+$/, '')}/v1/responses`; }

const CATEGORIES = ['claim','method','evidence','limitation','thesis','definition','reasoning','counterpoint','imagery','shift','character'];
const GENRE_CATEGORIES = { paper:['claim','method','evidence','limitation'], theory:['thesis','definition','reasoning','counterpoint'], novel:['imagery','shift','character'] };
const CATEGORY_LABELS = { claim:'核心论点', method:'研究方法', evidence:'关键结果 / 证据', limitation:'局限与转折', thesis:'中心命题', definition:'概念定义', reasoning:'推理步骤 / 例证', counterpoint:'反驳与张力', imagery:'意象与语言细节', shift:'视角 / 情绪转折', character:'人物关系线索' };

export function categoryLabel(category) { return CATEGORY_LABELS[category] || category || '阅读线索'; }
export function densityLimit(density, sentenceCount) {
  const ratio = density === 'concise' ? .08 : density === 'detailed' ? .18 : .12;
  return Math.max(1, Math.ceil(sentenceCount * ratio));
}
export function buildSentenceRequest(config, task) {
  const allowedCategories = GENRE_CATEGORIES[task.genre] || GENRE_CATEGORIES.theory;
  const context = task.sentences.filter(s => !s.contextOnly).map(s => `[${s.id}] ${s.text}`).join('\n');
  const contextOnly = task.sentences.filter(s => s.contextOnly).map(s => `[CONTEXT_ONLY ${s.id}] ${s.text}`).join('\n');
  const novelRule = task.genre === 'novel' ? '小说只允许返回当前范围内的 imagery、shift、character；严格无剧透，只能依据本次文本，禁止判断伏笔结局。' : '';
  const instruction = [
    '你是阅读器里的“笔记模式”智能荧光笔。',
    '只筛选少量关键句并分类，不生成摘要、大纲、解释或改写原文。',
    '只能从可划线句子的 ID 中选择，严禁返回 CONTEXT_ONLY 句子。',
    `最多返回 ${densityLimit(task.density, task.sentences.filter(s => !s.contextOnly).length)} 条，不要超过所选密度。`,
    `cat 必须从以下体裁类别中选择：${allowedCategories.join(', ')}。`,
    '只返回符合 JSON Schema 的 items 数组；无合适句子时返回空数组。',
    novelRule,
    '相邻且共同构成完整论点时可分别返回；不要标记普通背景句。'
  ].filter(Boolean).join('\n');
  return {
    model: config.model,
    store: false,
    instructions: instruction,
    input: `文本类型：${task.genre}\n分析范围：${task.scopeLabel || task.scope || ''}\n\n${contextOnly ? `辅助上下文（不可返回）：\n${contextOnly}\n\n` : ''}可划线句子：\n${context}`,
    text: {
      format: {
        type: 'json_schema', name: 'note_mode_marks', strict: true,
        schema: {
          type: 'object', additionalProperties: false, required: ['items'],
          properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id','cat'], properties: { id: { type:'string' }, cat: { type:'string', enum:allowedCategories } } } } }
        }
      }
    }
  };
}
function outputTextFromResponse(data) {
  if (typeof data?.output_text === 'string' && data.output_text.trim()) return data.output_text.trim();
  const parts=[];
  for (const item of data?.output || []) {
    if (item?.type !== 'message' || item.status === 'incomplete') continue;
    for (const content of item.content || []) {
      if (content?.type === 'refusal' && content.refusal) throw Object.assign(new Error(`模型拒绝了本次请求：${content.refusal}`),{code:'provider_refusal'});
      if ((content?.type === 'output_text' || content?.type === 'text') && typeof content.text === 'string' && content.text.trim()) parts.push(content.text.trim());
    }
  }
  return parts.join('\n').trim();
}
function jsonCandidate(raw) {
  const text=String(raw||'').trim();
  const fenced=text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if(fenced) return fenced[1].trim();
  const start=text.indexOf('{'); if(start<0) return text;
  let depth=0,quoted=false,escaped=false;
  for(let i=start;i<text.length;i++){
    const ch=text[i];
    if(quoted){if(escaped) escaped=false; else if(ch==='\\') escaped=true; else if(ch==='"') quoted=false; continue;}
    if(ch==='"'){quoted=true;continue;}
    if(ch==='{') depth++; else if(ch==='}'&&--depth===0) return text.slice(start,i+1);
  }
  return text;
}
function responseDiagnostic(data, raw) {
  const status=data?.status || 'unknown'; const reason=data?.incomplete_details?.reason || '';
  const preview=String(raw||'').replace(/\s+/g,' ').slice(0,180);
  return `Responses 状态：${status}${reason?`（${reason}）`:''}；输出类型：${(data?.output||[]).map(x=>x?.type||'unknown').join(', ')||'无'}；文本片段：${preview?`“${preview}”`:'（空）'}`;
}
export function parseResponsesOutput(data) {
  if(data?.status==='incomplete' || data?.output?.some(item=>item?.status==='incomplete')) throw Object.assign(new Error(`Provider 响应未完成：${data?.incomplete_details?.reason || data?.output?.find(item=>item?.status==='incomplete')?.incomplete_details?.reason || '未知原因'}。请减少分析范围后重试。`),{code:'incomplete_response'});
  if(data?.status==='failed') throw Object.assign(new Error(`Provider 响应失败：${data?.error?.message || '未提供原因'}。`),{code:'provider_failed'});
  const raw=outputTextFromResponse(data);
  if(!raw) throw Object.assign(new Error(`Provider 未返回可解析的文本。${responseDiagnostic(data,raw)}`),{code:'empty_output'});
  try { return JSON.parse(jsonCandidate(raw)); }
  catch { throw Object.assign(new Error(`Provider 返回内容不是有效 JSON。${responseDiagnostic(data,raw)}`),{code:'invalid_json'}); }
}
export function validateSentenceResult(result, sentences, density, genre = 'theory') {
  if (!result || !Array.isArray(result.items)) throw Object.assign(new Error('DeepSeek 返回格式不符合笔记模式 schema。'), { code:'invalid_schema' });
  const allowed = new Map(sentences.filter(s => !s.contextOnly).map(s => [s.id, s]));
  const allowedCategories = GENRE_CATEGORIES[genre] || GENRE_CATEGORIES.theory;
  const max = densityLimit(density, allowed.size);
  const seen = new Set(); const items = [];
  for (const item of result.items) {
    if (!item || !allowed.has(item.id) || seen.has(item.id) || items.length >= max || !allowedCategories.includes(item.cat)) continue;
    seen.add(item.id); items.push({ id:item.id, cat:item.cat, text:allowed.get(item.id).text, paragraphId:allowed.get(item.id).paragraphId, sentenceIndex:allowed.get(item.id).index, locatable:true });
  }
  return { items, limitations: result.items.length > items.length ? ['部分模型返回项被客户端过滤，以确保范围、体裁和密度安全。'] : [] };
}
export async function requestResponses(config, task, signal) {
  if (!providerReady(config)) throw Object.assign(new Error('尚未配置可用的 DeepSeek Provider。'), { code:'not_configured' });
  const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 120000);
  const onAbort = () => controller.abort(); signal?.addEventListener('abort', onAbort, { once:true });
  try {
    const res = await fetch(responseUrl(config.baseUrl), { method:'POST', cache:'no-store', headers:{ 'Content-Type':'application/json', Authorization:`Bearer ${config.apiKey}` }, body:JSON.stringify(buildSentenceRequest(config, task)), signal:controller.signal });
    if (!res.ok) { const detail = await res.text().catch(()=>''); let message = `DeepSeek 请求失败（${res.status}）。`; try { const parsed=JSON.parse(detail); message += ` ${parsed.error?.message || parsed.message || ''}`; } catch {} const error = new Error(res.status === 429 ? 'DeepSeek 限流，请稍后重试。' : message.trim()); error.code = res.status === 429 ? 'rate_limited' : `http_${res.status}`; throw error; }
    const data = await res.json(); const result=parseResponsesOutput(data);
    return validateSentenceResult(result, task.sentences, task.density, task.genre);
  } catch (error) { if (error.name === 'AbortError') throw Object.assign(new Error('分析已取消或超时。'), { code:'cancelled' }); throw error; }
  finally { clearTimeout(timeout); signal?.removeEventListener('abort', onAbort); }
}
export function cacheKey(task, config) { return JSON.stringify(['note-mode-v2', config.model, task.bookHash, task.scope, task.genre, task.density, task.sentences.map(s => [s.id,s.text])]); }
