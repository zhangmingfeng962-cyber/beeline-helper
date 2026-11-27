const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const FakeTimers = require('@sinonjs/fake-timers');
const source = fs.readFileSync(path.join(__dirname, '../dist/beeline-helper.user.js'), 'utf8');
const PAPER_URL = 'https://www.beeline-ai.com/student/#/courseInfo/course-a/homework?homeworkPaperId=paper-a&classId=class-a';
const EXAM_URL = PAPER_URL.replace('/homework?', '/exam?') + '&type=1';
const KEY = 'test-api-key-kept-in-gm-only';
const CONFIG_KEY = 'beeline-assistant:v2:settings';
function question(type, id = 1) {
  return { type, stem: `模拟文字题 ${id}`, choices: [], blanks: type === 'completion' ? ['', ''] : [], answer: '',
    solution: type === 'single' ? { choices: ['B'] } : type === 'multiple' ? { choices: ['A','C'] }
      : type === 'judgement' ? { choices: ['T'] } : type === 'completion' ? { blanks: ['第一空','第二空'] }
        : { answer: '第一段完整答案。\n第二段完整答案。' } };
}
async function fixture(questions, options = {}) {
  questions = structuredClone(questions);
  const dom = new JSDOM('<!doctype html><html><body><main id="LayoutTeaching"><div class="homework-edit"></div></main></body></html>',
    { url: options.exam ? EXAM_URL : PAPER_URL, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const clock = FakeTimers.withGlobal(w).install({ now: 1700000000000, toFake: ['Date','setTimeout','clearTimeout','setInterval','clearInterval'] });
  const gm = new Map([[CONFIG_KEY, { apiKey: options.noKey ? '' : KEY, model: 'deepseek-flash', thinking: options.thinking || false }]]);
  const requests = [], headers = [], errors = [], clicked = [];
  let active = options.active || 1, submits = 0, confirmations = 0, aborted = 0;
  const escape = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
  w.addEventListener('error', event => errors.push(event.error));
  w.HTMLElement.prototype.getClientRects = function () { return this.closest('[hidden]') ? [] : [{ width: 300, height: 100 }]; };
  w.GM_getValue = (key, fallback) => gm.get(key) ?? fallback;
  w.GM_setValue = (key, value) => { gm.set(key, structuredClone(value)); };
  w.GM_deleteValue = key => gm.delete(key);
  if (options.nativePaste) {
    w.DataTransfer = class { constructor(){this.data={};} setData(type,value){this.data[type]=value;} getData(type){return this.data[type]||'';} get types(){return Object.keys(this.data);} };
    w.ClipboardEvent = class extends w.Event { constructor(type,init){super(type,init);this.clipboardData=init.clipboardData;} };
  }
  w.GM_xmlhttpRequest = details => {
    const body = JSON.parse(details.data); requests.push(body); headers.push(details.headers);
    const index = requests.length;
    const user = body.messages.at(-1).content;
    let data;
    try { data = JSON.parse(user.slice(user.indexOf('\n') + 1)); } catch { data = { number: 0 }; }
    const custom = options.response?.({ body, data, index, questions });
    const status = custom?.status ?? 200;
    const content = custom?.content ?? (data.number ? JSON.stringify({ type: questions[data.number - 1].type,
      choices: [], blanks: [], answer: '', ...questions[data.number - 1].solution, explanation: '这是简短解析。' }) : '{"ok":true}');
    const timer = w.setTimeout(() => details.onload({ status, responseText: JSON.stringify({
      choices: [{ finish_reason: custom?.finish || 'stop', message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 20 },
    }) }), custom?.delay ?? options.responseDelay ?? 5);
    return { abort() { aborted++; if (!options.lateResponse) w.clearTimeout(timer); details.onabort?.(); } };
  };
  const root = w.document.querySelector('.homework-edit');
  const infoTag = options.exam ? 'span' : 'p';
  const expectedCount = options.paperCount ?? questions.length;
  root.innerHTML = `<div class="homework-info__item"><${infoTag} class="title">题目数量</${infoTag}><${infoTag}>${expectedCount}</${infoTag}></div><div id="question-content"></div>
    <div class="toggle-box"><button>上一题</button><button>下一题</button></div>
    <div class="select-box ${options.exam ? 'exam' : 'homework'}"><div class="list-box">${questions.map((_, i) => `<div class="list">${i + 1}</div>`).join('')}</div></div>
    <button class="submit-button"${options.review ? ' disabled' : ''}>${options.exam ? '提交考试' : '提交作业'}</button>`;
  const content = root.querySelector('#question-content');
  const blankFields = () => [...content.querySelectorAll('input,textarea')].filter(element =>
    !element.closest('[hidden]') && (element.tagName === 'TEXTAREA' || ['text','number'].includes(element.type)));
  function render(number) {
    active = number; clicked.push(number);
    const item = questions[number - 1];
    const typeName = { single: '单选', multiple: '多选', judgement: '判断', completion: '填空', subjective: '主观', unknown: '新题型' }[item.type];
    let inputs = '';
    if (['single','multiple','judgement'].includes(item.type)) {
      const ids = item.type === 'judgement' ? ['T','F'] : ['A','B','C','D'];
      const multiple = item.type === 'multiple';
      inputs = `<div class="${multiple ? 'el-checkbox' : 'el-radio'}-group">${ids.map(id => `<label class="${multiple ? 'el-checkbox' : 'el-radio'}"><input type="${multiple ? 'checkbox' : 'radio'}" name="q${number}" value="${id}"${item.choices.includes(id) ? ' checked' : ''}><span class="option-content">${id}选项文字</span></label>`).join('')}</div>`;
    } else if (item.type === 'completion') inputs = item.blanks.map((value,index) => {
      const kind = options.blankKinds?.[index] || (options.inlineCloze ? 'implicit' : 'text');
      if (kind === 'textarea') return `<textarea data-blank-index="${index}">${escape(value)}</textarea>`;
      return `<input ${kind === 'implicit' ? '' : `type="${kind}"`} data-blank-index="${index}" id="mock-repeated-blank" placeholder="请输入..." maxlength="100" value="${escape(value)}">`;
    }).join('');
    else if (item.type === 'subjective') inputs = options.textarea ? `<textarea>${escape(item.answer)}</textarea>`
      : `<div id="w-e-textarea-1" data-slate-editor contenteditable="true" tabindex="0">${escape(item.answer || '\uFEFF')}</div><input type="file">`;
    if (item.type === 'completion' && options.inlineCloze) {
      const fields = inputs.match(/<input\b[^>]*>|<textarea\b[^>]*>[\s\S]*?<\/textarea>/g) || [];
      const parts = item.inlineParts || [item.stem, ...item.blanks.map(() => '，')];
      const inline = `${number}.${escape(parts[0])}` + fields.map((field,index) => field + escape(parts[index+1] || '')).join('');
      content.innerHTML = `<div class="homework-cloze"><div class="question-box"><div class="question"><div class="question-tag-score">${options.omitTag ? '' : '<div class="common-tiankong-tag"><p>填空</p></div>'}<div class="score">1.5 分</div></div><div class="topic-title-box content-wrapper"><div class="content" id="mock-topic">${inline}</div></div></div></div></div>`;
    } else {
      content.innerHTML = `<div class="question-box">${options.omitTag ? '' : `<div class="q-tag"><p>${typeName}</p></div>`}<div class="topic-title-box"><span>${number}. </span><p>${item.image ? '<img src="/not-loaded.png">' : ''}${escape(item.stem)}</p></div>${inputs}${options.hiddenBlank ? '<input type="text" hidden value="隐藏字段">' : ''}</div>`;
    }
    if (item.type === 'subjective' && options.richBlocks) {
      const editor = content.querySelector('[contenteditable]');
      editor.innerHTML = (item.answer || '\uFEFF').split('\n').map(text => `<p>${escape(text)}</p>`).join('');
      Object.defineProperty(editor, 'innerText', { get() { return [...this.children].map(p => p.textContent).join('\n'); } });
    }
    const save = () => {
      if (['single','multiple','judgement'].includes(item.type)) item.choices = [...content.querySelectorAll('input:checked')].map(input => input.value);
      if (item.type === 'completion') item.blanks = blankFields().map(input => input.value);
      if (item.type === 'subjective' && !options.loseRichText) item.answer = options.textarea ? content.querySelector('textarea').value : content.querySelector('[contenteditable]').innerText ?? content.querySelector('[contenteditable]').textContent;
    };
    content.querySelectorAll('input,textarea,[contenteditable]').forEach(element => {
      if (item.type === 'completion' && options.controlledBlanks) {
        const index = blankFields().indexOf(element);
        const renderedBlanks = [...item.blanks];
        if (index >= 0) element.addEventListener('input', () => {
          const next = [...renderedBlanks]; next[index] = element.value;
          w.setTimeout(() => { item.blanks = next; render(number); }, 0);
        });
      } else if (item.type === 'multiple' && options.controlledMulti) {
        // Vue/Element Plus children keep the rendered modelValue until their
        // parent update is flushed. Clicks in the same turn can overwrite one
        // another, and the update can replace the original checkbox nodes.
        const renderedChoices = [...item.choices];
        element.addEventListener('change', () => {
          const next = element.checked ? [...new Set([...renderedChoices, element.value])]
            : renderedChoices.filter(value => value !== element.value);
          w.setTimeout(() => { item.choices = next; render(number); }, 0);
        });
      } else {
        element.addEventListener('input', save); element.addEventListener('change', save);
      }
    });
    if (item.type === 'subjective' && options.nativePaste) content.querySelector('[contenteditable]').addEventListener('paste', event => {
      event.preventDefault();
      const element = event.currentTarget;
      const text = event.clipboardData.getData('text/plain');
      if (options.richBlocks) element.innerHTML = text.split('\n').map(line => `<p>${escape(line)}</p>`).join('');
      else element.textContent = text;
      element.dispatchEvent(new w.Event('input', { bubbles: true }));
    });
  }
  root.querySelectorAll('.list-box .list').forEach((card, i) => card.addEventListener('click', () => render(i + 1)));
  root.querySelector('.submit-button').addEventListener('click', () => {
    submits++;
    if (options.submitKind === 'unknown') return;
    const success = () => {
      const message = w.document.createElement('div'); message.className = 'el-message el-message--success';
      message.textContent = '作业提交成功'; w.document.body.append(message);
    };
    if (options.submitKind === 'immediate') { success(); return; }
    const dialog = w.document.createElement('div'); dialog.className = 'el-message-box';
    dialog.innerHTML = `<p>${options.submitKind === 'missing' ? '还有题目未作答' : options.submitKind === 'unknownDialog' ? '其他不明操作' : '确认提交作业吗？'}</p><button>取消</button><button class="confirm">确定</button>`;
    w.document.body.append(dialog);
    dialog.querySelector('.confirm').addEventListener('click', () => { confirmations++; dialog.remove(); success(); });
  });
  w.document.execCommand = (command, _, text) => {
    assert.equal(command, 'insertText');
    if (options.noRichCommand) return false;
    const editor = w.document.activeElement;
    assert.equal(editor.getAttribute('contenteditable'), 'true');
    if (options.richBlocks) editor.innerHTML = text.split('\n').map(line => `<p>${escape(line)}</p>`).join('');
    else editor.textContent = text;
    editor.dispatchEvent(new w.Event('input', { bubbles: true })); return true;
  };
  render(active);
  for (const [key, value] of Object.entries(options.storage || {})) w.sessionStorage.setItem(key, value);
  w.eval(source);
  const app = w.BeelineAssistant;
  const advance = async (ms = 1000) => { await clock.tickAsync(ms); await Promise.resolve(); };
  await advance(700);
  function close() { app.destroy(); clock.uninstall(); w.close(); assert.deepEqual(errors, []); }
  return { w, clock, app, ai: app.answer, questions, gm, requests, headers, clicked, render, advance, close,
    get submits() { return submits; }, get confirmations() { return confirmations; }, get aborted() { return aborted; },
    get ui() { return w.document.getElementById('beeline-course-helper-root').shadowRoot; },
    dump: () => Object.fromEntries(Object.keys(w.sessionStorage).map(key => [key, w.sessionStorage.getItem(key)])) };
}

test('考试：识别 span 题目总数和 exam 答题卡，按面板开始填写五类题，回读后留待手动交卷', async () => {
  const types = ['single', 'multiple', 'judgement', 'completion', 'subjective'];
  const questions = types.map((type, index) => question(type, index + 1));
  questions[0].choices = ['A'];
  const homeworkKey = 'beeline-assistant:v2:paper:course-a|class-a|paper-a';
  const previous = JSON.stringify({ paperKey: 'course-a|class-a|paper-a', submission: 'done', records: {} });
  const f = await fixture(questions, { exam: true, active: 2, storage: { [homeworkKey]: previous } });
  try {
    assert.equal(f.app.getState().route, 'answer');
    assert.equal(f.ai.getState().total, 5);
    assert.match(f.ui.getElementById('badge').textContent, /手动交卷/);
    f.ui.getElementById('start').click();
    await f.advance(7000);
    const state = f.ai.getState();
    assert.equal(state.mode, 'complete', state.status);
    assert.equal(state.verified, 5);
    assert.match(state.status, /已填写并回读通过.*手动交卷/);
    assert.deepEqual(f.questions.map(item => item.choices), [['A'], ['A', 'C'], ['T'], [], []]);
    assert.deepEqual(f.questions[3].blanks, ['第一空', '第二空']);
    assert.equal(f.questions[4].answer, '第一段完整答案。\n第二段完整答案。');
    assert.equal(f.requests.length, 4);
    assert.equal(f.submits, 0);
    assert.equal(f.confirmations, 0);
    assert.equal(state.submission, 'none');
    assert.equal(f.dump()[homeworkKey], previous);
  } finally { f.close(); }
});

test('考试：回顾页面和不完整答题卡暂停，避免发送题目或点击交卷', async () => {
  for (const [options, message] of [[{ review: true }, /可编辑的考试题目页/], [{ paperCount: 2 }, /题目总数与答题卡不一致/]]) {
    const f = await fixture([question('single')], { exam: true, ...options });
    try {
      await f.ai.start();
      assert.equal(f.ai.getState().mode, 'paused');
      assert.match(f.ai.getState().status, message);
      assert.equal(f.requests.length, 0);
      assert.equal(f.submits, 0);
    } finally { f.close(); }
  }
});

test('考试：等待 AI 时交卷入口禁用，取消请求并忽略迟到回答', async () => {
  const f = await fixture([question('single')], { exam: true, responseDelay: 2500, lateResponse: true });
  try {
    f.ai.start();
    await f.advance(400);
    assert.equal(f.requests.length, 1);
    f.w.document.querySelector('.submit-button').disabled = true;
    await f.advance(3000);
    assert.equal(f.ai.getState().mode, 'paused');
    assert.match(f.ai.getState().status, /考试页面已不可作答/);
    assert.equal(f.aborted, 1);
    assert.deepEqual(f.questions[0].choices, []);
    assert.equal(f.submits, 0);
  } finally { f.close(); }
});

test('五类题：逐题填写、回读并只提交一次，判断题原样使用 T/F', async () => {
  const f = await fixture(['single','multiple','judgement','completion','subjective'].map((type,i) => question(type,i+1)));
  try {
    f.ai.start(); await f.advance(7000);
    assert.equal(f.ai.getState().mode, 'complete', JSON.stringify(f.ai.getState()));
    assert.equal(f.submits, 1); assert.equal(f.confirmations, 1); assert.equal(f.requests.length, 5);
    assert.deepEqual(f.questions[0].choices, ['B']); assert.deepEqual(f.questions[1].choices, ['A','C']);
    assert.deepEqual(f.questions[2].choices, ['T']); assert.deepEqual(f.questions[3].blanks, ['第一空','第二空']);
    assert.equal(f.questions[4].answer, '第一段完整答案。\n第二段完整答案。');
    assert.equal(f.ai.getState().verified, 5); assert.equal(f.ai.getState().submission, 'done');
    assert.equal(f.requests[0].thinking.type, 'disabled');
  } finally { f.close(); }
});

test('从中间题开始也先检查第一题，保留已有答案和部分已填空', async () => {
  const first = question('single'); first.choices = ['C'];
  const blank = question('completion',2); blank.blanks = ['人工答案',''];
  const f = await fixture([first, blank, question('judgement',3)], { active: 3 });
  try {
    f.ai.start(); await f.advance(6000);
    assert.equal(f.ai.getState().mode, 'complete'); assert.equal(f.requests.length, 2);
    assert.deepEqual(f.questions[0].choices, ['C']); assert.deepEqual(f.questions[1].blanks, ['人工答案','第二空']);
    assert.equal(f.clicked[1], 1);
  } finally { f.close(); }
});

test('未配置密钥不会请求或提交，设置可保存、测试并清除密钥', async () => {
  const f = await fixture([question('single')], { noKey: true });
  try {
    f.ai.start(); await f.advance(); assert.match(f.ai.getState().error, /API Key/);
    assert.equal(f.requests.length, 0); assert.equal(f.submits, 0);
    f.ui.getElementById('tab-settings').click(); f.ui.getElementById('key').value = KEY;
    f.ui.getElementById('save').click(); await f.advance();
    assert.equal(f.gm.get(CONFIG_KEY).apiKey, KEY); assert.equal(f.ui.getElementById('key').value, '');
    f.ui.getElementById('test').click(); await f.advance(); assert.match(f.ui.getElementById('settings-status').textContent, /连接成功/);
    f.ui.getElementById('forget').click(); await f.advance(); assert.equal(f.gm.get(CONFIG_KEY).apiKey, '');
    assert.equal(Object.values(f.dump()).join('').includes(KEY), false);
    assert.equal(f.ui.textContent.includes(KEY), false); assert.equal(JSON.stringify(f.app.getState()).includes(KEY), false);
  } finally { f.close(); }
});

test('错误 JSON、空回答、错误题型、非法选项都最多重试一次且不提交', async () => {
  for (const bad of ['not-json', ' ', '{"type":"multiple","choices":["B"]}', '{"type":"single","choices":["Z"]}']) {
    const f = await fixture([question('single')], { response: () => ({ content: bad }) });
    try {
      f.ai.start(); await f.advance(5000);
      assert.equal(f.ai.getState().mode, 'paused'); assert.equal(f.requests.length, 2); assert.equal(f.submits, 0);
      assert.deepEqual(f.questions[0].choices, []);
    } finally { f.close(); }
  }
});

test('网络错误重试一次后可成功；密钥和余额错误不重试', async () => {
  const f = await fixture([question('single')], { response: ({ index }) => index === 1 ? { status: 503 } : null });
  try { f.ai.start(); await f.advance(5000); assert.equal(f.ai.getState().mode, 'complete'); assert.equal(f.requests.length, 2); }
  finally { f.close(); }
  for (const code of [401,402]) {
    const g = await fixture([question('single')], { response: () => ({ status: code }) });
    try { g.ai.start(); await g.advance(4000); assert.equal(g.ai.getState().mode, 'paused'); assert.equal(g.requests.length, 1); assert.equal(g.submits, 0); }
    finally { g.close(); }
  }
});

test('手动暂停取消请求，迟到的响应不会填入或提交', async () => {
  const f = await fixture([question('single')], { responseDelay: 5000, lateResponse: true });
  try {
    f.ai.start(); await f.advance(500); f.ai.pause(); await f.advance(6000);
    assert.equal(f.ai.getState().mode, 'paused'); assert.ok(f.aborted >= 1);
    assert.deepEqual(f.questions[0].choices, []); assert.equal(f.submits, 0);
  } finally { f.close(); }
});

test('手动切题、修改答案和换作业会使待处理的响应失效', async () => {
  for (const action of ['navigate','edit','route']) {
    const f = await fixture([question('single'),question('single',2)], { responseDelay: 5000, lateResponse: true });
    try {
      f.ai.start(); await f.advance(500);
      if (action === 'navigate') f.render(2);
      if (action === 'edit') f.w.document.querySelector('label').click();
      if (action === 'route') f.w.history.pushState(null,'',PAPER_URL.replace('paper-a','paper-b'));
      await f.advance(6000);
      assert.notEqual(f.ai.getState().mode, 'running'); assert.equal(f.submits, 0);
      assert.equal(f.requests.length, 1);
      assert.deepEqual(f.questions[0].choices, action === 'edit' ? ['A'] : []);
      assert.deepEqual(f.questions[1].choices, []);
    } finally { f.close(); }
  }
});

test('富文本只改 DOM 但没有保留到题目状态时，不提交', async () => {
  const f = await fixture([question('subjective'),question('single',2)], { loseRichText: true });
  try {
    f.ai.start(); await f.advance(5000);
    assert.equal(f.ai.getState().mode, 'paused'); assert.match(f.ai.getState().error, /未能保留/); assert.equal(f.submits, 0);
  } finally { f.close(); }
});

test('富文本编辑命令不可用时暂停；普通 textarea 可正确填写', async () => {
  const f = await fixture([question('subjective')], { noRichCommand: true });
  try { f.ai.start(); await f.advance(4000); assert.equal(f.ai.getState().mode, 'paused'); assert.equal(f.submits, 0); }
  finally { f.close(); }
  const g = await fixture([question('subjective')], { textarea: true });
  try { g.ai.start(); await g.advance(4000); assert.equal(g.ai.getState().mode, 'complete'); }
  finally { g.close(); }
});

test('富文本分成多个段落时按可见换行回读，不拼接丢失段落边界', async () => {
  const f = await fixture([question('subjective'), question('single',2)], { richBlocks: true });
  try {
    f.ai.start(); await f.advance(5000);
    assert.equal(f.ai.getState().mode, 'complete');
    assert.equal(f.questions[0].answer, '第一段完整答案。\n第二段完整答案。');
  } finally { f.close(); }
});

test('富文本框架通过纯文本粘贴更新模型，不依赖只修改 DOM 的命令', async () => {
  const f = await fixture([question('subjective'),question('single',2)], { richBlocks:true,nativePaste:true,noRichCommand:true });
  try {
    f.ai.start(); await f.advance(5000);
    assert.equal(f.ai.getState().mode, 'complete');
    assert.equal(f.questions[0].answer, '第一段完整答案。\n第二段完整答案。');
  } finally { f.close(); }
});

test('图片题、未知题型、答题卡缺题时不调用模型或提交', async () => {
  for (const kind of ['image','type','cards']) {
    const q = question(kind === 'type' ? 'unknown' : 'single'); if (kind === 'image') q.image = true;
    const f = await fixture([q]);
    try {
      if (kind === 'cards') f.w.document.querySelector('.list-box').replaceChildren();
      f.ai.start(); await f.advance(3000);
      assert.equal(f.ai.getState().mode, 'paused'); assert.equal(f.requests.length, 0); assert.equal(f.submits, 0);
    } finally { f.close(); }
  }
});

test('未答题警告和未知确认弹窗不会被盲点确定', async () => {
  for (const kind of ['missing','unknownDialog']) {
    const f = await fixture([question('single')], { submitKind: kind });
    try {
      f.ai.start(); await f.advance(4000);
      assert.equal(f.ai.getState().mode, 'paused'); assert.equal(f.confirmations, 0); assert.equal(f.submits, 1);
      f.ai.start(); await f.advance(2000); assert.equal(f.submits, 1);
    } finally { f.close(); }
  }
});

test('提交结果不明时保存状态，继续或刷新都不重复提交', async () => {
  const f = await fixture([question('single')], { submitKind: 'unknown' });
  let storage;
  try {
    f.ai.start(); await f.advance(23000);
    assert.equal(f.ai.getState().mode, 'paused'); assert.equal(f.ai.getState().submission, 'unknown'); assert.equal(f.submits, 1);
    storage = f.dump(); f.ai.start(); await f.advance(1000); assert.equal(f.submits, 1);
  } finally { f.close(); }
  const g = await fixture([question('single')], { storage });
  try {
    assert.equal(g.ai.getState().mode, 'stopped'); g.ai.start(); await g.advance(3000);
    assert.equal(g.submits, 0); assert.equal(g.requests.length, 0); assert.match(g.ai.getState().error, /不会再次提交/);
  } finally { g.close(); }
});

test('没有确认弹窗的直接成功提交也能识别', async () => {
  const f = await fixture([question('single')], { submitKind: 'immediate' });
  try { f.ai.start(); await f.advance(4000); assert.equal(f.ai.getState().mode, 'complete'); assert.equal(f.submits, 1); }
  finally { f.close(); }
});

test('刷新后不自动答题，已生成的同题缓存可继续使用', async () => {
  const f = await fixture([question('single'), question('single',2)], { responseDelay: 800 });
  let storage;
  try {
    f.ai.start(); await f.advance(1200); f.ai.pause(); storage = f.dump();
    assert.equal(f.questions[0].choices[0], 'B');
  } finally { f.close(); }
  const g = await fixture([question('single'),question('single',2)], { storage });
  try {
    assert.equal(g.ai.getState().mode, 'stopped'); assert.equal(g.requests.length, 0);
    g.ai.start(); await g.advance(5000); assert.equal(g.ai.getState().mode, 'complete'); assert.equal(g.requests.length, 1);
  } finally { g.close(); }
});

test('统一面板按页面启用功能，重复加载不产生第二个面板', async () => {
  const f = await fixture([question('single')]);
  try {
    assert.equal(f.ui.getElementById('tab-answer').dataset.active, 'true');
    f.ui.getElementById('tab-video').click(); assert.equal(f.ui.getElementById('start').disabled, true);
    f.w.eval(source); assert.equal(f.w.document.querySelectorAll('#beeline-course-helper-root').length, 1);
    f.w.history.pushState(null,'','https://www.beeline-ai.com/student/#/courseInfo/learn/courseWare/a/video/b');
    await f.advance(); assert.equal(f.ui.getElementById('tab-video').dataset.active, 'true');
    assert.equal(f.ui.getElementById('start').disabled, false);
  } finally { f.close(); }
});

test('权限环境：静音钩子安装到 unsafeWindow 页面原型，沙箱不暴露密钥', async () => {
  const sandbox = new JSDOM('<!doctype html><body></body>', { url: 'https://www.beeline-ai.com/student/#/courseInfo/learn/courseWare/a/video/b', runScripts: 'outside-only' });
  const page = new JSDOM('<!doctype html><body></body>', { url: sandbox.window.location.href, runScripts: 'outside-only' });
  const w = sandbox.window, p = page.window;
  const nativeSandboxPlay = w.HTMLMediaElement.prototype.play;
  let observed;
  p.HTMLMediaElement.prototype.play = function () { observed = { muted: this.muted, volume: this.volume, defaultMuted: this.defaultMuted }; return Promise.resolve(); };
  p.HTMLMediaElement.prototype.pause = function () {};
  w.unsafeWindow = p;
  w.GM_getValue = () => ({ apiKey: KEY, model: 'deepseek-flash', thinking: false });
  w.eval(source);
  try {
    const video = p.document.createElement('video');
    video.muted = false; video.volume = 1; await video.play();
    assert.deepEqual(observed, { muted: true, volume: 0, defaultMuted: true });
    assert.equal(w.HTMLMediaElement.prototype.play, nativeSandboxPlay);
    assert.equal(p.BeelineAssistant, undefined); assert.equal(p.GM_getValue, undefined);
  } finally { w.BeelineAssistant.destroy(); w.close(); p.close(); }
});

test('多选：等待受控组件更新并重新定位节点，两个和四个选项都保留', async () => {
  for (const choices of [['A','C'], ['A','B','C','D']]) {
    const q = question('multiple'); q.solution = { choices };
    const f = await fixture([q], { controlledMulti: true });
    try {
      f.ai.start(); await f.advance(6000);
      assert.equal(f.ai.getState().mode, 'complete', JSON.stringify(f.ai.getState()));
      assert.deepEqual(f.questions[0].choices, choices);
      assert.equal(f.submits, 1);
    } finally { f.close(); }
  }
});

test('多选：已有单项不当作答完，重新分析并补全、校正选项', async () => {
  const q = question('multiple'); q.choices = ['B']; q.solution = { choices: ['A','C','D'] };
  const f = await fixture([q], { controlledMulti: true });
  try {
    f.ai.start(); await f.advance(6000);
    assert.equal(f.ai.getState().mode, 'complete', JSON.stringify(f.ai.getState()));
    assert.equal(f.requests.length, 1);
    assert.deepEqual(f.questions[0].choices, ['A','C','D']);
  } finally { f.close(); }
});

test('多选：模型只给一个选项时复核一次，使用完整的复核结果', async () => {
  const f = await fixture([question('multiple')], { response: ({ index }) => index === 1
    ? { content: '{"type":"multiple","choices":["A"],"explanation":"初次仅分析了一个选项"}' } : null });
  try {
    f.ai.start(); await f.advance(6000);
    assert.equal(f.ai.getState().mode, 'complete');
    assert.equal(f.requests.length, 2);
    assert.deepEqual(f.questions[0].choices, ['A','C']);
  } finally { f.close(); }
});

test('多选：复核仍为单项时暂停，不随意补选或提交', async () => {
  const f = await fixture([question('multiple')], { response: () => ({ content: '{"type":"multiple","choices":["A"]}' }) });
  try {
    f.ai.start(); await f.advance(6000);
    assert.equal(f.ai.getState().mode, 'paused');
    assert.equal(f.requests.length, 2); assert.equal(f.submits, 0);
    assert.deepEqual(f.questions[0].choices, []);
    assert.match(f.ai.getState().error, /多选.*(?:单|一个|1)/);
  } finally { f.close(); }
});

test('多选：旧缓存中的单项答案失效，重新获取完整答案', async () => {
  const f = await fixture([question('multiple')]);
  try {
    const q = f.ai.inspect();
    f.w.sessionStorage.setItem('beeline-assistant:v2:paper:course-a|class-a|paper-a', JSON.stringify({
      paperKey: 'course-a|class-a|paper-a', submission: 'none', records: { 1: {
        signature: q.signature, fingerprint: q.fingerprint, model: 'deepseek-flash', thinking: false,
        expected: { choices: ['B'], blanks: [], answer: '' }, explanation: '旧版单项结果',
      } }, promptTokens: 0, completionTokens: 0,
    }));
    f.ai.start(); await f.advance(5000);
    assert.equal(f.ai.getState().mode, 'complete');
    assert.equal(f.requests.length, 1);
    assert.deepEqual(f.questions[0].choices, ['A','C']);
  } finally { f.close(); }
});

test('多选：缓存完整但页面只保留一项时，恢复全部缓存选项且不重复调用模型', async () => {
  const q = question('multiple'); q.choices = ['C'];
  const f = await fixture([q], { controlledMulti: true });
  try {
    const item = f.ai.inspect();
    f.w.sessionStorage.setItem('beeline-assistant:v2:paper:course-a|class-a|paper-a', JSON.stringify({
      paperKey: 'course-a|class-a|paper-a', submission: 'none', records: { 1: {
        signature: item.signature, fingerprint: item.fingerprint, model: 'deepseek-flash', thinking: false,
        expected: { choices: ['A','C'], blanks: [], answer: '' }, explanation: '完整缓存',
      } }, promptTokens: 0, completionTokens: 0,
    }));
    f.ai.start(); await f.advance(5000);
    assert.equal(f.ai.getState().mode, 'complete');
    assert.equal(f.requests.length, 0);
    assert.deepEqual(f.questions[0].choices.sort(), ['A','C']);
  } finally { f.close(); }
});

test('填空：模拟90题作业的第70题结构，无q-tag、三个重复ID且未声明type，均按顺序识别', async () => {
  const items = Array.from({length:90},(_,index)=>question('single',index+1));
  items[69] = { ...question('completion',70), blanks:['','','已有第三空'], inlineParts:['三个部分为：','，','，','。'] };
  const f = await fixture(items, { active:70, inlineCloze:true });
  try {
    const q = f.ai.inspect();
    assert.equal(q.type,'completion'); assert.equal(q.number,70); assert.equal(q.count,90);
    assert.equal(q.controls.length,3); assert.equal(new Set(q.controls.map(input=>input.id)).size,1);
    assert.deepEqual(Array.from(q.values.blanks),['','','已有第三空']);
    assert.match(q.stem,/\[空1\].*\[空2\].*\[空3\]/s);
  } finally { f.close(); }
});

test('填空：行内空位发送编号，保留部分已有答案，填写前后指纹稳定', async () => {
  const q = { ...question('completion'), blanks:['','','保留第三空'],
    inlineParts:['首先','，然后','，最后','。'], solution:{blanks:['第一空','第二空','模型第三空']} };
  const f = await fixture([q], {inlineCloze:true});
  try {
    const before = f.ai.inspect().signature;
    f.ai.start(); await f.advance(5000);
    assert.equal(f.ai.getState().mode,'complete',JSON.stringify(f.ai.getState()));
    assert.deepEqual(f.questions[0].blanks,['第一空','第二空','保留第三空']);
    assert.equal(f.ai.inspect().signature,before);
    const user = f.requests[0].messages.at(-1).content;
    const sent = JSON.parse(user.slice(user.indexOf('\n')+1));
    assert.equal(sent.blankCount,3); assert.match(sent.stem,/\[空1\].*\[空2\].*\[空3\]/s);
    assert.equal(sent.stem.includes('保留第三空'),false);
    assert.equal(f.submits,1);
  } finally { f.close(); }
});

test('填空：标签缺失时仅homework-cloze容器可兜底，普通未知题不误判', async () => {
  const f = await fixture([question('completion')],{inlineCloze:true,omitTag:true});
  try { f.ai.start(); await f.advance(5000); assert.equal(f.ai.getState().mode,'complete'); }
  finally { f.close(); }
  const g = await fixture([question('completion')],{omitTag:true});
  try { g.ai.start(); await g.advance(2000); assert.equal(g.ai.getState().mode,'paused'); assert.equal(g.requests.length,0); assert.equal(g.submits,0); }
  finally { g.close(); }
});

test('填空：普通单空及文本框、未声明类型输入框、textarea混排，忽略隐藏字段', async () => {
  for (const kinds of [['text'],['text','implicit','textarea']]) {
    const q = {...question('completion'),blanks:kinds.map(()=>''),solution:{blanks:kinds.map((_,index)=>`第${index+1}空`)}};
    const f = await fixture([q],{blankKinds:kinds,hiddenBlank:true});
    try {
      f.ai.start(); await f.advance(5000);
      assert.equal(f.ai.getState().mode,'complete',JSON.stringify(f.ai.getState()));
      assert.deepEqual(f.questions[0].blanks,q.solution.blanks);
    } finally { f.close(); }
  }
});

test('填空：逐空等待页面重建，普通及行内布局都不会丢失之前的空', async () => {
  for (const inlineCloze of [false,true]) {
    const q = {...question('completion'),blanks:['','','保留第三空'],solution:{blanks:['第一空','第二空','第三空']}};
    const f = await fixture([q],{inlineCloze,controlledBlanks:true});
    try {
      f.ai.start(); await f.advance(6000);
      assert.equal(f.ai.getState().mode,'complete',JSON.stringify(f.ai.getState()));
      assert.deepEqual(f.questions[0].blanks,['第一空','第二空','保留第三空']);
      assert.equal(f.submits,1);
    } finally { f.close(); }
  }
});

test('填空：AI返回空数错误或空答案时暂停，不填写或提交', async () => {
  for (const blanks of [['仅一空'],['第一空','','第三空']]) {
    const q = {...question('completion'),blanks:['','','']};
    const f = await fixture([q],{inlineCloze:true,response:()=>({content:JSON.stringify({type:'completion',blanks})})});
    try {
      f.ai.start(); await f.advance(5000);
      assert.equal(f.ai.getState().mode,'paused'); assert.equal(f.requests.length,2); assert.equal(f.submits,0);
      assert.deepEqual(f.questions[0].blanks,['','','']);
      assert.match(f.ai.getState().error,/填空答案/);
    } finally { f.close(); }
  }
});
