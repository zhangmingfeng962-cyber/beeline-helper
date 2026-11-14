function appSchedule() {
  if (appScheduled || appDestroyed) return;
  appScheduled = true;
  queueMicrotask(() => { appScheduled = false; appPoll(); });
}
function appPoll() {
  if (appDestroyed || appTicking) return;
  appTicking = true;
  try {
    const route = routeInfo();
    if (previousRouteType !== route.type) {
      selectedTab = route.type === 'answer' ? 'answer' : 'video';
      previousRouteType = route.type;
    }
    installPanel();
    videoController?.poll();
    answerController?.poll();
    renderPanel();
  } catch (error) { appLog('settings', `页面检查失败：${redact(error)}`); }
  finally { appTicking = false; }
}
const shared = { render: renderPanel, schedule: appSchedule, log: appLog };

// Replace a previously injected preview of our own v1 without leaving its
// interval or mute wrapper alive. Installed v1 scripts must still be disabled.
const previousVideo = pageWindow.BeelineCourseHelper;
if (previousVideo?.version === '1.0.0' && typeof previousVideo.destroy === 'function') previousVideo.destroy();
videoController = createVideoController(shared, pageWindow);
answerController = createAnswerController(shared);

function forwardMedia(event) { videoController.onMediaEvent(event); }
function destroyApp() {
  if (appDestroyed) return;
  appDestroyed = true;
  settingsAbort?.abort();
  answerController.destroy();
  videoController.destroy();
  clearInterval(commonInterval);
  commonObserver?.disconnect();
  videoController.events.forEach(name => document.removeEventListener(name, forwardMedia, true));
  window.removeEventListener('hashchange', appSchedule);
  window.removeEventListener('popstate', appSchedule);
  document.removeEventListener('DOMContentLoaded', appSchedule);
  panelHost?.remove();
  if (window.BeelineAssistant === publicApi) delete window.BeelineAssistant;
  if (window.BeelineCourseHelper === videoApi) delete window.BeelineCourseHelper;
}
const videoApi = Object.freeze({ version: APP_VERSION, start: videoController.start, pause: videoController.pause,
  stop: videoController.stop, getState: videoController.getState, destroy: destroyApp });
const publicApi = Object.freeze({ version: APP_VERSION, destroy: destroyApp, video: videoApi,
  answer: answerController,
  getState: () => ({ route: routeInfo().type, video: videoController.getState(), answer: answerController.getState(),
    settings: { loaded: configLoaded, configured: Boolean(config.apiKey), model: config.model, thinking: config.thinking } }) });
// These bindings belong to Tampermonkey's sandbox; no credentials are exported.
window.BeelineCourseHelper = videoApi;
window.BeelineAssistant = publicApi;
videoController.events.forEach(name => document.addEventListener(name, forwardMedia, true));
window.addEventListener('hashchange', appSchedule);
window.addEventListener('popstate', appSchedule);
document.addEventListener('DOMContentLoaded', appSchedule);
commonObserver = new MutationObserver(records => {
  if (records.some(record => record.target !== panelHost && !panelHost?.contains(record.target))) appSchedule();
});
commonObserver.observe(document, { childList: true, subtree: true, attributes: true,
  attributeFilter: ['class','src','muted','aria-disabled','aria-expanded'] });
commonInterval = setInterval(appPoll, 500);
appSchedule();
loadSettings();
