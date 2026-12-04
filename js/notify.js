/* 알림: 브라우저(휴대폰) 알림 + 앱 안 알림 배너
 *  alerts = [{ id, go, title, body, at }]   ← 화면 위쪽 배너 (닫을 때까지 유지)
 *  지금은 연속 기록(저녁 알림·보호권 사용·배지 획득)이 사용한다.
 */
const Notify = (() => {
  const { esc } = U;
  const S = () => Store.get();
  const supported = () => 'Notification' in window;

  /** 브라우저 알림 띄우기 (허용된 경우에만)
   *  extra: { go: '누르면 갈 탭', silent, renotify } */
  async function show(title, body, tag, extra = {}) {
    if (!supported() || Notification.permission !== 'granted') return false;
    const go = extra.go || 'home';
    const opts = {
      body, tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { go },
      renotify: extra.renotify !== false, silent: !!extra.silent,
    };
    try {
      // 안드로이드 크롬은 new Notification()을 막기 때문에 서비스 워커로 띄운다.
      const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
      if (reg) { await reg.showNotification(title, opts); return true; }
      const n = new Notification(title, opts);
      n.onclick = () => { window.focus(); location.hash = go; n.close(); };
      fallback[tag] = n;
      return true;
    } catch (e) {
      console.warn('알림을 띄우지 못했습니다', e);
      return false;
    }
  }

  const fallback = {}; // 서비스 워커 없이 띄운 알림 (닫을 때 사용)

  /** 같은 tag의 알림 닫기 */
  async function close(tag) {
    if (fallback[tag]) { fallback[tag].close(); delete fallback[tag]; }
    try {
      const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
      if (reg) (await reg.getNotifications({ tag })).forEach((n) => n.close());
    } catch (e) { /* 지원하지 않는 브라우저 */ }
  }

  async function askPermission() {
    if (!supported()) return;
    const r = await Notification.requestPermission();
    UI.toast(r === 'granted' ? '알림을 켰어요' : '알림이 허용되지 않았어요');
    App.render();
  }

  /** 알림 권한 상태 안내 (연속 기록 설정 창에서 사용) */
  function permissionHTML() {
    if (!supported()) return '<p class="hint" style="margin:0">이 브라우저에서는 휴대폰 알림을 쓸 수 없어요. 아이폰·아이패드는 Safari의 공유 버튼에서 <b>홈 화면에 추가</b>한 뒤, 홈 화면 아이콘으로 열면 알림을 켤 수 있어요 (iOS 16.4 이상).</p>';
    if (Notification.permission === 'granted') return '<p class="hint" style="margin:0">✅ 휴대폰·PC 알림이 켜져 있어요.</p>';
    if (Notification.permission === 'denied') return '<p class="hint" style="margin:0">알림이 차단돼 있어요. 브라우저의 사이트 설정에서 알림을 허용해 주세요.</p>';
    return '<button type="button" class="btn block" data-action="notify-permit">🔔 휴대폰·PC 알림 켜기</button>';
  }

  /** 앱 안 알림 배너 (모든 화면 위쪽) */
  function renderBanners() {
    const area = U.$('#banner-area');
    const alerts = S().alerts || [];
    area.innerHTML = alerts.map((a) => `
      <div class="banner" role="alert">
        <button class="banner-main" data-action="alert-open" data-id="${a.id}">
          <span class="ico">🔔</span>
          <span class="txt"><b>${esc(a.title)}</b><small>${esc(a.body)}</small></span>
        </button>
        <button class="icon-btn sm" data-action="alert-close" data-id="${a.id}" aria-label="알림 닫기">✕</button>
      </div>`).join('') +
      (alerts.length > 1 ? '<button class="link banner-clear" data-action="alert-clear">알림 모두 닫기</button>' : '');
  }

  App.onRender(renderBanners);
  App.on('notify-permit', askPermission);
  const dropAlert = (id) => Store.update((s) => { s.alerts = s.alerts.filter((a) => a.id !== id); });
  App.on('alert-close', (el) => dropAlert(el.dataset.id));
  App.on('alert-open', (el) => {
    const a = S().alerts.find((x) => x.id === el.dataset.id);
    dropAlert(el.dataset.id);
    location.hash = (a && a.go) || 'home';
  });
  App.on('alert-clear', () => Store.update((s) => { s.alerts = []; }));

  return { show, close, permissionHTML };
})();
