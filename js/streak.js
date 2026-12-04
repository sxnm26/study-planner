/* 6단계: 연속 기록 · 보석 · 보호권
 *
 * 하루 결과 (자정 기준, 타이머의 일별 공부 시간과 같은 계산)
 *  ❌ 실패        : 공부 목표 시간 미만 그리고 할 일 미완료
 *  ✅ 성공        : 둘 중 하나만 달성             → 연속 +1, +10💎
 *  🌟 완벽한 성공 : 공부 목표 시간 이상 그리고 할 일 모두 완료 → 연속 +1, +20💎
 *  - 할 일이 0개인 날은 할 일 조건이 없으므로 공부 시간만으로 판단 (완벽한 성공 불가)
 *  - 오늘은 아직 끝나지 않은 날: 못 채워도 어제까지의 연속은 유지
 *
 * 보호권 🧊: 200💎, 최대 2개. 실패한 날이 확정되면(다음 날) 자동으로 사용되어 연속이 이어짐.
 * 배지: 3·7·30·100일 연속 → +30·70·300·1000💎 (한 번 받으면 유지)
 *
 * 연속 일수는 공부 기록·할 일로 매번 계산한다. 목표 시간을 바꾸면 지난 날도 새 기준으로 다시 계산되지만,
 * 이미 받은 보석·배지와 보호권을 쓴 날은 그대로 남는다.
 */
const Streak = (() => {
  const { esc, dateKey, addDays, parseKey, WEEK, fmtDuration } = U;
  const S = () => Store.get();

  const MILESTONES = [3, 7, 30, 100];
  const BADGE_GEMS = { 3: 30, 7: 70, 30: 300, 100: 1000 };
  const BADGE_ICON = { 3: '🥉', 7: '🥈', 30: '🥇', 100: '👑' };
  const DAY_GEMS = { 1: 10, 2: 20 };
  const FREEZE_PRICE = 200;
  const FREEZE_MAX = 2;

  const goalMs = () => (S().settings.streakGoalMin || 120) * 60000;
  const md = (key) => { const d = parseKey(key); return `${d.getMonth() + 1}/${d.getDate()}`; };
  /** 남은 시간은 분 단위로 올림 (47분 30초 → 48분) */
  const ceilMin = (ms) => Math.ceil(ms / 60000) * 60000;

  // ── 하루 평가 ─────────────────────────────────────
  function dayData(now = Date.now()) {
    const byDay = Timer.totalsByDay(now);
    const tasks = {};
    for (const t of S().tasks) {
      const d = tasks[t.date] || (tasks[t.date] = { total: 0, done: 0 });
      d.total++;
      if (t.done) d.done++;
    }
    return { byDay, tasks };
  }

  /** level: 0 실패/아직, 1 성공, 2 완벽한 성공 */
  function evaluate(key, dd) {
    const study = dd.byDay[key] ? dd.byDay[key].total : 0;
    const tasks = dd.tasks[key] || { total: 0, done: 0 };
    const studyOk = study >= goalMs();
    const tasksOk = tasks.total > 0 && tasks.done === tasks.total;
    return { study, tasks, studyOk, tasksOk, level: studyOk && tasksOk ? 2 : studyOk || tasksOk ? 1 : 0 };
  }

  /** 기록이 시작된 첫날 (공부 기록이나 할 일이 처음 있는 날) */
  function startDay(dd, today) {
    const keys = [...Object.keys(dd.byDay), ...Object.keys(dd.tasks)].filter((k) => k <= today).sort();
    return keys[0] || today;
  }

  /** 날짜별 결과와 연속 일수 (읽기 전용) */
  function timeline(now = Date.now()) {
    const dd = dayData(now);
    const today = dateKey(now);
    const frozen = new Set(S().streak.frozenDays);
    const days = {};
    let count = 0;
    let longest = 0;
    let perfect = 0;
    for (let k = startDay(dd, today); k <= today; k = addDays(k, 1)) {
      const ev = evaluate(k, dd);
      let status;
      if (ev.level) {
        status = ev.level === 2 ? 'perfect' : 'success';
        count++;
        if (ev.level === 2) perfect++;
      } else if (k === today) status = 'pending';
      else if (frozen.has(k)) status = 'frozen';
      else { status = 'fail'; count = 0; }
      longest = Math.max(longest, count);
      days[k] = { status, count, ev };
    }
    return { days, current: count, longest, perfect, today: days[today] };
  }

  // ── 보석 ─────────────────────────────────────────
  const keySum = (key) => S().streak.ledger.reduce((a, l) => (l.key === key ? a + l.amount : a), 0);

  /** Store.update 안에서 호출. 회수할 때 잔액보다 많이 빼지 않음 */
  function addGems(s, key, amount, label) {
    if (amount < 0) amount = -Math.min(-amount, s.streak.gems);
    if (!amount) return 0;
    s.streak.gems += amount;
    s.streak.ledger.unshift({ key, amount, label, at: Date.now() });
    s.streak.ledger = s.streak.ledger.slice(0, 300);
    return amount;
  }

  function dayLabel(want, have, key) {
    const d = md(key.slice(4));
    if (want - have < 0) return `성공 취소 (${d})`;
    if (want === 2 * DAY_GEMS[1] && have === DAY_GEMS[1]) return `완벽한 성공 보너스 (${d})`;
    return `${want === DAY_GEMS[2] ? '완벽한 성공' : '연속 성공'} (${d})`;
  }

  // ── 처리 (보석 지급·보호권 사용·배지·축하·저녁 알림) ─────────
  let processing = false; // 처리 중 저장 → 다시 그림 → tick 으로 다시 들어오는 것을 막음

  function process(now = Date.now()) {
    const st = S().streak;
    const today = dateKey(now);
    const yesterday = addDays(today, -1);
    const dd = dayData(now);
    const from = st.processedUntil ? addDays(st.processedUntil, 1) : '0000-00-00';
    const frozen = new Set(st.frozenDays);

    const awards = [];     // { key, amount, label }
    const freezeUse = [];  // 날짜
    const badges = [];     // 마일스톤
    let freezes = st.freezes;
    let count = 0;
    let todayEv = null;

    for (let k = startDay(dd, today); k <= today; k = addDays(k, 1)) {
      const ev = evaluate(k, dd);
      if (ev.level) count++;
      else if (k === today) { /* 아직 진행 중 */ }
      else if (frozen.has(k)) { /* 보호권으로 유지 */ }
      else if (k >= from && count > 0 && freezes > 0) { freezes--; freezeUse.push({ k, count }); }
      else count = 0;

      if (k >= from) {
        const want = DAY_GEMS[ev.level] || 0;
        const have = keySum(`day:${k}`);
        // 오늘은 체크를 취소하면 회수, 지난 날은 추가 지급만
        const delta = k === today ? want - have : Math.max(0, want - have);
        if (delta) awards.push({ key: `day:${k}`, amount: delta, label: dayLabel(want, have, `day:${k}`) });
      }
      MILESTONES.forEach((m) => { if (count >= m && !st.badges[m] && !badges.includes(m)) badges.push(m); });
      if (k === today) todayEv = ev;
    }

    const cel = st.celebrated && st.celebrated.date === today ? st.celebrated.level : 0;
    const celebrate = todayEv.level > cel ? todayEv.level : 0;
    const rem = S().settings.streakReminder;
    const remind = rem && st.remindedOn !== today && todayEv.level === 0 && now >= U.toMs(today, rem);
    // 오늘 성공했으면 남아 있는 저녁 알림 배너를 지운다
    const staleReminder = todayEv.level > 0 && S().alerts.some(isReminder);

    if (!awards.length && !freezeUse.length && !badges.length && !celebrate && !remind && !staleReminder && st.processedUntil === yesterday) return;

    let todayGems = 0;
    Store.update((s) => {
      awards.forEach((a) => {
        const got = addGems(s, a.key, a.amount, a.label);
        if (a.key === `day:${today}`) todayGems += got;
      });
      freezeUse.forEach(({ k, count: c }) => {
        s.streak.freezes--;
        s.streak.frozenDays.push(k);
        s.alerts.unshift({ id: U.uid(), go: 'home', at: now, title: `🧊 보호권을 사용했어요`, body: `${md(k)}에 목표를 못 채웠지만 ${c}일 연속이 이어졌어요` });
      });
      badges.forEach((m) => {
        s.streak.badges[m] = today;
        addGems(s, `badge:${m}`, BADGE_GEMS[m], `${m}일 연속 배지`);
        s.alerts.unshift({ id: U.uid(), go: 'home', at: now, title: `${BADGE_ICON[m]} ${m}일 연속 배지 획득!`, body: `보석 ${BADGE_GEMS[m]}💎를 받았어요` });
      });
      if (celebrate) s.streak.celebrated = { date: today, level: celebrate };
      if (remind) s.streak.remindedOn = today;
      if (staleReminder) s.alerts = s.alerts.filter((a) => !isReminder(a));
      s.streak.processedUntil = yesterday;
      s.alerts = s.alerts.slice(0, 5);
    });

    if (celebrate) showCelebration(celebrate, timeline(now).current, todayGems);
    if (remind) {
      const cur = timeline(now).current;
      const title = cur ? `🔥 ${cur}일 연속이 끊기기 전에!` : '🔥 오늘 연속 기록을 시작해 볼까요?';
      const body = todayMessage(todayEv);
      Notify.show(title, body, 'streak-reminder');
      Store.update((s) => {
        s.alerts.unshift({ id: U.uid(), kind: 'streak-reminder', go: 'home', at: now, title, body });
        s.alerts = s.alerts.slice(0, 5);
      });
    }
    if (staleReminder) closeSystemReminder();
  }

  /** 저녁 알림 배너인지 (예전에 저장된 배너는 제목으로 구분) */
  function isReminder(a) {
    return a.kind === 'streak-reminder' || /연속이 끊기기 전에|오늘 연속 기록을 시작/.test(a.title || '');
  }

  /** 휴대폰 알림 목록에 남은 저녁 알림도 닫기 */
  async function closeSystemReminder() {
    try {
      const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
      if (!reg) return;
      (await reg.getNotifications({ tag: 'streak-reminder' })).forEach((n) => n.close());
    } catch (e) { /* 지원하지 않는 브라우저 */ }
  }

  // ── 문구 ─────────────────────────────────────────
  function todayMessage(ev) {
    const needStudy = fmtDuration(ceilMin(Math.max(0, goalMs() - ev.study)));
    const left = ev.tasks.total - ev.tasks.done;
    const goal = fmtDuration(goalMs());
    if (ev.level === 2) return `🌟 완벽한 하루! 공부 ${goal}과 할 일 ${ev.tasks.total}개를 모두 해냈어요`;
    if (ev.level === 1) {
      const why = ev.studyOk
        ? `공부 ${goal} 달성으로 오늘 성공!`
        : `할 일 ${ev.tasks.done}개 모두 완료로 오늘 성공!`;
      const more = ev.studyOk
        ? (ev.tasks.total ? `할 일 ${left}개를 마저 끝내면` : '할 일을 추가해 모두 끝내면')
        : `${needStudy} 더 공부하면`;
      return `✅ ${why} ${more} 완벽한 성공 🌟`;
    }
    return ev.tasks.total
      ? `${needStudy} 더 공부하거나 할 일 ${left}개를 끝내면 성공`
      : `${needStudy} 더 공부하면 성공 (할 일을 추가해도 돼요)`;
  }

  // ── 화면 ─────────────────────────────────────────
  const STATUS_ICON = { perfect: '🌟', success: '🔥', frozen: '🧊', fail: '', pending: '', none: '' };

  function weekDotsHTML(tl) {
    const today = dateKey();
    const mon = addDays(today, -((parseKey(today).getDay() + 6) % 7));
    return `<div class="week-dots">${Array.from({ length: 7 }, (_, i) => {
      const k = addDays(mon, i);
      const st = k > today ? 'future' : (tl.days[k] ? tl.days[k].status : 'none');
      return `<span class="wd ${st} ${k === today ? 'today' : ''}"><i>${STATUS_ICON[st] || ''}</i><small>${WEEK[parseKey(k).getDay()]}</small></span>`;
    }).join('')}</div>`;
  }

  function progressHTML(ev) {
    const g = goalMs();
    const pct = Math.min(100, (ev.study / g) * 100);
    const tpct = ev.tasks.total ? (ev.tasks.done / ev.tasks.total) * 100 : 0;
    return `
      <div class="sk-prog">
        <div class="sk-row ${ev.studyOk ? 'ok' : ''}">
          <span>⏱️ 공부</span>
          <span class="sk-bar"><i data-live="sk-bar" style="width:${pct}%"></i></span>
          <b data-live="sk-study">${fmtDuration(ev.study)} / ${fmtDuration(g)}</b>
        </div>
        <div class="sk-row ${ev.tasksOk ? 'ok' : ''}">
          <span>✅ 할 일</span>
          <span class="sk-bar"><i style="width:${tpct}%"></i></span>
          <b>${ev.tasks.total ? `${ev.tasks.done} / ${ev.tasks.total}` : '없음'}</b>
        </div>
      </div>`;
  }

  function homeCard() {
    const tl = timeline();
    const ev = tl.today.ev;
    const cls = ev.level === 2 ? 'perfect' : ev.level === 1 ? 'lit' : 'dim';
    return `
      <section class="card streak-card ${cls}" data-action="streak-open">
        <div class="sk-top">
          <span class="sk-flame" aria-hidden="true">${ev.level === 2 ? '🌟' : '🔥'}</span>
          <div class="sk-count"><b>${tl.current}</b><span>일 연속</span></div>
          <div class="sk-side">
            <span class="chip">🧊 ${S().streak.freezes}/${FREEZE_MAX}</span>
            <span class="chip">최장 ${tl.longest}일</span>
          </div>
        </div>
        <p class="sk-msg" data-live="sk-msg">${esc(todayMessage(ev))}</p>
        ${progressHTML(ev)}
        ${weekDotsHTML(tl)}
      </section>`;
  }

  function calendarHTML(tl) {
    const today = dateKey();
    const mon = addDays(today, -((parseKey(today).getDay() + 6) % 7) - 28);
    const cells = Array.from({ length: 35 }, (_, i) => addDays(mon, i));
    return `
      <div class="sk-cal">
        ${['월', '화', '수', '목', '금', '토', '일'].map((w) => `<span class="dow">${w}</span>`).join('')}
        ${cells.map((k) => {
          const st = k > today ? 'future' : (tl.days[k] ? tl.days[k].status : 'none');
          return `<span class="cd ${st} ${k === today ? 'today' : ''}" title="${md(k)}">
            <small>${parseKey(k).getDate()}</small><i>${STATUS_ICON[st] || ''}</i></span>`;
        }).join('')}
      </div>
      <div class="sk-legend"><span>🔥 성공</span><span>🌟 완벽</span><span>🧊 보호권</span><span><i class="sq fail"></i> 실패</span></div>`;
  }

  function badgesHTML(tl) {
    return `<div class="sk-badges">${MILESTONES.map((m) => {
      const got = S().streak.badges[m];
      return `
        <div class="bd ${got ? 'got' : ''}">
          <span class="bd-ico">${BADGE_ICON[m]}</span>
          <b>${m}일</b>
          <small>${got ? `${md(got)} 획득` : `${Math.max(0, m - tl.current)}일 남음`}</small>
        </div>`;
    }).join('')}</div>`;
  }

  function detailSheet() {
    const tl = timeline();
    const ev = tl.today.ev;
    UI.sheet({
      title: '연속 기록',
      submitText: '닫기',
      onSubmit() {},
      body: `
        <div class="sk-stats">
          <div><b>🔥 ${tl.current}</b><small>현재 연속</small></div>
          <div><b>${tl.longest}</b><small>최장 연속</small></div>
          <div><b>🌟 ${tl.perfect}</b><small>완벽한 날</small></div>
        </div>
        <div>
          <h3 class="sk-h">오늘</h3>
          <p class="sk-msg">${esc(todayMessage(ev))}</p>
          ${progressHTML(ev)}
        </div>
        <div><h3 class="sk-h">최근 5주</h3>${calendarHTML(tl)}</div>
        <div><h3 class="sk-h">배지</h3>${badgesHTML(tl)}</div>
        <div class="sk-freeze">
          <span>🧊 보호권 <b>${S().streak.freezes}/${FREEZE_MAX}</b><small>실패한 날 자동으로 사용돼요</small></span>
          <button type="button" class="btn sm" data-action="shop-open">💎 상점</button>
        </div>
        <button type="button" class="btn block" data-action="streak-settings">⚙️ 목표 시간 · 알림 설정</button>
        <p class="hint" style="margin:0">공부 ${fmtDuration(goalMs())} 이상 <b>또는</b> 할 일 모두 완료 → 성공 (+${DAY_GEMS[1]}💎)<br>
          둘 다 → 완벽한 성공 (+${DAY_GEMS[2]}💎) · 둘 다 못 하면 실패</p>`,
    });
  }

  function shopSheet() {
    const st = S().streak;
    const full = st.freezes >= FREEZE_MAX;
    const poor = st.gems < FREEZE_PRICE;
    UI.sheet({
      title: '💎 상점',
      submitText: '닫기',
      onSubmit() {},
      body: `
        <div class="shop-balance"><small>내 보석</small><b>💎 ${st.gems}</b></div>
        <div class="shop-item">
          <span class="shop-ico">🧊</span>
          <span class="shop-main">
            <b>보호권</b>
            <small>목표를 못 채운 날 자동으로 사용되어 연속 기록을 지켜줘요. 보유 ${st.freezes}/${FREEZE_MAX}</small>
          </span>
          <button type="button" class="btn sm primary" data-action="shop-buy" ${full || poor ? 'disabled' : ''}>💎 ${FREEZE_PRICE}</button>
        </div>
        <p class="hint" style="margin:0">${full ? '보호권은 최대 2개까지 가질 수 있어요.' : poor ? `보석이 ${FREEZE_PRICE - st.gems}개 더 필요해요.` : ''}</p>
        <div>
          <h3 class="sk-h">보석 얻는 법</h3>
          <ul class="shop-earn">
            <li><span>하루 성공</span><b>+${DAY_GEMS[1]}</b></li>
            <li><span>완벽한 성공</span><b>+${DAY_GEMS[2]}</b></li>
            ${MILESTONES.map((m) => `<li><span>${BADGE_ICON[m]} ${m}일 연속 배지</span><b>+${BADGE_GEMS[m]}</b></li>`).join('')}
          </ul>
        </div>
        <div>
          <h3 class="sk-h">최근 내역</h3>
          ${st.ledger.length ? `<ul class="shop-log">${st.ledger.slice(0, 15).map((l) => `
            <li><span>${esc(l.label)}</span><b class="${l.amount < 0 ? 'neg' : ''}">${l.amount > 0 ? '+' : ''}${l.amount}</b></li>`).join('')}</ul>`
            : UI.empty('아직 내역이 없어요.')}
        </div>`,
    });
  }

  function buyFreeze() {
    const st = S().streak;
    if (st.freezes >= FREEZE_MAX || st.gems < FREEZE_PRICE) return;
    Store.update((s) => {
      s.streak.freezes++;
      addGems(s, `buy:${U.uid()}`, -FREEZE_PRICE, '보호권 구매');
    });
    UI.toast('🧊 보호권을 샀어요');
    shopSheet();
  }

  function settingsSheet() {
    const goal = S().settings.streakGoalMin || 120;
    const rem = S().settings.streakReminder;
    UI.sheet({
      title: '연속 기록 설정',
      body: `
        <fieldset class="field">
          <legend>하루 목표 공부 시간</legend>
          <div class="stepper">
            <button type="button" class="btn" data-step="-30" aria-label="30분 줄이기">−</button>
            <output id="goal-out">${fmtDuration(goal * 60000)}</output>
            <button type="button" class="btn" data-step="30" aria-label="30분 늘리기">＋</button>
          </div>
          <input type="hidden" name="goal" value="${goal}">
          <div class="seg quick">
            ${[60, 120, 180, 240].map((m) => `<label><input type="radio" name="quick" value="${m}" ${m === goal ? 'checked' : ''}><span>${m / 60}시간</span></label>`).join('')}
          </div>
        </fieldset>
        <label class="check-line">
          <input type="checkbox" name="remOn" ${rem ? 'checked' : ''}>
          <span>아직 성공하지 못한 날 저녁에 알림 받기</span>
        </label>
        <label class="field"><span>알림 시각</span><input type="time" name="rem" value="${rem || '21:00'}"></label>
        ${Notify.permissionHTML()}
        <p class="hint" style="margin:0">목표를 바꾸면 지난 날도 새 기준으로 다시 계산돼요. 이미 받은 보석·배지와 보호권을 쓴 날은 그대로 남아요.</p>`,
      onSubmit(fd) {
        const g = Number(fd.get('goal'));
        Store.update((s) => {
          s.settings.streakGoalMin = g;
          s.settings.streakReminder = fd.get('remOn') === 'on' ? (fd.get('rem') || '21:00') : null;
          // 알림 시각을 바꾸면 오늘 다시 알림 가능하게
          s.streak.remindedOn = null;
        });
        UI.toast(`목표: 하루 ${fmtDuration(g * 60000)}`);
      },
    });
    const form = U.$('#sheet form');
    const out = U.$('#goal-out', form);
    const set = (m) => {
      m = Math.min(480, Math.max(30, m));
      form.elements.goal.value = m;
      out.textContent = fmtDuration(m * 60000);
      U.$$('input[name=quick]', form).forEach((r) => { r.checked = Number(r.value) === m; });
    };
    U.$$('[data-step]', form).forEach((b) => b.addEventListener('click', () => set(Number(form.elements.goal.value) + Number(b.dataset.step))));
    U.$$('input[name=quick]', form).forEach((r) => r.addEventListener('change', () => set(Number(r.value))));
  }

  // ── 축하 화면 ─────────────────────────────────────
  let celTimer;
  function showCelebration(level, count, gems) {
    let el = U.$('#celebrate');
    if (!el) {
      el = document.createElement('div');
      el.id = 'celebrate';
      el.setAttribute('role', 'status');
      el.addEventListener('click', () => el.classList.remove('show'));
      document.body.append(el);
    }
    el.className = level === 2 ? 'perfect' : '';
    el.innerHTML = `
      <div class="cele-box">
        <div class="cele-flame">${level === 2 ? '🌟' : '🔥'}</div>
        <b>${count}일 연속!</b>
        <p>${level === 2 ? '완벽한 하루! 공부 목표와 할 일을 모두 해냈어요' : '오늘 연속 기록 성공'}</p>
        ${gems > 0 ? `<span class="cele-gem">+${gems} 💎</span>` : ''}
      </div>`;
    requestAnimationFrame(() => el.classList.add('show'));
    clearTimeout(celTimer);
    celTimer = setTimeout(() => el.classList.remove('show'), 3000);
  }

  // ── 매초 ─────────────────────────────────────────
  function tick(now) {
    if (!processing) {
      processing = true;
      try { process(now); } finally { processing = false; }
    }
    // 타이머가 돌아가는 동안 공부 시간 숫자 갱신
    if (!U.$('[data-live="sk-study"]')) return;
    const ev = evaluate(dateKey(now), dayData(now));
    U.$$('[data-live="sk-study"]').forEach((e) => { e.textContent = `${fmtDuration(ev.study)} / ${fmtDuration(goalMs())}`; });
    U.$$('[data-live="sk-bar"]').forEach((e) => { e.style.width = `${Math.min(100, (ev.study / goalMs()) * 100)}%`; });
    U.$$('[data-live="sk-msg"]').forEach((e) => { e.textContent = todayMessage(ev); });
  }

  function renderGemChip() {
    const b = U.$('#gem-btn');
    if (b) b.textContent = `💎 ${S().streak.gems}`;
  }

  // ── 등록 ─────────────────────────────────────────
  App.registerHomeCard(3, homeCard); // 홈 맨 위
  App.onRender(renderGemChip);
  App.onTick(tick);
  App.on('streak-open', detailSheet);
  App.on('streak-settings', settingsSheet);
  App.on('shop-open', shopSheet);
  App.on('shop-buy', buyFreeze);

  return { timeline, evaluate, process };
})();
