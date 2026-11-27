const APP_VERSION = '__BEELINE_VERSION__';
const CONFIG_KEY = 'beeline-assistant:v2:settings';
const API_URL = 'https://api.deepseek.com/chat/completions';
const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
if (window.BeelineAssistant?.version) return;
let appDestroyed = false;
let appScheduled = false;
let appTicking = false;
let panelHost = null;
let panel = null;
let selectedTab = null;
let previousRouteType = null;
let videoController = null;
let answerController = null;
let commonObserver = null;
let commonInterval = null;
let configLoaded = false;
let config = { apiKey: '', model: 'deepseek-flash', thinking: false };
let settingsStatus = '请在这里填写 DeepSeek API Key。';
let settingsAbort = null;
const actionLog = [];

class Cancelled extends Error { constructor() { super('操作已取消'); this.name = 'Cancelled'; } }
class Retryable extends Error { constructor(message) { super(message); this.name = 'Retryable'; } }

function cleanText(value) {
  return String(value ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\u00A0/g, ' ').trim();
}
function canonical(value) { return cleanText(value).replace(/\s+/g, ' '); }
function visible(element) {
  if (!element?.isConnected || !element.getClientRects().length) return false;
  return getComputedStyle(element).display !== 'none' && getComputedStyle(element).visibility !== 'hidden';
}
function routeInfo() {
  const raw = `${location.pathname}${location.hash}`;
  const at = raw.indexOf('?');
  const path = at < 0 ? raw : raw.slice(0, at);
  const params = new URLSearchParams(at < 0 ? '' : raw.slice(at + 1));
  const learn = path.match(/\/courseInfo\/learn\/courseWare\/([^/?#]+)/i);
  const paper = path.match(/\/courseInfo\/([^/?#]+)\/(homework|exam)$/i);
  const paperId = params.get('homeworkPaperId');
  if (learn) return { type: 'video', key: [learn[1], params.get('classId') || '', params.get('courseResourceId') || ''].join('|') };
  if (paper && paperId) {
    const kind = paper[2].toLowerCase();
    const key = [paper[1], params.get('classId') || '', paperId].join('|');
    // Preserve existing homework cache keys and isolate exams from homework.
    return { type: 'answer', kind, key: kind === 'exam' ? 'exam|' + key : key };
  }
  return { type: 'other', key: null };
}
function redact(value) {
  let text = String(value?.message || value || '未知错误');
  if (config.apiKey) text = text.split(config.apiKey).join('[密钥已隐藏]');
  return text.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[密钥已隐藏]').slice(0, 240);
}
function appLog(kind, message) {
  actionLog.unshift(`${new Date().toLocaleTimeString('zh-CN', { hour12: false })} ${kind === 'video' ? '看课' : kind === 'answer' ? '答题' : '设置'} · ${redact(message)}`);
  actionLog.length = Math.min(actionLog.length, 16);
}
function assertLive(signal) { if (appDestroyed || signal?.aborted) throw new Cancelled(); }
function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Cancelled()); return; }
    const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(new Cancelled()); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}
async function until(read, accept, signal, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    assertLive(signal);
    const value = read();
    if (accept(value)) return value;
    await delay(100, signal);
  } while (Date.now() < end);
  throw new Error('页面响应超时，请检查当前题目后继续。');
}
function fingerprint(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}

// Settings and API credentials stay in the userscript sandbox. The only page
// prototype bridge is the video module's synchronous mute guard.
async function loadSettings() {
  try {
    if (typeof GM_getValue === 'function') {
      const saved = await GM_getValue(CONFIG_KEY, null);
      if (saved && typeof saved === 'object') config = {
        apiKey: typeof saved.apiKey === 'string' ? saved.apiKey : '',
        model: typeof saved.model === 'string' && saved.model ? saved.model : 'deepseek-flash',
        thinking: saved.thinking === true,
      };
    }
    settingsStatus = config.apiKey ? '密钥已配置。可测试连接或前往作业页开始。' : '看课可直接使用；AI 答题需要先配置密钥。';
  } catch { settingsStatus = '设置读取失败；看课功能仍可使用。'; }
  configLoaded = true;
  renderPanel(true);
}

function apiRequest(body, credentials, signal) {
  return new Promise((resolve, reject) => {
    assertLive(signal);
    if (typeof GM_xmlhttpRequest !== 'function') {
      reject(new Error('AI 接口需要 Tampermonkey 环境，请按说明安装合并版。')); return;
    }
    let settled = false;
    let request = null;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      error ? reject(error) : resolve(value);
    };
    const abort = () => { finish(new Cancelled()); try { request?.abort(); } catch { /* Already finished. */ } };
    const timeout = credentials.thinking ? 120000 : 60000;
    // anonymous mode may use fetch internally; enforce our own timeout as well.
    const timer = setTimeout(() => {
      finish(new Retryable('AI 请求超时'));
      try { request?.abort(); } catch { /* Already finished. */ }
    }, timeout);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      request = GM_xmlhttpRequest({ method: 'POST', url: API_URL, anonymous: true,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${credentials.apiKey}` },
        data: JSON.stringify(body), timeout,
        onload(response) {
          if (settled) return;
          if (signal?.aborted) { abort(); return; }
          const code = Number(response.status);
          if (code === 401 || code === 403) { finish(new Error('API 密钥无效或无权限，请检查设置。')); return; }
          if (code === 402) { finish(new Error('DeepSeek 账户余额不足，请在官方平台检查余额。')); return; }
          if (code === 429 || code >= 500 || code === 0) { finish(new Retryable(`AI 服务暂不可用（HTTP ${code}）`)); return; }
          if (code < 200 || code >= 300) { finish(new Error(`AI 请求失败（HTTP ${code}），请检查模型配置。`)); return; }
          try {
            const parsed = typeof response.response === 'object' && response.response !== null
              ? response.response : JSON.parse(response.responseText || 'null');
            if (!parsed || parsed.error) throw new Error('接口返回错误');
            finish(null, parsed);
          } catch { finish(new Retryable('AI 接口返回的数据无法读取')); }
        },
        onerror() { finish(new Retryable('AI 网络请求失败')); },
        ontimeout() { finish(new Retryable('AI 请求超时')); },
        onabort() { finish(new Cancelled()); },
      });
    } catch (error) { finish(new Error(`无法调用接口：${redact(error)}`)); }
  });
}

async function saveSettings() {
  if (!panel || !configLoaded) return;
  try {
    if (typeof GM_setValue !== 'function') throw new Error('请在 Tampermonkey 中安装脚本后保存密钥。');
    const key = panel.key.value.trim() || config.apiKey;
    const model = panel.model.value.trim() || 'deepseek-flash';
    if (!/^[\w./:-]+$/.test(model)) throw new Error('模型名称含有不支持的字符。');
    answerController.pause('AI 设置已更改，点击“继续”重新开始。');
    settingsAbort?.abort();
    config = { apiKey: key, model, thinking: panel.thinking.checked };
    await GM_setValue(CONFIG_KEY, { ...config });
    panel.key.value = '';
    settingsStatus = key ? '设置已保存，密钥保存在扩展脚本存储中。' : '模型设置已保存；AI 密钥尚未配置。';
  } catch (error) { settingsStatus = redact(error); }
  renderPanel(true);
}
async function forgetKey() {
  if (typeof GM_setValue !== 'function') return;
  answerController.pause('密钥已清除。');
  settingsAbort?.abort();
  config = { ...config, apiKey: '' };
  await GM_setValue(CONFIG_KEY, { ...config });
  if (panel) panel.key.value = '';
  settingsStatus = '已清除保存的密钥；看课功能不受影响。';
  renderPanel(true);
}
async function testConnection() {
  if (!config.apiKey) { settingsStatus = '请先填写并保存 API Key。'; renderPanel(); return; }
  settingsAbort?.abort();
  const controller = new AbortController();
  settingsAbort = controller;
  settingsStatus = '正在测试连接…'; renderPanel();
  try {
    const result = await apiRequest({ model: config.model, stream: false,
      thinking: { type: 'disabled' }, max_tokens: 64, response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: '只输出 JSON：{"ok":true}' }] }, { ...config, thinking: false }, controller.signal);
    assertLive(controller.signal);
    if (JSON.parse(result.choices?.[0]?.message?.content || '{}').ok !== true) throw new Error('接口已响应，但测试内容不符合要求。');
    settingsStatus = '连接成功，可以在当前作业页开始 AI 答题。';
  } catch (error) { if (error.name !== 'Cancelled') settingsStatus = redact(error); }
  finally { if (settingsAbort === controller) settingsAbort = null; renderPanel(); }
}
