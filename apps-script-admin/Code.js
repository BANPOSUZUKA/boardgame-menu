// 관리 화면: '우리집 보드게임' 시트에 묶인 웹앱. 배포한 본인 계정으로만 열린다(access: MYSELF).
// 시트가 저장소다. 여기서는 사람이 손으로 하던 입력(게임 추가·플레이·슬리브·판매)만 대신 한다.
const PLAY_TABS = { heavy: '웨이트 2.5이상', light: '1시간 언더' };
const GRAY = '#999999';

function doGet() {
  return HtmlService.createHtmlOutputFromFile('index').setTitle('보드게임 관리')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ---- 읽기 ----
function getState() {
  const own = rows_(tab_('보유 기록'));
  const games = own.body.filter(r => r[own.c('게임')]).map(r => ({
    name: r[own.c('게임')], state: r[own.c('상태')], place: r[own.c('위치')]
  }));
  const plays = [];
  for (const [key, title] of Object.entries(PLAY_TABS)) {
    const t = rows_(tab_(title));
    t.body.forEach(r => {
      if (!r[t.c('게임')]) return;
      plays.push({ tab: key, name: r[t.c('게임')], plays: r[t.c('플레이 수')],
        long: key === 'heavy' ? r[t.c('플레이 수 (5시간↑)')] : '', last: r[t.c('최근 플레이')], sold: r[t.c('판매가 (원)')] });
    });
  }
  const list = rows_(tab_('슬리브 목록'));
  const sleeves = [];
  list.body.forEach((r, i) => {
    if (!r[list.c('게임')]) return;
    sleeves.push({ row: i + 2, name: r[list.c('게임')], part: r[list.c('구성품')], size: r[list.c('사이즈 (mm)')],
      qty: r[list.c('장수')], need: r[list.c('슬리브 필요')], type: r[list.c('씌운 종류')], stock: r[list.c('재고 사이즈')] });
  });
  const st = rows_(tab_('슬리브 재고'));
  const first = st.c('사이즈 (mm)') + 1, end = st.c('갱신일');
  const types = st.headers.slice(first, end);
  const stock = st.body.filter(r => r[st.c('사이즈 (mm)')]).map(r => ({
    size: r[st.c('사이즈 (mm)')], counts: r.slice(first, end), left: r[st.c('남는 수 (−는 모자람)')]
  }));
  const ck = tab_('점검').getDataRange().getDisplayValues();
  const check = ck[0].map((h, c) => ({ title: h, items: ck.slice(1).map(r => r[c]).filter(v => v) })).filter(x => x.title);
  return { games, plays, sleeves, types, stock, check };
}

// ---- 쓰기 ----
function addGame(d) {
  const name = String(d.name || '').trim();
  if (!name) throw new Error('게임 이름을 적어 주세요.');
  return locked_(() => {
    const own = tab_('보유 기록');
    if (findRow_(own, 1, name)) throw new Error('이미 보유 기록에 있는 게임이에요: ' + name);
    const r = lastRow_(own, 1) + 1;
    room_(own, r);
    own.getRange(r, 1, 1, 4).setValues([[name, '보유', d.owner || '나', d.place || '']]);
    if (PLAY_TABS[d.tab]) {
      const t = tab_(PLAY_TABS[d.tab]);
      const prev = lastRow_(t, 1), row = prev + 1, width = col_(t, '판매가 (원)');
      room_(t, row);
      t.getRange(prev, 1, 1, width).copyTo(t.getRange(row, 1, 1, width), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      t.getRange(row, 1, 1, width).clearContent().clearNote().setFontLine('none');
      t.getRange(row, 1).setValue(name);
      const price = t.getRange(row, col_(t, '구매가 (원)'));
      if (d.price !== '' && d.price != null) price.setValue(Number(d.price));
      if (d.memo) price.setNote(String(d.memo));
      const sum = col_(t, '누적 환산액 (원)');   // 환산액·달성률 식은 윗줄 것을 그대로 내려 쓴다
      t.getRange(prev, sum, 1, 2).copyTo(t.getRange(row, sum, 1, 2), SpreadsheetApp.CopyPasteType.PASTE_FORMULA, false);
    }
    return name + ' 추가했어요.';
  });
}

function addPlay(d) {
  return locked_(() => {
    const t = tab_(PLAY_TABS[d.tab]);
    const row = findRow_(t, col_(t, '게임'), d.name);
    if (!row) throw new Error('플레이 목록에서 찾을 수 없어요: ' + d.name);
    const cell = t.getRange(row, col_(t, d.long ? '플레이 수 (5시간↑)' : '플레이 수'));
    const day = t.getRange(row, col_(t, '최근 플레이'));
    const before = cell.getValue(), last = day.getValue();
    const n = (Number(before) || 0) + 1;
    cell.setValue(n);
    day.setValue(today_());
    // 되돌릴 때 쓸 이전 값. 날짜는 그대로 못 넘겨서 숫자(ms)로 바꾼다.
    const undo = { name: d.name, tab: d.tab, long: !!d.long, count: before, last: last instanceof Date ? last.getTime() : last, isDate: last instanceof Date };
    return { msg: d.name + (d.long ? ' · 5시간 넘게 한 판 ' : ' · 한 판 ') + '적었어요 (' + n + '번째)', undo };
  });
}

// 방금 누른 플레이 +1을 누르기 전 값으로 돌려놓는다
function undoPlay(u) {
  return locked_(() => {
    const t = tab_(PLAY_TABS[u.tab]);
    const row = findRow_(t, col_(t, '게임'), u.name);
    if (!row) throw new Error('플레이 목록에서 찾을 수 없어요: ' + u.name);
    t.getRange(row, col_(t, u.long ? '플레이 수 (5시간↑)' : '플레이 수')).setValue(u.count);
    t.getRange(row, col_(t, '최근 플레이')).setValue(u.isDate ? new Date(u.last) : u.last);
    return u.name + ' 기록을 누르기 전으로 되돌렸어요.';
  });
}

function sellGame(d) {
  return locked_(() => {
    const own = tab_('보유 기록');
    const row = findRow_(own, 1, d.name);
    if (!row) throw new Error('보유 기록에서 찾을 수 없어요: ' + d.name);
    own.getRange(row, col_(own, '상태')).setValue('판매');
    let noted = false;
    if (d.price !== '' && d.price != null) {
      for (const title of Object.values(PLAY_TABS)) {
        const t = tab_(title), r = findRow_(t, col_(t, '게임'), d.name);
        if (r) { t.getRange(r, col_(t, '판매가 (원)')).setValue(Number(d.price)); noted = true; }
      }
    }
    return d.name + ' 팔았다고 적었어요.' + (d.price !== '' && d.price != null && !noted ? ' (플레이 탭에 없어서 판매가는 못 적었어요)' : '');
  });
}

// 보드라이프에서 이름으로 찾아 판본별 카드 규격을 돌려준다. 고르는 건 사람이 한다.
function findSleeves(q) {
  q = String(q || '').trim();
  if (!q) throw new Error('찾을 이름을 적어 주세요.');
  const html = UrlFetchApp.fetch('https://boardlife.co.kr/search.php?query=' + encodeURIComponent(q), FETCH).getContentText();
  const found = parseSearch_(html).slice(0, 6);
  const pages = UrlFetchApp.fetchAll(found.map(g => Object.assign({ url: 'https://boardlife.co.kr/game/' + g.id + '/sleeves' }, FETCH)));
  return found.map((g, i) => Object.assign(g, { cards: pages[i].getResponseCode() === 200 ? parseSleeves_(pages[i].getContentText()) : [] }));
}
const FETCH = { muteHttpExceptions: true, headers: { 'User-Agent': 'Mozilla/5.0' } };

function parseSearch_(html) {
  const out = [], seen = {};
  const re = /<a class='search-game-card' href='\/game\/(\d+)[^']*'>[\s\S]*?search-game-title'>([^<]*)<\/span>(?:\s*<span class='header-search-game-year'>([^<]*))?/g;
  let m;
  while ((m = re.exec(html))) {
    if (seen[m[1]]) continue;   // 같은 게임의 다른 판본 카드는 규격 페이지가 같다
    seen[m[1]] = true;
    out.push({ id: m[1], title: m[2].replace(/&amp;/g, '&').trim(), year: (m[3] || '').trim() });
  }
  return out;
}
function parseSleeves_(html) {
  const out = [];
  const re = /game-sleeve-size'>([^<]*)<\/span><span class='game-sleeve-qty'>\s*(\d+)/g;
  let m;
  while ((m = re.exec(html))) out.push({ size: size_(m[1]), qty: Number(m[2]) });
  return out;
}

function addSleeves(d) {
  const name = sleeveName_(d.name);
  if (!name) throw new Error('게임을 골라 주세요.');
  const rows = d.none ? [[name, '본판', '', '', '무', '']]
    : (d.cards || []).map(c => [name, d.part || '본판', size_(c.size), c.qty === '' || c.qty == null ? '' : Number(c.qty), '유', '무']);
  if (!rows.length) throw new Error('넣을 카드가 없어요.');
  return locked_(() => {
    const t = tab_('슬리브 목록');
    const r = lastRow_(t, 1) + 1;
    room_(t, r + rows.length - 1);
    t.getRange(r, 1, rows.length, 6).setValues(rows);
    if (d.none) t.getRange(r, 5).setNote('카드 없음');
    else if (d.source) {   // 직접 센 값이 아니면 회색 기울임 + 출처 메모
      t.getRange(r, 3, rows.length, 1).setNote(d.source);
      t.getRange(r, 4, rows.length, 1).setFontColor(GRAY).setFontStyle('italic').setFontWeight('normal');
    }
    return name + ' 카드 정보를 넣었어요.';
  });
}

// 고른 줄을 '씌움'으로 바꾸고 재고에서 뺀다. 재고가 모자라면 아무것도 바꾸지 않는다.
function markSleeved(d) {
  if (!d.type) throw new Error('어떤 슬리브인지 골라 주세요.');
  return locked_(() => {
    const list = tab_('슬리브 목록'), st = tab_('슬리브 재고');
    const need = {};
    let game = '';
    (d.rows || []).forEach(row => {
      const v = list.getRange(row, 1, 1, 8).getDisplayValues()[0];
      game = v[0];
      const qty = Number(v[3]);
      if (!qty) throw new Error(v[0] + ' ' + v[2] + ' 줄은 장수가 비어 있어요. 장수부터 적어 주세요.');
      need[v[7]] = (need[v[7]] || 0) + qty;
    });
    if (!game) throw new Error('씌운 줄을 골라 주세요.');
    const plan = [];
    if (d.deduct) {
      const typeCol = col_(st, d.type);
      for (const [size, qty] of Object.entries(need)) {
        const row = findRow_(st, 1, size);
        if (!row) throw new Error('집에 ' + size + ' 슬리브가 없어요. "집 슬리브 수에서 빼기"를 끄고 다시 눌러 주세요.');
        const have = Number(st.getRange(row, typeCol).getValue()) || 0;
        if (have < qty) throw new Error('집에 있는 ' + size + ' ' + d.type + ' 슬리브가 모자라요 (있는 수 ' + have + '장, 필요한 수 ' + qty + '장).');
        plan.push({ row, typeCol, size, qty, have });
      }
    }
    const day = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy. M. d');
    const dateCol = col_(st, '갱신일');
    plan.forEach(p => {
      st.getRange(p.row, p.typeCol).setValue(p.have - p.qty);
      const cell = st.getRange(p.row, dateCol);
      const line = day + ' ' + game + ' ' + p.qty + '장 차감 (' + d.type + ' ' + p.have + ' → ' + (p.have - p.qty) + ')';
      cell.setValue(today_()).setNote([cell.getNote(), line].filter(s => s).join('\n'));
    });
    d.rows.forEach(row => list.getRange(row, 6).setValue(d.type));
    return game + ' · ' + d.type + ' 슬리브 씌웠다고 적었어요.' + (d.deduct ? ' 집 슬리브 수에서도 뺐어요.' : '');
  });
}

// ---- 도우미 ----
function tab_(title) {
  const t = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(title);
  if (!t) throw new Error('탭을 찾을 수 없어요: ' + title);
  return t;
}
function rows_(tab) {
  const v = tab.getDataRange().getDisplayValues();
  const headers = v[0].map(h => String(h).trim());
  return { headers, body: v.slice(1), c: h => { const i = headers.indexOf(h); if (i < 0) throw new Error("'" + tab.getName() + "' 탭에 '" + h + "' 칸이 없어요."); return i; } };
}
function col_(tab, header) {
  const h = tab.getRange(1, 1, 1, tab.getLastColumn()).getDisplayValues()[0].map(s => String(s).trim());
  const i = h.indexOf(header);
  if (i < 0) throw new Error("'" + tab.getName() + "' 탭에 '" + header + "' 칸이 없어요.");
  return i + 1;
}
// 식이 끝까지 채워진 칸 때문에 getLastRow는 못 쓴다. 그 열에서 마지막으로 글자가 있는 줄을 찾는다.
function lastRow_(tab, col) {
  const v = tab.getRange(1, col, tab.getMaxRows(), 1).getDisplayValues();
  for (let i = v.length - 1; i >= 0; i--) if (String(v[i][0]).trim()) return i + 1;
  return 1;
}
function findRow_(tab, col, name) {
  const key = String(name || '').trim();
  const v = tab.getRange(1, col, tab.getMaxRows(), 1).getDisplayValues();
  for (let i = 1; i < v.length; i++) if (String(v[i][0]).trim() === key) return i + 1;
  return 0;
}
function room_(tab, row) { if (row > tab.getMaxRows()) tab.insertRowsAfter(tab.getMaxRows(), row - tab.getMaxRows()); }
function today_() { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); }
function sleeveName_(name) { return String(name || '').replace(/\s*\(확\.포\)$/, '').trim(); }
function size_(s) {
  const m = String(s || '').trim().match(/^(\d+(?:\.\d+)?)\s*[x×*X]\s*(\d+(?:\.\d+)?)$/);
  if (!m) throw new Error('사이즈는 "63 × 88"처럼 적어 주세요: ' + s);
  return m[1] + ' × ' + m[2];
}
function locked_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}
