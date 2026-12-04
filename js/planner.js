/* 2단계: 플래너
 *
 * 저장 형태
 *  tasks = [{ id, date:'YYYY-MM-DD', subjectId|null, content, amount, done, doneAt: ms|null, createdAt }]
 *  - date   : 할 일을 '계획한' 날 (현지 날짜)
 *  - doneAt : 실제로 완료 체크한 시각 → 6단계 연속 기록은 이 시각의 날짜를 기준으로 인정
 */
const Planner = (() => {
  const { esc, dateKey, addDays, parseKey, fmtDate, WEEK } = U;
  const S = () => Store.get();

  let selected = dateKey(); // 플래너에서 보고 있는 날짜 (저장하지 않음, 앱을 열면 오늘)
  let lastToday = dateKey();

  /** 오늘을 보던 중에 자정이 지나면 새 '오늘'로 따라간다 */
  function syncToday() {
    const today = dateKey();
    if (today !== lastToday) {
      if (selected === lastToday) selected = today;
      lastToday = today;
    }
  }

  // ── 계산 ─────────────────────────────────────────
  /** 그 날의 할 일: 안 한 것 먼저, 그다음 완료한 것 (각각 추가한 순서) */
  function tasksOn(key) {
    return S().tasks
      .filter((t) => t.date === key)
      .sort((a, b) => (a.done - b.done) || (a.createdAt - b.createdAt));
  }

  /** { done, total, rate(0~100) } */
  function stats(list) {
    const total = list.length;
    const done = list.filter((t) => t.done).length;
    return { done, total, rate: total ? Math.round((done / total) * 100) : 0 };
  }

  /** 월요일 시작 주의 7일 */
  function weekOf(key) {
    const day = parseKey(key).getDay();       // 0=일
    const monday = addDays(key, -((day + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  }

  /** 오늘 이전의 미완료 할 일 */
  function overdue() {
    const today = dateKey();
    return S().tasks.filter((t) => !t.done && t.date < today);
  }

  /** 특정 날짜에 완료 체크한 할 일 수 — 6단계 연속 기록에서 사용 */
  function doneCountOn(key) {
    return S().tasks.filter((t) => t.done && t.doneAt && dateKey(t.doneAt) === key).length;
  }

  // ── 동작 ─────────────────────────────────────────
  function toggle(id) {
    let allDone = false;
    Store.update((s) => {
      const t = s.tasks.find((x) => x.id === id);
      if (!t) return;
      t.done = !t.done;
      t.doneAt = t.done ? Date.now() : null;
      const st = stats(s.tasks.filter((x) => x.date === t.date));
      allDone = t.done && st.done === st.total;
    });
    if (allDone) UI.toast('이 날의 할 일을 모두 끝냈어요! 🎉');
  }

  function bringOverdueToToday() {
    const n = overdue().length;
    const today = dateKey();
    Store.update((s) => {
      s.tasks.forEach((t) => { if (!t.done && t.date < today) t.date = today; });
    });
    selected = today;
    UI.toast(`${n}개를 오늘로 옮겼어요`);
  }

  function subjectOptions(currentId) {
    const list = Timer.subjects();
    // 삭제(숨김)된 과목의 할 일을 수정할 때는 그 과목도 보이게
    if (currentId && !list.some((s) => s.id === currentId)) list.push(Timer.subjectOf(currentId));
    return `<option value="">과목 없음</option>` +
      list.map((s) => `<option value="${s.id}" ${s.id === currentId ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  }

  function taskSheet(id, presetDate) {
    const t = id ? S().tasks.find((x) => x.id === id) : null;
    const date = t ? t.date : (presetDate || selected);
    UI.sheet({
      title: t ? '할 일 수정' : '할 일 추가',
      body: `
        <label class="field">
          <span>과목</span>
          <select name="subjectId">${subjectOptions(t ? t.subjectId : lastSubject)}</select>
        </label>
        <label class="field">
          <span>할 일</span>
          <input name="content" required maxlength="60" placeholder="예: 수학 익힘책 풀기" value="${esc(t ? t.content : '')}" autocomplete="off">
        </label>
        <label class="field">
          <span>분량 <small>(선택)</small></span>
          <input name="amount" maxlength="30" placeholder="예: 20문제, p.30~45, 단어 50개" value="${esc(t ? t.amount : '')}" autocomplete="off">
        </label>
        <label class="field">
          <span>날짜</span>
          <input type="date" name="date" required value="${date}">
        </label>
        ${t ? '' : `
        <label class="check-line">
          <input type="checkbox" name="more" ${keepAdding ? 'checked' : ''}>
          <span>저장 후 이어서 추가하기</span>
        </label>`}`,
      submitText: t ? '저장' : '추가',
      onSubmit(fd, form) {
        const content = fd.get('content').trim();
        if (!content) {
          const el = form.elements.content;
          el.setCustomValidity('할 일을 입력하세요.'); el.reportValidity(); el.setCustomValidity('');
          return false;
        }
        const data = {
          subjectId: fd.get('subjectId') || null,
          content,
          amount: fd.get('amount').trim(),
          date: fd.get('date') || selected,
        };
        lastSubject = data.subjectId;
        if (t) {
          Store.update((s) => Object.assign(s.tasks.find((x) => x.id === id), data));
          UI.toast('수정했어요');
          return;
        }
        Store.update((s) => s.tasks.push({ id: U.uid(), ...data, done: false, doneAt: null, createdAt: Date.now() }));
        keepAdding = fd.get('more') === 'on';
        if (data.date !== selected && App.currentTab() === 'planner') UI.toast(`${fmtDate(data.date)}에 추가했어요`);
        else UI.toast('추가했어요');
        if (keepAdding) {
          form.elements.content.value = '';
          form.elements.amount.value = '';
          form.elements.content.focus();
          return false; // 시트를 닫지 않음
        }
      },
      danger: t && {
        text: '삭제',
        onClick() {
          if (!confirm('이 할 일을 삭제할까요?')) return false;
          Store.update((s) => { s.tasks = s.tasks.filter((x) => x.id !== id); });
          UI.toast('삭제했어요');
        },
      },
    });
  }
  let lastSubject = null;  // 이어서 추가할 때 과목 유지
  let keepAdding = false;

  // ── 화면 ─────────────────────────────────────────
  function taskItemHTML(t) {
    const sub = t.subjectId ? Timer.subjectOf(t.subjectId) : null;
    return `
      <li class="task ${t.done ? 'done' : ''}" style="--c:${sub ? sub.color : 'var(--border)'}">
        <button class="check" data-action="task-toggle" data-id="${t.id}" role="checkbox"
                aria-checked="${t.done}" aria-label="${esc(t.content)} ${t.done ? '완료 취소' : '완료'}"></button>
        <button class="task-body" data-action="task-edit" data-id="${t.id}">
          <span class="task-meta">
            ${sub ? `<span class="subj-chip">${esc(sub.name)}</span>` : ''}
            ${t.amount ? `<span class="amount">${esc(t.amount)}</span>` : ''}
          </span>
          <span class="task-content">${esc(t.content)}</span>
        </button>
      </li>`;
  }

  function progressHTML(st, label) {
    return `
      <div class="progress-head">
        <span>${label}</span>
        <b>${st.total ? `${st.done}/${st.total} · ${st.rate}%` : '할 일 없음'}</b>
      </div>
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${st.rate}">
        <span style="width:${st.rate}%"></span>
      </div>`;
  }

  function renderPlanner(el) {
    syncToday();
    const today = dateKey();
    const week = weekOf(selected);
    const list = tasksOn(selected);
    const st = stats(list);
    const weekSt = stats(S().tasks.filter((t) => t.date >= week[0] && t.date <= week[6]));
    const od = selected === today ? overdue() : [];

    el.innerHTML = `
      ${UI.subnav('planner')}
      <section class="card planner-nav">
        <div class="date-head">
          <button class="icon-btn" data-action="plan-shift" data-n="-1" aria-label="이전 날">‹</button>
          <label class="date-title">
            <span>${fmtDate(selected)}${selected === today ? ' <em>오늘</em>' : ''}</span>
            <input type="date" id="plan-date" value="${selected}" aria-label="날짜 선택">
          </label>
          <button class="icon-btn" data-action="plan-shift" data-n="1" aria-label="다음 날">›</button>
        </div>
        <div class="week-strip">
          ${week.map((k) => {
            const ds = stats(tasksOn(k));
            const cls = [k === selected && 'sel', k === today && 'today', ds.total && ds.done === ds.total && 'all'].filter(Boolean).join(' ');
            return `
              <button class="day ${cls}" data-action="plan-select" data-date="${k}" aria-label="${fmtDate(k)} ${ds.done}/${ds.total}">
                <span class="dow">${WEEK[parseKey(k).getDay()]}</span>
                <span class="num">${parseKey(k).getDate()}</span>
                <span class="mini">${ds.total ? `<i style="width:${ds.rate}%"></i>` : ''}</span>
              </button>`;
          }).join('')}
        </div>
        <div class="week-foot">
          <button class="btn sm" data-action="plan-shift" data-n="-7">‹ 지난주</button>
          ${selected !== today ? '<button class="btn sm" data-action="plan-today">오늘로</button>' : ''}
          <button class="btn sm" data-action="plan-shift" data-n="7">다음주 ›</button>
        </div>
      </section>

      ${od.length ? `
      <section class="card notice">
        <span>지난 날의 미완료 할 일 <b>${od.length}개</b></span>
        <button class="btn sm primary" data-action="plan-carry">오늘로 가져오기</button>
      </section>` : ''}

      <section class="card">
        ${progressHTML(st, '달성률')}
        ${list.length
          ? `<ul class="task-list">${list.map(taskItemHTML).join('')}</ul>`
          : UI.empty(selected === today ? '오늘 할 일을 추가해 보세요.' : '이 날은 할 일이 없어요.')}
        <button class="btn block primary add-btn" data-action="task-add">＋ 할 일 추가</button>
      </section>

      <section class="card">
        ${progressHTML(weekSt, `이번 주 (${parseKey(week[0]).getMonth() + 1}/${parseKey(week[0]).getDate()} ~ ${parseKey(week[6]).getMonth() + 1}/${parseKey(week[6]).getDate()})`)}
        ${subjectBreakdownHTML(S().tasks.filter((t) => t.date >= week[0] && t.date <= week[6]))}
      </section>`;

    const picker = U.$('#plan-date', el);
    // 데스크톱에서도 제목을 누르면 달력이 열리도록
    picker.addEventListener('click', () => { try { picker.showPicker(); } catch (e) {} });
    picker.addEventListener('change', () => { if (picker.value) { selected = picker.value; App.render(); } });
  }

  /** 과목별 달성률 */
  function subjectBreakdownHTML(list) {
    if (!list.length) return '';
    const groups = {};
    list.forEach((t) => { (groups[t.subjectId || ''] = groups[t.subjectId || ''] || []).push(t); });
    return `<ul class="subj-rates">${Object.keys(groups).map((id) => {
      const st = stats(groups[id]);
      const sub = id ? Timer.subjectOf(id) : { name: '과목 없음', color: 'var(--text-2)' };
      return `
        <li style="--c:${sub.color}">
          <span class="dot"></span><span class="name">${esc(sub.name)}</span>
          <span class="mini-bar"><i style="width:${st.rate}%"></i></span>
          <b>${st.done}/${st.total}</b>
        </li>`;
    }).join('')}</ul>`;
  }

  // 홈 카드: 오늘 할 일
  function homeCard() {
    const today = dateKey();
    const list = tasksOn(today);
    const st = stats(list);
    const od = overdue().length;
    const show = list.slice(0, 6);
    return `
      <section class="card">
        <div class="card-head"><h2>오늘 할 일</h2><a class="link" href="#planner">플래너 ›</a></div>
        ${list.length ? progressHTML(st, '달성률') : ''}
        ${list.length
          ? `<ul class="task-list">${show.map(taskItemHTML).join('')}</ul>
             ${list.length > show.length ? `<a class="link more" href="#planner">외 ${list.length - show.length}개 더 보기</a>` : ''}`
          : UI.empty('오늘 할 일이 없어요.')}
        ${od ? `<p class="muted small-note">지난 미완료 ${od}개 · <a class="link" href="#planner">플래너에서 가져오기</a></p>` : ''}
        <button class="btn block add-btn" data-action="task-add-today">＋ 할 일 추가</button>
      </section>`;
  }

  // ── 등록 ─────────────────────────────────────────
  App.registerView('planner', renderPlanner);
  App.registerHomeCard(20, homeCard);

  App.on('task-toggle', (el) => toggle(el.dataset.id));
  App.on('task-edit', (el) => taskSheet(el.dataset.id));
  App.on('task-add', () => taskSheet());
  App.on('task-add-today', () => taskSheet(null, dateKey()));
  App.on('plan-shift', (el) => { selected = addDays(selected, Number(el.dataset.n)); App.render(); });
  App.on('plan-select', (el) => { selected = el.dataset.date; App.render(); });
  App.on('plan-today', () => { selected = dateKey(); App.render(); });
  App.on('plan-carry', bringOverdueToToday);

  return { tasksOn, stats, doneCountOn };
})();
