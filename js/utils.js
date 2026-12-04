/* 공통 유틸 — 날짜는 모두 사용자의 현지 시간 기준 */
const U = (() => {
  const pad = (n) => String(n).padStart(2, '0');
  const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

  return {
    pad,
    WEEK,

    /** 고유 ID */
    uid() {
      return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    },

    /** Date → 'YYYY-MM-DD' (현지 날짜). toISOString()은 UTC라서 쓰지 않는다. */
    dateKey(d = new Date()) {
      if (typeof d === 'number') d = new Date(d);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    },

    /** 'YYYY-MM-DD' → 현지 자정 Date */
    parseKey(key) {
      const [y, m, d] = key.split('-').map(Number);
      return new Date(y, m - 1, d);
    },

    /** 날짜 키에 n일 더하기 (일광절약시간에도 안전) */
    addDays(key, n) {
      const d = U.parseKey(key);
      d.setDate(d.getDate() + n);
      return U.dateKey(d);
    },

    /** 다음 날 현지 자정의 타임스탬프 */
    nextMidnight(ms) {
      const d = new Date(ms);
      return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
    },

    /** 'YYYY-MM-DD', 'HH:MM' → 현지 시각 ms */
    toMs(dateKey, hm) {
      const [y, m, d] = dateKey.split('-').map(Number);
      const [h, mi] = hm.split(':').map(Number);
      return new Date(y, m - 1, d, h, mi).getTime();
    },

    /** 'HH:MM' */
    hm(ms) {
      const d = new Date(ms);
      return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    },

    /** 12월 4일 (금) */
    fmtDate(key) {
      const d = U.parseKey(key);
      return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEK[d.getDay()]})`;
    },

    /** ms → '1시간 5분' */
    fmtDuration(ms) {
      const min = Math.floor(Math.max(0, ms) / 60000);
      const h = Math.floor(min / 60);
      const m = min % 60;
      if (h === 0) return `${m}분`;
      return m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
    },

    /** ms → '01:05:09' */
    fmtClock(ms) {
      const sec = Math.floor(Math.max(0, ms) / 1000);
      return `${pad(Math.floor(sec / 3600))}:${pad(Math.floor((sec % 3600) / 60))}:${pad(sec % 60)}`;
    },

    /** HTML 이스케이프 (사용자 입력을 innerHTML에 넣을 때 필수) */
    esc(s) {
      return String(s ?? '').replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
      }[c]));
    },

    $(sel, root = document) { return root.querySelector(sel); },
    $$(sel, root = document) { return Array.from(root.querySelectorAll(sel)); },
  };
})();
