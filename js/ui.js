/* 공통 UI: 바텀시트(폼), 토스트, 색상 선택 */
const UI = (() => {
  const { esc, $ } = U;

  const PALETTE = [
    '#5b8def', '#ef6f6c', '#f2a541', '#4cb782', '#9b7bea',
    '#e57ab8', '#3fb8c9', '#8d99ae', '#c9a227', '#6c8a5a',
  ];

  /**
   * 바텀시트 폼 열기
   * @param {object} o
   *  title, body(HTML), submitText,
   *  onSubmit(formData, form) → false를 반환하면 닫지 않음
   *  danger: { text, onClick } → 왼쪽 빨간 버튼 (삭제 등)
   */
  function sheet(o) {
    const dlg = $('#sheet');
    if (dlg.open) dlg.close(); // 시트에서 다른 시트를 열 때 (예: 연속 기록 → 상점)
    dlg.innerHTML = `
      <form class="sheet-form" novalidate>
        <div class="sheet-head">
          <h2>${esc(o.title)}</h2>
          <button type="button" class="icon-btn" data-close aria-label="닫기">✕</button>
        </div>
        <div class="sheet-body">${o.body}</div>
        <div class="sheet-actions">
          ${o.danger ? `<button type="button" class="btn danger" data-danger>${esc(o.danger.text)}</button>` : ''}
          <button type="submit" class="btn primary">${esc(o.submitText || '저장')}</button>
        </div>
      </form>`;
    const form = dlg.querySelector('form');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      if (o.onSubmit(new FormData(form), form) !== false) dlg.close();
    });
    dlg.querySelector('[data-close]').onclick = () => dlg.close();
    const dz = dlg.querySelector('[data-danger]');
    if (dz) dz.onclick = () => { if (o.danger.onClick() !== false) dlg.close(); };
    dlg.showModal();
    const first = form.querySelector('input:not([type=radio]), select, textarea');
    if (first && window.matchMedia('(pointer: fine)').matches) first.focus();
  }

  // 바깥(배경) 클릭 시 닫기
  document.addEventListener('DOMContentLoaded', () => {
    const dlg = $('#sheet');
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  });

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  /** 색상 선택 필드 (프리셋 + 직접 고르기) */
  function colorField(name, value) {
    const isCustom = value && !PALETTE.includes(value);
    return `
      <fieldset class="field">
        <legend>색상</legend>
        <div class="swatches">
          ${PALETTE.map((c) => `
            <label class="swatch" style="--c:${c}">
              <input type="radio" name="${name}" value="${c}" ${c === value ? 'checked' : ''}>
              <span aria-label="${c}"></span>
            </label>`).join('')}
          <label class="swatch custom" title="직접 고르기">
            <input type="radio" name="${name}" value="__custom" ${isCustom ? 'checked' : ''}>
            <input type="color" name="${name}Custom" value="${isCustom ? value : '#5b8def'}"
                   onclick="this.previousElementSibling.checked=true" aria-label="직접 색상 고르기">
          </label>
        </div>
      </fieldset>`;
  }

  function readColor(fd, name) {
    const v = fd.get(name);
    return v === '__custom' ? fd.get(name + 'Custom') : (v || PALETTE[0]);
  }

  function empty(text) {
    return `<p class="empty">${esc(text)}</p>`;
  }

  /** 플래너 탭 안의 '할 일 | 숙제' 전환 */
  function subnav(active) {
    const od = typeof Homework !== 'undefined' ? Homework.overdueCount() : 0;
    return `
      <nav class="subnav" aria-label="플래너 메뉴">
        <a href="#planner" class="${active === 'planner' ? 'on' : ''}">할 일</a>
        <a href="#homework" class="${active === 'homework' ? 'on' : ''}">숙제${od ? `<span class="count">${od}</span>` : ''}</a>
      </nav>`;
  }

  return { PALETTE, sheet, toast, colorField, readColor, empty, subnav };
})();
