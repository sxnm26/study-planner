/* 앱 뼈대: 탭 라우팅, 홈 카드 조립, 클릭 액션 위임, 1초 tick, 테마 */
const App = (() => {
  const { $, $$ } = U;
  const TABS = { home: '홈', planner: '플래너', timer: '타이머', schedule: '시간표' };
  const PARENT = {};

  const views = {};      // 탭 이름 → render(el)
  const homeCards = [];  // { order, render() → HTML }
  const actions = {};    // data-action 이름 → handler(el, event)
  const ticks = [];      // 매초 실행할 함수

  const registerView = (name, render) => { views[name] = render; };
  const registerHomeCard = (order, render) => {
    homeCards.push({ order, render });
    homeCards.sort((a, b) => a.order - b.order);
  };
  const on = (name, fn) => { actions[name] = fn; };
  const onTick = (fn) => { ticks.push(fn); };
  const renderHooks = []; // 화면을 그릴 때마다 실행 (알림 배너 등)
  const onRender = (fn) => { renderHooks.push(fn); };

  function currentTab() {
    const h = location.hash.slice(1);
    return TABS[h] ? h : 'home';
  }

  function render() {
    const tab = currentTab();
    $('#page-title').textContent = TABS[tab];
    $$('.tabbar a').forEach((a) => {
      const active = a.dataset.tab === (PARENT[tab] || tab);
      a.classList.toggle('active', active);
      if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    const el = $('#view');
    if (views[tab]) views[tab](el);
    else el.innerHTML = `<section class="card">${UI.empty('이 기능은 다음 단계에서 구현됩니다.')}</section>`;
    renderHooks.forEach((fn) => fn());
    tick();
  }

  // 홈: 각 모듈이 등록한 카드를 순서대로 표시
  // 화면에 보이는 버전 — 코드를 고치면 index.html의 ?v= 값과 함께 올린다 (새 파일이 바로 쓰이도록)
  const VERSION = '2026.12.04c';
  registerView('home', (el) => {
    el.innerHTML = homeCards.map((c) => c.render()).join('') + `<p class="hint center app-version">버전 ${VERSION}</p>`;
  });

  function tick() {
    const now = Date.now();
    ticks.forEach((fn) => fn(now));
  }

  // ── 테마 ──────────────────────────────
  const THEME_ICON = { system: '🖥️', light: '☀️', dark: '🌙' };
  const THEME_LABEL = { system: '시스템 설정', light: '라이트 모드', dark: '다크 모드' };
  const mq = window.matchMedia('(prefers-color-scheme: dark)');

  function applyTheme() {
    const pref = Store.get().settings.theme;
    const theme = pref === 'system' ? (mq.matches ? 'dark' : 'light') : pref;
    document.documentElement.dataset.theme = theme;
    $('meta[name=theme-color]').content = theme === 'dark' ? '#14161a' : '#f5f6f8';
    const btn = $('#theme-toggle');
    btn.textContent = THEME_ICON[pref];
    btn.setAttribute('aria-label', `테마: ${THEME_LABEL[pref]} (눌러서 변경)`);
  }

  function cycleTheme() {
    const order = ['system', 'light', 'dark'];
    Store.update((s) => {
      s.settings.theme = order[(order.indexOf(s.settings.theme) + 1) % order.length];
    });
    UI.toast(THEME_LABEL[Store.get().settings.theme]);
  }

  // ── 시작 ──────────────────────────────
  document.addEventListener('DOMContentLoaded', () => {
    applyTheme();
    mq.addEventListener('change', applyTheme);
    $('#theme-toggle').addEventListener('click', cycleTheme);

    // data-action 클릭을 한곳에서 처리 (다시 그려도 이벤트가 유지됨)
    document.addEventListener('click', (e) => {
      const t = e.target.closest('[data-action]');
      if (!t || !actions[t.dataset.action]) return;
      e.preventDefault();
      actions[t.dataset.action](t, e);
    });

    window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
    Store.subscribe(() => { applyTheme(); render(); });

    // 화면으로 돌아오면 즉시 갱신 (백그라운드에서는 타이머가 느려지거나 멈추므로)
    document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

    // 자정이 지나면 '오늘' 기준이 바뀌므로 다시 그림
    let lastDay = U.dateKey();
    setInterval(() => {
      const today = U.dateKey();
      if (today !== lastDay) { lastDay = today; render(); } else tick();
    }, 1000);

    // 서비스 워커: 휴대폰에서 브라우저 알림을 띄우고, 알림을 누르면 앱으로 돌아오게 함
    // (http/https에서만 동작. file://로 열면 건너뜀)
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('sw.js').catch((e) => console.warn('서비스 워커 등록 실패', e));
      navigator.serviceWorker.addEventListener('message', (e) => {
        if (e.data && e.data.go) location.hash = e.data.go;
      });
    }

    render();
  });

  return { registerView, registerHomeCard, on, onTick, onRender, render, currentTab };
})();
