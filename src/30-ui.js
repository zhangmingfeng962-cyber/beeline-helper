function setPanelText(element, value) {
  if (element && element.textContent !== value) element.textContent = value;
}
function installPanel() {
  if (panelHost?.isConnected || !document.body || routeInfo().type === 'other') return;
  panelHost = document.createElement('div');
  panelHost.id = 'beeline-course-helper-root';
  const shadow = panelHost.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host { all:initial; position:fixed; left:16px; bottom:16px; z-index:2147483646;
        color:#18332f; font:13px/1.6 "Microsoft YaHei",system-ui,sans-serif; }
      * { box-sizing:border-box; } [hidden] { display:none !important; }
      .panel { width:344px; max-height:calc(100vh - 32px); overflow:auto; background:#fff;
        border:1px solid #d7e4df; border-radius:14px; box-shadow:0 6px 28px #163a2826; }
      header { display:flex; align-items:center; justify-content:space-between; padding:11px 14px;
        background:#eff8f3; border-bottom:1px solid #deebe3; } strong { font-size:14px; }
      button,input { font:inherit; } button { cursor:pointer; border-radius:7px; border:1px solid #d7e4df;
        padding:7px 12px; color:#18332f; background:#fff; } button:hover { filter:brightness(.96); }
      button:disabled { opacity:.45; cursor:default; } button:focus-visible,input:focus-visible { outline:2px solid #147a57; outline-offset:2px; }
      #collapse { padding:2px 7px; font-size:12px; } .body { padding:12px 14px; }
      nav { display:flex; gap:6px; margin-bottom:11px; } nav button { flex:1; padding:6px 8px; }
      nav button[data-active="true"] { color:#116546; background:#e7f4eb; border-color:#8db9a2; }
      .muted { color:#147a57; font-size:12px; } #title { margin:7px 0 3px; font-weight:600; overflow-wrap:anywhere; }
      #counts,#time,.hint { color:#64736d; font-size:12px; } #status { margin:9px 0; padding:9px 10px;
        background:#f4f7f5; border-radius:7px; overflow-wrap:anywhere; }
      #status[data-error="true"] { background:#fff1eb; color:#9b3e1d; } .buttons { display:flex; gap:7px; }
      #start,#save { background:#147a57; color:#fff; border-color:#147a57; } .foot { font-size:11px; color:#718078; margin-top:9px; }
      details { margin-top:8px; color:#64736d; font-size:12px; } summary { cursor:pointer; }
      #history,#preview,#explanation { white-space:pre-wrap; overflow-wrap:anywhere; max-height:145px; overflow:auto; }
      label.setting { display:block; margin:9px 0 4px; font-weight:600; } input[type="password"],input[type="text"] {
        display:block; width:100%; padding:8px; border:1px solid #cbdcd1; border-radius:6px; color:#18332f; background:#fff; }
      .settings-buttons { display:flex; gap:6px; flex-wrap:wrap; margin:10px 0; } a { color:#147a57; }
      #settings-status { overflow-wrap:anywhere; background:#f4f7f5; padding:8px; border-radius:6px; }
      @media(max-width:380px) { .panel { width:calc(100vw - 32px); } }
    </style>
    <section class="panel" aria-label="芯位看课与AI答题控制面板">
      <header><strong>芯位助手 · 看课与 AI</strong><button id="collapse" aria-expanded="true">收起</button></header>
      <div class="body" id="body">
        <nav aria-label="助手功能"><button id="tab-video">看课</button><button id="tab-answer">AI 答题</button><button id="tab-settings">设置</button></nav>
        <div id="run-section">
          <div class="muted" id="badge"></div><div id="title"></div><div id="counts"></div><div id="time"></div>
          <div id="status" role="status" aria-live="polite"></div>
          <div class="buttons"><button id="start">开始</button><button id="pause">暂停</button><button id="stop">停止</button></div>
          <div class="foot" id="foot"></div>
          <details id="answer-details"><summary>答案与解析</summary><div id="preview"></div><hr><div id="explanation"></div></details>
        </div>
        <div id="settings-section" hidden>
          <p class="hint">使用 DeepSeek 官方 API。题目文字及选项将发送给 DeepSeek，接口按用量收费。</p>
          <label class="setting" for="key">API Key</label><input id="key" type="password" autocomplete="off" spellcheck="false" placeholder="填写后点击保存">
          <label class="setting" for="model">模型名称</label><input id="model" type="text" value="deepseek-flash" autocomplete="off" spellcheck="false">
          <p><label><input id="thinking" type="checkbox"> 启用深度思考（时间与用量可能增加）</label></p>
          <div class="settings-buttons"><button id="save">保存设置</button><button id="test">测试连接</button><button id="forget">清除密钥</button></div>
          <div id="settings-status" role="status"></div>
          <p class="hint"><a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener noreferrer">获取官方 API Key</a> · <a href="https://api-docs.deepseek.com/zh-cn/quick_start/pricing/" target="_blank" rel="noopener noreferrer">查看费用</a></p>
        </div>
        <details><summary>最近操作</summary><div id="history"></div></details>
      </div>
    </section>`;
  document.body.appendChild(panelHost);
  panel = Object.fromEntries(['body','collapse','tab-video','tab-answer','tab-settings','run-section','settings-section',
    'badge','title','counts','time','status','start','pause','stop','foot','answer-details','preview','explanation',
    'key','model','thinking','save','test','forget','settings-status','history'].map(id => [id, shadow.getElementById(id)]));
  ['video','answer','settings'].forEach(tab => panel[`tab-${tab}`].addEventListener('click', () => { selectedTab = tab; renderPanel(); }));
  panel.start.addEventListener('click', () => selectedTab === 'video' ? videoController.start() : answerController.start());
  panel.pause.addEventListener('click', () => selectedTab === 'video' ? videoController.pause() : answerController.pause());
  panel.stop.addEventListener('click', () => selectedTab === 'video' ? videoController.stop() : answerController.stop());
  panel.save.addEventListener('click', saveSettings);
  panel.test.addEventListener('click', testConnection);
  panel.forget.addEventListener('click', () => forgetKey().catch(error => { settingsStatus = redact(error); renderPanel(); }));
  panel.collapse.addEventListener('click', () => {
    panel.body.hidden = !panel.body.hidden;
    setPanelText(panel.collapse, panel.body.hidden ? '展开' : '收起');
    panel.collapse.setAttribute('aria-expanded', String(!panel.body.hidden));
  });
  renderPanel(true);
}
function renderPanel(settingsChanged = false) {
  if (!panel || appDestroyed) return;
  const route = routeInfo();
  panelHost.style.display = route.type === 'other' ? 'none' : 'block';
  const tab = selectedTab || (route.type === 'answer' ? 'answer' : 'video');
  for (const item of ['video','answer','settings']) {
    const active = String(tab === item);
    if (panel[`tab-${item}`].dataset.active !== active) panel[`tab-${item}`].dataset.active = active;
    panel[`tab-${item}`].setAttribute('aria-pressed', active);
  }
  panel['run-section'].hidden = tab === 'settings';
  panel['settings-section'].hidden = tab !== 'settings';
  if (settingsChanged) {
    panel.model.value = config.model;
    panel.thinking.checked = config.thinking;
    panel.key.placeholder = config.apiKey ? `已保存密钥（末尾 ${config.apiKey.slice(-4)}），留空保持原值` : '填写后点击保存';
  }
  panel.save.disabled = !configLoaded;
  panel.test.disabled = !configLoaded || Boolean(settingsAbort);
  setPanelText(panel['settings-status'], settingsStatus);
  setPanelText(panel.history, actionLog.join('\n'));
  if (tab === 'settings') return;
  const activePage = route.type === tab;
  const state = tab === 'video' ? videoController.getState() : answerController.getState();
  const exam = route.kind === 'exam';
  const paperLabel = exam ? '考试' : '作业';
  setPanelText(panel.badge, tab === 'video' ? '● 静音保护开启 · 仅当前课程'
    : exam ? '● 仅当前考试 · 填写后手动交卷' : '● 仅当前作业 · 检查通过后自动提交');
  setPanelText(panel.title, tab === 'video' ? state.currentTitle || '等待选择视频'
    : state.total ? `当前${paperLabel} · 共 ${state.total} 题` : `等待打开${paperLabel}题目页`);
  setPanelText(panel.counts, tab === 'video' ? `未完成视频 ${state.remaining} / ${state.total} · 文件 ${state.files} 项跳过`
    : `当前 ${state.current} / ${state.total} · 回读通过 ${state.verified} / ${state.total}`);
  const media = document.querySelector('#videoDomId video, .video-player video');
  const time = seconds => Number.isFinite(seconds) ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2,'0')}` : '--:--';
  setPanelText(panel.time, tab === 'video' ? media ? `${time(media.currentTime)} / ${time(media.duration)}` : ''
    : `本份用量：输入 ${state.promptTokens} · 输出 ${state.completionTokens} tokens`);
  setPanelText(panel.status, activePage ? state.status : tab === 'video' ? '请打开课程学习页，再开始看课。' : '请打开作业或考试题目页，再开始答题。');
  panel.status.dataset.error = String(activePage && Boolean(state.error));
  setPanelText(panel.start, state.mode === 'paused' ? '继续' : tab === 'answer' ? '开始答题' : '开始');
  panel.start.disabled = !activePage || state.mode === 'running';
  panel.pause.disabled = !activePage || state.mode !== 'running';
  panel.stop.disabled = !activePage || !['running','paused'].includes(state.mode);
  setPanelText(panel.foot, tab === 'video' ? '跳过课件文件 · 视频完整播完再切换' : '已有答案保留 · 图片及附件题需手动处理');
  panel['answer-details'].hidden = tab !== 'answer';
  setPanelText(panel.preview, state.preview || '');
  setPanelText(panel.explanation, state.explanation || '');
}
