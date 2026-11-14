function createVideoController(shared, pageWindow) {
  const VERSION = APP_VERSION;
  const mediaPrototype = pageWindow.HTMLMediaElement.prototype;
  const SESSION_KEY = 'beeline-course-helper:v1:session';
  const DIRECTORY_WAIT = 15000;
  const NAVIGATION_WAIT = 20000;
  const CONFIRM_WAIT = 15000;
  const BUFFER_WAIT = 45000;
  const nativePlay = mediaPrototype.play;
  const nativePause = mediaPrototype.pause;
  const originalDescriptors = new Map();
  const installedDescriptors = new Map();
  const mediaVersions = new WeakMap();
  const events = ['loadstart', 'emptied', 'loadedmetadata', 'canplay', 'play',
    'playing', 'volumechange', 'pause', 'ended', 'error', 'waiting', 'stalled'];

  let destroyed = false;
  let ticking = false;
  let internalPause = 0;
  let courseKey = getCourseKey();
  let mode = 'stopped';
  let phase = 'idle';
  let status = '点击“开始”，自动播放本课程的未完成视频。';
  let error = '';
  let targetKey = null;
  let currentTitle = '';
  let controlledVideo = null;
  let controlledVersion = -1;
  let deadline = 0;
  let bufferSince = 0;
  let navigation = null;
  let confirmKey = null;
  let pausedPhase = null;
  let operation = 0;
  let expandAttempt = null;
  let directorySignature = '';
  let directoryChangedAt = 0;
  let stats = { total: 0, remaining: 0, files: 0 };
  const history = [];

  // A hash route's query belongs to the hash, not location.search.
  function getCourseKey() {
    const route = `${location.pathname}${location.hash}`;
    const match = route.match(/\/courseInfo\/learn\/courseWare\/([^/?#]+)/i);
    if (!match) return null;
    const queryAt = route.indexOf('?');
    const params = new URLSearchParams(queryAt < 0 ? '' : route.slice(queryAt + 1));
    return [match[1], params.get('classId') || '', params.get('courseResourceId') || ''].join('|');
  }

  function routeIdentity() {
    return `${location.pathname}${location.hash}`.split('?')[0];
  }

  function shouldMute(media) {
    return !destroyed && media?.tagName === 'VIDEO' && Boolean(getCourseKey());
  }

  // Setters also prevent the site's player initialization from undoing mute.
  for (const [name, forcedValue] of [['muted', true], ['defaultMuted', true], ['volume', 0]]) {
    const descriptor = Object.getOwnPropertyDescriptor(mediaPrototype, name);
    if (!descriptor?.set || !descriptor.configurable) continue;
    originalDescriptors.set(name, descriptor);
    const patched = {
      ...descriptor,
      set(value) { descriptor.set.call(this, shouldMute(this) ? forcedValue : value); },
    };
    installedDescriptors.set(name, patched.set);
    Object.defineProperty(mediaPrototype, name, patched);
  }

  function mute(media) {
    if (!shouldMute(media)) return;
    try {
      if (!media.defaultMuted) media.defaultMuted = true;
      if (!media.muted) media.muted = true;
      if (media.volume !== 0) media.volume = 0;
    } catch (cause) {
      if (mode === 'running') fail(`无法设置静音：${cause.message}`);
    }
  }

  function guardedPlay(...args) {
    if (shouldMute(this)) mute(this);
    return Reflect.apply(nativePlay, this, args);
  }
  mediaPrototype.play = guardedPlay;

  function saveSession() {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({
        courseKey,
        enabled: mode === 'running',
        // On a same-course refresh, finish a video already started even if its
        // assessment icon turned done at 80%.
        finishActive: mode === 'running' && ['playing', 'starting', 'loading-video'].includes(phase),
        route: routeIdentity(),
      }));
    } catch { /* Playback still works if storage is disabled. */ }
  }

  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch { /* Ignore invalid storage. */ }
  let restoringActive = Boolean(saved?.enabled && saved.courseKey === courseKey &&
    saved.finishActive && saved.route === routeIdentity());
  if (courseKey && saved?.enabled && saved.courseKey === courseKey) {
    mode = 'running';
    phase = 'loading-directory';
    deadline = Date.now() + DIRECTORY_WAIT;
    status = '正在恢复本课程的自动续播…';
  }

  function log(message) {
    shared.log('video', message);
    history.unshift(`${new Date().toLocaleTimeString('zh-CN', { hour12: false })} ${message}`);
    history.length = Math.min(history.length, 12);
  }

  function setStatus(message) { status = message; }

  function pauseMedia(media = controlledVideo) {
    if (!media || media.paused) return;
    internalPause++;
    try { Reflect.apply(nativePause, media, []); } catch { /* A detached player may already be disposed. */ }
    finally { internalPause--; }
  }

  function pauseWith(message, isError = false) {
    if (destroyed) return;
    pausedPhase = phase;
    mode = 'paused';
    phase = isError ? 'error' : 'paused';
    operation++;
    error = isError ? message : '';
    setStatus(message);
    // Pause only the course player, not videos elsewhere on the website.
    pauseMedia(controlledVideo || findVideo());
    saveSession();
    log(message);
    render();
  }

  function fail(message) { pauseWith(message, true); }

  function resetTracking() {
    targetKey = null;
    controlledVideo = null;
    controlledVersion = -1;
    navigation = null;
    confirmKey = null;
    bufferSince = 0;
    expandAttempt = null;
    pausedPhase = null;
  }

  function start() {
    const key = getCourseKey();
    if (!key) return;
    if (mode === 'running' && key === courseKey) return;
    const resume = mode === 'paused' && key === courseKey && targetKey;
    courseKey = key;
    mode = 'running';
    error = '';
    operation++;
    if (resume && pausedPhase === 'confirming' && confirmKey) {
      phase = 'confirming';
      deadline = Date.now() + CONFIRM_WAIT;
      setStatus('重新检查网站是否已记录本节完成…');
    } else if (resume && readDirectory()?.active?.key === targetKey) {
      phase = 'loading-video';
      deadline = Date.now() + NAVIGATION_WAIT;
      setStatus('继续当前视频…');
    } else {
      resetTracking();
      phase = 'loading-directory';
      deadline = Date.now() + DIRECTORY_WAIT;
      setStatus('正在读取本课程目录…');
    }
    log(resume ? '继续自动续播' : '开始自动续播');
    saveSession();
    schedule();
    render();
  }

  function pause() {
    if (mode === 'running') pauseWith('已暂停，点击“继续”恢复。');
  }

  function stop() {
    mode = 'stopped';
    phase = 'idle';
    operation++;
    restoringActive = false;
    pauseMedia(controlledVideo || findVideo());
    resetTracking();
    error = '';
    setStatus('已停止自动续播。静音保护仍开启。');
    saveSession();
    log('停止自动续播');
    render();
  }

  function isVisible(element) {
    if (!element?.isConnected || !element.getClientRects().length) return false;
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }

  function readDirectoryRows() {
    const roots = [...document.querySelectorAll('#LayoutTeaching .el-menu-component > .el-menu')];
    const root = roots.find(element => !element.closest('.short-distance-elMenu') && isVisible(element));
    if (!root) return null;
    // Courses may put a resource directly on the section title, or nest
    // lecture rows beneath that title. Read both in DOM order. A group with
    // child resource rows is a container, not an extra playable lesson.
    const entries = [...root.querySelectorAll('.el-menu-item, .el-menu-item-group')].flatMap(owner => {
      const section = owner.classList.contains('el-menu-item-group');
      const area = section ? owner.querySelector(':scope > .el-menu-item-group__title .section-area') : owner;
      if (!area || section && owner.querySelector(':scope > ul .el-menu-item, :scope > ul .el-menu-item-group')) return [];
      const titleArea = area.querySelector(section ? '.section-title' : '.lecture-title');
      const title = titleArea?.querySelector('.title')?.textContent.trim() || titleArea?.textContent.trim() || '未命名视频';
      const iconArea = area.querySelector(section ? '.section-icon-type' : '.lecture-icon-type');
      const statusArea = area.querySelector(section ? '.section-status' : '.lecture-status');
      const video = Boolean(iconArea?.querySelector('.video-icon'));
      const done = Boolean(statusArea?.querySelector('.done-icon'));
      const known = done || Boolean(statusArea?.querySelector('.inProgress-icon, .unStart-icon'));
      return [{ element: area, title, video, done, known,
        locked: owner.classList.contains('is-disabled') || owner.getAttribute('aria-disabled') === 'true' ||
          area.classList.contains('is-disabled') || area.getAttribute('aria-disabled') === 'true',
        active: owner.classList.contains(section ? 'group-menu-active' : 'is-active'),
      }];
    });
    const rows = entries.map((row,index) => ({ ...row, index, key: `${index}:${row.title}` }));
    return { root, rows, videos: rows.filter(row => row.video), active: rows.find(row => row.active) || null };
  }

  function readDirectory() {
    const directory = readDirectoryRows();
    if (!directory) return null;
    const { rows, videos } = directory;
    const signature = rows.map(row => `${row.key}/${row.video}/${row.known}/${row.done}/${row.locked}`).join('|');
    if (signature !== directorySignature) {
      directorySignature = signature;
      directoryChangedAt = Date.now();
    }
    stats = { total: videos.length, remaining: videos.filter(row => !row.done).length,
      files: rows.filter(row => !row.video).length };
    return directory;
  }


  function findVideo() {
    return document.querySelector('#videoDomId video, .video-player video');
  }

  function sourceIdentity(media) { return media?.currentSrc || media?.getAttribute('src') || ''; }

  function complete(message = '本课程的视频已全部完成。课件和文件未处理。') {
    mode = 'complete';
    phase = 'complete';
    operation++;
    pauseMedia();
    setStatus(message);
    saveSession();
    log(message);
  }

  function chooseTarget(directory, initial = false, afterKey = null) {
    if (!directory.rows.length) {
      phase = 'loading-directory';
      if (!deadline) deadline = Date.now() + DIRECTORY_WAIT;
      return;
    }
    const unknown = directory.videos.find(row => !row.known);
    if (unknown) {
      fail(`“${unknown.title}”的完成状态无法识别，请刷新页面后重试。`);
      return;
    }
    const resumeActive = initial && directory.active?.video && !directory.active.locked &&
      (!directory.active.done || restoringActive);
    const pending = directory.videos.filter(row => !row.done);
    if (!pending.length && !resumeActive) {
      complete(directory.videos.length ? undefined : '目录中没有视频。课件和文件未处理。');
      return;
    }
    const candidates = pending.filter(row => !row.locked);
    if (!candidates.length && !resumeActive) {
      fail(`剩余 ${pending.length} 个视频暂不可进入，请先在网站处理前置要求。`);
      return;
    }
    let target;
    if (resumeActive) {
      target = directory.active;
    } else if (afterKey) {
      const after = directory.rows.find(row => row.key === afterKey);
      target = candidates.find(row => row.index > (after?.index ?? -1)) || candidates[0];
    } else target = candidates[0];
    restoringActive = false;
    operation++;
    targetKey = target.key;
    currentTitle = target.title;
    navigation = null;
    controlledVideo = null;
    controlledVersion = -1;
    expandAttempt = null;
    bufferSince = 0;
    confirmKey = null;
    deadline = Date.now() + NAVIGATION_WAIT;
    phase = target.active ? 'loading-video' : 'selecting';
    setStatus(target.active ? '正在准备当前视频…' : `准备进入：${target.title}`);
    log(target.active ? `续播：${target.title}` : `选择未完成视频：${target.title}`);
    saveSession();
    schedule();
  }

  function prepareTarget(directory) {
    const target = directory.rows.find(row => row.key === targetKey);
    if (!target?.video || target.locked || !target.known) {
      fail('目标目录项已改变或不可进入，请点击“继续”重新检查。');
      return;
    }
    if (target.done) {
      chooseTarget(directory, false, targetKey);
      return;
    }
    if (Date.now() > deadline) {
      fail('展开或切换目录超时，请确认章节是否可访问。');
      return;
    }
    const parents = [];
    for (let parent = target.element.parentElement; parent && parent !== directory.root; parent = parent.parentElement) {
      if (parent.classList.contains('el-sub-menu') && !parent.classList.contains('is-opened')) parents.unshift(parent);
    }
    if (parents.length) {
      const parent = parents[0];
      const title = parent.querySelector(':scope > .el-sub-menu__title');
      if (!title) { fail('无法展开目标章节，请手动展开后点击“继续”。'); return; }
      if (expandAttempt?.element !== parent || Date.now() - expandAttempt.time > 1200) {
        expandAttempt = { element: parent, time: Date.now() };
        title.click();
      }
      return;
    }
    if (getCourseKey() !== courseKey || mode !== 'running') return;
    const before = findVideo();
    navigation = { video: before, source: sourceIdentity(before), version: mediaVersions.get(before) || 0,
      route: routeIdentity() };
    phase = 'switching';
    deadline = Date.now() + NAVIGATION_WAIT;
    setStatus(`正在切换：${target.title}`);
    target.element.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
    target.element.click();
  }

  function beginPlay(video) {
    video.defaultPlaybackRate = 1;
    video.playbackRate = 1;
    mute(video);
    // Never start a player if mute could not be established.
    if (!video.muted || !video.defaultMuted || video.volume !== 0) {
      fail('静音设置未生效，已暂停自动播放。');
      return;
    }
    controlledVideo = video;
    controlledVersion = mediaVersions.get(video) || 0;
    if (video.ended) { beginConfirmation(); return; }
    phase = 'starting';
    deadline = Date.now() + NAVIGATION_WAIT;
    const token = ++operation;
    saveSession();
    try {
      const result = video.paused ? video.play() : Promise.resolve();
      Promise.resolve(result).then(() => {
        if (token !== operation || mode !== 'running' || getCourseKey() !== courseKey || video !== controlledVideo) return;
        if (!video.paused && !video.ended) {
          phase = 'playing';
          bufferSince = 0;
          setStatus('正在静音播放，播至结尾后自动切换。');
          saveSession();
          schedule();
        }
      }, cause => {
        if (token !== operation || mode !== 'running' || getCourseKey() !== courseKey) return;
        const message = cause?.name === 'NotAllowedError'
          ? '浏览器阻止了自动播放。请手动点击播放器播放，再点击“继续”。'
          : `无法播放视频：${cause?.message || cause || '未知错误'}。请检查播放器后点击“继续”。`;
        fail(message);
      });
    } catch (cause) { fail(`无法播放视频：${cause.message}`); }
  }

  function beginConfirmation() {
    if (phase === 'confirming') return;
    confirmKey = targetKey;
    phase = 'confirming';
    deadline = Date.now() + CONFIRM_WAIT;
    operation++;
    setStatus('视频已播完，正在等待网站记录完成（最多 15 秒）…');
    saveSession();
    log(`已播至结尾：${currentTitle}`);
    schedule();
  }

  function mediaEvent(event) {
    const video = event.target;
    if (!shouldMute(video)) return;
    mute(video);
    if (event.type === 'loadstart' || event.type === 'emptied') {
      mediaVersions.set(video, (mediaVersions.get(video) || 0) + 1);
    }
    if (mode === 'running' && getCourseKey() === courseKey && video === controlledVideo) {
      if (event.type === 'ended' && ['playing', 'starting', 'loading-video'].includes(phase)) beginConfirmation();
      else if (event.type === 'error') fail('播放器报告加载错误，请检查网络或刷新后点击“继续”。');
      else if (event.type === 'pause' && !internalPause && !video.ended &&
        ['playing', 'starting'].includes(phase) && video.readyState >= 2 && !video.seeking) {
        pauseWith('视频已暂停，点击“继续”后才恢复自动播放。');
      }
    }
    if (event.type !== 'volumechange') schedule();
  }

  function syncCourse() {
    const nextKey = getCourseKey();
    if (nextKey === courseKey) return;
    mode = 'stopped';
    phase = 'idle';
    operation++;
    pauseMedia();
    resetTracking();
    currentTitle = '';
    courseKey = nextKey;
    restoringActive = false;
    error = '';
    stats = { total: 0, remaining: 0, files: 0 };
    directorySignature = '';
    setStatus(nextKey ? '已切换课程，请点击“开始”。' : '已离开课程，自动续播停止。');
    saveSession();
  }

  function tick() {
    if (destroyed || ticking) return;
    ticking = true;
    try {
      syncCourse();
      if (!courseKey) { render(); return; }
      document.querySelectorAll('video').forEach(mute);
      const directory = readDirectory();
      if (mode !== 'running') { render(); return; }
      if (!directory?.rows.length) {
        if (phase !== 'loading-directory') {
          // A lost directory must not leave an uncontrolled video running.
          pauseMedia();
          phase = 'loading-directory';
          deadline = Date.now() + DIRECTORY_WAIT;
        }
        if (Date.now() >= deadline) fail('未能读取课程目录，或登录已失效。请检查页面后点击“继续”。');
        else setStatus('等待课程目录加载…');
        render();
        return;
      }

      if (phase === 'loading-directory') {
        if (Date.now() - directoryChangedAt >= 500) chooseTarget(directory, true);
      } else if (phase === 'selecting') prepareTarget(directory);
      else if (phase === 'switching') {
        const video = findVideo();
        const active = directory.active;
        const changed = video && (!navigation?.video || video !== navigation.video ||
          sourceIdentity(video) !== navigation.source || (mediaVersions.get(video) || 0) !== navigation.version);
        if (active?.key === targetKey && changed) {
          phase = 'loading-video';
          deadline = Date.now() + NAVIGATION_WAIT;
          schedule();
        } else if (Date.now() >= deadline) fail('切换视频超时，已停止重复点击。请检查目录后点击“继续”。');
      } else if (phase === 'loading-video') {
        const video = findVideo();
        if (directory.active?.key !== targetKey) {
          chooseTarget(directory, true);
        } else if (video?.error) fail('播放器报告加载错误，请检查网络或刷新后点击“继续”。');
        else if (video && video.readyState >= 2) beginPlay(video);
        else if (Date.now() >= deadline) fail('视频加载超时，请检查网络或手动打开视频后点击“继续”。');
      } else if (phase === 'starting') {
        if (Date.now() >= deadline) fail('播放器未能开始播放，请手动播放后点击“继续”。');
      } else if (phase === 'playing') {
        const video = findVideo();
        // A done icon at 80% deliberately does not enter this branch.
        if (directory.active?.key !== targetKey) chooseTarget(directory, true);
        else if (!video || video !== controlledVideo || (mediaVersions.get(video) || 0) !== controlledVersion) {
          phase = 'loading-video';
          deadline = Date.now() + NAVIGATION_WAIT;
          schedule();
        } else if (video.error) fail('播放器报告加载错误，请检查网络或刷新后点击“继续”。');
        else if (video.ended) beginConfirmation();
        else if (video.paused && video.readyState >= 2 && !video.seeking) {
          pauseWith('视频已暂停，点击“继续”后才恢复自动播放。');
        } else if (video.readyState < 2) {
          if (!bufferSince) bufferSince = Date.now();
          setStatus('视频正在缓冲…');
          if (Date.now() - bufferSince >= BUFFER_WAIT) fail('视频长时间未能缓冲，请检查网络后点击“继续”。');
        } else {
          bufferSince = 0;
          setStatus('正在静音播放，播至结尾后自动切换。');
        }
      } else if (phase === 'confirming') {
        const endedRow = directory.rows.find(row => row.key === confirmKey);
        const otherVideo = findVideo();
        if (otherVideo && otherVideo !== controlledVideo) pauseMedia(otherVideo);
        if (endedRow?.done) chooseTarget(directory, false, confirmKey);
        else if (Date.now() >= deadline) {
          fail('视频已播完，但网站尚未确认完成。请检查学习记录，再点击“继续”重新确认。');
        }
      }
      render();
    } catch (cause) {
      fail(`脚本遇到异常：${cause.message}。请刷新页面后重试。`);
    } finally { ticking = false; }
  }

  function getState() {
    return { version: VERSION, mode, phase, status, error, currentTitle,
      ...stats, muted: findVideo()?.muted ?? null, volume: findVideo()?.volume ?? null };
  }


  function schedule() { shared.schedule(); }
  function render() { shared.render(); }
  function destroy() {
    if (destroyed) return;
    stop();
    destroyed = true;
    if (mediaPrototype.play === guardedPlay) mediaPrototype.play = nativePlay;
    for (const [name, descriptor] of originalDescriptors) {
      if (Object.getOwnPropertyDescriptor(mediaPrototype, name)?.set === installedDescriptors.get(name)) {
        Object.defineProperty(mediaPrototype, name, descriptor);
      }
    }
  }
  return Object.freeze({ start, pause, stop, getState, destroy, poll: tick, onMediaEvent: mediaEvent, events });

}
