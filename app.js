'use strict';

/* ================= storage ================= */
const store = {
  get(k, d) {
    try { const v = localStorage.getItem('zr.' + k); return v == null ? d : JSON.parse(v); }
    catch (e) { return d; }
  },
  set(k, v) {
    try { localStorage.setItem('zr.' + k, JSON.stringify(v)); }
    catch (e) { toast('Storage is full'); }
  },
};

const settings = Object.assign(
  { theme: 'light', size: 22, leading: 2.2, script: 's', pinyin: true, underline: false, quizAfter: 10 },
  store.get('settings', {})
);
let texts = store.get('texts', []);          // [{id, title, body, created, pos}]
let known = store.get('known', {});          // { simplifiedWord: { t: shakyTaps, at: timestamp } }
let folders = store.get('folders', []);      // [{id, name, created}]
let lookups = store.get('lookups', {});      /* { simplifiedWord: { n: count, first: ts, last: ts,
                                                t: Traditional form if looked up that way, x: [text ids], a: exported to Anki } } */
let cards = store.get('cards', {});          // { simplifiedWord: FSRS state }, only for words that have been quizzed
let session = store.get('session', null);    // { id: text id, words: [] } looked up since the last quiz

const saveSettings = () => store.set('settings', settings);
const saveTexts = () => store.set('texts', texts);
const saveKnown = () => store.set('known', known);
const saveFolders = () => store.set('folders', folders);
const saveLookups = () => store.set('lookups', lookups);
const saveCards = () => store.set('cards', cards);
const saveSession = () => store.set('session', session);

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

/* ================= helpers ================= */
const $ = (s) => document.querySelector(s);
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3007\u{20000}-\u{2fa1f}]/u;
const isHan = (ch) => HAN.test(ch);

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 1600);
}

/* ================= pinyin ================= */
const TONES = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', 'ü': 'ǖǘǚǜ' };
function syllable(s) {
  const m = /^([A-Za-zü:]+)([1-5])$/.exec(s);
  if (!m) return s.replace(/u:/g, 'ü').replace(/U:/g, 'Ü');
  let base = m[1].replace(/u:/g, 'ü').replace(/U:/g, 'Ü');
  const tone = +m[2];
  if (tone === 5) return base;
  const low = base.toLowerCase();
  let idx = -1;
  if (low.includes('a')) idx = low.indexOf('a');
  else if (low.includes('e')) idx = low.indexOf('e');
  else if (low.includes('ou')) idx = low.indexOf('o');
  else for (let i = low.length - 1; i >= 0; i--) if ('aeiouü'.includes(low[i])) { idx = i; break; }
  if (idx < 0) return base;
  const marked = TONES[low[idx]][tone - 1];
  const out = base[idx] === low[idx] ? marked : marked.toUpperCase();
  return base.slice(0, idx) + out + base.slice(idx + 1);
}
const pinyin = (p) => p.split(' ').map(syllable).join(' ');

/* ================= dictionary ================= */
const dict = { entries: [], index: new Map(), maxLen: 1, ready: false };

async function loadDict() {
  const res = await fetch('data/cedict.txt');
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const txt = await res.text();
  if (txt.length < 1e6) throw new Error('incomplete');
  const lines = txt.split('\n');
  const { entries, index } = dict;
  let max = 1;
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split('\t');
    if (parts.length < 4) continue;
    const e = { s: parts[0], t: parts[1] || parts[0], p: parts[2], d: parts[3] };
    const id = entries.push(e) - 1;
    add(e.s, id);
    if (e.t !== e.s) add(e.t, id);
    const len = e.s.length; // code units are fine for a cap
    if (len > max && len <= 16) max = len;
  }
  function add(k, id) {
    const a = index.get(k);
    if (a) a.push(id); else index.set(k, [id]);
  }
  dict.maxLen = max;
  dict.ready = true;
}

const lookup = (w) => (dict.index.get(w) || []).map((i) => dict.entries[i]);

// choose the most likely reading for running text
const LOW_VALUE = /^(old variant of|variant of|archaic variant of|Japanese variant of|surname |see |used in |\(archaic\)|\(old\)|abbr\. for )/;
// default readings for common polyphonic characters when they stand alone
const PREFER = {
  了: 'le5', 着: 'zhe5', 的: 'de5', 得: 'de5', 地: 'de5', 过: 'guo4', 下: 'xia4', 上: 'shang4', 么: 'me5',
  个: 'ge4', 还: 'hai2', 都: 'dou1', 行: 'xing2', 只: 'zhi3', 为: 'wei4', 和: 'he2', 中: 'zhong1', 会: 'hui4',
  要: 'yao4', 没: 'mei2', 看: 'kan4', 大: 'da4', 说: 'shuo1', 将: 'jiang1', 重: 'zhong4', 种: 'zhong3',
  处: 'chu4', 差: 'cha4', 少: 'shao3', 好: 'hao3', 难: 'nan2', 当: 'dang1', 倒: 'dao4', 把: 'ba3', 给: 'gei3',
  哪: 'na3', 那: 'na4', 呢: 'ne5', 吧: 'ba5', 啊: 'a5', 吗: 'ma5', 呀: 'ya5', 来: 'lai2', 起: 'qi3', 里: 'li3',
  长: 'chang2', 便: 'bian4', 觉: 'jue2', 似: 'si4', 应: 'ying1', 教: 'jiao1', 背: 'bei4', 干: 'gan4', 几: 'ji3',
  乐: 'le4', 发: 'fa1', 数: 'shu4', 相: 'xiang1', 空: 'kong1', 角: 'jiao3', 降: 'jiang4', 调: 'diao4', 散: 'san4',
  更: 'geng4', 量: 'liang4', 参: 'can1', 系: 'xi4', 恶: 'e4', 冲: 'chong1', 正: 'zheng4', 分: 'fen1', 传: 'chuan2',
  藏: 'cang2', 弹: 'tan2', 担: 'dan1', 禁: 'jin4', 盛: 'sheng4', 省: 'sheng3', 朝: 'chao2', 咱: 'zan2', 哈: 'ha1',
  们: 'men5', 子: 'zi3', 头: 'tou2',
  這: 'zhe4', 還: 'hai2', 過: 'guo4', 會: 'hui4', 為: 'wei4', 說: 'shuo1', 種: 'zhong3', 處: 'chu4',
  給: 'gei3', 來: 'lai2', 裡: 'li3', 長: 'chang2', 覺: 'jue2', 應: 'ying1', 幾: 'ji3', 樂: 'le4', 發: 'fa1',
  數: 'shu4', 調: 'diao4', 參: 'can1', 衝: 'chong1', 傳: 'chuan2', 彈: 'tan2', 擔: 'dan1', 個: 'ge4', 們: 'men5',
  頭: 'tou2', 麼: 'me5', 嗎: 'ma5', 著: 'zhe5', 甚: 'shen4', 乾: 'gan1', 噠: 'da5', 沒: 'mei2', 難: 'nan2', 當: 'dang1', 將: 'jiang1', 從: 'cong2',
};
function entryScore(e, surface) {
  const pref = PREFER[surface];
  const defs = e.d.split('/');
  let sc = 0;
  if (/^[a-zü]/.test(e.p)) sc += 6;           // proper nouns start with a capital
  const weak = defs.filter((d) => LOW_VALUE.test(d)).length;
  sc -= weak === defs.length ? 5 : weak;
  sc += Math.min(defs.length - weak, 6) * 0.5;
  if (surface && e.s === surface) sc += 0.25;
  if (/ (?:xx|r)5$/.test(e.p)) sc -= 1;
  // the listed reading wins; between entries that share it (裏 / 裡), the fuller one does
  if (pref && e.p === pref) sc += 100;
  else if (pref && e.p.toLowerCase() === pref) sc += 50;
  return sc;
}
function pick(surface) {
  const list = lookup(surface);
  if (!list.length) return null;
  let best = list[0], bs = -Infinity;
  for (const e of list) {
    const sc = entryScore(e, surface);
    if (sc > bs) { bs = sc; best = e; }
  }
  return best;
}

/* ================= segmentation ================= */
// Dynamic programming: fewest words, then fewest single characters (so 研究生命 → 研究 生命).
function segmentHan(chars) {
  const n = chars.length;
  const best = new Array(n + 1);
  best[n] = { c: 0, q: 0, len: 0 };
  const cap = dict.maxLen;
  for (let i = n - 1; i >= 0; i--) {
    let b = null, s = '';
    for (let L = 1; L <= cap && i + L <= n; L++) {
      s += chars[i + L - 1];
      if (L > 1 && !dict.index.has(s)) continue;
      const nx = best[i + L];
      const c = nx.c + 1, q = nx.q + (L === 1 ? 1 : 0);
      if (!b || c < b.c || (c === b.c && q < b.q)) b = { c, q, len: L };
    }
    best[i] = b;
  }
  const out = [];
  for (let i = 0; i < n; i += best[i].len) out.push(chars.slice(i, i + best[i].len).join(''));
  return out;
}

const SENT_END = /[。！？!?；;…]/;
const CLOSERS = /[”’」』）)》〉"'】]/;

// Returns paragraphs → sentences → tokens ({w: surface} or {p: plain text})
function parse(body) {
  const paras = body.replace(/\r\n?/g, '\n').split(/\n+/).map((l) => l.trim()).filter(Boolean);
  return paras.map((para) => {
    const chars = Array.from(para);
    const tokens = [];
    let i = 0;
    while (i < chars.length) {
      if (isHan(chars[i])) {
        let j = i; while (j < chars.length && isHan(chars[j])) j++;
        for (const w of segmentHan(chars.slice(i, j))) tokens.push({ w });
        i = j;
      } else {
        let j = i;
        if (/[A-Za-z0-9]/.test(chars[i])) { while (j < chars.length && /[A-Za-z0-9'.-]/.test(chars[j])) j++; }
        else j = i + 1;
        tokens.push({ p: chars.slice(i, j).join('') });
        i = j;
      }
    }
    // group into sentences
    const sents = [[]];
    for (let k = 0; k < tokens.length; k++) {
      const t = tokens[k];
      sents[sents.length - 1].push(t);
      if (t.p && SENT_END.test(t.p)) {
        while (k + 1 < tokens.length && tokens[k + 1].p && (SENT_END.test(tokens[k + 1].p) || CLOSERS.test(tokens[k + 1].p))) {
          sents[sents.length - 1].push(tokens[++k]);
        }
        if (k + 1 < tokens.length) sents.push([]);
      }
    }
    return sents;
  });
}

/* ================= script conversion ================= */
function formFor(entry, surface, script) {
  if (!entry) return surface;
  if (script === 't') return surface === entry.t ? surface : (entry.t.length === surface.length ? entry.t : surface);
  return surface === entry.s ? surface : (entry.s.length === surface.length ? entry.s : surface);
}
const keyOf = (entry, surface) => (entry ? entry.s : surface);

/* ================= reader rendering ================= */
const textEl = $('#text');
let current = null;     // the open text record
let sessionTapped = new Set();

function renderWord(surface) {
  const e = pick(surface);
  const disp = formFor(e, surface, settings.script);
  const chars = Array.from(disp);
  const key = keyOf(e, surface);
  const cls = 'w' + (e ? '' : ' x') + (e && known[key] ? ' known' : '') + (e && chars.length > 1 ? ' multi' : '');
  const attrs = ` class="${cls}" data-s="${esc(surface)}"` + (e ? ` data-k="${esc(key)}"` : '');
  if (!e) return `<span${attrs}>` + chars.map((c, i) => `<span class="c" data-c="${i}">${esc(c)}</span>`).join('') + '</span>';
  const syl = e.p.split(' ');
  if (syl.length === chars.length) {
    return `<span${attrs}>` + chars.map((c, i) =>
      `<ruby><span class="c" data-c="${i}">${esc(c)}</span><rt>${esc(syllable(syl[i]))}</rt></ruby>`).join('') + '</span>';
  }
  return `<span${attrs}><ruby>` + chars.map((c, i) => `<span class="c" data-c="${i}">${esc(c)}</span>`).join('') +
    `<rt>${esc(pinyin(e.p))}</rt></ruby></span>`;
}

function renderText() {
  if (!current) return;
  if (!dict.ready) {
    // plain text until the dictionary is ready, so reading never waits on it
    textEl.innerHTML = current.body.replace(/\r\n?/g, '\n').split(/\n+/).map((l) => l.trim()).filter(Boolean)
      .map((l, pi) => `<p data-p="${pi}"${current.bm === pi ? ' class="marked"' : ''}><span class="bm" role="button" aria-label="Bookmark"><svg><use href="#i-bookmark"/></svg></span>${esc(l)}</p>`).join('');
    textEl.lang = settings.script === 't' ? 'zh-Hant' : 'zh-Hans';
    return;
  }
  const paras = parse(current.body);
  const html = paras.map((sents, pi) => '<p data-p="' + pi + '"' + (current.bm === pi ? ' class="marked"' : '') + '>' +
    '<span class="bm" role="button" aria-label="Bookmark"><svg><use href="#i-bookmark"/></svg></span>' + sents.map((toks) =>
    '<span class="s">' + toks.map((t) => (t.w ? renderWord(t.w) : esc(t.p))).join('') + '</span>'
  ).join('') + '</p>').join('');
  textEl.innerHTML = html;
  textEl.lang = settings.script === 't' ? 'zh-Hant' : 'zh-Hans';
  applyPinyin();
}

function applyPinyin() {
  textEl.classList.toggle('nopy', !settings.pinyin);
  textEl.classList.toggle('ul', !!settings.underline);
  $('#btn-pinyin').setAttribute('aria-pressed', String(settings.pinyin));
}

function refreshKnown(key) {
  const sel = `.w[data-k="${CSS.escape(key)}"]`;
  textEl.querySelectorAll(sel).forEach((el) => {
    el.classList.toggle('known', !!known[key]);
    if (!known[key]) el.classList.remove('reveal');
  });
  updateKnownCount();
}

/* ================= views ================= */
const views = { library: $('#v-library'), compose: $('#v-compose'), reader: $('#v-reader'), vocab: $('#v-vocab'), quiz: $('#v-quiz') };
let view = 'library';

let folderId = null;   // folder being viewed in the library (null = top level)
const folderOf = (t) => (t.folder && folders.some((f) => f.id === t.folder) ? t.folder : null);

function show(v) {
  view = v;
  for (const k in views) views[k].hidden = k !== v;
  closeSheet();
  closeMover();
  setSelectMode(false);
  const top = v === 'library' && !folderId;
  $('#btn-back').hidden = top;
  $('#wordmark').hidden = !top;
  $('#btn-folder').hidden = !top;
  $('#btn-vocab').hidden = !(v === 'library' || v === 'reader');
  $('#btn-new').hidden = v !== 'library';
  $('#btn-save').hidden = v !== 'compose';
  $('#btn-pinyin').hidden = v !== 'reader';
  $('#btn-select').hidden = v !== 'reader';
  $('#btn-quiz').hidden = v !== 'reader';
  if (v !== 'quiz') quiz = null;
  updateQuizBar();
  const f = folders.find((x) => x.id === folderId);
  $('#bar-title').textContent = v === 'reader' && current ? current.title : v === 'vocab' ? 'Lookups' : v === 'quiz' ? 'Quiz' : (v === 'library' && f ? f.name : '');
  window.scrollTo(0, 0);
}

function fmtDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

const ICON_X = '<svg><use href="#i-x"/></svg>';
function disarm(except) {
  document.querySelectorAll('#lib-list .del.armed').forEach((b) => {
    if (b === except) return;
    b.classList.remove('armed'); b.innerHTML = ICON_X;
  });
}
// any click that isn't on the armed button cancels the pending delete
document.addEventListener('click', (ev) => disarm(ev.target.closest && ev.target.closest('.del.armed')), true);
function armButton(btn, onConfirm) {
  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (!btn.classList.contains('armed')) {
      btn.classList.add('armed');
      btn.textContent = 'Delete';
      setTimeout(() => disarm(), 4000);
      return;
    }
    onConfirm();
  });
}

function iconBtn(cls, icon, label) {
  const b = document.createElement('button');
  b.className = cls; b.setAttribute('aria-label', label);
  b.innerHTML = `<svg><use href="#${icon}"/></svg>`;
  return b;
}

function renderLibrary() {
  if (folderId && !folders.some((f) => f.id === folderId)) folderId = null;
  const list = $('#lib-list');
  list.innerHTML = '';
  const shownFolders = folderId ? [] : [...folders].sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const shownTexts = texts.filter((t) => folderOf(t) === folderId)
    .sort((a, b) => (b.opened || b.created) - (a.opened || a.created));
  $('#lib-empty').hidden = shownFolders.length + shownTexts.length > 0;

  for (const f of shownFolders) {
    const li = document.createElement('li');
    li.className = 'folder';
    const open = document.createElement('button');
    open.className = 'open';
    const title = document.createElement('span'); title.className = 't';
    title.innerHTML = '<span class="ico"><svg><use href="#i-folder"/></svg></span>';
    title.append(f.name);
    const meta = document.createElement('span'); meta.className = 'm';
    const n = texts.filter((t) => t.folder === f.id).length;
    meta.textContent = n + (n === 1 ? ' text' : ' texts');
    open.append(title, meta);
    open.addEventListener('click', () => { folderId = f.id; renderLibrary(); show('library'); });
    const del = iconBtn('del', 'i-x', 'Delete folder');
    // deleting a folder keeps its texts; they move back to the top level
    armButton(del, () => {
      texts.forEach((t) => { if (t.folder === f.id) t.folder = null; });
      folders = folders.filter((x) => x.id !== f.id);
      saveFolders(); saveTexts(); renderLibrary();
    });
    li.append(open, del);
    list.append(li);
  }

  for (const t of shownTexts) {
    const li = document.createElement('li');
    const open = document.createElement('button');
    open.className = 'open';
    const title = document.createElement('span'); title.className = 't'; title.lang = 'zh'; title.textContent = t.title;
    const meta = document.createElement('span'); meta.className = 'm';
    const pct = Math.round((t.pos || 0) * 100);
    meta.textContent = fmtDate(t.created) + ' · ' + Array.from(t.body.replace(/\s/g, '')).length.toLocaleString() + ' 字' + (pct > 2 ? ' · ' + pct + '%' : '');
    if (t.bm != null) meta.insertAdjacentHTML('beforeend', ' · <span class="bmk"><svg><use href="#i-bookmark"/></svg></span>');
    open.append(title, meta);
    open.addEventListener('click', () => openText(t.id));
    li.append(open);
    const mv = iconBtn('mv', 'i-more', 'Edit or move');
    mv.addEventListener('click', (ev) => { ev.stopPropagation(); openMover(t); });
    li.append(mv);
    const del = iconBtn('del', 'i-x', 'Delete');
    armButton(del, () => { texts = texts.filter((x) => x.id !== t.id); saveTexts(); renderLibrary(); });
    li.append(del);
    list.append(li);
  }
}

function newFolder() {
  if (view !== 'library' || folderId) return;
  const existing = $('#lib-list input.new-folder');
  if (existing) { existing.focus(); return; }
  const li = document.createElement('li');
  li.innerHTML = '<span class="ico" style="color:var(--fg-faint);display:inline-flex"><svg><use href="#i-folder"/></svg></span>';
  const input = document.createElement('input');
  input.className = 'new-folder'; input.placeholder = 'Folder name'; input.autocomplete = 'off';
  li.append(input);
  $('#lib-list').prepend(li);
  $('#lib-empty').hidden = true;
  let done = false;
  const finish = (keep) => {
    if (done) return; done = true;
    const name = input.value.trim();
    if (keep && name) { folders.push({ id: 'f' + Date.now().toString(36), name, created: Date.now() }); saveFolders(); }
    renderLibrary();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
  input.addEventListener('blur', () => finish(true));
  input.focus();
}

function openMover(t) {
  const box = $('#mover');
  box.innerHTML = '';
  const ed = document.createElement('button');
  ed.innerHTML = '<svg><use href="#i-edit"/></svg>';
  ed.append('Edit');
  ed.addEventListener('click', () => { closeMover(); editText(t); });
  box.append(ed);
  if (!folders.length) { box.hidden = false; $('#scrim').hidden = false; return; }
  box.append(document.createElement('hr'));
  const opts = [{ id: null, name: 'No folder' }, ...[...folders].sort((a, b) => a.name.localeCompare(b.name, 'zh'))];
  for (const f of opts) {
    const b = document.createElement('button');
    b.innerHTML = `<svg><use href="#${f.id ? 'i-folder' : 'i-x'}"/></svg>`;
    b.append(f.name);
    if (folderOf(t) === f.id) b.className = 'cur';
    b.addEventListener('click', () => { t.folder = f.id; saveTexts(); closeMover(); renderLibrary(); });
    box.append(b);
  }
  box.hidden = false;
  $('#scrim').hidden = false;
}
function closeMover() {
  $('#mover').hidden = true;
  if ($('#settings').hidden) $('#scrim').hidden = true;
}

function openText(id) {
  current = texts.find((t) => t.id === id);
  if (!current) return;
  current.opened = Date.now(); saveTexts();
  sessionTapped = new Set();
  show('reader');
  renderText();
  requestAnimationFrame(restorePosition);
}

function restorePosition() {
  if (!current) return;
  const mark = current.bm != null && textEl.querySelector(`p[data-p="${current.bm}"]`);
  if (mark) {
    window.scrollTo(0, mark.getBoundingClientRect().top + scrollY - $('#bar').offsetHeight - 16);
    return;
  }
  const max = document.documentElement.scrollHeight - innerHeight;
  window.scrollTo(0, (current.pos || 0) * max);
}

function toggleBookmark(p) {
  const i = +p.dataset.p;
  current.bm = current.bm === i ? null : i;
  saveTexts();
  textEl.querySelectorAll('p.marked').forEach((x) => x.classList.remove('marked'));
  if (current.bm != null) p.classList.add('marked');
}

let editingId = null;
function editText(t) {
  editingId = t.id;
  $('#c-title').value = t.title;
  $('#c-body').value = t.body;
  show('compose');
  growCompose();
}

function newText() {
  editingId = null;
  $('#c-title').value = '';
  $('#c-body').value = '';
  show('compose');
  growCompose();
  setTimeout(() => $('#c-body').focus(), 50);
}

// the paste box grows with its content so the page scrolls, not the box
function growCompose() {
  const ta = $('#c-body');
  ta.style.height = 'auto';
  ta.style.height = ta.scrollHeight + 'px';
}
$('#c-body').addEventListener('input', growCompose);

function saveCompose() {
  const body = $('#c-body').value.trim();
  if (!body) { show('library'); return; }
  let title = $('#c-title').value.trim();
  if (!title) title = Array.from(body.split('\n')[0].trim()).slice(0, 24).join('');
  const old = editingId && texts.find((x) => x.id === editingId);
  editingId = null;
  if (old) {
    if (old.body !== body) {
      const paras = body.split(/\n+/).filter((l) => l.trim()).length;
      if (old.bm != null && old.bm >= paras) old.bm = null;
    }
    old.title = title; old.body = body;
    saveTexts(); renderLibrary(); openText(old.id);
    return;
  }
  const t = { id: Date.now().toString(36), title, body, created: Date.now(), pos: 0, folder: folderId };
  texts.push(t); saveTexts();
  renderLibrary();
  openText(t.id);
}

/* ================= sheet / lookup ================= */
const sheet = $('#sheet');
let tap = null; // { el, surface, idx, levels:[{start,len,s}], li }

function levelsFor(surface, idx) {
  const chars = Array.from(surface);
  const out = [{ start: 0, len: chars.length, s: surface }];
  const seen = new Set([surface]);
  const subs = [];
  for (let a = 0; a < chars.length; a++) {
    for (let b = a + 1; b <= chars.length; b++) {
      if (b - a === chars.length) continue;
      const s = chars.slice(a, b).join('');
      if (b - a > 1 && !dict.index.has(s)) continue;
      if (seen.has(s)) continue;
      seen.add(s);
      subs.push({ start: a, len: b - a, s, has: a <= idx && idx < b });
    }
  }
  // sub-words containing the tapped character first (longest first), then the rest
  subs.sort((x, y) => (y.len - x.len) || (x.start - y.start));
  return out.concat(subs);
}

function openWord(el, idx) {
  const surface = el.dataset.s;
  if (tap && tap.el === el) {
    // tapping the same word again steps down to smaller units containing the tapped char
    const cands = tap.levels.map((l, i) => i).filter((i) => i > tap.li && tap.levels[i].start <= idx && idx < tap.levels[i].start + tap.levels[i].len);
    tap.li = cands.length ? cands[0] : 0;
  } else {
    clearHighlight();
    tap = { el, surface, idx, levels: levelsFor(surface, idx), li: 0, counted: new Set() };
    countTap(el);
  }
  renderSheet();
}

// open the sheet for a word that isn't in the text (from the lookups list)
function openEntry(word) {
  clearHighlight();
  tap = { el: null, surface: word, idx: 0, levels: levelsFor(word, 0), li: 0, counted: new Set(), noCount: true };
  renderSheet();
}

// every lookup is counted once per opened entry, for the word and any part of it you step down to
function countLookup(word) {
  if (!tap || tap.noCount || tap.counted.has(word)) return;
  tap.counted.add(word);
  const e = pick(word);
  const k = e ? keyOf(e, word) : word;
  if (!e) return;
  const now = Date.now();
  const r = lookups[k] || (lookups[k] = { n: 0, first: now });
  r.n++; r.last = now;
  // a Traditional surface says which word it is (发 could be 發 or 髮)
  if (word !== e.s) r.t = e.t; else delete r.t;
  if (current) {
    if (!r.x) r.x = [];
    if (!r.x.includes(current.id)) r.x.push(current.id);
  }
  saveLookups();
  noteSessionWord(k);
}

function countTap(el) {
  const k = el.dataset.k;
  if (!k || !known[k]) return;
  // being forced to look up a "known" word brings its pinyin back
  textEl.querySelectorAll(`.w[data-k="${CSS.escape(k)}"]`).forEach((x) => x.classList.add('reveal'));
  if (sessionTapped.has(k)) return;
  sessionTapped.add(k);
  known[k].t = (known[k].t || 0) + 1;
  if (known[k].t >= 3) { delete known[k]; refreshKnown(k); }
  saveKnown();
}

function clearHighlight() {
  textEl.querySelectorAll('.c.hl').forEach((c) => c.classList.remove('hl', 'hl-a', 'hl-z'));
}

function fmtDef(d, script) {
  // "trad|simp[pin1 yin1]" or "word[pin1 yin1]" cross-references
  let out = '';
  let last = 0;
  const re = /([^\s\[\]|,;:()]+)(?:\|([^\s\[\]|,;:()]+))?\[([A-Za-z0-9: ,·]+)\]/g;
  let m;
  while ((m = re.exec(d))) {
    out += esc(d.slice(last, m.index));
    const form = m[2] ? (script === 't' ? m[1] : m[2]) : m[1];
    out += `<span class="ref" lang="${script === 't' ? 'zh-Hant' : 'zh-Hans'}">${esc(form)}</span> <span class="rp">${esc(pinyin(m[3]))}</span>`;
    last = re.lastIndex;
  }
  out += esc(d.slice(last)).replace(/\[((?:[A-Za-z:]+[1-5] ?)+)\]/g, (_, py) => `<span class="rp">${esc(pinyin(py.trim()))}</span>`);
  // bare simp|trad mentions like "CL:個|个"
  return out.replace(/([\u3400-\u9fff]+)\|([\u3400-\u9fff]+)/g, (_, t, s) => (script === 't' ? t : s));
}

function renderSheet() {
  const lv = tap.levels[tap.li];
  countLookup(lv.s);
  clearHighlight();
  if (tap.el) tap.el.querySelectorAll('.c').forEach((c) => {
    const i = +c.dataset.c;
    if (i >= lv.start && i < lv.start + lv.len) {
      c.classList.add('hl');
      if (i === lv.start) c.classList.add('hl-a');
      if (i === lv.start + lv.len - 1) c.classList.add('hl-z');
    }
  });

  const script = settings.script;
  const list = lookup(lv.s);
  const best = pick(lv.s);
  // most likely reading first, then the rest, deduplicated by reading + form
  const ordered = best ? [best, ...list.filter((e) => e !== best)] : [];
  const body = $('#sheet-body');
  const zhLang = script === 't' ? 'zh-Hant' : 'zh-Hans';
  const altLang = script === 't' ? 'zh-Hans' : 'zh-Hant';
  const head = best ? formFor(best, lv.s, script) : lv.s;
  // the other script's form(s), e.g. 发 → 發 / 髮
  const alts = [...new Set(ordered.map((e) => (script === 't' ? e.s : e.t)))].filter((a) => a !== head);
  let html = `<div class="hw"><span class="zh" lang="${zhLang}">${esc(head)}</span>` +
    (alts.length ? `<span class="zh alt" lang="${altLang}">(${alts.map(esc).join(' / ')})</span>` : '') + '</div>';
  if (!ordered.length) html += '<div class="none">—</div>';
  html += ordered.slice(0, 8).map((e) => {
    const defs = e.d.split('/');
    return `<div class="entry"><div class="py">${esc(pinyin(e.p))}</div>` +
      `<ol class="defs${defs.length === 1 ? ' one' : ''}">` + defs.map((d) => `<li>${fmtDef(d, script)}</li>`).join('') + '</ol></div>';
  }).join('');
  body.innerHTML = html;

  // step-down chips
  const lvBox = $('#sheet-levels');
  lvBox.innerHTML = '';
  if (tap.levels.length > 1) {
    tap.levels.forEach((l, i) => {
      const b = document.createElement('button');
      const e = pick(l.s);
      b.lang = zhLang;
      b.textContent = formFor(e, l.s, script);
      if (i === tap.li) b.className = 'cur';
      b.addEventListener('click', () => { tap.li = i; renderSheet(); });
      lvBox.append(b);
    });
  }

  updateKnownBtn();
  sheet.hidden = false;
  $('#sheet-inner').scrollTop = 0;
  if (tap.el) ensureVisible(tap.el);
}

function levelKey() {
  const lv = tap.levels[tap.li];
  const e = pick(lv.s);
  return e ? keyOf(e, lv.s) : null;
}

function updateKnownBtn() {
  const btn = $('#sheet-known');
  const k = levelKey();
  btn.disabled = !k;
  btn.classList.toggle('on', !!(k && known[k]));
  btn.classList.toggle('shaky', !!(k && known[k] && known[k].t));
  btn.setAttribute('aria-pressed', String(!!(k && known[k])));
}

function toggleKnown(k) {
  if (!k) return;
  if (known[k]) delete known[k];
  else known[k] = { t: 0, at: Date.now() };
  saveKnown();
  refreshKnown(k);
}

function ensureVisible(el) {
  const r = el.getBoundingClientRect();
  const sh = $('#sheet-inner').getBoundingClientRect();
  const top = sh.top || innerHeight * 0.5;
  if (r.bottom > top - 12) window.scrollBy({ top: r.bottom - top + innerHeight * 0.12, behavior: 'smooth' });
}

function closeSheet() {
  sheet.hidden = true;
  clearHighlight();
  tap = null;
}

/* ================= text interaction ================= */
let press = null;
let suppressClick = false;

textEl.addEventListener('pointerdown', (ev) => {
  if (selectMode || ev.button > 0) return;
  const w = ev.target.closest('.w[data-k]');
  if (!w) return;
  const x = ev.clientX, y = ev.clientY;
  press = {
    w, x, y,
    timer: setTimeout(() => {
      // long-press: toggle known for the whole word
      suppressClick = true;
      const k = w.dataset.k;
      toggleKnown(k);
      if (!known[k]) w.classList.add('reveal');
      w.classList.remove('pulse'); void w.offsetWidth; w.classList.add('pulse');
      if (tap && !sheet.hidden) updateKnownBtn();
      press = null;
    }, 480),
  };
});
const cancelPress = () => { if (press) { clearTimeout(press.timer); press = null; } };
textEl.addEventListener('pointermove', (ev) => {
  if (press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > 10) cancelPress();
});
textEl.addEventListener('pointerup', cancelPress);
textEl.addEventListener('pointercancel', cancelPress);
textEl.addEventListener('contextmenu', (ev) => { if (!selectMode) ev.preventDefault(); });

textEl.addEventListener('click', (ev) => {
  if (suppressClick) { suppressClick = false; return; }
  const bm = ev.target.closest('.bm');
  if (bm) { toggleBookmark(bm.parentElement); return; }
  if (selectMode) { selectAt(ev); return; }
  const w = ev.target.closest('.w');
  if (!w) { closeSheet(); return; }
  const c = ev.target.closest('.c');
  openWord(w, c ? +c.dataset.c : 0);
});

document.addEventListener('click', (ev) => {
  if (sheet.hidden) return;
  // a click on a chip re-renders the sheet, which detaches the clicked element
  if (!ev.target.isConnected || ev.target.closest('#sheet, #text, #bar, #settings, #vocab-list')) return;
  closeSheet();
});

/* ---------- select mode: tap a sentence to select it for the system Translate menu ---------- */
let selectMode = false;
let lastSel = null;
function setSelectMode(on) {
  selectMode = on;
  document.body.classList.toggle('select', on);
  $('#btn-select').setAttribute('aria-pressed', String(on));
  if (on) closeSheet();
  else { const s = getSelection(); if (s) s.removeAllRanges(); }
  lastSel = null;
}
function selectAt(ev) {
  const s = ev.target.closest('.s');
  if (!s) return;
  const sel = getSelection();
  const target = lastSel === s ? s.parentElement : s;   // second tap → whole paragraph
  const range = document.createRange();
  range.selectNodeContents(target);
  sel.removeAllRanges();
  sel.addRange(range);
  lastSel = lastSel === s ? null : s;
}

/* ================= settings ================= */
function applySettings() {
  const root = document.documentElement;
  if (settings.theme === 'dark') root.dataset.theme = 'dark'; else delete root.dataset.theme;
  document.querySelector('meta[name="theme-color"]').content = settings.theme === 'dark' ? '#2b2926' : '#f6f1e8';
  root.style.setProperty('--size', settings.size + 'px');
  root.style.setProperty('--leading', settings.leading);
  document.querySelectorAll('#settings [data-theme]').forEach((b) => b.classList.toggle('on', b.dataset.theme === settings.theme));
  document.querySelectorAll('#settings [data-script]').forEach((b) => b.classList.toggle('on', b.dataset.script === settings.script));
  $('#s-underline').setAttribute('aria-checked', String(!!settings.underline));
  textEl.classList.toggle('ul', !!settings.underline);
  $('#s-size').value = settings.size;
  $('#s-leading').value = settings.leading;
  $('#s-quiz').value = settings.quizAfter;
  $('#s-quiz-label').textContent = settings.quizAfter ? `Quiz after ${settings.quizAfter}` : 'Quiz prompt off';
}

function updateKnownCount() {}

function toggleSettings(force) {
  const open = force != null ? force : $('#settings').hidden;
  $('#settings').hidden = !open;
  $('#scrim').hidden = !open;
  if (open) updateKnownCount();
}

$('#btn-settings').addEventListener('click', () => toggleSettings());
$('#scrim').addEventListener('click', () => { toggleSettings(false); closeMover(); });
document.querySelectorAll('#settings [data-theme]').forEach((b) => b.addEventListener('click', () => {
  settings.theme = b.dataset.theme; saveSettings(); applySettings();
}));
document.querySelectorAll('#settings [data-script]').forEach((b) => b.addEventListener('click', () => {
  if (settings.script === b.dataset.script) return;
  settings.script = b.dataset.script; saveSettings(); applySettings();
  if (view === 'reader') { const y = scrollY; closeSheet(); renderText(); window.scrollTo(0, y); }
}));
$('#s-underline').addEventListener('click', () => { settings.underline = !settings.underline; saveSettings(); applySettings(); });
$('#s-size').addEventListener('input', (e) => { settings.size = +e.target.value; applySettings(); });
$('#s-leading').addEventListener('input', (e) => { settings.leading = +e.target.value; applySettings(); });
$('#s-size').addEventListener('change', saveSettings);
$('#s-leading').addEventListener('change', saveSettings);
$('#s-quiz').addEventListener('input', (e) => { settings.quizAfter = +e.target.value; applySettings(); updateQuizBar(); });
$('#s-quiz').addEventListener('change', saveSettings);

/* ---------- export / import: known words, lookups, cards, texts, folders ---------- */
// resolves to false only when the share sheet was cancelled
async function saveFile(text, name, type) {
  const blob = new Blob([text], { type });
  const file = new File([blob], name, { type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return true;
}
$('#btn-export').addEventListener('click', () => {
  const data = JSON.stringify({ app: 'chinese-reader', version: 4, exported: new Date().toISOString(), known, folders, texts, lookups, cards });
  const name = 'reader-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  saveFile(data, name, 'application/json');
});
$('#btn-import').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    // merges: nothing already on this device is overwritten
    const incoming = data.known || (data.texts ? {} : data);
    let words = 0, added = 0;
    for (const k in incoming) {
      if (!k || known[k]) continue;
      known[k] = { t: 0, at: Date.now(), ...(typeof incoming[k] === 'object' ? incoming[k] : {}) };
      words++;
    }
    for (const fo of Array.isArray(data.folders) ? data.folders : []) {
      if (fo && fo.id && fo.name && !folders.some((x) => x.id === fo.id)) folders.push(fo);
    }
    for (const t of Array.isArray(data.texts) ? data.texts : []) {
      if (t && t.id && typeof t.body === 'string' && !texts.some((x) => x.id === t.id)) { texts.push(t); added++; }
    }
    if (data.lookups && typeof data.lookups === 'object') {
      for (const k in data.lookups) {
        const a = lookups[k], b = data.lookups[k];
        if (!b || typeof b.n !== 'number') continue;
        // keep the higher count when both devices have one
        const x = [...new Set([...((a && a.x) || []), ...(Array.isArray(b.x) ? b.x : [])])];
        if (!a || b.n > a.n) lookups[k] = { ...a, ...b, first: Math.min(b.first || Date.now(), (a && a.first) || Infinity) };
        if (x.length) lookups[k].x = x;
      }
      saveLookups();
    }
    if (data.cards && typeof data.cards === 'object') {
      for (const k in data.cards) {
        const b = data.cards[k];
        // keep whichever device reviewed the word last
        if (validCard(b) && (!cards[k] || b.last > cards[k].last)) cards[k] = b;
      }
      saveCards();
    }
    saveKnown(); saveFolders(); saveTexts(); updateKnownCount();
    if (view === 'reader') renderText(); else if (view === 'vocab') renderVocab(); else renderLibrary();
    toast(`${words.toLocaleString()} words · ${added} texts added`);
  } catch (err) { toast('Could not read that file'); }
});

/* ================= lookups list ================= */
let vocabSort = 'count';
function renderVocab() {
  const list = $('#vocab-list');
  list.innerHTML = '';
  const keys = Object.keys(lookups).sort(vocabSort === 'count'
    ? (a, b) => (lookups[b].n - lookups[a].n) || (lookups[b].last - lookups[a].last)
    : (a, b) => lookups[b].last - lookups[a].last);
  document.querySelectorAll('#vocab-sort button').forEach((b) => b.classList.toggle('on', b.dataset.sort === vocabSort));
  renderVocabActions(keys.length);
  if (!keys.length) { list.innerHTML = '<li class="vocab-empty" style="border:0">Words you tap while reading show up here.</li>'; return; }
  const zhLang = settings.script === 't' ? 'zh-Hant' : 'zh-Hans';
  for (const k of keys) {
    const e = pick(k);
    const li = document.createElement('li');
    const b = document.createElement('button');
    const zh = document.createElement('span'); zh.className = 'zh'; zh.lang = zhLang; zh.textContent = e ? (settings.script === 't' ? e.t : e.s) : k;
    const py = document.createElement('span'); py.className = 'py'; py.textContent = e ? pinyin(e.p) : '';
    const gl = document.createElement('span'); gl.className = 'gl'; gl.textContent = e ? e.d.split('/')[0] : '';
    const n = document.createElement('span'); n.className = 'n'; n.textContent = lookups[k].n;
    if (known[k]) n.insertAdjacentHTML('beforeend', '<span class="k"><svg><use href="#i-check"/></svg></span>');
    b.append(zh, py, gl, n);
    b.addEventListener('click', () => openEntry(k));
    li.append(b);
    list.append(li);
  }
}
let vocabReturn = null;   // scroll position of the reader when Lookups was opened from it
$('#btn-vocab').addEventListener('click', () => {
  if (!dict.ready) return;
  vocabReturn = view === 'reader' && current ? scrollY : null;
  if (vocabReturn == null) current = null;
  show('vocab'); renderVocab();
});
document.querySelectorAll('#vocab-sort button').forEach((b) => b.addEventListener('click', () => { vocabSort = b.dataset.sort; renderVocab(); }));

/* ================= flashcards ================= */
/* ---------- card content ---------- */
// joined like a dictionary headword: yi4 gong1 → yìgōng, Xi1 an1 → Xī'ān
function joinedPinyin(p) {
  let out = '';
  for (const syl of p.split(' ')) {
    const s = syl === 'r5' ? 'r' : syllable(syl);
    if (!out) out = s;
    else if (!/^[a-zü:]+[1-5]$/.test(syl)) out += (/^[A-Z]/.test(syl) || /[,，]$/.test(out) ? ' ' : '') + s;
    else out += (/^[aoe]/.test(syl) && /\p{L}$/u.test(out) ? "'" : '') + s;
  }
  return out;
}

// Everything a card shows: the likeliest reading first, then the word's other readings. A word looked up
// in Simplified may stand for several Traditional ones, so entries with a different form carry it.
function cardFor(k) {
  const trad = lookups[k] && lookups[k].t;
  const main = pick(trad || k);
  if (!main) return null;
  const others = lookup(k).filter((e) => e !== main && e.s === main.s && (!trad || e.t === main.t) &&
    !e.d.split('/').every((d) => LOW_VALUE.test(d) || /^unofficial variant of |\(surname\)$/.test(d)));
  return {
    k, t: main.t, s: main.s,
    entries: [main, ...others].map((e) => ({ t: e.t === main.t ? '' : e.t, py: joinedPinyin(e.p), defs: e.d.split('/') })),
  };
}

/* ---------- scheduling ---------- */
// FSRS-6 in whole days: the drill inside a quiz takes the place of same-day learning steps.
let scheduler = null;
if (window.FSRS) {
  window.FSRS.DefaultScheduler({ version: 'FSRS-6', desiredRetention: 0.9, enableShortTerm: false })
    .then((s) => { scheduler = s; }).catch(() => {});
}
const validCard = (c) => !!c && ['s', 'd', 'due', 'last'].every((f) => Number.isFinite(c[f]));

function rateCard(k, grade) {
  if (!scheduler) return;
  const now = new Date();
  const c = cards[k];
  const card = scheduler.newCard({ now });
  if (validCard(c)) {
    Object.assign(card, {
      stability: c.s, difficulty: c.d, dueAt: new Date(c.due), lastReviewAt: new Date(Math.min(c.last, +now)),
      state: window.FSRS.State.Review, scheduleStatus: 'review', reps: c.r || 1, lapses: c.l || 0, scheduledDays: c.i || 0,
    });
  }
  const n = scheduler.review({ card, grade, now }).card;
  cards[k] = { s: n.stability, d: n.difficulty, due: +n.dueAt, last: +now, r: n.reps, l: n.lapses, i: n.scheduledDays };
  saveCards();
}

/* ---------- which words to quiz ---------- */
const NEW_PER_REVIEW = 20;
const shuffle = (a) => {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const dueTime = (k) => (cards[k] ? cards[k].due : 0);

function reviewWords() {
  const end = new Date().setHours(23, 59, 59, 999);
  const all = Object.keys(lookups).filter((k) => pick(k));
  const due = all.filter((k) => cards[k] && cards[k].due <= end).sort((a, b) => cards[a].due - cards[b].due);
  const fresh = all.filter((k) => !cards[k]).sort((a, b) => lookups[b].n - lookups[a].n || lookups[b].last - lookups[a].last);
  return due.concat(fresh.slice(0, NEW_PER_REVIEW));
}

// Looked-up words that appear in the open text, plus smaller words looked up inside its words.
function storyWords() {
  const found = new Set();
  for (const sents of parse(current.body)) for (const toks of sents) for (const t of toks) {
    if (!t.w) continue;
    const k = keyOf(pick(t.w), t.w);
    if (lookups[k]) found.add(k);
  }
  for (const k in lookups) if ((lookups[k].x || []).includes(current.id) && pick(k)) found.add(k);
  // new and overdue words first
  return shuffle([...found]).sort((a, b) => dueTime(a) - dueTime(b));
}

/* ---------- the prompt while reading ---------- */
function noteSessionWord(k) {
  if (view !== 'reader' || !current) return;
  if (!session || session.id !== current.id) session = { id: current.id, words: [] };
  if (!session.words.includes(k)) session.words.push(k);
  saveSession();
  updateQuizBar();
}
function updateQuizBar() {
  const n = session && current && session.id === current.id ? session.words.length : 0;
  const on = view === 'reader' && dict.ready && settings.quizAfter > 0 && n >= settings.quizAfter;
  $('#quiz-bar').hidden = !on;
  if (on) $('#quiz-start').textContent = n === 1 ? 'Quiz this word?' : `Quiz these ${n} words?`;
}
$('#quiz-start').addEventListener('click', () => startQuiz(shuffle([...session.words])));
$('#quiz-dismiss').addEventListener('click', () => { session = null; saveSession(); updateQuizBar(); });
$('#btn-quiz').addEventListener('click', () => {
  if (!dict.ready) return;
  const words = storyWords();
  if (words.length) startQuiz(words);
  else toast('Look up some words in this text first');
});

/* ---------- the quiz ---------- */
let quiz = null;   // { queue, total, rated, missed, shown, from, y }

function startQuiz(words) {
  const queue = words.filter((k) => cardFor(k));
  if (!queue.length) return;
  const from = view, y = scrollY;
  show('quiz');
  quiz = { queue, total: queue.length, rated: new Set(), missed: new Set(), shown: false, from, y };
  renderQuiz();
}

function endQuiz() {
  const { from, y } = quiz;
  show(from);
  if (from === 'vocab') renderVocab();
  window.scrollTo(0, y);
}

function renderQuiz() {
  const box = $('#v-quiz');
  if (document.activeElement) document.activeElement.blur();
  if (!quiz.queue.length) { renderQuizEnd(box); return; }
  const c = cardFor(quiz.queue[0]);
  let html = `<div class="q-count">${quiz.queue.length} left</div>` +
    `<div class="q-front${Array.from(c.t).length > 5 ? ' long' : ''}"><div lang="zh-Hant">${esc(c.t)}</div><div lang="zh-Hans">${esc(c.s)}</div></div>`;
  if (quiz.shown) {
    html += '<div class="q-back">' + c.entries.map((e) => `<div class="entry"><div class="py">${e.t ? `<span class="ref" lang="zh-Hant">${esc(e.t)}</span> ` : ''}${esc(e.py)}</div>` +
      `<ol class="defs${e.defs.length === 1 ? ' one' : ''}">` + e.defs.map((d) => `<li>${fmtDef(d, settings.script)}</li>`).join('') + '</ol></div>').join('') + '</div>';
  }
  html += '<div class="q-actions"><div>' + (quiz.shown
    ? ['Again', 'Hard', 'Good', 'Easy'].map((l, i) => `<button data-grade="${i + 1}">${l}</button>`).join('')
    : '<button data-show>Show answer</button>') + '</div></div>';
  box.innerHTML = html;
  window.scrollTo(0, 0);
}

function renderQuizEnd(box) {
  const missed = [...quiz.missed].map(cardFor);
  box.innerHTML = `<div class="q-done">${quiz.total === 1 ? '1 word' : quiz.total + ' words'} done</div>` +
    (missed.length ? '<p class="q-sub">Took more than one try</p><ul class="q-missed">' + missed.map((c) =>
      `<li><span class="zh" lang="${settings.script === 't' ? 'zh-Hant' : 'zh-Hans'}">${esc(settings.script === 't' ? c.t : c.s)}</span>` +
      `<span class="py">${esc(c.entries[0].py)}</span><span class="gl">${fmtDef(c.entries[0].defs[0], settings.script)}</span></li>`).join('') + '</ul>' : '') +
    `<div class="q-actions"><div><button data-end>${quiz.from === 'reader' ? 'Back to reading' : 'Done'}</button></div></div>`;
  window.scrollTo(0, 0);
}

function answerQuiz(grade) {
  const k = quiz.queue.shift();
  // later tries in the same quiz are practice; only the first says how well the word was remembered
  if (!quiz.rated.has(k)) { quiz.rated.add(k); rateCard(k, grade); }
  if (grade === 1) {
    quiz.missed.add(k);
    quiz.queue.splice(Math.min(4, quiz.queue.length), 0, k);
  } else if (session && session.words.includes(k)) {
    session.words = session.words.filter((w) => w !== k);
    saveSession();
  }
  quiz.shown = false;
  renderQuiz();
}

$('#v-quiz').addEventListener('click', (ev) => {
  if (!quiz) return;
  const b = ev.target.closest('button');
  if (b && b.dataset.grade) answerQuiz(+b.dataset.grade);
  else if (b && 'end' in b.dataset) endQuiz();
  else if (!quiz.shown && quiz.queue.length) { quiz.shown = true; renderQuiz(); }
});
document.addEventListener('keydown', (ev) => {
  if (view !== 'quiz' || !quiz || ev.repeat || ev.metaKey || ev.ctrlKey || ev.altKey || !$('#settings').hidden) return;
  if (ev.target.closest && ev.target.closest('button, input')) return;
  const go = ev.key === ' ' || ev.key === 'Enter';
  if (!go && !/^[1-4]$/.test(ev.key)) return;
  ev.preventDefault();
  if (!quiz.queue.length) { if (go) endQuiz(); }
  else if (!quiz.shown) { if (go) { quiz.shown = true; renderQuiz(); } }
  else answerQuiz(go ? 3 : +ev.key);
});

/* ---------- lookups page: review and Anki export ---------- */
function renderVocabActions(count) {
  $('#vocab-actions').hidden = !count;
  if (!count) return;
  const n = reviewWords().length;
  $('#btn-review').disabled = !n;
  $('#btn-review').textContent = n ? `Review ${n}` : 'Nothing to review';
}
$('#btn-review').addEventListener('click', () => startQuiz(shuffle(reviewWords())));

// plain-text definitions: "彈幕|弹幕[dan4 mu4]" → "彈幕|弹幕 (dànmù)"
const ankiEsc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const ankiDef = (d) => ankiEsc(d.replace(/\bpr\. \[([A-Za-z: ]+[1-5])\]/g, (_, p) => 'pr. ' + joinedPinyin(p)).replace(/\s?\[((?:[A-Za-z:]+[1-5]?[ ,·]*)+)\]/g, (_, p) => ` (${joinedPinyin(p.trim())})`));
function ankiRow(c) {
  const list = (defs) => (defs.length === 1 ? ankiDef(defs[0]) : defs.map((d, i) => `${i + 1}. ${ankiDef(d)}`).join('<br>'));
  const english = c.entries.length === 1 ? list(c.entries[0].defs)
    : c.entries.map((e) => `[${ankiEsc(e.t ? e.t + ' ' + e.py : e.py)}]<br>${list(e.defs)}`).join('<br><br>');
  const py = [...new Set(c.entries.map((e) => e.py))].join(' / ');
  return [ankiEsc(c.t), ankiEsc(c.s), ankiEsc(py), english].map((f) => `"${f.replace(/"/g, '""')}"`).join('\t');
}
async function exportAnki(keys) {
  const head = ['#separator:tab', '#html:true', '#if matches:keep current',
    '#columns:Character (Traditional)\tCharacter (Simplified)\tPinyin\tEnglish'];
  const ok = await saveFile(head.concat(keys.map((k) => ankiRow(cardFor(k)))).join('\n') + '\n',
    'reader-anki-' + new Date().toISOString().slice(0, 10) + '.txt', 'text/plain');
  if (!ok) return;
  keys.forEach((k) => { lookups[k].a = 1; });
  saveLookups();
}
$('#btn-anki').addEventListener('click', () => {
  const all = Object.keys(lookups).filter((k) => cardFor(k)).sort((a, b) => lookups[a].first - lookups[b].first);
  const fresh = all.filter((k) => !lookups[k].a);
  const box = $('#mover');
  box.innerHTML = '';
  const add = (label, keys) => {
    const b = document.createElement('button');
    b.innerHTML = '<svg><use href="#i-up"/></svg>';
    b.append(`${label} (${keys.length.toLocaleString()})`);
    b.addEventListener('click', () => { closeMover(); exportAnki(keys); });
    box.append(b);
  };
  if (fresh.length && fresh.length < all.length) add('New since last export', fresh);
  add('All lookups', all);
  box.insertAdjacentHTML('beforeend', '<p class="note">In Anki, choose your note type and check that Existing notes is set to Preserve. Notes you already have stay as they are.</p>');
  box.hidden = false;
  $('#scrim').hidden = false;
});

/* ================= bar ================= */
$('#btn-back').addEventListener('click', () => {
  if (view === 'compose' && $('#c-body').value.trim()) { saveCompose(); return; }
  if (view === 'compose') editingId = null;
  if (view === 'quiz') { endQuiz(); return; }
  if (view === 'vocab' && vocabReturn != null && current) {
    const y = vocabReturn; vocabReturn = null;
    show('reader'); renderText(); window.scrollTo(0, y);
    return;
  }
  if (view === 'library') folderId = null;
  else if (view === 'vocab') folderId = null;
  else if (current) folderId = folderOf(current);
  current = null; renderLibrary(); show('library');
});
$('#btn-folder').addEventListener('click', newFolder);
$('#btn-new').addEventListener('click', newText);
$('#lib-empty').addEventListener('click', newText);
$('#btn-save').addEventListener('click', saveCompose);
$('#btn-pinyin').addEventListener('click', () => { settings.pinyin = !settings.pinyin; saveSettings(); applyPinyin(); });
$('#btn-select').addEventListener('click', () => setSelectMode(!selectMode));
$('#sheet-known').addEventListener('click', () => { toggleKnown(levelKey()); updateKnownBtn(); if (view === 'vocab') renderVocab(); });

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') { if (!$('#mover').hidden) closeMover(); else if (!$('#settings').hidden) toggleSettings(false); else if (!sheet.hidden) closeSheet(); else if (selectMode) setSelectMode(false); }
  if (view === 'compose' && ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) saveCompose();
});

let scrollSave;
addEventListener('scroll', () => {
  document.body.classList.toggle('scrolled', scrollY > 4);
  if (view !== 'reader' || !current) return;
  clearTimeout(scrollSave);
  scrollSave = setTimeout(() => {
    if (view !== 'reader' || !current) return;   // left the text before the timer fired
    const max = document.documentElement.scrollHeight - innerHeight;
    current.pos = max > 0 ? Math.min(1, scrollY / max) : 0;
    saveTexts();
  }, 300);
}, { passive: true });

/* ================= boot ================= */
const SAMPLE = {
  title: '故乡（节选）',
  body: '我冒了严寒，回到相隔二千余里，别了二十余年的故乡去。\n时候既然是深冬；渐近故乡时，天气又阴晦了，冷风吹进船舱中，呜呜的响，从篷隙向外一望，苍黄的天底下，远近横着几个萧索的荒村，没有一些活气。我的心禁不住悲凉起来了。\n阿！这不是我二十年来时时记得的故乡？\n我所记得的故乡全不如此。我的故乡好得多了。但要我记起他的美丽，说出他的佳处来，却又没有影像，没有言辞了。仿佛也就如此。于是我自己解释说：故乡本也如此，——虽然没有进步，也未必有如我所感的悲凉，这只是我自己心情的改变罢了，因为我这次回乡，本没有什么好心绪。',
};

applySettings();
applyPinyin();
if (!store.get('seeded', false) && texts.length === 0) {
  texts.push({ id: 'sample', title: SAMPLE.title, body: SAMPLE.body, created: Date.now(), pos: 0 });
  saveTexts(); store.set('seeded', true);
}
renderLibrary();
show('library');

// The dictionary is ~9 MB. Retry a few times on a flaky connection, and again
// whenever the app comes back online or to the foreground.
let dictLoading = false;
async function ensureDict() {
  if (dict.ready || dictLoading) return;
  dictLoading = true;
  $('#loading').classList.remove('done');
  for (const wait of [0, 1500, 4000, 8000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      dict.entries.length = 0; dict.index.clear();
      await loadDict();
      break;
    } catch (e) { /* try again */ }
  }
  dictLoading = false;
  $('#loading').classList.add('done');
  if (!dict.ready) { toast('Dictionary failed to load. It will retry when you reconnect.'); return; }
  if (view === 'reader') { renderText(); restorePosition(); updateQuizBar(); }
}
ensureDict();
addEventListener('online', ensureDict);
document.addEventListener('visibilitychange', () => { if (!document.hidden) ensureDict(); });

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
