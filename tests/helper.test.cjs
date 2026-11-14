const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const FakeTimers = require('@sinonjs/fake-timers');

const source = fs.readFileSync(path.join(__dirname, '../dist/beeline-helper.user.js'), 'utf8');
const URL_A = 'https://www.beeline-ai.com/student/#/courseInfo/learn/courseWare/course-a/video/initial?classId=class-a&courseResourceId=resource-a';
const URL_B = 'https://www.beeline-ai.com/student/#/courseInfo/learn/courseWare/course-b/video/other?classId=class-b&courseResourceId=resource-b';

function lesson(id, type = 'video', state = 'unStart', group = 'open', title = id) {
  return { id, type, state, group, title };
}

async function fixture(lessons, { active = null, storage = null, rejectPlay = null, noDirectory = false,
  duplicate = true, reuseVideo = false, sectionRows = false } = {}) {
  const groups = [...new Set(lessons.map(row => row.group))];
  const rowHtml = row => sectionRows && row.layout !== 'lecture' ? `<li class="el-menu-item-group${row.id === active ? ' group-menu-active' : ''}" data-lesson="${row.id}">
    <div class="el-menu-item-group__title"><div class="section-area"><div class="section-content">
      <span class="section-icon-type icon-type"><i class="${row.type}-icon"></i></span>
      <span class="section-title"><span class="title">${row.title}</span></span></div>
      <div class="video-duration">02 分 55 秒</div><div class="section-status status-icon"><i class="${row.state}-icon"></i></div>
    </div></div><ul></ul></li>` : `<li class="el-menu-item${row.id === active ? ' is-active' : ''}" data-lesson="${row.id}">
    <span class="lecture-icon-type"><i class="${row.type}-icon"></i></span>
    <span class="lecture-title"><span class="title">${row.title}</span></span>
    <span class="lecture-status"><i class="${row.state}-icon"></i></span></li>`;
  const menu = groups.map(group => `<li class="el-sub-menu${group === 'open' ? ' is-opened' : ''}" data-group="${group}">
    <div class="el-sub-menu__title">${group}</div><ul class="el-menu">${lessons.filter(row => row.group === group).map(rowHtml).join('')}</ul></li>`).join('');
  const duplicateHtml = duplicate ? `<div class="short-distance-elMenu" hidden><ul class="el-menu">
    <li class="el-menu-item is-active" data-lesson="duplicate"><span class="lecture-icon-type"><i class="video-icon"></i></span>
      <span class="lecture-title">隐藏重复视频</span><span class="lecture-status"><i class="unStart-icon"></i></span></li>
    </ul></div>` : '';
  const dom = new JSDOM(`<!doctype html><html><body><main id="LayoutTeaching"><div class="el-menu-component" ${noDirectory ? 'hidden' : ''}>
    <ul class="el-menu">${menu}</ul></div>${duplicateHtml}<div class="video-player" id="player"></div></main></body></html>`,
    { url: URL_A, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const clock = FakeTimers.withGlobal(w).install({ now: 1700000000000,
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const state = new WeakMap();
  const played = [];
  const clicked = [];
  const expanded = [];
  const errors = [];
  w.addEventListener('error', event => errors.push(event.error));
  w.HTMLElement.prototype.getClientRects = function () {
    return this.closest('[hidden]') ? [] : [{ x: 0, y: 0, width: 338, height: 1000 }];
  };
  w.HTMLElement.prototype.scrollIntoView = function () {};
  for (const name of ['paused', 'ended', 'readyState', 'duration', 'currentTime', 'currentSrc', 'error', 'seeking']) {
    Object.defineProperty(w.HTMLMediaElement.prototype, name, { configurable: true,
      get() { return state.get(this)?.[name] ?? ({ paused: true, ended: false, readyState: 0,
        duration: NaN, currentTime: 0, currentSrc: '', error: null, seeking: false })[name]; },
      set(value) { if (state.has(this)) state.get(this)[name] = value; },
    });
  }
  const basePlay = function () {
    played.push({ id: this.dataset.lesson, muted: this.muted, defaultMuted: this.defaultMuted,
      volume: this.volume, currentTime: this.currentTime });
    if (rejectPlay) return Promise.reject(new w.DOMException('blocked by test policy', rejectPlay));
    state.get(this).paused = false;
    this.dispatchEvent(new w.Event('play'));
    this.dispatchEvent(new w.Event('playing'));
    return Promise.resolve();
  };
  w.HTMLMediaElement.prototype.play = basePlay;
  w.HTMLMediaElement.prototype.pause = function () {
    if (state.get(this)?.paused) return;
    state.get(this).paused = true;
    this.dispatchEvent(new w.Event('pause'));
  };
  const row = id => [...w.document.querySelectorAll(`.el-menu-component [data-lesson="${id}"]`)]
    .find(element => !element.closest('.short-distance-elMenu'));
  const video = () => w.document.querySelector('video');
  function open(id, { time = 0, ready = 4 } = {}) {
    const entry = lessons.find(item => item.id === id);
    w.document.querySelectorAll('.el-menu-component [data-lesson]').forEach(item => item.classList.remove('is-active','group-menu-active'));
    row(id)?.classList.add(row(id).classList.contains('el-menu-item-group') ? 'group-menu-active' : 'is-active');
    w.history.replaceState(null, '', URL_A.replace('/initial?', `/${id}?`));
    const player = w.document.getElementById('player');
    if (entry.type !== 'video') { player.replaceChildren(); return null; }
    let media = reuseVideo ? video() : null;
    if (!media) {
      media = w.document.createElement('video');
      media.id = 'videoDomId_html5_api';
      player.replaceChildren(media);
    }
    media.dataset.lesson = id;
    media.setAttribute('src', `/mock-${id}.mp4`);
    state.set(media, { paused: true, ended: false, readyState: ready, duration: 100, currentTime: time,
      currentSrc: `https://www.beeline-ai.com/mock-${id}.mp4`, error: null, seeking: false });
    media.dispatchEvent(new w.Event('loadstart'));
    media.dispatchEvent(new w.Event('loadedmetadata'));
    return media;
  }
  for (const entry of lessons) {
    const target = row(entry.id).querySelector('.section-area') || row(entry.id);
    target.addEventListener('click', () => { clicked.push(entry.id); open(entry.id); });
  }
  w.document.querySelectorAll('.el-sub-menu__title').forEach(title => title.addEventListener('click', () => {
    const parent = title.parentElement;
    expanded.push(parent.dataset.group);
    parent.classList.toggle('is-opened');
  }));
  if (active) open(active, { time: 24.6 });
  if (storage) w.sessionStorage.setItem('beeline-course-helper:v1:session', storage);
  w.eval(source);
  const advance = async (ms = 1000) => { await clock.tickAsync(ms); await Promise.resolve(); };
  const api = w.BeelineCourseHelper;
  await advance(700);
  function markDone(id) { row(id).querySelector('.lecture-status i, .section-status i').className = 'done-icon'; }
  function end({ done = true } = {}) {
    const media = video();
    const data = state.get(media);
    data.ended = true;
    data.paused = true;
    data.currentTime = data.duration;
    if (done) markDone(media.dataset.lesson);
    media.dispatchEvent(new w.Event('ended'));
    media.dispatchEvent(new w.Event('pause'));
  }
  function close() {
    api.destroy();
    clock.uninstall();
    w.close();
    assert.deepEqual(errors, []);
  }
  return { w, clock, api, advance, video, row, state, played, clicked, expanded, markDone, end, open, close, basePlay };
}

test('从同名 PDF 开始：只选未完成视频，排除隐藏重复目录，播放调用前静音', async () => {
  const f = await fixture([lesson('done', 'video', 'done'), lesson('pdf', 'text', 'unStart', 'open', '同名'),
    lesson('video', 'video', 'unStart', 'open', '同名')], { active: 'pdf' });
  try {
    assert.equal(f.api.getState().mode, 'stopped');
    f.api.start(); await f.advance();
    assert.deepEqual(f.clicked, ['video']);
    assert.equal(f.api.getState().phase, 'playing');
    assert.equal(f.api.getState().total, 2);
    assert.equal(f.api.getState().files, 1);
    assert.deepEqual(f.played[0], { id: 'video', muted: true, defaultMuted: true, volume: 0, currentTime: 0 });
  } finally { f.close(); }
});

test('优先续播当前未完成视频，保留网站提供的播放位置', async () => {
  const f = await fixture([lesson('earlier'), lesson('current')], { active: 'current' });
  try {
    f.api.start(); await f.advance();
    assert.deepEqual(f.clicked, []);
    assert.equal(f.played[0].id, 'current');
    assert.equal(f.played[0].currentTime, 24.6);
  } finally { f.close(); }
});

test('完整播完后跳过连续文件、已完成视频，并展开下一周；不重复点击', async () => {
  const f = await fixture([lesson('a'), lesson('file1', 'text'), lesson('file2', 'pdf'),
    lesson('done', 'video', 'done'), lesson('b', 'video', 'unStart', 'week2')], { active: 'a' });
  try {
    f.api.start(); await f.advance();
    f.end(); await f.advance(3500);
    assert.deepEqual(f.clicked, ['b']);
    assert.deepEqual(f.expanded, ['week2']);
    assert.equal(f.api.getState().currentTitle, 'b');
    assert.equal(f.api.getState().phase, 'playing');
    f.end(); await f.advance();
    assert.equal(f.api.getState().mode, 'complete');
    assert.match(f.api.getState().status, /课件和文件未处理/);
    assert.equal(f.api.getState().files, 2);
  } finally { f.close(); }
});

test('目录到末尾后回查前面遗漏的未完成视频', async () => {
  const f = await fixture([lesson('earlier'), lesson('current')], { active: 'current' });
  try {
    f.api.start(); await f.advance(); f.end(); await f.advance();
    assert.deepEqual(f.clicked, ['earlier']);
  } finally { f.close(); }
});

test('80% 标记完成仍播至结尾，暂停后继续也不跳过当前尾部', async () => {
  const f = await fixture([lesson('a'), lesson('b')], { active: 'a' });
  try {
    f.api.start(); await f.advance();
    f.video().currentTime = 80; f.markDone('a'); await f.advance(2000);
    assert.equal(f.api.getState().phase, 'playing'); assert.deepEqual(f.clicked, []);
    f.video().pause(); await f.advance();
    assert.equal(f.api.getState().mode, 'paused');
    f.api.start(); await f.advance();
    assert.equal(f.api.getState().phase, 'playing');
    assert.equal(f.played.at(-1).id, 'a'); assert.equal(f.played.at(-1).currentTime, 80);
    f.end(); await f.advance(); assert.deepEqual(f.clicked, ['b']);
  } finally { f.close(); }
});

test('手动暂停不抢播；停止清理待切换动作', async () => {
  const f = await fixture([lesson('a'), lesson('b')], { active: 'a' });
  try {
    f.api.start(); await f.advance();
    f.video().pause(); await f.advance(6000);
    assert.equal(f.api.getState().mode, 'paused'); assert.equal(f.played.length, 1);
    f.api.start(); await f.advance(); f.end(); f.api.stop(); await f.advance(3000);
    assert.equal(f.api.getState().mode, 'stopped'); assert.deepEqual(f.clicked, []);
  } finally { f.close(); }
});

test('播放器重设音量、换源、重建和直接 play 都保持静音', async () => {
  const f = await fixture([lesson('a'), lesson('b')], { active: 'a' });
  try {
    const first = f.video(); first.muted = false; first.defaultMuted = false; first.volume = 1;
    assert.equal(first.muted, true); assert.equal(first.defaultMuted, true); assert.equal(first.volume, 0);
    await first.play();
    assert.equal(f.played.at(-1).muted, true); assert.equal(f.played.at(-1).volume, 0);
    const second = f.open('b'); second.volume = 0.9; second.muted = false;
    second.dispatchEvent(new f.w.Event('canplay')); await second.play();
    assert.equal(f.played.at(-1).defaultMuted, true); assert.equal(f.played.at(-1).volume, 0);
  } finally { f.close(); }
});

test('同一个 video 元素被复用时，等待换源后才开始下一节', async () => {
  const f = await fixture([lesson('a'), lesson('b')], { active: 'a', reuseVideo: true });
  try {
    const first = f.video(); f.api.start(); await f.advance();
    f.end(); await f.advance();
    assert.equal(f.video(), first); assert.equal(f.api.getState().phase, 'playing');
    assert.deepEqual(f.played.map(item => item.id), ['a', 'b']);
  } finally { f.close(); }
});

test('完成标记延迟时等待，确认后只切换一次', async () => {
  const f = await fixture([lesson('a'), lesson('b')], { active: 'a' });
  try {
    f.api.start(); await f.advance(); f.end({ done: false }); await f.advance(14000);
    assert.equal(f.api.getState().phase, 'confirming'); assert.deepEqual(f.clicked, []);
    f.markDone('a'); await f.advance(2000);
    assert.deepEqual(f.clicked, ['b']); assert.equal(f.api.getState().phase, 'playing');
  } finally { f.close(); }
});

test('网站 15 秒未记录完成时暂停，继续会重新确认', async () => {
  const f = await fixture([lesson('a'), lesson('b')], { active: 'a' });
  try {
    f.api.start(); await f.advance(); f.end({ done: false }); await f.advance(15500);
    assert.equal(f.api.getState().mode, 'paused'); assert.match(f.api.getState().error, /尚未确认完成/);
    assert.deepEqual(f.clicked, []);
    f.markDone('a'); f.api.start(); await f.advance(); assert.deepEqual(f.clicked, ['b']);
  } finally { f.close(); }
});

test('浏览器拒绝自动播放时显示提示，不循环调用 play', async () => {
  const f = await fixture([lesson('a')], { active: 'a', rejectPlay: 'NotAllowedError' });
  try {
    f.api.start(); await f.advance(6000);
    assert.equal(f.api.getState().mode, 'paused'); assert.match(f.api.getState().error, /阻止了自动播放/);
    assert.equal(f.played.length, 1);
  } finally { f.close(); }
});

test('播放器错误与缓冲超时都会暂停', async () => {
  const f = await fixture([lesson('a')], { active: 'a' });
  try {
    f.api.start(); await f.advance();
    f.video().error = { code: 2 }; f.video().dispatchEvent(new f.w.Event('error'));
    await f.advance(); assert.equal(f.api.getState().mode, 'paused');
    f.video().error = null; f.api.start(); await f.advance();
    f.video().readyState = 1; await f.advance(46000);
    assert.match(f.api.getState().error, /长时间未能缓冲/);
  } finally { f.close(); }
});

test('目录缺失或登录失效时等待后暂停', async () => {
  const f = await fixture([lesson('a')], { noDirectory: true });
  try {
    f.api.start(); await f.advance(16000);
    assert.equal(f.api.getState().mode, 'paused'); assert.match(f.api.getState().error, /目录|登录/);
    assert.equal(f.played.length, 0);
  } finally { f.close(); }
});

test('全部完成或仅文件时结束，不把文件伪装成已完成', async () => {
  const f = await fixture([lesson('done', 'video', 'done'), lesson('pdf', 'text')]);
  try {
    f.api.start(); await f.advance();
    assert.equal(f.api.getState().mode, 'complete'); assert.equal(f.played.length, 0);
    assert.equal(f.row('pdf').querySelector('.lecture-status i').className, 'unStart-icon');
  } finally { f.close(); }
  const g = await fixture([lesson('pdf', 'text')]);
  try {
    g.api.start(); await g.advance();
    assert.equal(g.api.getState().mode, 'complete'); assert.match(g.api.getState().status, /没有视频/);
  } finally { g.close(); }
});

test('未识别状态或锁定的视频不会被当成全部完成', async () => {
  const f = await fixture([lesson('a', 'video', 'futureStatus')]);
  try {
    f.api.start(); await f.advance();
    assert.equal(f.api.getState().mode, 'paused'); assert.match(f.api.getState().error, /状态无法识别/);
  } finally { f.close(); }
  const g = await fixture([lesson('a')]);
  try {
    g.row('a').setAttribute('aria-disabled', 'true'); g.api.start(); await g.advance();
    assert.equal(g.api.getState().mode, 'paused'); assert.match(g.api.getState().error, /不可进入/);
  } finally { g.close(); }
});

test('换课程后自动停止；离开学习页后恢复原生音量设置', async () => {
  const f = await fixture([lesson('a')], { active: 'a' });
  try {
    f.api.start(); await f.advance();
    f.w.history.pushState(null, '', URL_B); await f.advance();
    assert.equal(f.api.getState().mode, 'stopped'); assert.match(f.api.getState().status, /切换课程/);
    f.w.history.pushState(null, '', 'https://www.beeline-ai.com/'); await f.advance();
    f.video().muted = false; f.video().volume = 0.7;
    assert.equal(f.video().muted, false); assert.equal(f.video().volume, 0.7);
  } finally { f.close(); }
});

test('同课程刷新自动恢复，暂停状态刷新后不自动开始', async () => {
  const f = await fixture([lesson('a'), lesson('b')], { active: 'a' });
  let session;
  try {
    f.api.start(); await f.advance(); session = f.w.sessionStorage.getItem('beeline-course-helper:v1:session');
  } finally { f.close(); }
  const g = await fixture([lesson('a'), lesson('b')], { active: 'a', storage: session });
  try {
    await g.advance(); assert.equal(g.api.getState().phase, 'playing');
    g.api.pause(); session = g.w.sessionStorage.getItem('beeline-course-helper:v1:session');
  } finally { g.close(); }
  const h = await fixture([lesson('a'), lesson('b')], { active: 'a', storage: session });
  try { assert.equal(h.api.getState().mode, 'stopped'); assert.equal(h.played.length, 0); }
  finally { h.close(); }
});

test('已达 80% 的最后一个视频刷新后仍继续尾部', async () => {
  const storage = JSON.stringify({ courseKey: 'course-a|class-a|resource-a', enabled: true, finishActive: true,
    route: '/student/#/courseInfo/learn/courseWare/course-a/video/a' });
  const f = await fixture([lesson('a', 'video', 'done')], { active: 'a', storage });
  try { await f.advance(); assert.equal(f.api.getState().phase, 'playing'); assert.equal(f.played[0].id, 'a'); }
  finally { f.close(); }
});

test('重复加载不增加控制器；销毁后清除面板、定时器和原型补丁', async () => {
  const f = await fixture([lesson('a')], { active: 'a' });
  try {
    f.w.eval(source); assert.equal(f.w.BeelineCourseHelper, f.api);
    assert.equal(f.w.document.querySelectorAll('#beeline-course-helper-root').length, 1);
    const root = f.w.document.getElementById('beeline-course-helper-root').shadowRoot;
    root.getElementById('start').click(); await f.advance(); assert.equal(f.played.length, 1);
    root.getElementById('pause').click(); await f.advance(); assert.equal(f.api.getState().mode, 'paused');
    f.api.destroy(); assert.equal(f.w.BeelineCourseHelper, undefined);
    assert.equal(f.w.HTMLMediaElement.prototype.play, f.basePlay);
    assert.equal(f.w.document.getElementById('beeline-course-helper-root'), null);
    assert.equal(f.clock.countTimers(), 0);
  } finally { f.close(); }
});

test('启动时使用正常 1 倍速，不继承先前的加速设置', async () => {
  const f = await fixture([lesson('a')], { active: 'a' });
  try {
    f.video().defaultPlaybackRate = 2; f.video().playbackRate = 2;
    f.api.start(); await f.advance();
    assert.equal(f.video().defaultPlaybackRate, 1); assert.equal(f.video().playbackRate, 1);
  } finally { f.close(); }
});

test('节级目录：实验室安全教育的61个视频，折叠内容全量读取且优先续播当前节', async () => {
  const entries = Array.from({length:61},(_,i)=>lesson(`s${i}`, 'video', i < 8 ? 'done' : 'unStart', i < 1 ? 'open' : `chapter${Math.floor(i / 6)}`));
  const f = await fixture(entries,{sectionRows:true,active:'s20'});
  try {
    f.api.start(); await f.advance(1500);
    assert.equal(f.api.getState().total,61);
    assert.equal(f.api.getState().remaining,53);
    assert.equal(f.api.getState().phase,'playing');
    assert.equal(f.api.getState().currentTitle,'s20');
    assert.equal(f.played[0].currentTime,24.6);
    assert.equal(f.played[0].muted,true);
    assert.deepEqual(f.clicked,[]);
  } finally { f.close(); }
});

test('节级目录：从同名PDF进入，跳过连续文件和完成视频，展开后点击section-area一次', async () => {
  const f = await fixture([lesson('done','video','done'),lesson('pdf','pdf','unStart','open','同名'),
    lesson('file','text'),lesson('target','video','unStart','chapter2','同名')],{sectionRows:true,active:'pdf'});
  try {
    f.api.start(); await f.advance(2500);
    assert.equal(f.api.getState().total,2); assert.equal(f.api.getState().files,2);
    assert.equal(f.api.getState().phase,'playing');
    assert.deepEqual(f.clicked,['target']); assert.deepEqual(f.expanded,['chapter2']);
    assert.deepEqual(f.played.map(e=>e.id),['target']);
  } finally { f.close(); }
});

test('节级与课时目录混排：不重复计算含课时的group，跨结构切换并补查前面的遗漏', async () => {
  const current = {...lesson('current'),layout:'lecture'};
  const f = await fixture([lesson('earlier'),current,lesson('next','video','unStart','week2')],{sectionRows:true,active:'current'});
  try {
    const wrapper = f.w.document.createElement('li'); wrapper.className='el-menu-item-group group-menu-active';
    wrapper.innerHTML='<div class="el-menu-item-group__title"><div class="section-area"><span class="section-icon-type"><i class="video-icon"></i></span><span class="section-title">有子课时的章节</span><span class="section-status"><i class="unStart-icon"></i></span></div></div><ul></ul>';
    const original = f.row('current'); original.replaceWith(wrapper);
    wrapper.querySelector('ul').append(original);
    f.api.start(); await f.advance();
    assert.equal(f.api.getState().total,3); assert.equal(f.api.getState().files,0);
    f.end(); await f.advance(2200); assert.deepEqual(f.clicked,['next']);
    f.end(); await f.advance(2200); assert.deepEqual(f.clicked,['next','earlier']);
    f.end(); await f.advance(); assert.equal(f.api.getState().mode,'complete');
  } finally { f.close(); }
});

test('节级目录：80%完成标记不提前切课，结尾等待section-status完成后再切换', async () => {
  const f = await fixture([lesson('a'),lesson('b')],{sectionRows:true,active:'a'});
  try {
    f.api.start(); await f.advance(); f.markDone('a'); f.video().currentTime=80; await f.advance(2000);
    assert.equal(f.api.getState().phase,'playing'); assert.deepEqual(f.clicked,[]);
    f.row('a').querySelector('.section-status i').className='inProgress-icon';
    f.end({done:false}); await f.advance(14000); assert.equal(f.api.getState().phase,'confirming');
    assert.deepEqual(f.clicked,[]); f.markDone('a'); await f.advance(); assert.deepEqual(f.clicked,['b']);
  } finally { f.close(); }
});

test('节级目录：隐藏重复目录不参与识别，未知状态和锁定视频都暂停', async () => {
  for (const scenario of ['duplicate','unknown','locked']) {
    const f = await fixture([lesson('a')],{sectionRows:true});
    try {
      const hidden=f.w.document.createElement('div'); hidden.hidden=true; hidden.className='short-distance-elMenu';
      hidden.innerHTML='<div class="el-menu-component"><ul class="el-menu">'+f.w.document.querySelector('.el-menu-component > .el-menu').innerHTML+'</ul></div>';
      f.w.document.querySelector('#LayoutTeaching').prepend(hidden);
      if(scenario==='unknown')f.row('a').querySelector('.section-status i').className='unknown-icon';
      if(scenario==='locked')f.row('a').classList.add('is-disabled');
      f.api.start(); await f.advance(1800);
      assert.equal(f.api.getState().total,1);
      if(scenario==='duplicate') {assert.equal(f.api.getState().phase,'playing');assert.deepEqual(f.clicked,['a']);}
      else {assert.equal(f.api.getState().mode,'paused');assert.equal(f.played.length,0);}
    } finally { f.close(); }
  }
});
