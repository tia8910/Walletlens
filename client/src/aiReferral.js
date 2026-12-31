// Which AI assistant sent this visitor, from the referrer or the utm_source
// some of them add. Only the assistant's name is used, never the question.
const ENGINES = [
  ['chatgpt', /(^|\.)(chatgpt\.com|chat\.openai\.com)$/], ['perplexity', /(^|\.)perplexity\.ai$/],
  ['gemini', /^gemini\.google\.com$/], ['copilot', /^copilot\.(microsoft|cloud\.microsoft)(\.com)?$/],
  ['claude', /(^|\.)claude\.ai$/], ['grok', /(^|\.)grok\.com$/], ['deepseek', /(^|\.)deepseek\.com$/],
  ['meta_ai', /(^|\.)meta\.ai$/], ['mistral', /^chat\.mistral\.ai$/], ['you', /(^|\.)you\.com$/], ['duck_ai', /(^|\.)duck\.ai$/],
]
export function aiEngine(referrer = '', search = '') {
  const hosts = []
  try { hosts.push(new URL(referrer).hostname) } catch { /* no referrer */ }
  const utm = new URLSearchParams(search).get('utm_source')
  if (utm) hosts.push(utm.toLowerCase())
  for (const h of hosts) for (const [name, re] of ENGINES) if (re.test(h) || h === name) return name
  return null
}
