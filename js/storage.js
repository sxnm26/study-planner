/* localStorage 저장소 — 앱 전체 데이터를 하나의 키에 JSON으로 저장한다. */
const Store = (() => {
  const KEY = 'studyApp.v1';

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

  // 가족 프로필 기능 삭제: 그때 만든 다른 사람 데이터 정리 ('나'의 데이터는 studyApp.v1에 그대로 있음)
  try {
    Object.keys(localStorage)
      .filter((k) => k === 'studyApp.profiles' || k.startsWith('studyApp.v1.'))
      .forEach((k) => localStorage.removeItem(k));
  } catch (e) { /* 무시 */ }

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
    if (e.key === KEY) {
      state = load();
      listeners.forEach((fn) => fn(state));
    }
  });

  return {
    KEY,
    get: () => state,
    /** 상태를 바꾸고 저장: Store.update(s => { s.subjects.push(...) }) */
    update(mutator) {
      mutator(state);
      save();
    },
    subscribe(fn) { listeners.push(fn); },
  };
})();
