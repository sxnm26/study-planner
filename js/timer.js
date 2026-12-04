/* 1단계: 과목별 타이머
 *
 * 정확도 원칙: 경과 시간을 setInterval로 "세지" 않는다.
 * 시작 시각(startedAt)만 저장하고, 화면에 보일 때마다 (지금 - 시작 시각)으로 계산한다.
 * → 다른 앱으로 갔다 오거나, 새로고침하거나, 브라우저를 껐다 켜도 시간이 정확하다.
 *
 * 저장 형태
 *  timer.active = { sessionId, subjectId, startedAt: ms | null(일시정지) }
 *  studyLogs    = [{ id, sessionId, subjectId, start: ms, end: ms }]
 *  일시정지할 때마다 구간(start~end) 하나가 studyLogs에 확정 저장된다.
 */
const Timer = (() => {
  const { esc, fmtClock, fmtDuration, dateKey } = U;
  const MIN_SEGMENT = 1000; // 1초 미만 구간은 버림

  const S = () => Store.get();
  const subjects = () => S().subjects.filter((s) => !s.archived);
  const subjectOf = (id) => S().subjects.find((s) => s.id === id) || { name: '알 수 없음', color: '#8d99ae' };

  // ── 계산 ─────────────────────────────────────────
  /** 진행 중인 구간 (아직 저장 안 됨) */
  function liveSegment(now = Date.now()) {
    const a = S().timer.active;
    if (!a || !a.startedAt) return null;
    return { id: 'live', sessionId: a.sessionId, subjectId: a.subjectId, start: a.startedAt, end: Math.max(now, a.startedAt), live: true };
  }

  function allSegments(now) {
    const live = liveSegment(now);
    return live ? [...S().studyLogs, live] : S().studyLogs;
  }

  /** 구간을 현지 자정 기준으로 쪼개서 날짜별로 콜백 (밤 11시~새벽 1시 공부 → 하루씩 나눠 집계) */
  function splitByDay(start, end, cb) {
    let cur = start;
    while (cur < end) {
      const next = Math.min(end, U.nextMidnight(cur));
      cb(dateKey(cur), next - cur);
      cur = next;
    }
  }

  /** { 'YYYY-MM-DD': { total, bySubject: { id: ms } } } */
  function totalsByDay(now = Date.now()) {
    const map = {};
    for (const seg of allSegments(now)) {
      splitByDay(seg.start, seg.end, (key, ms) => {
        const d = map[key] || (map[key] = { total: 0, bySubject: {} });
        d.total += ms;
        d.bySubject[seg.subjectId] = (d.bySubject[seg.subjectId] || 0) + ms;
      });
    }
    return map;
  }

  /** 과목별 전체 누적 { id: ms } */
  function totalsBySubject(now = Date.now()) {
    const map = {};
    for (const seg of allSegments(now)) map[seg.subjectId] = (map[seg.subjectId] || 0) + (seg.end - seg.start);
    return map;
  }

  /** 특정 날짜의 공부 시간(ms) — 6단계 연속 기록에서도 사용 */
  function msOnDay(key, now = Date.now()) {
    return (totalsByDay(now)[key] || { total: 0 }).total;
  }

  function sessionElapsed(now = Date.now()) {
    const a = S().timer.active;
    if (!a) return 0;
    let ms = 0;
    for (const l of S().studyLogs) if (l.sessionId === a.sessionId) ms += l.end - l.start;
    if (a.startedAt) ms += Math.max(0, now - a.startedAt);
    return ms;
  }

  // ── 알림창에 타이머 표시 ─────────────────────────
  // 타이머 상태가 바뀌거나(시작·일시정지·종료) 1분이 지나면 알림을 다시 띄운다.
  // 휴대폰이 앱을 멈추면 내용이 마지막 상태로 남으므로 '몇 시 시작'을 함께 적는다.
  const NOTI_TAG = 'study-timer';
  let notiSig = null;

  function sessionStart() {
    const a = S().timer.active;
    if (!a) return null;
    const starts = S().studyLogs.filter((l) => l.sessionId === a.sessionId).map((l) => l.start);
    if (a.startedAt) starts.push(a.startedAt);
    return starts.length ? Math.min(...starts) : null;
  }

  function syncNotification(now = Date.now()) {
    const a = S().timer.active;
    if (!a) {
      if (notiSig !== 'none') { notiSig = 'none'; Notify.close(NOTI_TAG); }
      return;
    }
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const min = Math.floor(sessionElapsed(now) / 60000);
    const running = !!a.startedAt;
    const sig = `${a.sessionId}|${a.subjectId}|${running}|${min}`;
    if (sig === notiSig) return;
    notiSig = sig;
    const sub = subjectOf(a.subjectId);
    const st = sessionStart();
    const title = running ? `⏱️ ${sub.name} 공부 중` : `⏸️ ${sub.name} 일시정지`;
    const parts = [];
    if (st) parts.push(`${U.hm(st)} 시작`);
    if (min > 0) parts.push(`${U.fmtDuration(min * 60000)}째`);
    const body = parts.join(' · ') + (running ? '' : ' (누르면 이어서 할 수 있어요)');
    Notify.show(title, body, NOTI_TAG, { go: 'timer', silent: true, renotify: false });
  }

  // ── 동작 ─────────────────────────────────────────
  /** 진행 중 구간을 기록으로 확정하고 일시정지 상태로 만든다 (Store.update 안에서 호출) */
  function closeSegment(s, now) {
    const a = s.timer.active;
    if (a && a.startedAt) {
      if (now - a.startedAt >= MIN_SEGMENT) {
        s.studyLogs.push({ id: U.uid(), sessionId: a.sessionId, subjectId: a.subjectId, start: a.startedAt, end: now });
      }
      a.startedAt = null;
    }
  }

  function start(subjectId) {
    const a = S().timer.active;
    if (a && a.subjectId === subjectId) {
      if (a.startedAt) pause(); else resume();
      return;
    }
    if (a) stop(true); // 다른 과목이 켜져 있으면 저장 후 전환
    Store.update((s) => {
      s.timer.active = { sessionId: U.uid(), subjectId, startedAt: Date.now() };
    });
    UI.toast(`${subjectOf(subjectId).name} 공부 시작!`);
  }

  function pause() {
    Store.update((s) => closeSegment(s, Date.now()));
  }

  function resume() {
    Store.update((s) => {
      if (s.timer.active && !s.timer.active.startedAt) s.timer.active.startedAt = Date.now();
    });
  }

  function stop(silent) {
    const a = S().timer.active;
    if (!a) return;
    const now = Date.now();
    const elapsed = sessionElapsed(now);
    const name = subjectOf(a.subjectId).name;
    Store.update((s) => {
      closeSegment(s, now);
      s.timer.active = null;
    });
    if (!silent) UI.toast(`${name} ${fmtDuration(elapsed)} 기록했어요`);
  }

  // ── 과목 관리 ────────────────────────────────────
  function subjectSheet(id) {
    const sub = id ? S().subjects.find((s) => s.id === id) : null;
    const used = new Set(subjects().map((s) => s.color));
    const defColor = sub ? sub.color : (UI.PALETTE.find((c) => !used.has(c)) || UI.PALETTE[0]);
    UI.sheet({
      title: sub ? '과목 수정' : '과목 추가',
      body: `
        <label class="field">
          <span>과목 이름</span>
          <input name="name" required maxlength="20" placeholder="예: 수학" value="${esc(sub ? sub.name : '')}" autocomplete="off">
        </label>
        ${UI.colorField('color', defColor)}`,
      submitText: sub ? '저장' : '추가',
      onSubmit(fd, form) {
        const name = fd.get('name').trim();
        const input = form.elements.name;
        if (!name) { input.setCustomValidity('과목 이름을 입력하세요.'); input.reportValidity(); input.setCustomValidity(''); return false; }
        if (subjects().some((s) => s.name === name && s.id !== id)) {
          input.setCustomValidity('이미 있는 과목이에요.'); input.reportValidity(); input.setCustomValidity(''); return false;
        }
        const color = UI.readColor(fd, 'color');
        Store.update((s) => {
          if (sub) Object.assign(s.subjects.find((x) => x.id === id), { name, color });
          else s.subjects.push({ id: U.uid(), name, color, archived: false, createdAt: Date.now() });
        });
        UI.toast(sub ? '수정했어요' : `'${name}' 과목을 추가했어요`);
      },
      danger: sub && {
        text: '삭제',
        onClick() {
          if (!confirm(`'${sub.name}' 과목을 삭제할까요?\n지금까지의 공부 기록은 통계에 남습니다.`)) return false;
          if (S().timer.active && S().timer.active.subjectId === id) stop(true);
          // 기록 보존을 위해 실제로 지우지 않고 숨김 처리
          Store.update((s) => { s.subjects.find((x) => x.id === id).archived = true; });
          UI.toast('과목을 삭제했어요');
        },
      },
    });
  }

  function addDefaultSubjects() {
    const names = ['국어', '영어', '수학', '과학', '사회'];
    Store.update((s) => {
      names.forEach((name, i) => {
        if (!s.subjects.some((x) => x.name === name && !x.archived)) {
          s.subjects.push({ id: U.uid(), name, color: UI.PALETTE[i], archived: false, createdAt: Date.now() });
        }
      });
    });
  }

  function deleteLog(id, split) {
    if (id === 'live') return;
    if (!confirm(split ? '이 공부 기록을 삭제할까요?\n자정 전(어제) 부분도 함께 삭제됩니다.' : '이 공부 기록을 삭제할까요?')) return;
    Store.update((s) => { s.studyLogs = s.studyLogs.filter((l) => l.id !== id); });
  }

  // ── 화면 ─────────────────────────────────────────
  function heroHTML(compact) {
    const a = S().timer.active;
    if (!a) {
      return compact ? '' : `
        <section class="card timer-hero idle">
          <div class="hero-clock">00:00:00</div>
          <p class="muted">아래에서 과목을 눌러 공부를 시작하세요</p>
        </section>`;
    }
    const sub = subjectOf(a.subjectId);
    const running = !!a.startedAt;
    return `
      <section class="card timer-hero ${running ? 'running' : 'paused'} ${compact ? 'compact' : ''}" style="--c:${sub.color}">
        <div class="hero-subject"><span class="dot"></span>${esc(sub.name)}
          <span class="badge">${running ? '공부 중' : '일시정지'}</span></div>
        <div class="hero-clock" data-live="session">${fmtClock(sessionElapsed())}</div>
        <div class="btn-row">
          ${running
            ? '<button class="btn lg" data-action="timer-pause">⏸ 일시정지</button>'
            : '<button class="btn lg primary" data-action="timer-resume">▶ 계속하기</button>'}
          <button class="btn lg danger" data-action="timer-stop">■ 종료</button>
        </div>
      </section>`;
  }

  function weekChartHTML(byDay) {
    const today = dateKey();
    const days = Array.from({ length: 7 }, (_, i) => U.addDays(today, i - 6));
    const vals = days.map((k) => (byDay[k] ? byDay[k].total : 0));
    const max = Math.max(...vals, 60 * 60000); // 최소 눈금 1시간
    const sum = vals.reduce((a, b) => a + b, 0);
    return `
      <section class="card">
        <div class="card-head"><h2>최근 7일</h2><span class="muted">합계 ${fmtDuration(sum)}</span></div>
        <div class="week-chart">
          ${days.map((k, i) => `
            <div class="bar-col ${k === today ? 'today' : ''}" title="${U.fmtDate(k)} ${fmtDuration(vals[i])}">
              <span class="bar-val">${vals[i] >= 60000 ? Math.round(vals[i] / 60000) + '분' : ''}</span>
              <div class="bar" style="height:${(vals[i] / max) * 100}%"></div>
              <span class="bar-label">${k === today ? '오늘' : U.WEEK[U.parseKey(k).getDay()]}</span>
            </div>`).join('')}
        </div>
      </section>`;
  }

  function stackHTML(bySubject, total) {
    const ids = Object.keys(bySubject).filter((id) => bySubject[id] > 0).sort((a, b) => bySubject[b] - bySubject[a]);
    if (!total) return '';
    return `
      <div class="stack">${ids.map((id) => `<span style="flex-basis:${(bySubject[id] / total) * 100}%;background:${subjectOf(id).color}"></span>`).join('')}</div>
      <ul class="legend">${ids.map((id) => `
        <li><span class="dot" style="--c:${subjectOf(id).color}"></span>${esc(subjectOf(id).name)}
          <b data-live="subj-today" data-id="${id}">${fmtDuration(bySubject[id])}</b></li>`).join('')}</ul>`;
  }

  /** 알림이 꺼져 있으면 타이머 화면에서 켤 수 있게 안내 */
  function notiHintHTML() {
    if (!('Notification' in window) || Notification.permission !== 'default') return '';
    return `
      <section class="card noti-hint">
        <p>🔔 알림을 켜면 공부 중일 때 휴대폰 알림창에 타이머가 표시돼요.</p>
        <button class="btn sm primary" data-action="notify-permit">알림 켜기</button>
      </section>`;
  }

  function renderTimer(el) {
    const a = S().timer.active;
    const now = Date.now();
    const byDay = totalsByDay(now);
    const today = byDay[dateKey()] || { total: 0, bySubject: {} };
    const bySub = totalsBySubject(now);
    const list = subjects();

    const todayStart = U.parseKey(dateKey()).getTime();
    const todayLogs = allSegments(now).filter((l) => l.end > todayStart).sort((x, y) => y.start - x.start);

    el.innerHTML = `
      ${heroHTML(false)}
      ${notiHintHTML()}

      <section class="card">
        <div class="card-head">
          <h2>과목</h2>
          <button class="btn sm" data-action="subject-add">＋ 과목 추가</button>
        </div>
        ${list.length ? `<ul class="subject-list">
          ${list.map((s) => {
            const on = a && a.subjectId === s.id;
            const icon = on && a.startedAt ? '⏸' : '▶';
            return `
            <li class="subject-row ${on ? 'on' : ''}" style="--c:${s.color}">
              <button class="subject-start" data-action="timer-start" data-id="${s.id}"
                      aria-label="${esc(s.name)} ${on && a.startedAt ? '일시정지' : '시작'}">
                <span class="dot"></span>
                <span class="name">${esc(s.name)}</span>
                <span class="time">오늘 <b data-live="subj-today" data-id="${s.id}">${fmtDuration(today.bySubject[s.id] || 0)}</b></span>
                <span class="play">${icon}</span>
              </button>
              <button class="icon-btn" data-action="subject-edit" data-id="${s.id}" aria-label="${esc(s.name)} 수정">✎</button>
            </li>`;
          }).join('')}
        </ul>` : `
          ${UI.empty('아직 과목이 없어요. 과목을 추가해 보세요.')}
          <button class="btn block" data-action="subject-defaults">기본 과목 넣기 (국어·영어·수학·과학·사회)</button>`}
      </section>

      <section class="card">
        <h2>오늘 공부 시간</h2>
        <div class="big-num" data-live="today-total">${fmtDuration(today.total)}</div>
        ${stackHTML(today.bySubject, today.total)}
      </section>

      ${weekChartHTML(byDay)}

      <section class="card">
        <h2>과목별 누적</h2>
        ${Object.keys(bySub).length ? `<ul class="total-list">
          ${Object.keys(bySub).sort((x, y) => bySub[y] - bySub[x]).map((id) => `
            <li><span class="dot" style="--c:${subjectOf(id).color}"></span>
              <span class="name">${esc(subjectOf(id).name)}${subjectOf(id).archived ? ' <small class="muted">(삭제됨)</small>' : ''}</span>
              <b data-live="subj-total" data-id="${id}">${fmtDuration(bySub[id])}</b></li>`).join('')}
        </ul>` : UI.empty('아직 기록이 없어요.')}
      </section>

      <section class="card">
        <h2>오늘 기록</h2>
        ${todayLogs.length ? `<ul class="log-list">
          ${todayLogs.map((l) => `
            <li>
              <span class="dot" style="--c:${subjectOf(l.subjectId).color}"></span>
              <span class="log-main">
                <b>${esc(subjectOf(l.subjectId).name)}</b>
                <small class="muted">${l.start < todayStart ? '어제 ' : ''}${U.hm(l.start)} – ${l.live ? '진행 중' : U.hm(l.end)}${l.start < todayStart ? ` · 전체 ${fmtDuration(l.end - l.start)} 중 오늘분` : ''}</small>
              </span>
              <span class="log-dur">${l.live ? '⏱' : fmtDuration(l.end - Math.max(l.start, todayStart))}</span>
              ${l.live ? '' : `<button class="icon-btn sm" data-action="log-delete" data-id="${l.id}" data-split="${l.start < todayStart ? 1 : ''}" aria-label="기록 삭제">✕</button>`}
            </li>`).join('')}
        </ul>` : UI.empty('오늘은 아직 기록이 없어요.')}
      </section>`;
  }

  // 홈 카드: 진행 중 타이머(맨 위) / 오늘 공부 시간
  function homeCard() {
    const today = totalsByDay()[dateKey()] || { total: 0, bySubject: {} };
    return `
      <section class="card">
        <div class="card-head"><h2>오늘 공부 시간</h2><a class="link" href="#timer">타이머 ›</a></div>
        <div class="big-num" data-live="today-total">${fmtDuration(today.total)}</div>
        ${today.total ? stackHTML(today.bySubject, today.total) : '<p class="muted">타이머로 공부 시간을 기록해 보세요.</p>'}
      </section>`;
  }

  /** 매초: 화면 숫자만 갱신 (전체를 다시 그리지 않아 버튼 클릭이 끊기지 않음) */
  function tick(now) {
    const a = S().timer.active;
    if (!a || !a.startedAt) {
      document.title = '공부 매니저';
      return;
    }
    const byDay = totalsByDay(now);
    const today = byDay[dateKey(now)] || { total: 0, bySubject: {} };
    const bySub = totalsBySubject(now);
    const clock = fmtClock(sessionElapsed(now));
    U.$$('[data-live="session"]').forEach((e) => { e.textContent = clock; });
    U.$$('[data-live="today-total"]').forEach((e) => { e.textContent = fmtDuration(today.total); });
    U.$$('[data-live="subj-today"]').forEach((e) => { e.textContent = fmtDuration(today.bySubject[e.dataset.id] || 0); });
    U.$$('[data-live="subj-total"]').forEach((e) => { e.textContent = fmtDuration(bySub[e.dataset.id] || 0); });
    document.title = `▶ ${clock} ${subjectOf(a.subjectId).name}`;
  }

  // ── 등록 ─────────────────────────────────────────
  App.registerView('timer', renderTimer);
  // 홈 순서: 5 진행 중 타이머 · 20 할 일 · 40 공부 시간 · 50 연속 기록
  App.registerHomeCard(5, () => heroHTML(true));
  App.registerHomeCard(40, homeCard);
  App.onTick(tick);
  App.onTick(syncNotification);

  App.on('timer-start', (el) => start(el.dataset.id));
  App.on('timer-pause', pause);
  App.on('timer-resume', resume);
  App.on('timer-stop', () => stop());
  App.on('subject-add', () => subjectSheet());
  App.on('subject-edit', (el) => subjectSheet(el.dataset.id));
  App.on('subject-defaults', addDefaultSubjects);
  App.on('log-delete', (el) => deleteLog(el.dataset.id, !!el.dataset.split));

  // 다른 모듈(플래너·연속 기록)에서 쓰는 공개 API
  return { subjects, subjectOf, msOnDay, totalsByDay, sessionElapsed };
})();
