/* 4단계: 숙제 마감 알림
 *
 * 저장 형태
 *  homeworks = [{ id, scheduleId|null, subjectId|null, tagName, content,
 *                 due:'YYYY-MM-DDTHH:MM'(현지), remind:[분], notified:{분:true}, done, doneAt, createdAt }]
 *  alerts    = [{ id, hwId, title, body, at }]   ← 앱 안 알림 배너 (닫을 때까지 유지)
 *
 * 마감 규칙
 *  - 학원·과외 숙제: 그 학원의 '다음 수업일 새벽 2시' (예: 목요일 수업 → 목요일 02:00 = 수요일 밤까지)
 *  - 그 밖의 숙제: 날짜·시간 직접 입력
 *
 * 알림 방식 (서버가 없으므로)
 *  - 앱이 열려 있거나 백그라운드 탭에 있을 때 매초 검사해서 알림 시각이 지나면 알린다.
 *  - 앱이 꺼져 있던 동안 지나간 알림은, 다음에 열 때 '가장 가까운 것 하나만' 알린다. 마감이 이미 지났으면 알리지 않는다.
 */
const Homework = (() => {
  const { esc, dateKey, addDays, parseKey, WEEK } = U;
  const S = () => Store.get();

  const ACADEMY_DUE = '02:00';
  const REMIND_OPTS = [
    { m: 2880, label: '2일 전' },
    { m: 1440, label: '1일 전' },
    { m: 180, label: '3시간 전' },
    { m: 60, label: '1시간 전' },
    { m: 30, label: '30분 전' },
    { m: 0, label: '마감 시각' },
  ];
  const DEFAULT_REMIND = [1440, 180];

  // ── 계산 ─────────────────────────────────────────
  const dueMs = (hw) => { const [d, t] = hw.due.split('T'); return U.toMs(d, t); };
  const academies = () => S().schedules.filter((sc) => sc.type === 'academy' || sc.type === 'tutor');
  const remindLabel = (m) => (REMIND_OPTS.find((o) => o.m === m) || { label: `${m}분 전` }).label;

  /** 학원의 다음 수업일 마감 후보들 (마감이 아직 안 지난 것만) */
  function nextDues(sc, count = 3, now = Date.now()) {
    const out = [];
    const today = dateKey(now);
    const afterMidnight = Schedule.range(sc)[0] >= 1440; // 자정 넘어 시작하는 수업이면 실제 날짜는 다음날
    for (let i = 0; i < 22 && out.length < count; i++) {
      const k = addDays(today, i);
      if (!sc.days.includes(parseKey(k).getDay())) continue;
      const classDay = afterMidnight ? addDays(k, 1) : k;
      const ms = U.toMs(classDay, ACADEMY_DUE);
      if (ms > now) out.push({ classDay, due: `${classDay}T${ACADEMY_DUE}`, ms });
    }
    return out;
  }

  /** 숙제 표시용 이름·색 (학원 → 과목 → 저장된 이름 순) */
  function tagOf(hw) {
    const sc = hw.scheduleId && S().schedules.find((x) => x.id === hw.scheduleId);
    if (sc) return { name: sc.title, color: sc.color };
    if (hw.subjectId) { const sub = Timer.subjectOf(hw.subjectId); if (sub.name !== '알 수 없음') return sub; }
    return { name: hw.tagName || '기타', color: '#8d99ae' };
  }

  /** 12/10 (목) 02:00 */
  function dueText(ms) {
    const d = new Date(ms);
    const today = dateKey();
    const k = dateKey(d);
    const day = k === today ? '오늘' : k === addDays(today, 1) ? '내일' : `${d.getMonth() + 1}/${d.getDate()} (${WEEK[d.getDay()]})`;
    return `${day} ${U.hm(ms)}`;
  }

  /** 새벽 마감이면 '수요일 밤까지' 같은 설명 */
  function nightNote(ms) {
    const d = new Date(ms);
    if (d.getHours() >= 5) return '';
    const prev = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
    return `${WEEK[prev.getDay()]}요일 밤까지`;
  }

  /** 남은 시간 '3시간 20분' */
  function fmtLeft(ms) {
    const m = Math.floor(Math.abs(ms) / 60000);
    if (m < 60) return `${Math.max(m, 1)}분`;
    const h = Math.floor(m / 60);
    if (h < 24) return h < 3 && m % 60 ? `${h}시간 ${m % 60}분` : `${h}시간`;
    const d = Math.floor(h / 24);
    return h % 24 ? `${d}일 ${h % 24}시간` : `${d}일`;
  }

  function leftInfo(due, now = Date.now()) {
    const diff = due - now;
    if (diff <= 0) return { text: `${fmtLeft(diff)} 지남`, cls: 'over' };
    return { text: `${fmtLeft(diff)} 남음`, cls: diff <= 24 * 3600000 ? 'soon' : '' };
  }

  function pending() { return S().homeworks.filter((h) => !h.done).sort((a, b) => dueMs(a) - dueMs(b)); }
  function overdueCount(now = Date.now()) { return S().homeworks.filter((h) => !h.done && dueMs(h) <= now).length; }

  /** 이미 지나간 알림 시점은 미리 '알림 완료'로 표시 (등록하자마자 알림이 쏟아지지 않게) */
  function presilence(remind, due, now = Date.now()) {
    const n = {};
    remind.forEach((m) => { if (now >= due - m * 60000) n[m] = true; });
    return n;
  }

  // ── 브라우저 알림 ─────────────────────────────────
  const canNotify = () => 'Notification' in window;

  async function notify(title, body, tag) {
    if (!canNotify() || Notification.permission !== 'granted') return false;
    const opts = { body, tag, renotify: true, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' };
    try {
      // 안드로이드 크롬은 new Notification()을 막기 때문에 서비스 워커로 띄운다.
      const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
      if (reg) { await reg.showNotification(title, opts); return true; }
      const n = new Notification(title, opts);
      n.onclick = () => { window.focus(); location.hash = 'homework'; n.close(); };
      return true;
    } catch (e) {
      console.warn('알림을 띄우지 못했습니다', e);
      return false;
    }
  }

  async function askPermission() {
    if (!canNotify()) return;
    const r = await Notification.requestPermission();
    UI.toast(r === 'granted' ? '알림을 켰어요' : '알림이 허용되지 않았어요');
    App.render();
  }

  /** 매초: 알림 시각이 지난 숙제를 찾아 알림 */
  function checkReminders(now = Date.now()) {
    const fire = [];
    for (const hw of S().homeworks) {
      if (hw.done) continue;
      const due = dueMs(hw);
      const hit = hw.remind.filter((m) => !hw.notified[m] && now >= due - m * 60000);
      if (!hit.length) continue;
      const closest = Math.min(...hit);
      let body = null;
      if (now < due) body = `마감까지 ${fmtLeft(due - now)} 남았어요`;
      else if (closest === 0 && now - due < 60 * 60000) body = '마감 시간이 됐어요';
      fire.push({ hw, hit, body });
    }
    if (!fire.length) return;

    Store.update((s) => {
      fire.forEach(({ hw, hit, body }) => {
        const h = s.homeworks.find((x) => x.id === hw.id);
        hit.forEach((m) => { h.notified[m] = true; });
        if (body) {
          s.alerts = s.alerts.filter((a) => a.hwId !== hw.id); // 같은 숙제의 이전 배너는 교체
          s.alerts.unshift({ id: U.uid(), hwId: hw.id, title: `${tagOf(hw).name} 숙제 · ${body}`, body: `${hw.content} — ${dueText(dueMs(hw))} 마감`, at: now });
        }
      });
      s.alerts = s.alerts.slice(0, 5);
    });
    fire.filter((f) => f.body).forEach(({ hw, body }) => {
      const note = nightNote(dueMs(hw));
      notify(`📚 ${tagOf(hw).name} 숙제 · ${body}`, `${hw.content}\n${dueText(dueMs(hw))} 마감${note ? ` (${note})` : ''}`, `hw-${hw.id}`);
    });
  }

  // ── 동작 ─────────────────────────────────────────
  function toggle(id) {
    Store.update((s) => {
      const h = s.homeworks.find((x) => x.id === id);
      h.done = !h.done;
      h.doneAt = h.done ? Date.now() : null;
      if (h.done) s.alerts = s.alerts.filter((a) => a.hwId !== id);
    });
    const h = S().homeworks.find((x) => x.id === id);
    if (h.done) UI.toast('숙제 완료! 수고했어요 👏');
  }

  function hwSheet(id) {
    const hw = id ? S().homeworks.find((x) => x.id === id) : null;
    const acs = academies();
    const subs = Timer.subjects();
    const remind = hw ? hw.remind : (S().settings.hwRemind || DEFAULT_REMIND);
    let src = hw ? (hw.scheduleId && acs.some((a) => a.id === hw.scheduleId) ? `sc:${hw.scheduleId}` : hw.subjectId ? `sub:${hw.subjectId}` : 'none')
      : (acs[0] ? `sc:${acs[0].id}` : 'none');
    const [hwDate, hwTime] = hw ? hw.due.split('T') : [addDays(dateKey(), 1), '08:00'];

    UI.sheet({
      title: hw ? '숙제 수정' : '숙제 추가',
      body: `
        <label class="field">
          <span>학원 / 과목</span>
          <select name="src">
            ${acs.length ? `<optgroup label="학원·과외 (다음 수업일 새벽 2시 마감)">
              ${acs.map((a) => `<option value="sc:${a.id}" ${src === `sc:${a.id}` ? 'selected' : ''}>${esc(a.title)} (${[1, 2, 3, 4, 5, 6, 0].filter((d) => a.days.includes(d)).map((d) => WEEK[d]).join('·')})</option>`).join('')}
            </optgroup>` : ''}
            <optgroup label="학교 등 (마감 직접 입력)">
              ${subs.map((s) => `<option value="sub:${s.id}" ${src === `sub:${s.id}` ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
              <option value="none" ${src === 'none' ? 'selected' : ''}>기타</option>
            </optgroup>
          </select>
        </label>
        <label class="field">
          <span>숙제 내용</span>
          <input name="content" required maxlength="60" placeholder="예: 쎈 B단계 p.40~52" value="${esc(hw ? hw.content : '')}" autocomplete="off">
        </label>
        <fieldset class="field" id="due-academy">
          <legend>마감 (수업일 새벽 2시)</legend>
          <div class="due-chips"></div>
        </fieldset>
        <div class="field-row" id="due-manual">
          <label class="field"><span>마감 날짜</span><input type="date" name="date" value="${hwDate}"></label>
          <label class="field"><span>마감 시간</span><input type="time" name="time" value="${hwTime}"></label>
        </div>
        <fieldset class="field">
          <legend>알림 <small>(여러 개 선택)</small></legend>
          <div class="seg remind">
            ${REMIND_OPTS.map((o) => `
              <label><input type="checkbox" name="remind" value="${o.m}" ${remind.includes(o.m) ? 'checked' : ''}><span>${o.label}</span></label>`).join('')}
          </div>
        </fieldset>`,
      submitText: hw ? '저장' : '추가',
      onSubmit(fd, form) {
        const content = fd.get('content').trim();
        if (!content) {
          const el = form.elements.content;
          el.setCustomValidity('숙제 내용을 입력하세요.'); el.reportValidity(); el.setCustomValidity('');
          return false;
        }
        const v = fd.get('src');
        let due;
        if (v.startsWith('sc:') && fd.get('dueChip') && fd.get('dueChip') !== 'manual') due = fd.get('dueChip');
        else {
          if (!fd.get('date') || !fd.get('time')) { UI.toast('마감 날짜와 시간을 입력하세요'); return false; }
          due = `${fd.get('date')}T${fd.get('time')}`;
        }
        const remindSel = fd.getAll('remind').map(Number).sort((a, b) => b - a);
        const sc = v.startsWith('sc:') ? S().schedules.find((x) => x.id === v.slice(3)) : null;
        const sub = v.startsWith('sub:') ? Timer.subjectOf(v.slice(4)) : null;
        const data = {
          scheduleId: sc ? sc.id : null,
          subjectId: sub ? v.slice(4) : null,
          tagName: sc ? sc.title : sub ? sub.name : '기타',
          content, due, remind: remindSel,
        };
        const dms = U.toMs(...due.split('T'));
        if (!hw && dms <= Date.now() && !confirm('마감이 이미 지난 시각이에요. 그래도 추가할까요?')) return false;
        Store.update((s) => {
          s.settings.hwRemind = remindSel; // 다음에 추가할 때 같은 알림 설정 사용
          if (hw) {
            const h = s.homeworks.find((x) => x.id === id);
            const changed = h.due !== due || String(h.remind) !== String(remindSel);
            Object.assign(h, data);
            if (changed) h.notified = presilence(remindSel, dms); // 마감·알림을 바꾸면 알림 다시 예약
          } else {
            s.homeworks.push({ id: U.uid(), ...data, notified: presilence(remindSel, dms), done: false, doneAt: null, createdAt: Date.now() });
          }
        });
        UI.toast(hw ? '수정했어요' : `${dueText(dms)} 마감으로 추가했어요`);
      },
      danger: hw && {
        text: '삭제',
        onClick() {
          if (!confirm('이 숙제를 삭제할까요?')) return false;
          Store.update((s) => {
            s.homeworks = s.homeworks.filter((x) => x.id !== id);
            s.alerts = s.alerts.filter((a) => a.hwId !== id);
          });
          UI.toast('삭제했어요');
        },
      },
    });

    // 학원을 고르면 '다음 수업일' 후보를, 아니면 날짜·시간 입력칸을 보여줌
    const form = U.$('#sheet form');
    const boxA = U.$('#due-academy', form);
    const boxM = U.$('#due-manual', form);
    const chips = U.$('.due-chips', form);
    const sync = () => {
      const v = form.elements.src.value;
      const sc = v.startsWith('sc:') && S().schedules.find((x) => x.id === v.slice(3));
      if (!sc) { boxA.hidden = true; boxM.hidden = false; return; }
      const opts = nextDues(sc);
      // 수정 중인 숙제의 기존 마감이 후보에 없으면 맨 앞에 추가
      if (hw && hw.scheduleId === sc.id && !opts.some((o) => o.due === hw.due)) {
        opts.unshift({ classDay: hw.due.slice(0, 10), due: hw.due, ms: dueMs(hw) });
      }
      const sel = hw && hw.scheduleId === sc.id ? hw.due : opts[0] && opts[0].due;
      const isManual = hw && hw.scheduleId === sc.id && !hw.due.endsWith(ACADEMY_DUE);
      chips.innerHTML = opts.map((o) => {
        const cd = parseKey(o.classDay);
        return `
          <label class="due-chip">
            <input type="radio" name="dueChip" value="${o.due}" ${!isManual && o.due === sel ? 'checked' : ''}>
            <span><b>${cd.getMonth() + 1}/${cd.getDate()} (${WEEK[cd.getDay()]}) 수업</b><small>${o.due.endsWith(ACADEMY_DUE) ? `${nightNote(o.ms)} · 새벽 2시` : U.hm(o.ms) + ' 마감'}</small></span>
          </label>`;
      }).join('') + `
          <label class="due-chip">
            <input type="radio" name="dueChip" value="manual" ${isManual ? 'checked' : ''}>
            <span><b>직접 입력</b><small>날짜·시간 고르기</small></span>
          </label>`;
      boxA.hidden = false;
      const syncManual = () => { boxM.hidden = form.elements.dueChip.value !== 'manual'; };
      U.$$('input[name=dueChip]', chips).forEach((r) => r.addEventListener('change', syncManual));
      syncManual();
    };
    form.elements.src.addEventListener('change', sync);
    sync();
  }

  // ── 화면 ─────────────────────────────────────────
  function itemHTML(hw, now = Date.now()) {
    const tag = tagOf(hw);
    const due = dueMs(hw);
    const li = leftInfo(due, now);
    const note = nightNote(due);
    return `
      <li class="task hw ${hw.done ? 'done' : li.cls}" style="--c:${tag.color}">
        <button class="check" data-action="hw-toggle" data-id="${hw.id}" role="checkbox"
                aria-checked="${hw.done}" aria-label="${esc(hw.content)} ${hw.done ? '완료 취소' : '완료'}"></button>
        <button class="task-body" data-action="hw-edit" data-id="${hw.id}">
          <span class="task-meta">
            <span class="subj-chip">${esc(tag.name)}</span>
            ${hw.remind.length && !hw.done ? `<span class="amount">🔔 ${hw.remind.map(remindLabel).join('·')}</span>` : ''}
          </span>
          <span class="task-content">${esc(hw.content)}</span>
          <span class="hw-due">
            <span>${dueText(due)} 마감${note ? ` <small>(${note})</small>` : ''}</span>
            ${hw.done ? '' : `<span class="left ${li.cls}" data-live="hw-left" data-due="${due}">${li.text}</span>`}
          </span>
        </button>
      </li>`;
  }

  function permissionHTML() {
    let status;
    let action = '';
    if (!canNotify()) {
      status = '이 브라우저에서는 알림을 쓸 수 없어요. 아이폰·아이패드는 Safari의 공유 버튼에서 <b>홈 화면에 추가</b>한 뒤, 홈 화면 아이콘으로 열면 알림을 켤 수 있어요 (iOS 16.4 이상).';
    } else if (Notification.permission === 'granted') {
      status = '✅ 브라우저 알림이 켜져 있어요.';
      action = '<button class="btn sm" data-action="hw-test">테스트 알림</button>';
    } else if (Notification.permission === 'denied') {
      status = '알림이 차단돼 있어요. 브라우저의 사이트 설정에서 알림을 허용해 주세요.';
    } else {
      status = '마감 전에 휴대폰·PC 알림을 받으려면 알림을 켜 주세요.';
      action = '<button class="btn sm primary" data-action="hw-permit">알림 켜기</button>';
    }
    return `
      <section class="card">
        <div class="card-head"><h2>알림 설정</h2>${action}</div>
        <p class="hint" style="margin:0">${status}</p>
        <p class="hint">앱이 열려 있거나 백그라운드에 있을 때 알림이 와요. 앱이 완전히 꺼져 있던 동안의 알림은 다음에 열 때 위쪽 배너로 보여 드려요.</p>
      </section>`;
  }

  function renderHomework(el) {
    const now = Date.now();
    const list = pending();
    const over = list.filter((h) => dueMs(h) <= now);
    const up = list.filter((h) => dueMs(h) > now);
    const done = S().homeworks.filter((h) => h.done).sort((a, b) => b.doneAt - a.doneAt).slice(0, 30);
    const needPermit = canNotify() && Notification.permission === 'default';

    el.innerHTML = `
      ${UI.subnav('homework')}
      ${needPermit ? permissionHTML() : ''}
      <section class="card">
        <div class="card-head">
          <h2>남은 숙제 <small class="muted">${list.length}개</small></h2>
          <button class="btn sm primary" data-action="hw-add">＋ 숙제 추가</button>
        </div>
        ${over.length ? `
          <h3 class="group-title over">⚠️ 마감 지남 ${over.length}개</h3>
          <ul class="task-list">${over.map((h) => itemHTML(h, now)).join('')}</ul>` : ''}
        ${up.length ? `
          ${over.length ? '<h3 class="group-title">다가오는 숙제</h3>' : ''}
          <ul class="task-list">${up.map((h) => itemHTML(h, now)).join('')}</ul>` : ''}
        ${!list.length ? UI.empty('남은 숙제가 없어요 👍') : ''}
        ${!academies().length ? '<p class="hint">시간표에 학원·과외 일정을 넣으면 마감(수업일 새벽 2시)이 자동으로 정해져요.</p>' : ''}
      </section>
      ${done.length ? `
      <details class="card done-box">
        <summary>완료한 숙제 ${done.length}개</summary>
        <ul class="task-list">${done.map((h) => itemHTML(h, now)).join('')}</ul>
      </details>` : ''}
      ${needPermit ? '' : permissionHTML()}`;
  }

  // 홈 카드: 다가오는 숙제
  function homeCard() {
    const now = Date.now();
    const list = pending();
    const show = list.slice(0, 4);
    return `
      <section class="card">
        <div class="card-head"><h2>다가오는 숙제</h2><a class="link" href="#homework">숙제 ›</a></div>
        ${list.length ? `<ul class="task-list">${show.map((h) => itemHTML(h, now)).join('')}</ul>
          ${list.length > show.length ? `<a class="link more" href="#homework">외 ${list.length - show.length}개 더 보기</a>` : ''}`
          : UI.empty('남은 숙제가 없어요 👍')}
        <button class="btn block add-btn" data-action="hw-add">＋ 숙제 추가</button>
      </section>`;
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

  function tick(now) {
    checkReminders(now);
    U.$$('[data-live="hw-left"]').forEach((e) => {
      const li = leftInfo(Number(e.dataset.due), now);
      if (e.textContent !== li.text) { e.textContent = li.text; e.className = `left ${li.cls}`; }
    });
  }

  // ── 등록 ─────────────────────────────────────────
  App.registerView('homework', renderHomework);
  App.registerHomeCard(30, homeCard);
  App.onRender(renderBanners);
  App.onTick(tick);

  App.on('hw-add', () => hwSheet());
  App.on('hw-edit', (el) => hwSheet(el.dataset.id));
  App.on('hw-toggle', (el) => toggle(el.dataset.id));
  App.on('hw-permit', askPermission);
  App.on('hw-test', () => notify('📚 테스트 알림', '숙제 알림이 이렇게 표시돼요.', 'hw-test'));
  const dropAlert = (id) => Store.update((s) => { s.alerts = s.alerts.filter((a) => a.id !== id); });
  App.on('alert-close', (el) => dropAlert(el.dataset.id));
  App.on('alert-open', (el) => {
    const a = S().alerts.find((x) => x.id === el.dataset.id);
    dropAlert(el.dataset.id);
    location.hash = (a && a.go) || 'homework'; // 연속 기록 배너는 홈으로
  });
  App.on('alert-clear', () => Store.update((s) => { s.alerts = []; }));

  return { overdueCount, pending, nextDues, dueMs, notify };
})();
