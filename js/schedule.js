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

  // ── 실제 공부 기록 겹쳐 보기 ─────────────────────────
  let weekOff = 0; // 0 = 이번 주, -1 = 지난주 …

  /** 시간표 기준 '오늘' 날짜 (새벽 5시 전이면 어제) */
  function studyToday(now = Date.now()) {
    const d = new Date(now);
    if (d.getHours() * 60 + d.getMinutes() < BOUNDARY) d.setDate(d.getDate() - 1);
    return U.dateKey(d);
  }

  /** 보고 있는 주의 요일 → 날짜 { 1:'2026-12-07', … 0:'2026-12-13' } */
  function weekDates(off = weekOff, now = Date.now()) {
    const t = studyToday(now);
    const mon = U.addDays(t, -((U.parseKey(t).getDay() + 6) % 7) + 7 * off);
    const map = {};
    ORDER.forEach((d, i) => { map[d] = U.addDays(mon, i); });
    return map;
  }

  /** 타이머 기록 + 진행 중인 구간 */
  function segments(now = Date.now()) {
    const a = S().timer.active;
    const list = S().studyLogs.slice();
    if (a && a.startedAt) list.push({ id: 'live', subjectId: a.subjectId, start: a.startedAt, end: Math.max(now, a.startedAt), live: true });
    return list;
  }

  /**
   * 공부 기록을 시간표 칸 단위로 자른다 (새벽 5시 기준, 시간표와 같은 규칙)
   * → { 'YYYY-MM-DD': [{ seg, a, b }] }  a·b는 그 날 0시부터의 분 (5시 전이면 +1440)
   */
  function actualPieces(dates, now = Date.now()) {
    const want = new Set(Object.values(dates));
    const out = {};
    for (const seg of segments(now)) {
      let cur = seg.start;
      while (cur < seg.end) {
        const d = new Date(cur);
        if (d.getHours() * 60 + d.getMinutes() < BOUNDARY) d.setDate(d.getDate() - 1);
        const day0 = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
        const next = Math.min(seg.end, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, BOUNDARY).getTime());
        const key = U.dateKey(day0);
        if (want.has(key)) {
          (out[key] = out[key] || []).push({ seg, a: (cur - day0) / 60000, b: (next - day0) / 60000, start: cur, end: next });
        }
        cur = next;
      }
    }
    return out;
  }

  /** 시간표 표시 범위 (일정에 맞춰 자동, 정시 단위) */
  function gridRange(pieces = {}) {
    const all = S().schedules.map(range);
    Object.values(pieces).flat().forEach((p) => all.push([p.a, p.b]));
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

  /** 실제 공부 막대 (일정 블록 위 오른쪽에 겹쳐 표시) */
  const pieceKey = (p) => `${p.seg.id}:${p.start}`;

  function actualHTML(p, lo, dow) {
    const sub = Timer.subjectOf(p.seg.subjectId);
    const top = ((p.a - lo) / 30) * SLOT_H;
    const h = Math.max(((p.b - p.a) / 30) * SLOT_H, 3);
    const label = `${sub.name} ${U.hm(p.start)}–${p.seg.live ? '진행 중' : U.hm(p.end)} · ${U.fmtDuration(p.end - p.start)}`;
    return `
      <button class="tt-act ${p.seg.live ? 'live' : ''} ${pieceKey(p) === selKey ? 'hl' : ''}" data-action="tt-act"
        data-dow="${dow}" data-key="${esc(pieceKey(p))}"
        ${p.seg.live ? `data-live="tt-act-live" data-start="${p.start}"` : ''}
        style="top:${top}px;height:${h}px;background:${sub.color}" aria-label="실제 공부: ${esc(label)}">
        ${h >= 30 ? `<span>${esc(sub.name)}</span>` : ''}
      </button>`;
  }

  // ── 하루 기록 (몇 시에 무엇을 했는지 시간순 목록) ──────────
  let selDay = null; // 선택한 요일 (null이면 오늘, 지난주면 월요일)
  let selKey = null; // 막대를 눌러 강조할 공부 기록

  function dayLogHTML(dow, dates, pieces, today) {
    const key = dates[dow];
    const d = U.parseKey(key);
    const acts = pieces[key] || [];
    const items = [
      ...itemsOn(dow).map((it) => ({ kind: 'sc', a: it.a, b: it.b, it })),
      ...acts.map((p) => ({ kind: 'act', a: p.a, b: p.b, p })),
    ].sort((x, y) => x.a - y.a || (x.kind === 'sc' ? -1 : 1));
    const total = acts.reduce((t, p) => t + (p.end - p.start), 0);

    return `
      <section class="card" id="day-log">
        <div class="card-head">
          <h2>${d.getMonth() + 1}/${d.getDate()} (${WEEK[dow]}) 하루 기록</h2>
          <span class="muted">공부 <b>${U.fmtDuration(total)}</b></span>
        </div>
        <div class="dl-days">
          ${ORDER.map((x) => `
            <button class="dl-day ${x === dow ? 'on' : ''} ${x === today ? 'today' : ''}" data-action="tt-day" data-dow="${x}">
              ${WEEK[x]}<small>${U.parseKey(dates[x]).getDate()}</small>
            </button>`).join('')}
        </div>
        ${items.length ? `<ul class="dl-list">
          ${items.map((x) => {
            if (x.kind === 'sc') {
              const sc = x.it.sc;
              return `
              <li class="dl sc">
                <span class="dl-time">${fmt(x.a)}<br><small>~${fmt(x.b)}</small></span>
                <span class="dl-bar" style="background:${sc.color}"></span>
                <span class="dl-main"><b>${esc(sc.title)}</b><small>${TYPES[sc.type] ? TYPES[sc.type].label : '일정'}${sc.place ? ' · ' + esc(sc.place) : ''}</small></span>
              </li>`;
            }
            const p = x.p;
            const sub = Timer.subjectOf(p.seg.subjectId);
            return `
              <li class="dl act ${pieceKey(p) === selKey ? 'hl' : ''}" data-key="${esc(pieceKey(p))}">
                <span class="dl-time">${U.hm(p.start)}<br><small>~${p.seg.live ? '지금' : U.hm(p.end)}</small></span>
                <span class="dl-bar" style="background:${sub.color}"></span>
                <span class="dl-main"><b>⏱️ ${esc(sub.name)} 공부</b><small>${U.fmtDuration(p.end - p.start)}${p.seg.live ? ' · 진행 중' : ''}</small></span>
              </li>`;
          }).join('')}
        </ul>` : UI.empty('이 날은 일정도 공부 기록도 없어요.')}
      </section>`;
  }

  /** 이번 주 과목별 실제 공부 합계 */
  function actualSummaryHTML(pieces) {
    const sum = {};
    Object.values(pieces).flat().forEach((p) => { sum[p.seg.subjectId] = (sum[p.seg.subjectId] || 0) + (p.end - p.start); });
    const ids = Object.keys(sum).sort((x, y) => sum[y] - sum[x]);
    const total = ids.reduce((t, id) => t + sum[id], 0);
    if (!ids.length) return `<p class="hint">이 주에는 타이머 공부 기록이 없어요.</p>`;
    return `
      <div class="tt-sum">
        <b>실제 공부 ${U.fmtDuration(total)}</b>
        <ul class="legend">${ids.map((id) => {
          const sub = Timer.subjectOf(id);
          return `<li><span class="dot" style="--c:${sub.color}"></span>${esc(sub.name)} <b>${U.fmtDuration(sum[id])}</b></li>`;
        }).join('')}</ul>
      </div>`;
  }

  let lastRange = [8 * 60, 22 * 60]; // 현재 시각 선 위치 계산용

  function renderSchedule(el) {
    const showActual = S().settings.ttActual !== false;
    const dates = weekDates();
    const allPieces = actualPieces(dates);          // 하루 기록에는 항상 표시
    const pieces = showActual ? allPieces : {};     // 시간표 위 막대는 켜졌을 때만
    const [lo, hi] = gridRange(pieces);
    lastRange = [lo, hi];
    const height = ((hi - lo) / 30) * SLOT_H;
    const today = weekOff === 0 ? nowInfo().dow : -1;
    const sel = selDay !== null ? selDay : (today !== -1 ? today : 1);
    const list = S().schedules;
    const md = (k) => { const d = U.parseKey(k); return `${d.getMonth() + 1}/${d.getDate()}`; };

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
        <div class="tt-tools">
          <div class="tt-week">
            <button class="icon-btn" data-action="tt-week" data-n="-1" aria-label="지난주">‹</button>
            <span>${weekOff === 0 ? '이번 주' : weekOff === -1 ? '지난주' : `${md(dates[1])} 주`}<small>${md(dates[1])}~${md(dates[0])}</small></span>
            <button class="icon-btn" data-action="tt-week" data-n="1" aria-label="다음 주">›</button>
          </div>
          <button class="toggle-chip ${showActual ? 'on' : ''}" data-action="tt-actual" aria-pressed="${showActual}">
            ⏱️ 실제 공부 ${showActual ? '켜짐' : '꺼짐'}
          </button>
        </div>
        <div class="tt" style="--slot:${SLOT_H}px">
          <div class="tt-head">
            <span></span>
            ${ORDER.map((d) => `<button type="button" data-action="tt-day" data-dow="${d}" class="${d === today ? 'today' : ''} ${d === sel ? 'sel' : ''} ${d === 0 ? 'sun' : d === 6 ? 'sat' : ''}" aria-label="${WEEK[d]}요일 하루 기록 보기">${WEEK[d]}<small>${U.parseKey(dates[d]).getDate()}</small></button>`).join('')}
          </div>
          <div class="tt-body" style="height:${height}px">
            <div class="tt-times">
              ${hours.map((m) => `<span style="top:${((m - lo) / 30) * SLOT_H}px">${Math.floor(m / 60) % 24}</span>`).join('')}
            </div>
            ${ORDER.map((d) => `
              <div class="tt-col ${d === today ? 'today' : ''} ${d === sel ? 'sel' : ''}" data-dow="${d}">
                ${layout(itemsOn(d)).map((it) => blockHTML(it, lo)).join('')}
                ${(pieces[dates[d]] || []).map((p) => actualHTML(p, lo, d)).join('')}
                ${d === today ? '<div class="tt-now" data-live="tt-now"></div>' : ''}
              </div>`).join('')}
          </div>
        </div>
        ${showActual ? actualSummaryHTML(pieces) : ''}
        <p class="hint">요일을 누르면 아래에 그날 몇 시에 무엇을 했는지 시간순으로 보여요.${showActual ? ' 오른쪽 색 막대는 타이머로 실제 공부한 시간이에요.' : ''} 일정 블록을 누르면 수정할 수 있어요.</p>
      </section>

      ${dayLogHTML(sel, dates, allPieces, today)}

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
    // 진행 중인 공부 막대는 매초 길어진다
    U.$$('[data-live="tt-act-live"]').forEach((e) => {
      e.style.height = `${Math.max(((now - Number(e.dataset.start)) / 60000 / 30) * SLOT_H, 3)}px`;
    });
    const line = U.$('[data-live="tt-now"]');
    if (!line) return;
    const [lo, hi] = lastRange;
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
  App.on('tt-week', (el) => { weekOff = Math.min(0, weekOff + Number(el.dataset.n)); App.render(); });
  App.on('tt-actual', () => Store.update((s) => { s.settings.ttActual = s.settings.ttActual === false; }));
  App.on('tt-day', (el) => { selDay = Number(el.dataset.dow); selKey = null; App.render(); });
  // 막대를 누르면 그 요일의 하루 기록을 열고 해당 공부 기록을 강조
  App.on('tt-act', (el) => {
    selDay = Number(el.dataset.dow);
    selKey = el.dataset.key;
    App.render();
    const row = U.$(`.dl[data-key="${CSS.escape(selKey)}"]`);
    if (row) row.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  return { itemsOn, nowInfo, range, fmt };
})();
