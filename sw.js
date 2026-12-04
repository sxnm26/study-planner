/* 서비스 워커 — 알림 표시와 알림 클릭 처리만 담당한다.
 * 파일을 캐시하지 않으므로 코드를 고치면 새로고침만으로 바로 반영된다. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// 알림을 누르면 열려 있는 앱으로 이동, 없으면 새로 연다.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const go = (e.notification.data && e.notification.data.go) || 'home';
  const url = new URL(`./index.html#${go}`, self.registration.scope).href;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if ('focus' in c) {
        await c.focus();
        c.postMessage({ go });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
