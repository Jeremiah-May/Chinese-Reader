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
  { theme: 'light', size: 22, leading: 2.2, script: 's', pinyin: true, underline: false, sound: true, quizAfter: 10 },
  store.get('settings', {})
);
let texts = store.get('texts', []);          // [{id, title, body, created, pos, folder, bm, opened,
                                             //   names: see findNames, at: see PARTS}]
let known = store.get('known', {});          // { simplifiedWord: { t: shakyTaps, at: timestamp } }
let folders = store.get('folders', []);      // [{id, name, created}]
let lookups = store.get('lookups', {});      /* { simplifiedWord: { n: count, first: ts, last: ts,
                                                t: Traditional form if looked up that way, x: [text ids], a: exported to Anki } } */
let cards = store.get('cards', {});          // { simplifiedWord: FSRS state }, only for words that have been quizzed
let gone = Object.assign({ texts: {}, folders: {}, known: {} }, store.get('gone', {}));   // deletions, { id or word: timestamp }
let session = store.get('session', null);    // { id: text id, words: [] } looked up since the last quiz

const saveSettings = () => store.set('settings', settings);
const saveTexts = () => store.set('texts', texts);
const saveKnown = () => store.set('known', known);
const saveFolders = () => store.set('folders', folders);
const saveLookups = () => store.set('lookups', lookups);
const saveCards = () => store.set('cards', cards);
const saveGone = () => store.set('gone', gone);
const saveSession = () => store.set('session', session);

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

/* ================= helpers ================= */
const $ = (s) => document.querySelector(s);
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const HAN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3007\u{20000}-\u{2fa1f}]/u;
const isHan = (ch) => HAN.test(ch);

let toastTimer;
function toast(msg, action, onAction) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action;
    b.addEventListener('click', () => { t.hidden = true; onAction(); });
    t.append(b);
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, action ? 8000 : 1600);
}

/* ================= change times ================= */
// Each part of a text records when it last changed (t.at[part]), so an import can keep the newer side
// of each part. `kept` has no fields: it marks a deleted text that was restored.
// `names` is merged name by name instead.
const PARTS = { body: ['title', 'body'], folder: ['folder'], bm: ['bm'], pos: ['pos'], names: [], kept: [] };
const touch = (t, part) => { t.at = { ...t.at, [part]: Date.now() }; };
const changedAt = (t, part) => {
  const at = t.at && t.at[part];
  if (Number.isFinite(at)) return at;
  // texts from before change times existed only know when they were last opened
  return part === 'pos' && Number.isFinite(t.opened) ? t.opened : 0;
};
const lastChange = (t) => Math.max(...Object.keys(PARTS).map((part) => changedAt(t, part)));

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
// `names` (a Map) holds the text's names, which beat ordinary words.
function segmentHan(chars, names) {
  const n = chars.length;
  const best = new Array(n + 1);
  best[n] = { c: 0, q: 0, len: 0 };
  const cap = dict.maxLen;
  for (let i = n - 1; i >= 0; i--) {
    let b = null, s = '';
    for (let L = 1; L <= cap && i + L <= n; L++) {
      s += chars[i + L - 1];
      const name = names && names.has(s);
      if (L > 1 && !name && !dict.index.has(s)) continue;
      const nx = best[i + L];
      const c = nx.c + (name ? 0.4 : 1), q = nx.q + (L === 1 ? 1 : 0);
      if (!b || c < b.c || (c === b.c && q < b.q)) b = { c, q, len: L };
    }
    best[i] = b;
  }
  const out = [];
  for (let i = 0; i < n; i += best[i].len) out.push(chars.slice(i, i + best[i].len).join(''));
  return out;
}

/* ================= names ================= */
// People's names aren't in the dictionary. A likely one is a surname plus one or two characters that
// either comes up again in the text or sits beside a title (记者, 先生). Transliterated foreign names are
// spotted by the characters they are spelled with. Mistakes are corrected per text: t.names[name] = { on, at }.
const SURNAMES = new Set('王李张刘陈杨赵黄周吴徐孙胡朱高林何郭马罗梁宋郑谢韩唐冯于董萧肖程曹袁邓许傅沈曾彭吕苏卢蒋蔡贾丁魏薛叶阎余潘杜戴夏钟汪田任姜范方石姚谭廖邹熊金陆郝孔白崔康毛邱秦江史顾侯邵孟龙段雷钱汤尹黎易武乔贺赖龚文庞樊兰殷施陶洪翟安颜倪严牛温芦季俞章鲁葛伍韦申尤毕聂焦柳邢岳齐梅莫庄辛管祝左涂谷祁舒耿牟卜路詹关苗凌费纪靳盛童欧甄项曲游阳裴席卫查屈鲍覃霍翁隋甘景薄单包司柏宁柯阮桂闵解柴华车冉房边吉饶刁瞿戚丘古米池滕晋邬臧宫苟褚廉娄盖符奚穆燕郎冀姬屠连晏栾郁蒙喻窦迟冷卓仇艾蓝巩井仲乐虞卞封竺冼楚佟匡宗应巫鞠桑荆谌沙岑习胥蔺闫付闻邝麦'
  .split('').concat('欧阳 司马 上官 诸葛 慕容 令狐 皇甫 尉迟 公孙 东方 独孤 南宫 夏侯 司徒 长孙 宇文 端木 西门'.split(' ')));
// surnames that are also everyday words, so 张 in 一张桌子 isn't taken for one
const WORDLIKE = new Set('张白黄高马金石方江史温常安单包毛钱汤严向车米古路谷段余沙花夏曾程成时田林洪康管左关苗童曲游阳查甘景薄司边解井房连宗应鲁蒙海计区都党年宫桑麦付孔陶武章项雷熊牛龙鲍冷蓝顾易申于何周任许全从施翁屈平尚强'.split(''));
const TITLES = new Set('先生 女士 小姐 太太 夫人 老师 教授 医生 大夫 博士 同志 主席 副主席 总理 副总理 总统 副总统 部长 副部长 省长 市长 副市长 县长 区长 镇长 村长 书记 副书记 局长 处长 科长 主任 副主任 经理 总经理 总裁 董事长 院长 校长 会长 所长 厂长 将军 司令 队长 警官 律师 师傅 秘书长 委员长 首相 外长 大使 发言人 记者 作家 导演 演员 教练 选手 学者 专家 诗人 画家 歌手 工程师 研究员 编辑'.split(' '));
// characters that hardly ever belong to a given name
const NOT_GIVEN = new Set('的了是在也就都不我你您他她它们这那说道问答笑想看听走去到把被对向从跟与及又还却则便让给着过吗呢吧啊其或将已曾会能要可没上下里后很太更最每各个只此何以于因所而且但如若等再才刚只很位名点些种件条次两二四五六七八九十几多少今做叫喊指称即先由写教当用见拿站坐出进回打谈表前内外元吨桶亩株张升担棵辆余杯区县乡镇厂局队协联团届声好堤淮');
const TRANSLIT = new Set('阿埃艾爱安昂奥巴白拜班邦保鲍贝本比彼毕宾波伯勃博布查茨达大戴丹当道德登邓迪蒂丁顿多厄恩尔法范菲费芬丰佛弗夫福盖甘冈高戈哥格根古瓜哈海汉豪赫黑亨洪胡华怀惠霍基吉加贾简杰金卡凯坎康考柯科可克肯库夸昆拉莱赖兰朗劳勒雷黎里理利莉连廉列琳林龙隆卢鲁路伦罗洛马玛迈麦曼芒毛梅门蒙米密缅明摩莫默姆木穆拿娜纳乃南内尼涅宁纽努诺欧帕潘庞培佩彭皮普奇齐契恰乔切琼丘让热仁日荣茹儒瑞若撒萨塞赛桑瑟森沙山舍圣什施史舒斯丝松苏索塔泰坦汤唐陶特腾提蒂廷图托脱瓦万旺威韦维魏温文沃乌伍西希锡夏香肖谢辛欣修休叙雅亚扬耶叶伊依易因英尤于约宰泽詹珍朱兹佐翰逊何买捷梭萝蕾妮薇莎黛玲娅雪莲珊露丽敦蓬娃茜芭洁婕地敏');
const DOT = /[·•・‧]/;

const simple = (w) => { const e = pick(w); return e ? e.s : w; };
const isTitle = (w) => !!w && TITLES.has(simple(w));
// famous people do have entries, recognizable by their dates: "Mao Zedong (1893-1976), leader of ..."
const isPerson = (e) => !!e && /^[A-Z]/.test(e.p) && (DOT.test(e.s) || /^[^/(]*(\([^()\d]*\) ?)?\((c\.|ca\.)? ?\d{3,4}( BC)? ?[-–]/.test(e.d) && !/dynast|\bwar\b|\bera\b|period|republic|kingdom|empire|rebellion|province|movement|emperor's reign|treaty|reign name|incident|campaign/i.test(e.d.split('/')[0]));

// Han runs of a paragraph, as [start, end]. A dot between Han characters stays inside its run.
function hanRuns(chars) {
  const runs = [];
  for (let i = 0; i < chars.length; i++) {
    if (!isHan(chars[i])) continue;
    const a = i;
    while (i < chars.length && (isHan(chars[i]) || (DOT.test(chars[i]) && i + 1 < chars.length && isHan(chars[i + 1])))) i++;
    runs.push([a, i]);
  }
  return runs;
}

// Returns a Map whose keys are the names as written in the text.
function findNames(body, marks) {
  const names = new Map();
  const seen = new Map();      // candidate → { n: times seen, firm: times it clearly ended there, sure: beside a title }
  const foreign = new Map();
  const note = (map, w, sure, firm) => {
    const c = map.get(w) || { n: 0, firm: 0, sure: false };
    c.n++; if (firm) c.firm++; if (sure) c.sure = true;
    map.set(w, c);
  };
  const single = (w) => !!w && isHan(w) && Array.from(w).length === 1;
  const given = (w) => single(w) && !NOT_GIVEN.has(simple(w));
  const spells = (w) => !!w && Array.from(w).every((c) => TRANSLIT.has(simple(c)));

  for (const para of body.split(/\n+/)) {
    const chars = Array.from(para);
    for (const [a, z] of hanRuns(chars)) {
      const run = chars.slice(a, z);
      const toks = segmentHan(run);
      let pos = 0;       // of toks[i] in the run
      let skip = 0;      // end of the last foreign name
      const titleAt = (k) => [4, 3, 2].some((n) => isTitle(run.slice(k, k + n).join('')));
      for (let i = 0; i < toks.length; pos += Array.from(toks[i]).length, i++) {
        // foreign names, by the characters they are spelled with: 哈利·波特, 泽连斯基
        const dot = DOT.test(toks[i + 1] || '');
        if (spells(toks[i]) && (dot || (single(toks[i]) && !spells(toks[i - 1])))) {
          let from = pos, to = pos, loose = 0;
          if (dot) for (let k = i - 1; spells(toks[k]) && pos - from < 5; k--) from -= Array.from(toks[k]).length;
          while (to < run.length && (spells(run[to]) || (DOT.test(run[to]) && spells(run[to + 1])))) to++;
          for (let k = i; single(toks[k]) && spells(toks[k]); k++) loose++;
          const w = run.slice(from, to).join('');
          if (DOT.test(w)) {
            names.set(w, 1);
            for (const part of w.split(DOT)) if (Array.from(part).length > 1 && !dict.index.has(part)) names.set(part, 1);
          } else if (loose >= 3) note(foreign, w, isTitle(toks[i - 1]) || titleAt(to));
          if (DOT.test(w) || loose >= 3) skip = to;
        }
        if (pos < skip) continue;

        let [s, x, y] = [toks[i], toks[i + 1], toks[i + 2]];
        const before = isTitle(toks[i - 1]);
        const after = (w) => titleAt(pos + Array.from(w).length);
        if (!SURNAMES.has(simple(s))) {
          // 李铁映 starts with 李铁, a person the dictionary does know
          const [c, d] = Array.from(s);
          if (Array.from(s).length === 2 && SURNAMES.has(simple(c)) && isPerson(pick(s)) && given(x)) note(seen, c + d + x, after(s + x) || before, true);
          continue;
        }
        if (given(x)) {
          const long = given(y);
          if (!dict.index.has(s + x)) note(seen, s + x, after(s + x) || (before && !long), !long);
          if (long) note(seen, s + x + y, after(s + x + y) || before, true);
        } else if (x && Array.from(x).length === 2 && !isTitle(x) && !Array.from(x).some((c) => NOT_GIVEN.has(simple(c)))) {
          // 王建国: the given name is itself a word, so it takes more to be sure
          const sure = before || after(s + x);
          if (sure || !WORDLIKE.has(simple(s))) note(seen, s + x, sure, false);
        }
      }
    }
  }
  const ok = (c) => c.sure || (c.n > 1 && c.firm > 0) || c.n > 2;
  for (const [w, c] of foreign) if (ok({ ...c, firm: 1 })) names.set(w, 1);
  // longest first; a shorter name counts only where it isn't the start of a longer one
  for (const [w, c] of [...seen].sort((p, q) => q[0].length - p[0].length)) {
    if (!ok(c)) continue;
    const ch = Array.from(w);
    const shorter = seen.get(ch.slice(0, -1).join(''));
    if (shorter && !c.sure && c.n * 2 <= shorter.n) continue;
    names.set(w, 1);
    if (shorter) shorter.n -= c.n;
    // 王小明 is often just 小明 later on
    const first = ch.slice(1).join('');
    if (ch.length === 3 && !SURNAMES.has(simple(ch[0] + ch[1])) && !dict.index.has(first)) names.set(first, 1);
  }
  for (const w in marks || {}) if (marks[w].on) names.set(w, 1); else names.delete(w);
  return names;
}

let nameCache = {};
function namesIn(t) {
  const marks = JSON.stringify(t.names || {});
  if (nameCache.body !== t.body || nameCache.marks !== marks) nameCache = { body: t.body, marks, names: findNames(t.body, t.names) };
  return nameCache.names;
}

// How a name is written and read: the surname's own reading (单 is Shàn), then the given name as one word.
function nameInfo(surface) {
  const chars = Array.from(surface);
  const asSurname = (w) => lookup(w).find((e) => /(^|\/)surname /.test(e.d));
  const lead = chars.length > 2 && asSurname(chars[0] + chars[1]) ? 2 : chars.length < 5 && SURNAMES.has(simple(chars[0])) && asSurname(chars[0]) ? 1 : 0;
  const syl = [];
  let s = '', t = '';
  const put = (w, e) => { s += e ? e.s : w; t += e ? e.t : w; syl.push(...(e ? e.p.toLowerCase().split(' ') : [''])); };
  if (lead) { const w = chars.slice(0, lead).join(''); put(w, asSurname(w)); }
  const rest = chars.slice(lead).join('');
  const word = pick(rest);
  if (lead && word && word.p.split(' ').length === chars.length - lead) put(rest, word);
  else for (const c of chars.slice(lead)) put(c, isHan(c) ? pick(c) : null);
  let py = '';
  const marked = syl.map((p, i) => {   // each character's pinyin, with capitals
    if (!p) { py += chars[i]; return ''; }
    const start = i === 0 || i === lead || !syl[i - 1];
    let one = syllable(p);
    if (start) one = one[0].toUpperCase() + one.slice(1);
    py += (start ? (i && i === lead ? ' ' : '') : /^[aoe]/.test(p) ? "'" : '') + one;
    return one;
  });
  return { s, t, marked, py };
}

const SENT_END = /[。！？!?；;…]/;
const CLOSERS = /[”’」』）)》〉"'】]/;

// Returns paragraphs → sentences → tokens ({w: surface, n: it's a name} or {p: plain text})
function parse(body, names) {
  const paras = body.replace(/\r\n?/g, '\n').split(/\n+/).map((l) => l.trim()).filter(Boolean);
  return paras.map((para) => {
    const chars = Array.from(para);
    const tokens = [];
    const runs = new Map(hanRuns(chars));
    let i = 0;
    while (i < chars.length) {
      if (runs.has(i)) {
        const j = runs.get(i);
        for (const w of segmentHan(chars.slice(i, j), names)) tokens.push(!isHan(w) ? { p: w } : names && names.has(w) ? { w, n: true } : { w });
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

/* ================= audio ================= */
// The device's own Mandarin voice. The voice has to be named: with only a language, a phone whose Siri or
// Spoken Content is set to Cantonese may use that instead (and some iOS versions do even so).
function mandarinVoices() {
  const score = (v) => {
    const lang = v.lang.replace(/_/g, '-');
    if (!/^(zh|cmn)\b/i.test(lang) || /HK|MO|yue/i.test(lang)) return 0;
    return (/CN|Hans/i.test(lang) || /^(zh|cmn)$/i.test(lang) ? 100 : 50) +
      (/eloquence/i.test(v.voiceURI) || /^(Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/.test(v.name) ? 0 : 20) +   // robotic
      (v.localService ? 30 : 0) + (/premium|enhanced/i.test(v.voiceURI + v.name) ? 5 : 0);
  };
  return speechSynthesis.getVoices().map((v) => [score(v), v]).filter(([n]) => n).sort((a, b) => b[0] - a[0]).map(([, v]) => v);
}
if (window.speechSynthesis) speechSynthesis.getVoices();   // some browsers load the list only once asked

let utterance = null;   // held so it isn't garbage-collected mid-word
let sayTurn = 0;        // a newer tap makes every older one give up
const SETTLE = 120;     // ms between stopping one word and starting the next; without a gap a Mac can drop the new one
const NO_START = 4000;  // ms to wait for a voice to begin before trying another

let hushed = -1e6;      // when speech was last stopped
const hush = () => { speechSynthesis.cancel(); hushed = performance.now(); };

function say(text) {
  if (!window.speechSynthesis || !text) return;
  const turn = ++sayTurn;
  const start = () => { if (turn === sayTurn) speakWith(text, turn); };
  if (!speechSynthesis.getVoices().length) {   // still loading, and the default could be the wrong voice
    let began = false;
    const once = () => { if (!began) { began = true; start(); } };
    speechSynthesis.addEventListener('voiceschanged', once, { once: true });
    setTimeout(once, 1000);
    return;
  }
  // straight away when nothing is playing, since a phone may only allow speech during the tap itself
  if (speechSynthesis.speaking || speechSynthesis.pending) hush();
  const wait = hushed + SETTLE - performance.now();
  if (wait > 0) setTimeout(start, wait); else start();
}

// Two ways a voice fails without reporting it: it never starts, or it "finishes" at once having made no
// sound. Either gets one more try, with the next voice if this one wouldn't start.
function speakWith(text, turn, { volume = 1, which = 0, again = false } = {}) {
  const voice = mandarinVoices()[which];
  const u = utterance = new SpeechSynthesisUtterance(text);
  if (voice) u.voice = voice;
  u.lang = voice ? voice.lang : 'zh-CN';
  u.rate = 0.9;
  u.volume = volume;
  const retry = (next) => {
    if (again || !volume || turn !== sayTurn) return;
    hush();
    setTimeout(() => { if (turn === sayTurn) speakWith(text, turn, { which: next, again: true }); }, SETTLE);
  };
  let began = 0;
  const timer = setTimeout(() => retry(which + 1), NO_START);
  u.onstart = () => { clearTimeout(timer); began = performance.now(); };
  u.onend = () => { clearTimeout(timer); if (began && performance.now() - began < 150) retry(which); };
  u.onerror = (e) => { clearTimeout(timer); if (!/^(canceled|interrupted|not-allowed)$/.test(e.error)) retry(which + 1); };
  speechSynthesis.speak(u);
}

// The first word of a session waits while the system loads the voice, so load it, silently, on opening a text.
function warmVoice() {
  if (!settings.sound || !window.speechSynthesis || speechSynthesis.speaking || !mandarinVoices().length) return;
  speakWith('一', ++sayTurn, { volume: 0 });
}

// A voice can't know which reading of a lone character is meant (得 dé, de or děi), so it is given a common
// character that has only the reading on the card.
let soundalikes = null;
const readings = (c) => new Set(lookup(c).map((e) => e.p.toLowerCase()));
function sayable(e) {
  if (Array.from(e.s).length > 1 || readings(e.s).size < 2) return e.s;
  if (!soundalikes) {
    const uses = new Map();
    for (const x of dict.entries) if (x.s.length > 1) for (const c of x.s) uses.set(c, (uses.get(c) || 0) + 1);
    soundalikes = new Map([['de5', '的']]);
    for (const [c, n] of [...uses].sort((a, b) => b[1] - a[1])) {
      if (n < 5) break;
      const r = isHan(c) ? [...readings(c)] : [];
      if (r.length === 1 && !soundalikes.has(r[0])) soundalikes.set(r[0], c);
    }
  }
  return soundalikes.get(e.p.toLowerCase()) || e.s;
}

/* ================= reader rendering ================= */
const textEl = $('#text');
let current = null;     // the open text record
let sessionTapped = new Set();

function renderName(surface) {
  const info = nameInfo(surface);
  const chars = Array.from(settings.script === 't' ? info.t : info.s);
  return `<span class="w multi${known[info.s] ? ' known' : ''}" data-s="${esc(surface)}" data-k="${esc(info.s)}" data-n>` + chars.map((c, i) =>
    `<ruby><span class="c" data-c="${i}">${esc(c)}</span><rt>${esc(info.marked[i])}</rt></ruby>`).join('') + '</span>';
}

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
      `<ruby><span class="c" data-c="${i}">${esc(c)}</span><rt>${DOT.test(c) ? '' : esc(syllable(syl[i]))}</rt></ruby>`).join('') + '</span>';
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
  const paras = parse(current.body, namesIn(current));
  const html = paras.map((sents, pi) => '<p data-p="' + pi + '"' + (current.bm === pi ? ' class="marked"' : '') + '>' +
    '<span class="bm" role="button" aria-label="Bookmark"><svg><use href="#i-bookmark"/></svg></span>' + sents.map((toks) =>
    '<span class="s">' + toks.map((t) => (t.n ? renderName(t.w) : t.w ? renderWord(t.w) : esc(t.p))).join('') + '</span>'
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
  $('#bar-sep').hidden = !(v === 'library' || v === 'reader' || v === 'compose');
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
      texts.forEach((t) => { if (t.folder === f.id) { t.folder = null; touch(t, 'folder'); } });
      folders = folders.filter((x) => x.id !== f.id);
      gone.folders[f.id] = Date.now();
      saveFolders(); saveTexts(); saveGone(); renderLibrary();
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
    armButton(del, () => {
      texts = texts.filter((x) => x.id !== t.id);
      gone.texts[t.id] = Date.now();
      saveTexts(); saveGone(); renderLibrary();
    });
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
    b.addEventListener('click', () => {
      if (folderOf(t) !== f.id) { t.folder = f.id; touch(t, 'folder'); saveTexts(); }
      closeMover(); renderLibrary();
    });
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
  warmVoice();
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
  touch(current, 'bm');
  saveTexts();
  textEl.querySelectorAll('p.marked').forEach((x) => x.classList.remove('marked'));
  if (current.bm != null) p.classList.add('marked');
}

// a shorter body may no longer have the bookmarked paragraph
function fitBookmark(t) {
  if (t.bm != null && t.bm >= t.body.split(/[\r\n]+/).filter((l) => l.trim()).length) t.bm = null;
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
    if (old.title !== title || old.body !== body) {
      old.title = title; old.body = body;
      touch(old, 'body');
      fitBookmark(old);
    }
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
let tap = null; // { el, surface, idx, levels:[{start,len,s}], li, name: it's a name in this text }

function levelsFor(surface, idx) {
  const chars = Array.from(surface);
  const out = [{ start: 0, len: chars.length, s: surface }];
  const seen = new Set([surface]);
  const subs = [];
  for (let a = 0; a < chars.length; a++) {
    for (let b = a + 1; b <= chars.length; b++) {
      if (b - a === chars.length) continue;
      const s = chars.slice(a, b).join('');
      if (b - a > 1 ? !dict.index.has(s) : !isHan(s)) continue;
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
    tap = { el, surface, idx, levels: levelsFor(surface, idx), li: 0, counted: new Set(), name: 'n' in el.dataset };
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
// names, and the characters inside them, aren't vocabulary
function countLookup(word) {
  if (!tap || tap.noCount || tap.name || isPerson(pick(tap.surface)) || tap.counted.has(word)) return;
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

function forget(k) {
  delete known[k];
  gone.known[k] = Date.now(); saveGone();
}

function countTap(el) {
  const k = el.dataset.k;
  if (!k || !known[k]) return;
  // being forced to look up a "known" word brings its pinyin back
  textEl.querySelectorAll(`.w[data-k="${CSS.escape(k)}"]`).forEach((x) => x.classList.add('reveal'));
  if (sessionTapped.has(k)) return;
  sessionTapped.add(k);
  known[k].t = (known[k].t || 0) + 1;
  if (known[k].t >= 3) { forget(k); refreshKnown(k); }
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

// the name being shown, if the sheet is on a whole name rather than a part of it
const shownName = () => (tap.name && tap.li === 0 ? nameInfo(tap.surface) : null);

function saySheet() {
  const lv = tap.levels[tap.li];
  const name = shownName(), e = pick(lv.s);
  say(name ? name.s : e ? sayable(e) : lv.s);
}

// shown when a word is opened from Lookups
function reviewedLine(k) {
  const c = cards[k];
  if (!validCard(c)) return 'Not reviewed yet';
  return `Last reviewed ${fmtDate(c.last)} · due ${c.due <= endOfToday() ? 'now' : fmtDate(c.due)}`;
}

function renderSheet(quiet) {
  const lv = tap.levels[tap.li];
  countLookup(lv.s);
  if (settings.sound && !quiet) saySheet();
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
  const name = shownName();
  const head = name ? (script === 't' ? name.t : name.s) : best ? formFor(best, lv.s, script) : lv.s;
  // the other script's form(s), e.g. 发 → 發 / 髮
  const alts = [...new Set((name ? [name] : ordered).map((e) => (script === 't' ? e.s : e.t)))].filter((a) => a !== head);
  let html = `<div class="hw"><button class="zh" lang="${zhLang}">${esc(head)}</button>` +
    (alts.length ? `<span class="zh alt" lang="${altLang}">(${alts.map(esc).join(' / ')})</span>` : '') + '</div>';
  if (name) html += `<div class="entry"><div class="py">${esc(name.py)}</div><div class="none">Name</div></div>`;
  else if (!ordered.length) html += '<div class="none">—</div>';
  html += ordered.slice(0, 8).map((e) => {
    const defs = e.d.split('/');
    return `<div class="entry"><div class="py">${esc(pinyin(e.p))}</div>` +
      `<ol class="defs${defs.length === 1 ? ' one' : ''}">` + defs.map((d) => `<li>${fmtDef(d, script)}</li>`).join('') + '</ol></div>';
  }).join('');
  if (!tap.el && best) html += `<div class="reviewed">${reviewedLine(keyOf(best, lv.s))}</div>`;
  body.innerHTML = html;

  // step-down chips
  const lvBox = $('#sheet-levels');
  lvBox.innerHTML = '';
  if (tap.levels.length > 1) {
    tap.levels.forEach((l, i) => {
      const b = document.createElement('button');
      const e = pick(l.s);
      b.lang = zhLang;
      b.textContent = i === 0 && tap.name ? nameInfo(l.s)[script] : formFor(e, l.s, script);
      if (i === tap.li) b.className = 'cur';
      b.addEventListener('click', () => { tap.li = i; renderSheet(); });
      lvBox.append(b);
    });
  }

  renderNameTools(false);
  updateKnownBtn();
  sheet.hidden = false;
  $('#sheet-inner').scrollTop = 0;
  if (tap.el) ensureVisible(tap.el);
}

$('#sheet-body').addEventListener('click', (ev) => { if (ev.target.closest('.hw button')) saySheet(); });

/* ---------- correcting names ---------- */
// Marking a name asks how far it runs, since an unrecognized one is split into loose characters.
function renderNameTools(choosing) {
  const box = $('#sheet-name');
  box.innerHTML = '';
  if (!tap.el || tap.li !== 0) return;
  const add = (label, fn, zh) => {
    const b = document.createElement('button');
    b.textContent = label;
    if (zh) { b.className = 'pick'; b.lang = settings.script === 't' ? 'zh-Hant' : 'zh-Hans'; }
    b.addEventListener('click', fn);
    box.append(b);
  };
  if (tap.name) { add('Not a name', () => markName(tap.surface, 0)); return; }
  const options = nameOptions();
  if (!options.length) return;
  if (!choosing) { add('Mark as name', () => renderNameTools(true)); return; }
  const label = document.createElement('span');
  label.textContent = 'Which part?';
  box.append(label);
  for (const w of options) add(nameInfo(w)[settings.script], () => markName(w, 1), true);
  $('#sheet-inner').scrollTop = $('#sheet-inner').scrollHeight;
}

// the tapped word plus what follows it, two characters or more
function nameOptions() {
  let s = tap.surface;
  for (let n = tap.el.nextSibling; n && Array.from(s).length < 12; n = n.nextSibling) {
    const next = n.nodeType === 3 ? n.data : n.dataset.s;
    if (!isHan(next) && !(DOT.test(next) && Array.from(next).length === 1)) break;
    s += next;
  }
  const chars = Array.from(s);
  // a dotted foreign name can run long; otherwise four characters is plenty
  const max = chars.some((c) => DOT.test(c)) ? 10 : 4;
  const out = [];
  for (let n = 2; n <= Math.min(max, chars.length); n++) if (isHan(chars[n - 1])) out.push(chars.slice(0, n).join(''));
  return out;
}

function markName(word, on) {
  // the lookup that led here was of a piece of the name, not of a word
  if (on) for (const w of tap.counted) {
    const k = keyOf(pick(w), w);
    if (!lookups[k]) continue;
    if (--lookups[k].n < 1) delete lookups[k];
    if (session) session.words = session.words.filter((x) => x !== k || lookups[k]);
    saveLookups(); saveSession(); updateQuizBar();
  }
  const p = tap.el.closest('p');
  const offsetOf = (el) => { let n = 0; for (const c of p.querySelectorAll('.w')) { if (c === el) break; n += c.dataset.s.length; } return n; };
  const at = offsetOf(tap.el), pi = p.dataset.p, y = scrollY;
  current.names = { ...current.names, [word]: { on, at: Date.now() } };
  touch(current, 'names');
  saveTexts();
  closeSheet();
  renderText();
  window.scrollTo(0, y);
  // show the result in place, without counting or saying it again
  let n = 0;
  for (const el of textEl.querySelectorAll(`p[data-p="${pi}"] .w`)) {
    if (n + el.dataset.s.length > at) {
      tap = { el, surface: el.dataset.s, idx: 0, levels: levelsFor(el.dataset.s, 0), li: 0, counted: new Set(), name: 'n' in el.dataset, noCount: true };
      renderSheet(true);
      break;
    }
    n += el.dataset.s.length;
  }
}

function levelKey() {
  if (shownName()) return shownName().s;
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
  if (known[k]) forget(k);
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
  $('#s-sound').setAttribute('aria-checked', String(!!settings.sound));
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
$('#s-sound').addEventListener('click', () => { settings.sound = !settings.sound; saveSettings(); applySettings(); });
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
  const data = JSON.stringify({ app: 'chinese-reader', version: 5, exported: new Date().toISOString(), known, folders, texts, lookups, cards, gone });
  const name = 'reader-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  saveFile(data, name, 'application/json');
});
$('#btn-import').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  let data;
  try { data = JSON.parse(await f.text()); } catch (err) { /* reported below */ }
  if (!data || typeof data !== 'object') { toast('Could not read that file'); return; }
  const n = mergeBackup(data);
  refreshAfterImport();
  const parts = [[n.words, 'words added'], [n.added, 'texts added'], [n.updated, 'texts updated'], [n.removed, 'texts deleted']]
    .filter(([c]) => c).map(([c, label]) => `${c.toLocaleString()} ${c === 1 ? label.replace('s ', ' ') : label}`);
  const msg = parts.join(' · ') || 'Import done';
  if (!n.skipped.length) { toast(msg); return; }
  // the file still has texts that were deleted here: usually right to leave out, but it may be a restore
  toast(`${parts.length ? msg + ' · ' : ''}${n.skipped.length} previously deleted`, 'Restore', () => {
    for (const t of n.skipped) if (!texts.some((x) => x.id === t.id)) { touch(t, 'kept'); texts.push(t); }
    saveTexts(); refreshAfterImport();
  });
});

const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
const list = (x) => (Array.isArray(x) ? x : []);

// Merges a backup into this device. Whichever side changed something last wins, deletions included.
// Backups from before change times existed can add things, but never replace or delete anything newer.
function mergeBackup(data) {
  const n = { words: 0, added: 0, updated: 0, removed: 0, skipped: [] };
  for (const kind of ['texts', 'folders', 'known']) {
    const theirs = obj(obj(data.gone)[kind]);
    for (const k in theirs) if (Number.isFinite(theirs[k])) gone[kind][k] = Math.max(theirs[k], gone[kind][k] || 0);
  }

  // the oldest backups are just the known words
  const incoming = obj(data.known || (data.texts ? {} : data));
  for (const k in incoming) {
    if (!k) continue;
    const b = { t: 0, at: 0, ...obj(incoming[k]) }, a = known[k];
    if (a ? b.at > (a.at || 0) : !(gone.known[k] >= b.at)) { if (!a) n.words++; known[k] = b; }
    else if (a && b.at === (a.at || 0)) a.t = Math.max(a.t || 0, b.t || 0);
  }
  for (const k in known) if (gone.known[k] > (known[k].at || 0)) delete known[k];

  for (const fo of list(data.folders)) {
    if (fo && fo.id && fo.name && !gone.folders[fo.id] && !folders.some((x) => x.id === fo.id)) folders.push(fo);
  }
  folders = folders.filter((f) => !gone.folders[f.id]);

  const isGone = (t) => gone.texts[t.id] > lastChange(t);
  for (const b of list(data.texts)) {
    if (!b || !b.id || typeof b.body !== 'string') continue;
    b.title = String(b.title || '');
    const a = texts.find((x) => x.id === b.id);
    if (!a) {
      if (isGone(b)) n.skipped.push(b);
      else { texts.push(b); n.added++; }
      continue;
    }
    let changed = false;
    for (const part in PARTS) {
      const when = changedAt(b, part);
      if (when <= changedAt(a, part)) continue;
      for (const f of PARTS[part]) {
        if ((a[f] == null ? null : a[f]) === (b[f] == null ? null : b[f])) continue;
        a[f] = b[f]; changed = true;
      }
      a.at = { ...a.at, [part]: when };
    }
    for (const w in obj(b.names)) {
      const theirs = obj(b.names[w]), mine = a.names && a.names[w];
      if (!Number.isFinite(theirs.at) || (mine && mine.at >= theirs.at)) continue;
      a.names = { ...a.names, [w]: { on: theirs.on ? 1 : 0, at: theirs.at } };
      changed = true;
    }
    a.opened = Math.max(a.opened || 0, b.opened || 0) || undefined;
    fitBookmark(a);
    if (changed && !isGone(a)) n.updated++;
  }
  const before = texts.length;
  texts = texts.filter((t) => !isGone(t));
  n.removed = before - texts.length;

  const seen = obj(data.lookups);
  for (const k in seen) {
    const a = lookups[k], b = seen[k];
    if (!b || typeof b.n !== 'number') continue;
    // keep the higher count when both devices have one
    const r = !a || b.n > a.n ? { ...a, ...b } : { ...b, ...a };
    r.first = Math.min(b.first || Date.now(), (a && a.first) || Infinity);
    r.last = Math.max(b.last || 0, (a && a.last) || 0);
    const x = [...new Set([...((a && a.x) || []), ...list(b.x)])];
    if (x.length) r.x = x;
    lookups[k] = r;
  }
  const theirCards = obj(data.cards);
  for (const k in theirCards) {
    const b = theirCards[k];
    // keep whichever device reviewed the word last
    if (validCard(b) && (!cards[k] || b.last > cards[k].last)) cards[k] = b;
  }
  saveGone(); saveKnown(); saveFolders(); saveTexts(); saveLookups(); saveCards();
  return n;
}

function refreshAfterImport() {
  updateKnownCount();
  renderLibrary();
  if (current && !texts.includes(current)) {   // the open text was deleted on the other device
    current = null; vocabReturn = null;
    if (view === 'reader' || view === 'quiz') { show('library'); return; }
  }
  if (view === 'reader') {
    closeSheet();
    $('#bar-title').textContent = current.title;
    renderText(); restorePosition();
  } else if (view === 'vocab') renderVocab();
}

/* ================= lookups list ================= */
let vocabSort = 'count';
let vocabScope = 'text';   // from a reading: its own words ('text') or every lookup ('all')
const vocabWords = () => (vocabReturn != null && current && vocabScope === 'text' ? storyWords() : Object.keys(lookups));
function renderVocab() {
  const list = $('#vocab-list');
  list.innerHTML = '';
  const keys = vocabWords().sort(vocabSort === 'count'
    ? (a, b) => (lookups[b].n - lookups[a].n) || (lookups[b].last - lookups[a].last)
    : (a, b) => lookups[b].last - lookups[a].last);
  $('#vocab-sort').hidden = keys.length < 2;
  $('#vocab-sort span').textContent = vocabSort === 'count' ? 'Most looked up' : 'Recent';
  $('#vocab-scope').hidden = vocabReturn == null;
  document.querySelectorAll('#vocab-scope button').forEach((b) => b.classList.toggle('on', b.dataset.scope === vocabScope));
  renderReviewBtn(keys.length);
  if (!keys.length) { list.innerHTML = '<li class="vocab-empty" style="border:0">' +
    (vocabReturn != null && vocabScope === 'text' ? 'Words you look up in this reading show up here.' : 'Words you tap while reading show up here.') + '</li>'; return; }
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
  vocabScope = 'text';
  if (vocabReturn == null) current = null;
  show('vocab'); renderVocab();
});
$('#vocab-sort').addEventListener('click', () => { vocabSort = vocabSort === 'count' ? 'recent' : 'count'; renderVocab(); });

document.querySelectorAll('#vocab-scope button').forEach((b) => b.addEventListener('click', () => { vocabScope = b.dataset.scope; renderVocab(); }));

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
    k, t: main.t, s: main.s, say: sayable(main),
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

// the card as it would be after this answer
function nextCard(k, grade, now) {
  const c = cards[k];
  const card = scheduler.newCard({ now });
  if (validCard(c)) {
    Object.assign(card, {
      stability: c.s, difficulty: c.d, dueAt: new Date(c.due), lastReviewAt: new Date(Math.min(c.last, +now)),
      state: window.FSRS.State.Review, scheduleStatus: 'review', reps: c.r || 1, lapses: c.l || 0, scheduledDays: c.i || 0,
    });
  }
  return scheduler.review({ card, grade, now }).card;
}

function rateCard(k, grade) {
  if (!scheduler) return;
  const now = new Date();
  const n = nextCard(k, grade, now);
  cards[k] = { s: n.stability, d: n.difficulty, due: +n.dueAt, last: +now, r: n.reps, l: n.lapses, i: n.scheduledDays };
  saveCards();
}

const fmtDays = (d) => (d < 31 ? `${Math.round(d)}d` : d < 365 ? `${Math.round(d / 30.4)}mo` : `${+(d / 365).toFixed(1)}y`);
const endOfToday = () => new Date().setHours(23, 59, 59, 999);

/* ---------- which words to quiz ---------- */
const NEW_PER_REVIEW = 20;
const shuffle = (a) => {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const dueTime = (k) => (cards[k] ? cards[k].due : 0);

// words to review among the given lookups
function reviewWords(words) {
  const end = endOfToday();
  const all = words.filter((k) => pick(k));
  const due = all.filter((k) => cards[k] && cards[k].due <= end).sort((a, b) => cards[a].due - cards[b].due);
  const fresh = all.filter((k) => !cards[k]).sort((a, b) => lookups[b].n - lookups[a].n || lookups[b].last - lookups[a].last);
  return { due, fresh: fresh.slice(0, NEW_PER_REVIEW) };
}

// Looked-up words that appear in the open text, plus smaller words looked up inside its words.
function storyWords() {
  const found = new Set();
  for (const sents of parse(current.body, namesIn(current))) for (const toks of sents) for (const t of toks) {
    if (!t.w || t.n) continue;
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
let quiz = null;   // { queue, total, rated, missed, shown, from, y, undo: state before each answer }

function startQuiz(words) {
  const queue = words.filter((k) => cardFor(k));
  if (!queue.length) return;
  const from = view, y = scrollY;
  show('quiz');
  quiz = { queue, total: queue.length, rated: new Set(), missed: new Set(), shown: false, from, y, undo: [] };
  renderQuiz();
}

function endQuiz() {
  const { from, y } = quiz;
  show(from);
  if (from === 'vocab') renderVocab();
  window.scrollTo(0, y);
}

const UNDO = () => (quiz.undo.length ? '<button data-undo>Undo</button>' : '');

function renderQuiz() {
  const box = $('#v-quiz');
  if (document.activeElement) document.activeElement.blur();
  if (!quiz.queue.length) { renderQuizEnd(box); return; }
  const c = cardFor(quiz.queue[0]);
  let html = `<div class="q-count">${quiz.queue.length} left${UNDO()}</div>` +
    `<div class="q-front${quiz.shown ? ' shown' : ''}${Array.from(c.t).length > 5 ? ' long' : ''}"><div lang="zh-Hant">${esc(c.t)}</div><div lang="zh-Hans">${esc(c.s)}</div></div>`;
  if (quiz.shown) {
    html += '<div class="q-back">' + c.entries.map((e) => `<div class="entry"><div class="py">${e.t ? `<span class="ref" lang="zh-Hant">${esc(e.t)}</span> ` : ''}${esc(e.py)}</div>` +
      `<ol class="defs${e.defs.length === 1 ? ' one' : ''}">` + e.defs.map((d) => `<li>${fmtDef(d, settings.script)}</li>`).join('') + '</ol></div>').join('') + '</div>';
  }
  html += '<div class="q-actions"><div>' + (quiz.shown
    ? ['Again', 'Hard', 'Good', 'Easy'].map((l, i) => `<button data-grade="${i + 1}">${l}${intervalAfter(quiz.queue[0], i + 1)}</button>`).join('')
    : '<button data-show>Show answer</button>') + '</div></div>';
  box.innerHTML = html;
  window.scrollTo(0, 0);
}

// only a word's first answer in a quiz changes its schedule, so later tries show no interval
function intervalAfter(k, grade) {
  if (!scheduler || quiz.rated.has(k)) return '';
  return `<small>${fmtDays(nextCard(k, grade, new Date()).scheduledDays)}</small>`;
}

function renderQuizEnd(box) {
  const missed = [...quiz.missed].map(cardFor);
  box.innerHTML = `<div class="q-done">${quiz.total === 1 ? '1 word' : quiz.total + ' words'} done</div>` +
    (missed.length ? '<p class="q-sub">Took more than one try</p><ul class="q-missed">' + missed.map((c) =>
      `<li><span class="zh" lang="${settings.script === 't' ? 'zh-Hant' : 'zh-Hans'}">${esc(settings.script === 't' ? c.t : c.s)}</span>` +
      `<span class="py">${esc(c.entries[0].py)}</span><span class="gl">${fmtDef(c.entries[0].defs[0], settings.script)}</span></li>`).join('') + '</ul>' : '') +
    `<div class="q-actions"><div><button data-end>${quiz.from === 'reader' ? 'Back to reading' : 'Done'}</button></div></div>`;
  box.insertAdjacentHTML('afterbegin', `<div class="q-count">${UNDO()}</div>`);
  window.scrollTo(0, 0);
}

function revealQuiz() {
  quiz.shown = true;
  if (settings.sound) say(cardFor(quiz.queue[0]).say);
  renderQuiz();
}

function undoAnswer() {
  const u = quiz.undo.pop();
  if (!u) return;
  Object.assign(quiz, { queue: u.queue, rated: u.rated, missed: u.missed, shown: true });
  if (u.card) cards[u.k] = u.card; else delete cards[u.k];
  session = u.session;
  saveCards(); saveSession();
  renderQuiz();
}

function answerQuiz(grade) {
  const k = quiz.queue[0];
  quiz.undo.push({
    k, queue: [...quiz.queue], rated: new Set(quiz.rated), missed: new Set(quiz.missed),
    card: cards[k], session: session && { ...session, words: [...session.words] },
  });
  quiz.queue.shift();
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
  else if (b && 'undo' in b.dataset) undoAnswer();
  else if (b && 'end' in b.dataset) endQuiz();
  else if (!quiz.shown && quiz.queue.length) revealQuiz();
  else if (ev.target.closest('.q-front > div')) say(cardFor(quiz.queue[0]).say);
});
document.addEventListener('keydown', (ev) => {
  if (view !== 'quiz' || !quiz || ev.repeat || ev.metaKey || ev.ctrlKey || ev.altKey || !$('#settings').hidden) return;
  if (ev.target.closest && ev.target.closest('button, input')) return;
  if (ev.key === 'z') { undoAnswer(); return; }
  const go = ev.key === ' ' || ev.key === 'Enter';
  if (!go && !/^[1-4]$/.test(ev.key)) return;
  ev.preventDefault();
  if (!quiz.queue.length) { if (go) endQuiz(); }
  else if (!quiz.shown) { if (go) revealQuiz(); }
  else answerQuiz(go ? 3 : +ev.key);
});

/* ---------- review button and Anki export ---------- */
function renderReviewBtn(count) {
  $('#btn-review').hidden = !count;
  if (!count) return;
  const { due, fresh } = reviewWords(vocabWords());
  $('#btn-review').disabled = !(due.length + fresh.length);
  const parts = [due.length && `${due.length} due`, fresh.length && `${fresh.length} new`].filter(Boolean);
  $('#btn-review').textContent = parts.length ? `Review · ${parts.join(' · ')}` : 'Nothing to review';
}
$('#btn-review').addEventListener('click', () => {
  const { due, fresh } = reviewWords(vocabWords());
  startQuiz(shuffle([...due, ...fresh]));
});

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
  if (!dict.ready) return;
  toggleSettings(false);
  const all = Object.keys(lookups).filter((k) => cardFor(k)).sort((a, b) => lookups[a].first - lookups[b].first);
  if (!all.length) { toast('No lookups to export yet'); return; }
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
    const pos = max > 0 ? Math.min(1, scrollY / max) : 0;
    if (Math.abs(pos - (current.pos || 0)) < 0.002) return;   // reopening a text is not reading on
    current.pos = pos;
    touch(current, 'pos');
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
