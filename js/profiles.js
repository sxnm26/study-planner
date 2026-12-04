/* 프로필 (가족이 한 기기를 같이 쓸 때) — 비밀번호 없이 이름만으로 전환한다.
 * 프로필마다 타이머·플래너·시간표·연속 기록·보석이 따로 저장된다. */
const Profiles = (() => {
  const { esc } = U;
  const EMOJIS = ['🙂', '😎', '🐶', '🐱', '🐻', '🐰', '🦊', '🐼', '🐯', '🐸', '🦄', '🐧', '👩', '👨', '👧', '👦'];

  function chip() {
    const p = Store.currentProfile();
    const btn = U.$('#profile-btn');
    if (!btn || !p) return;
    btn.innerHTML = `<span class="pf-emoji">${esc(p.emoji)}</span><span class="pf-name">${esc(p.name)}</span>`;
    btn.setAttribute('aria-label', `프로필: ${p.name} (바꾸기)`);
  }

  /** 프로필 선택 창 */
  function openList() {
    const cur = Store.currentProfile();
    UI.sheet({
      title: '누가 쓰나요?',
      submitText: '닫기',
      body: `
        <ul class="pf-list">
          ${Store.profiles().map((p) => `
            <li>
              <button type="button" class="pf-item ${p.id === cur.id ? 'on' : ''}" data-pf="${p.id}">
                <span class="pf-emoji big">${esc(p.emoji)}</span>
                <b>${esc(p.name)}</b>
                ${p.id === cur.id ? '<span class="badge next">사용 중</span>' : ''}
              </button>
              <button type="button" class="icon-btn" data-pf-edit="${p.id}" aria-label="${esc(p.name)} 수정">✏️</button>
            </li>`).join('')}
        </ul>
        <button type="button" class="btn block" data-pf-add>＋ 가족 추가</button>
        <p class="hint" style="margin:0">사람마다 타이머·플래너·시간표·연속 기록·보석이 따로 저장돼요. 이 기기 안에서만 바뀌어요.</p>`,
      onSubmit() {},
    });
    const dlg = U.$('#sheet');
    U.$$('[data-pf]', dlg).forEach((b) => b.addEventListener('click', () => {
      const id = b.dataset.pf;
      dlg.close();
      if (id === Store.currentProfile().id) return;
      Store.switchTo(id);
      const p = Store.currentProfile();
      UI.toast(`${p.emoji} ${p.name}(으)로 바꿨어요`);
    }));
    U.$$('[data-pf-edit]', dlg).forEach((b) => b.addEventListener('click', () => editSheet(b.dataset.pfEdit)));
    U.$('[data-pf-add]', dlg).addEventListener('click', () => editSheet(null));
  }

  /** 추가·수정 창 */
  function editSheet(id) {
    const p = id ? Store.profiles().find((x) => x.id === id) : null;
    const emoji = p ? p.emoji : EMOJIS[Store.profiles().length % EMOJIS.length];
    const canDelete = p && Store.profiles().length > 1;
    UI.sheet({
      title: p ? '프로필 수정' : '가족 추가',
      submitText: p ? '저장' : '추가하고 바꾸기',
      body: `
        <label class="field"><span>이름</span>
          <input name="name" required maxlength="10" placeholder="예: 엄마, 동생" value="${p ? esc(p.name) : ''}" autocomplete="off">
        </label>
        <fieldset class="field">
          <legend>아이콘</legend>
          <div class="pf-emojis">
            ${EMOJIS.map((e) => `<label><input type="radio" name="emoji" value="${e}" ${e === emoji ? 'checked' : ''}><span>${e}</span></label>`).join('')}
          </div>
        </fieldset>`,
      danger: canDelete ? { text: '삭제', onClick: () => { confirmDelete(p); return false; } } : null,
      onSubmit(fd) {
        const name = String(fd.get('name')).trim();
        if (!name) return false;
        const em = fd.get('emoji') || emoji;
        if (p) {
          Store.editProfile(p.id, name, em);
          UI.toast('저장했어요');
        } else {
          Store.switchTo(Store.addProfile(name, em));
          UI.toast(`${em} ${name}(으)로 바꿨어요`);
        }
      },
    });
  }

  function confirmDelete(p) {
    UI.sheet({
      title: `${p.name} 삭제`,
      submitText: '영구 삭제',
      body: `<p style="margin:0"><b>${esc(p.emoji)} ${esc(p.name)}</b>의 공부 기록, 할 일, 시간표, 연속 기록, 보석이 <b>모두 지워지고 되돌릴 수 없어요.</b></p>`,
      onSubmit() {
        Store.removeProfile(p.id);
        UI.toast(`${p.name} 프로필을 삭제했어요`);
      },
    });
    U.$('#sheet .sheet-actions .btn.primary').classList.add('danger');
  }

  App.onRender(chip);
  App.on('profile-open', openList);

  return { openList };
})();
