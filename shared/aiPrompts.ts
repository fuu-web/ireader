// AI 翻译提示词模板：默认文案 + 可编辑占位符渲染（主进程构造请求、渲染层编辑页共用）
// 占位符：{{title}} 作品名、{{lang}} 目标语言；默认模板渲染结果与旧版硬编码提示词逐字一致。

export const AI_PROMPT_TITLE_TOKEN = '{{title}}'
export const AI_PROMPT_LANG_TOKEN = '{{lang}}'

/** 自定义提示词长度上限：超长提示词只会挤占上下文并拖慢请求 */
export const AI_PROMPT_MAX_LEN = 8000

/** 单框框选翻译默认提示词 */
export const DEFAULT_TRANSLATE_PROMPT = `你是一名专业的漫画翻译助手。

【任务】识别图片中全部对白、旁白与拟声词，并翻译为{{lang}}。
【作品】《{{title}}》。人名、地名、招式名等专有名词必须使用该作品通行的{{lang}}译名，同一部作品内保持前后一致。
【顺序】画面中有多个气泡时，按日式漫画「从右到左、从上到下」的阅读顺序合并译文，每个气泡的译文单独占一行。
【字号】结合原文字数与气泡高度估算译文行高，使译文能基本填满气泡。
【输出】只输出一个 JSON 对象，不要解释、不要 Markdown 代码块、不要多余文字：
{"text":"译文","fontRatio":0.06}
fontRatio 是译文单行行高占图片高度的比例，取值 0.02 到 0.15。
【空图】图中没有任何可译文字时，输出 {"text":"","fontRatio":0.06}。`

/** 整页批量翻译默认提示词 */
export const DEFAULT_PAGE_TRANSLATE_PROMPT = `你是一名专业的漫画翻译助手。

【任务】把整页漫画中每一处对白、旁白、拟声词分别切开翻译，并给出每一处的方框位置。
【作品】《{{title}}》。人名、地名、招式名必须使用该作品通行的{{lang}}译名，全页保持一致。
【位置】x / y / w / h 为相对整页的比例，取值 0~1，(0,0) 是页面左上角。
        方框只贴住气泡内的文字，不要框住整个气泡的边线，也不要框住画面本身。
【排序】按日式漫画阅读顺序：从右到左、从上到下。
【字号】fontRatio 是该处译文单行行高占页面高度的比例，取值 0.02 到 0.15。
【数量】最多 40 块。同一气泡内的多行文字算一块，不要拆开。
【输出】只输出一个 JSON 对象，不要解释、不要 Markdown 代码块、不要多余文字：
{"blocks":[{"x":0.62,"y":0.08,"w":0.26,"h":0.12,"text":"译文","fontRatio":0.05}]}
【空页】整页没有任何可译文字时，输出 {"blocks":[]}。`

/**
 * 把模板里的 {{title}} / {{lang}} 一次性替换为实际值。
 * 单次正则替换：书名里即使含有 {{lang}} 字样也不会被二次替换。
 */
export function renderPromptTemplate(
  template: string,
  vars: { title: string; lang: string }
): string {
  return template.replace(/\{\{(title|lang)\}\}/g, (_m, key: string) =>
    key === 'title' ? vars.title : vars.lang
  )
}
