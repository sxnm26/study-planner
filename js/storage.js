/* localStorage 저장소 — 프로필(가족 구성원)마다 데이터를 따로 JSON으로 저장한다.
 *  studyApp.profiles = { current: 'p1', list: [{ id, name, emoji }] }
 *  studyApp.v1       = 첫 번째 프로필('p1')의 데이터 (예전 데이터 그대로)
 *  studyApp.v1.<id>  = 추가한 프로필의 데이터
 */
const Store = (() => {
  const PKEY = 'studyApp.profiles';
  const keyOf = (id) => (id === 'p1' ? 'studyApp.v1' : `studyApp.v1.${id}`);

  function loadProfiles() {
    try {
      const p = JSON.parse(localStorage.getItem(PKEY));
      if (p && Array.isArray(p.list) && p.list.length) {
        if (!p.list.some((x) => x.id === p.current)) p.current = p.list[0].id;
        return p;
      }
    } catch (e) { /* 아래 기본값 */ }
    return { current: 'p1', list: [{ id: 'p1', name: '나', emoji: '🙂' }] };
  }
  let profiles = loadProfiles();
  let KEY = keyOf(profiles.current);

  const defaults = () => ({
    version: 1,
    settings: {
      theme: 'system',              // 'system' | 'light' | 'dark'
      streakGoalMin: 120,           // 연속 기록: 목표 공부 시간(분)
      streakReminder: '21:00',      // 연속 기록: 저녁 알림 시각 (null이면 끔)
    },
    subjects: [],                   // 과목
    timer: { active: null },        // 진행 중인 타이머 세션
    studyLogs: [],                  // 공부 기록 구간
    tasks: [],                      // 플래너 할 일 (2단계)
    schedules: [],                  // 시간표·학원 일정 (3단계)
    alerts: [],                     // 앱 안 알림 배너 (연속 기록)
    streak: {                       // 연속 기록 (6단계)
      gems: 0,                      // 보석 잔액
      ledger: [],                   // 보석 내역 [{ key, amount, label, at }]
      freezes: 0,                   // 가진 보호권
      frozenDays: [],               // 보호권을 쓴 날 ['YYYY-MM-DD']
      badges: {},                   // { 3: 'YYYY-MM-DD', 7: ..., 30: ..., 100: ... }
      processedUntil: null,         // 보석·보호권 처리를 마친 마지막 날
      celebrated: null,             // { date, level } 오늘 축하 화면을 보여줬는지
      remindedOn: null,             // 저녁 알림을 보낸 날
    },
  });

  const listeners = [];
  let state = load();

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return defaults();
      const data = JSON.parse(raw);
      const base = defaults();
      // 숙제 기능 삭제: 예전에 저장된 숙제 데이터 정리
      delete data.homeworks;
      if (data.settings) delete data.settings.hwRemind;
      // 새 단계에서 필드가 추가돼도 기존 데이터가 깨지지 않게 기본값과 합친다.
      return {
        ...base, ...data,
        settings: { ...base.settings, ...data.settings },
        streak: { ...base.streak, ...data.streak },
      };
    } catch (e) {
      console.warn('저장된 데이터를 읽지 못했습니다. 기본값으로 시작합니다.', e);
      return defaults();
    }
  }

  function saveProfiles() {
    try { localStorage.setItem(PKEY, JSON.stringify(profiles)); } catch (e) { console.error(e); }
  }

  /** 다른 프로필로 바꾸기 */
  function switchTo(id) {
    if (!profiles.list.some((x) => x.id === id)) return;
    profiles.current = id;
    saveProfiles();
    KEY = keyOf(id);
    state = load();
    listeners.forEach((fn) => fn(state));
  }

  function addProfile(name, emoji) {
    const id = `p${Date.now().toString(36)}`;
    profiles.list.push({ id, name, emoji });
    saveProfiles();
    return id;
  }

  function editProfile(id, name, emoji) {
    const p = profiles.list.find((x) => x.id === id);
    if (!p) return;
    Object.assign(p, { name, emoji });
    saveProfiles();
    listeners.forEach((fn) => fn(state));
  }

  /** 프로필과 그 데이터를 지운다 (마지막 하나는 지울 수 없음) */
  function removeProfile(id) {
    if (profiles.list.length <= 1) return false;
    profiles.list = profiles.list.filter((x) => x.id !== id);
    localStorage.removeItem(keyOf(id));
    if (profiles.current === id) switchTo(profiles.list[0].id);
    else { saveProfiles(); listeners.forEach((fn) => fn(state)); }
    return true;
  }

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (e) {
      alert('저장 공간이 부족하거나 저장할 수 없습니다.');
      console.error(e);
    }
    listeners.forEach((fn) => fn(state));
  }

  // 다른 탭에서 데이터를 바꾸면 이 탭도 갱신
  window.addEventListener('storage', (e) => {
    if (e.key === PKEY) {
      profiles = loadProfiles();
      KEY = keyOf(profiles.current);
      state = load();
      listeners.forEach((fn) => fn(state));
    } else if (e.key === KEY) {
      state = load();
      listeners.forEach((fn) => fn(state));
    }
  });

  return {
    get KEY() { return KEY; },
    get: () => state,
    profiles: () => profiles.list,
    currentProfile: () => profiles.list.find((x) => x.id === profiles.current),
    switchTo, addProfile, editProfile, removeProfile,
    /** 상태를 바꾸고 저장: Store.update(s => { s.subjects.push(...) }) */
    update(mutator) {
      mutator(state);
      save();
    },
    subscribe(fn) { listeners.push(fn); },
  };
})();
