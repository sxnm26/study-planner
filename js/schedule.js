/* 3단계: 시간표·학원 일정 (요일 반복)
 *
 * 저장 형태
 *  schedules = [{ id, title, type, days:[0~6], start:'HH:MM', end:'HH:MM', place, color }]
 *  - type : 'school' | 'academy' | 'tutor' | 'etc'
 *  - days : 0=일 1=월 … 6=토 (Date.getDay()와 같음)
 *
 * 자정 넘김 규칙 (스프레드시트처럼 하루를 06시~다음날 03시로 보기 위해)
 *  - 새벽 05:00 이전 시각은 '그 요일의 밤'으로 본다. 예) 월요일 23:30~01:00 → 월요일 칸에 이어서 표시
 *  - 종료가 시작보다 이르면 다음날로 넘어간 것으로 본다.
 *  - '지금'이 새벽 05시 전이면 아직 전날 요일의 일정으로 본다.
 */
const Schedule = (() => {
  const { esc, pad, WEEK } = U;
  const S = () => Store.get();

  const BOUNDARY = 5 * 60;       // 05:00
  const SLOT_H = 24;             // 30분 = 24px
  const ORDER = [1, 2, 3, 4, 5, 6, 0]; // 월~일 순서로 표시
  const TYPES = {
    school: { label: '학교', color: '#a0a7b4' },
    academy: { label: '학원', color: '#f5d33f' },
    tutor: { label: '과외', color: '#8b7bd8' },
    etc: { label: '기타', color: '#3fb8c9' },
  };

  // ── 시간 계산 ─────────────────────────────────────
  const toMin = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
  /** 분 → 'HH:MM' (24시 넘으면 다음날 시각으로) */
  const fmt = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;

  /** 일정의 [시작분, 종료분] — 그 요일 0시 기준, 24시(1440) 넘을 수 있음 */
  function range(sc) {
    let a = toMin(sc.start);
    let b = toMin(sc.end);
    if (a < BOUNDARY) a += 1440;
    if (b < BOUNDARY) b += 1440;
    if (b <= a) b += 1440;
    return [a, b];
  }

  /** 지금 기준 '요일'과 그 요일 0시부터 흐른 분 (새벽 5시 전이면 전날로) */
  function nowInfo(now = Date.now()) {
    const d = new Date(now);
    let min = d.getHours() * 60 + d.getMinutes();
    let dow = d.getDay();
    if (min < BOUNDARY) { min += 1440; dow = (dow + 6) % 7; }
    return { dow, min };
  }

  /** 특정 요일의 일정 (시작순) */
  function itemsOn(dow) {
    return S().schedules
      .filter((sc) => sc.days.includes(dow))
      .map((sc) => { const [a, b] = range(sc); return { sc, a, b }; })
      .sort((x, y) => x.a - y.a || x.b - y.b);
  }

  /** 겹치는 일정을 나란히 놓기 위해 칸(lane) 배정 */
  function layout(items) {
    let cluster = [];
    let clusterEnd = -1;
    const flush = () => {
      const n = Math.max(1, ...cluster.map((i) => i.lane + 1));
      cluster.forEach((i) => { i.lanes = n; });
      cluster = [];
    };
    for (const it of items) {
      if (it.a >= clusterEnd && cluster.length) flush();
      const ends = [];
      cluster.forEach((c) => { ends[c.lane] = Math.max(ends[c.lane] || 0, c.b); });
      let lane = ends.findIndex((e) => e === undefined || e <= it.a);
      if (lane === -1) lane = ends.length;
      it.lane = lane;
      cluster.push(it);
      clusterEnd = Math.max(clusterEnd, it.b);
    }
    if (cluster.length) flush();
    return items;
  }

  /** 목록 정렬용: 월요일부터 셀 때 첫 요일 */
  const firstDay = (sc) => Math.min(...sc.days.map((d) => ORDER.indexOf(d)));

  /** 시간표 표시 범위 (일정에 맞춰 자동, 정시 단위) */
  function gridRange() {
    const all = S().schedules.map(range);
    if (!all.length) return [8 * 60, 22 * 60];
    let lo = Math.floor(Math.min(...all.map((r) => r[0])) / 60) * 60;
    let hi = Math.ceil(Math.max(...all.map((r) => r[1])) / 60) * 60;
    if (hi - lo < 8 * 60) hi = lo + 8 * 60;
    return [lo, hi];
  }

  /** 배경색에 맞춰 글자색(검정/흰색) 결정 */
  function textOn(hex) {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#1f2329' : '#ffffff';
  }

  // ── 시간표 불러오기 (보내준 스프레드시트 기준) ───────────
  function seedMine() {
    const mk = (title, type, days, start, end, color) => ({ id: U.uid(), title, type, days, start, end, place: '', color });
    const list = [
      mk('학교', 'school', [1, 3, 5], '08:30', '15:00', '#a0a7b4'),
      mk('학교', 'school', [2, 4], '08:30', '16:00', '#a0a7b4'),
      mk('과학학원1', 'academy', [1], '18:30', '22:00', '#8fcf8f'),
      mk('수학학원', 'academy', [2, 4], '17:00', '22:00', '#f5d33f'),
      mk('국어학원1', 'academy', [3], '18:00', '21:00', '#f59e0b'),
      mk('영어과외', 'tutor', [5], '18:30', '20:00', '#8b7bd8'),
      mk('과학학원2', 'academy', [6], '10:00', '13:00', '#7bbf6a'),
      mk('이동', 'etc', [0], '18:00', '18:30', '#cbd2dc'),
      mk('국어학원2', 'academy', [0], '18:30', '22:00', '#f4a96a'),
    ];
    Store.update((s) => { s.schedules.push(...list); });
    UI.toast(`일정 ${list.length}개를 넣었어요`);
  }

  // ── 추가·수정 ─────────────────────────────────────
  function scheduleSheet(id, presetDow) {
    const sc = id ? S().schedules.find((x) => x.id === id) : null;
    const type = sc ? sc.type : 'academy';
    const days = sc ? sc.days : (presetDow !== undefined ? [presetDow] : []);
    UI.sheet({
      title: sc ? '일정 수정' : '일정 추가',
      body: `
        <label class="field">
          <span>이름</span>
          <input name="title" required maxlength="20" placeholder="예: 수학학원" value="${esc(sc ? sc.title : '')}" autocomplete="off">
        </label>
        <fieldset class="field">
          <legend>종류</legend>
          <div class="seg">
            ${Object.entries(TYPES).map(([k, t]) => `
              <label><input type="radio" name="type" value="${k}" ${k === type ? 'checked' : ''}><span>${t.label}</span></label>`).join('')}
          </div>
        </fieldset>
        <fieldset class="field">
          <legend>반복 요일</legend>
          <div class="seg days">
            ${ORDER.map((d) => `
              <label><input type="checkbox" name="days" value="${d}" ${days.includes(d) ? 'checked' : ''}><span>${WEEK[d]}</span></label>`).join('')}
          </div>
        </fieldset>
        <div class="field-row">
          <label class="field"><span>시작</span><input type="time" name="start" required step="300" value="${sc ? sc.start : '18:00'}"></label>
          <label class="field"><span>종료</span><input type="time" name="end" required step="300" value="${sc ? sc.end : '20:00'}"></label>
        </div>
        <p class="hint" id="sc-hint"></p>
        <label class="field">
          <span>장소 <small>(선택)</small></span>
          <input name="place" maxlength="30" placeholder="예: 3층 302호" value="${esc(sc ? sc.place : '')}" autocomplete="off">
        </label>
        ${UI.colorField('color', sc ? sc.color : TYPES[type].color)}`,
      submitText: sc ? '저장' : '추가',
      onSubmit(fd, form) {
        const title = fd.get('title').trim();
        const sel = fd.getAll('days').map(Number);
        const bad = (el, msg) => { el.setCustomValidity(msg); el.reportValidity(); el.setCustomValidity(''); return false; };
        if (!title) return bad(form.elements.title, '이름을 입력하세요.');
        if (!sel.length) { UI.toast('반복 요일을 하나 이상 고르세요'); return false; }
        if (fd.get('start') === fd.get('end')) return bad(form.elements.end, '종료 시각이 시작과 같아요.');
        const data = {
          title, type: fd.get('type'), days: sel,
          start: fd.get('start'), end: fd.get('end'),
          place: fd.get('place').trim(), color: UI.readColor(fd, 'color'),
        };
        Store.update((s) => {
          if (sc) Object.assign(s.schedules.find((x) => x.id === id), data);
          else s.schedules.push({ id: U.uid(), ...data });
        });
        UI.toast(sc ? '수정했어요' : '추가했어요');
      },
      danger: sc && {
        text: '삭제',
        onClick() {
          if (!confirm(`'${sc.title}' 일정을 삭제할까요?`)) return false;
          Store.update((s) => { s.schedules = s.schedules.filter((x) => x.id !== id); });
          UI.toast('삭제했어요');
        },
      },
    });

    // 시간 안내 (자정 넘김 표시), 종류를 바꾸면 기본 색상도 따라 바꿈
    const form = U.$('#sheet form');
    const hint = U.$('#sc-hint');
    const updateHint = () => {
      const s = form.elements.start.value;
      const e = form.elements.end.value;
      if (!s || !e || s === e) { hint.textContent = ''; return; }
      const [a, b] = range({ start: s, end: e });
      const len = b - a;
      hint.textContent = `${Math.floor(len / 60) ? Math.floor(len / 60) + '시간 ' : ''}${len % 60 ? (len % 60) + '분' : ''}`.trim() +
        (b > 1440 ? ` · 다음날 ${fmt(b)}까지 (같은 요일 칸에 표시)` : '');
    };
    form.elements.start.addEventListener('input', updateHint);
    form.elements.end.addEventListener('input', updateHint);
    updateHint();
    if (!sc) {
      U.$$('input[name=type]', form).forEach((r) => r.addEventListener('change', () => {
        const c = TYPES[r.value].color;
        const sw = U.$(`input[name=color][value="${c}"]`, form);
        if (sw) sw.checked = true; else { U.$('input[name=color][value="__custom"]', form).checked = true; form.elements.colorCustom.value = c; }
      }));
      // 종류 기본 색이 팔레트에 없으면 직접 고르기에 넣어 둠
      if (!UI.PALETTE.includes(TYPES[type].color)) form.elements.colorCustom.value = TYPES[type].color;
    }
  }

  // ── 화면 ─────────────────────────────────────────
  function blockHTML(it, lo) {
    const { sc, a, b } = it;
    const top = ((a - lo) / 30) * SLOT_H;
    const h = Math.max(((b - a) / 30) * SLOT_H - 2, 14);
    const w = 100 / it.lanes;
    return `
      <button class="tt-block" data-action="sc-edit" data-id="${sc.id}"
        style="top:${top}px;height:${h}px;left:calc(${w * it.lane}% + 1px);width:calc(${w}% - 2px);background:${sc.color};color:${textOn(sc.color)}"
        aria-label="${esc(sc.title)} ${fmt(a)}부터 ${fmt(b)}까지">
        <b>${esc(sc.title)}</b>
        ${h >= 44 ? `<small>${fmt(a)}<br>~${fmt(b)}</small>` : ''}
      </button>`;
  }

  function renderSchedule(el) {
    const [lo, hi] = gridRange();
    const height = ((hi - lo) / 30) * SLOT_H;
    const { dow: today } = nowInfo();
    const list = S().schedules;

    const hours = [];
    for (let m = lo; m < hi; m += 60) hours.push(m);

    el.innerHTML = `
      <section class="card tt-card">
        <div class="card-head">
          <h2>주간 시간표</h2>
          <button class="btn sm" data-action="sc-add">＋ 일정 추가</button>
        </div>
        ${!list.length ? `
          ${UI.empty('아직 일정이 없어요.')}
          <button class="btn block primary" data-action="sc-seed">내 시간표 불러오기 (스프레드시트 기준)</button>
          <p class="hint center">학교 5일, 학원·과외 7개 일정이 한 번에 들어가요. 나중에 수정할 수 있어요.</p>` : ''}
        <div class="tt" style="--slot:${SLOT_H}px">
          <div class="tt-head">
            <span></span>
            ${ORDER.map((d) => `<span class="${d === today ? 'today' : ''} ${d === 0 ? 'sun' : d === 6 ? 'sat' : ''}">${WEEK[d]}</span>`).join('')}
          </div>
          <div class="tt-body" style="height:${height}px">
            <div class="tt-times">
              ${hours.map((m) => `<span style="top:${((m - lo) / 30) * SLOT_H}px">${Math.floor(m / 60) % 24}</span>`).join('')}
            </div>
            ${ORDER.map((d) => `
              <div class="tt-col ${d === today ? 'today' : ''}" data-dow="${d}">
                ${layout(itemsOn(d)).map((it) => blockHTML(it, lo)).join('')}
                ${d === today ? '<div class="tt-now" data-live="tt-now"></div>' : ''}
              </div>`).join('')}
          </div>
        </div>
        <p class="hint">블록을 누르면 수정할 수 있어요. 새벽 5시 전 시간은 전날 칸에 이어서 보여요.</p>
      </section>

      ${list.length ? `
      <section class="card">
        <h2>일정 목록</h2>
        <ul class="sc-list">
          ${[...list].sort((x, y) => firstDay(x) - firstDay(y) || range(x)[0] - range(y)[0])
            .map((sc) => {
              const [a, b] = range(sc);
              const days = ORDER.filter((d) => sc.days.includes(d)).map((d) => WEEK[d]).join('·');
              return `
              <li>
                <button class="sc-item" data-action="sc-edit" data-id="${sc.id}">
                  <span class="sc-color" style="background:${sc.color}"></span>
                  <span class="sc-main">
                    <b>${esc(sc.title)}</b>
                    <small class="muted">${TYPES[sc.type] ? TYPES[sc.type].label : ''} · ${days} · ${fmt(a)}–${b > 1440 ? '다음날 ' : ''}${fmt(b)}${sc.place ? ' · ' + esc(sc.place) : ''}</small>
                  </span>
                  <span class="chev">›</span>
                </button>
              </li>`;
            }).join('')}
        </ul>
      </section>` : ''}`;
    tick();
  }

  /** 현재 시각 빨간 선 위치 갱신 */
  function tick(now = Date.now()) {
    const line = U.$('[data-live="tt-now"]');
    if (!line) return;
    const [lo, hi] = gridRange();
    const { min } = nowInfo(now);
    if (min < lo || min > hi) { line.style.display = 'none'; return; }
    line.style.display = '';
    line.style.top = `${((min - lo) / 30) * SLOT_H}px`;
  }

  // 홈 카드: 오늘 일정 (진행 중 / 다음)
  function homeCard() {
    const { dow, min } = nowInfo();
    const items = itemsOn(dow);
    if (!S().schedules.length) return '';
    const nextIdx = items.findIndex((it) => it.a > min);
    return `
      <section class="card">
        <div class="card-head"><h2>오늘 일정 <small class="muted">${WEEK[dow]}요일</small></h2><a class="link" href="#schedule">시간표 ›</a></div>
        ${items.length ? `<ul class="today-sc">
          ${items.map((it, i) => {
            const now = it.a <= min && min < it.b;
            const past = it.b <= min;
            const tag = now ? '<span class="badge now">진행 중</span>' : i === nextIdx ? '<span class="badge next">다음</span>' : '';
            return `
            <li class="${past ? 'past' : ''}">
              <span class="sc-color" style="background:${it.sc.color}"></span>
              <span class="time">${fmt(it.a)}–${fmt(it.b)}</span>
              <span class="title">${esc(it.sc.title)}</span>${tag}
            </li>`;
          }).join('')}
        </ul>` : UI.empty('오늘은 정해진 일정이 없어요.')}
      </section>`;
  }

  // ── 등록 ─────────────────────────────────────────
  App.registerView('schedule', renderSchedule);
  App.registerHomeCard(35, homeCard);
  App.onTick(tick);
  App.on('sc-add', () => scheduleSheet());
  App.on('sc-edit', (el) => scheduleSheet(el.dataset.id));
  App.on('sc-seed', seedMine);

  return { itemsOn, nowInfo, range, fmt };
})();
