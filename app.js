// ===== 我慢ログ =====
// 記録の保存：localStorage（自分の端末）
// 友人共有：cloud.js（Firebase）。設定していなければ共有機能は出ない。

const STORAGE_KEY = 'gamanlog_entries';
let activeStorageKey = `${STORAGE_KEY}_local`;

// 結果の種類と、画面に出す名前
const RESULT_LABELS = { pending: '我慢中', kept: '我慢できた', gaveIn: '結局やった' };

// ---------- 画面の部品 ----------
const $ = id => document.getElementById(id);
const views = {
  home: $('home-view'), form: $('form-view'),
  detail: $('detail-view'), stats: $('stats-view'),
  friends: $('friends-view'), post: $('post-view')
};
const headerTitle = $('header-title');
const addButton = $('add-button');
const bottomNav = document.querySelector('.bottom-nav');

// 今どの記録を詳細表示・編集しているか（nullなら新規）
let currentId = null;
let editingId = null;
let currentFilter = 'all';
let currentImage = '';    // フォームで選んでいる写真（縮小済み）
let currentView = 'home';

// ---------- 友人共有の状態 ----------
let Cloud = null;                         // cloud.js（読み込めたときだけ入る）
let cloudState = { ready: false, user: null, group: null };
let sharedPosts = [];                     // グループの共有投稿
let currentPostId = null;                 // 開いている共有投稿
let postComments = [];
let unsubPosts = null, unsubComments = null;

const REACTIONS = [
  { type: 'good', label: '👏 えらい！' },
  { type: 'dont', label: '😆 ドンマイ' },
  { type: 'same', label: '🤝 わかる' }
];

// ---------- データの読み書き ----------

function setPersonalStorageKey(uid) {
  activeStorageKey = uid
    ? `${STORAGE_KEY}_${uid}`
    : `${STORAGE_KEY}_local`;
}

function loadEntries() {
  try {
    const data = JSON.parse(localStorage.getItem(activeStorageKey));
    return Array.isArray(data) ? data : [];
  } catch (e) { return []; }
}

function saveEntries(entries) {
  try {
    localStorage.setItem(activeStorageKey, JSON.stringify(entries));
    return true;
  } catch (e) { return false; }
}

function findEntry(id) {
  return loadEntries().find(e => e.id === id);
}


// ---------- 表示用の便利関数 ----------
function yen(n) { return Number(n).toLocaleString('ja-JP'); }

function formatDate(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function monthKey(iso) {   // 例：2026-12
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// タグ付きの要素を簡単に作る（textContentなので入力文字は安全に表示される）
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeBadge(result) {
  return el('span', `badge ${result}`, RESULT_LABELS[result]);
}

// ---------- 画面の切り替え ----------
function showView(name) {
  currentView = name;
  Object.entries(views).forEach(([key, node]) => { node.hidden = key !== name; });
  addButton.hidden = name !== 'home';
  bottomNav.hidden = name === 'form';   // 入力中は下のメニューを隠す
  $('nav-home').classList.toggle('active', name === 'home' || name === 'detail');
  $('nav-friends').classList.toggle('active', name === 'friends' || name === 'post');
  $('nav-stats').classList.toggle('active', name === 'stats');
  headerTitle.textContent = {
    home: '我慢ログ', form: editingId ? '記録を編集' : '新しい記録', detail: '記録の詳細',
    stats: '集計', friends: 'みんなの我慢', post: 'みんなの我慢'
  }[name];
  window.scrollTo(0, 0);
}

function showHome() { showView('home'); renderHome(); }
function showStats() { showView('stats'); renderStats(); }

function showDetail(id) {
  currentId = id;
  showView('detail');
  renderDetail();
}

// ---------- ホーム画面 ----------
function renderHome() {
  const entries = loadEntries();
  const thisMonth = monthKey(new Date().toISOString());

  // 今月の節約額 = 今月「我慢できた」の金額の合計
  const keptThisMonth = entries.filter(e => e.result === 'kept' && monthKey(e.createdAt) === thisMonth);
  $('home-saved').textContent = yen(keptThisMonth.reduce((sum, e) => sum + e.amount, 0));
  $('home-count').textContent = keptThisMonth.length;

  // 絞り込み
  const shown = entries.filter(e => currentFilter === 'all' || e.result === currentFilter);
  const list = $('entry-list');
  list.innerHTML = '';

  const empty = $('empty-message');
  empty.hidden = shown.length > 0;
  if (!shown.length) {
    empty.textContent = entries.length === 0
      ? 'まだ記録がありません。「＋」ボタンから、我慢したことを記録してみましょう。'
      : 'この条件の記録はありません。';
  }

  shown.forEach(entry => {
    const li = el('li', 'entry-card');
    li.addEventListener('click', () => showDetail(entry.id));

    if (entry.image) {
      const img = el('img', 'entry-thumb');
      img.src = entry.image;
      img.alt = '';
      li.append(img);
    } else {
      li.append(el('div', 'entry-thumb-empty', '💪'));
    }

    const main = el('div', 'entry-main');
    main.append(el('p', 'entry-name', entry.name));
    main.append(el('p', 'entry-amount', `${yen(entry.amount)}円`));
    main.append(el('p', 'entry-date', formatDate(entry.createdAt)));
    li.append(main, makeBadge(entry.result));
    list.append(li);
  });
}

// ---------- 詳細画面 ----------
function renderDetail() {
  const entry = findEntry(currentId);
  if (!entry) { showHome(); return; }

  const box = $('detail-content');
  box.innerHTML = '';
  if (entry.image) {
    const img = el('img');
    img.src = entry.image;
    img.alt = entry.name;
    box.append(img);
  }
  const body = el('div', 'detail-body');
  body.append(el('h2', 'detail-name', entry.name));
  body.append(el('p', 'detail-amount', `${yen(entry.amount)}円`));
  body.append(makeBadge(entry.result));
  if (entry.comment) body.append(el('p', 'detail-comment', entry.comment));
  body.append(el('p', 'detail-date', formatDate(entry.createdAt)));
  box.append(body);

  document.querySelectorAll('.btn-result').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.result === entry.result);
  });
}

function changeResult(result) {
  const entries = loadEntries();
  const entry = entries.find(e => e.id === currentId);
  if (!entry) return;
  entry.result = result;
  if (!saveEntries(entries)) { alert('保存できませんでした。'); return; }
  syncEntryToCloud(entry);
  syncPersonalEntryToCloud(entry);
  renderDetail();
}

function deleteCurrent() {
  if (!confirm('この記録を削除します。元に戻せません。よろしいですか？')) return;
  const target = findEntry(currentId);
  saveEntries(loadEntries().filter(e => e.id !== currentId));
  if (target) {
    syncEntryToCloud({ ...target, shared: false }, target.shared);
    deletePersonalEntryFromCloud(target.id);
  }
  currentId = null;
  showHome();
}

// ---------- 集計画面 ----------
function calcStats(entries) {
  const kept = entries.filter(e => e.result === 'kept');
  const gaveIn = entries.filter(e => e.result === 'gaveIn');
  const sum = list => list.reduce((s, e) => s + e.amount, 0);
  const decided = kept.length + gaveIn.length;   // 結果が出ているもの
  return {
    saved: sum(kept),
    keptCount: kept.length,
    gaveInCount: gaveIn.length,
    gaveInAmount: sum(gaveIn),
    rate: decided === 0 ? null : Math.round(kept.length / decided * 100)
  };
}

function statBox(label, value, cls) {
  const box = el('div', 'stat-box');
  box.append(el('p', 'stat-label', label));
  box.append(el('p', `stat-value ${cls || ''}`, value));
  return box;
}

function fillStats(container, s) {
  container.innerHTML = '';
  container.append(
    statBox('節約額', `${yen(s.saved)}円`, 'good'),
    statBox('我慢できた回数', `${s.keptCount}回`),
    statBox('我慢成功率', s.rate === null ? '-' : `${s.rate}%`),
    statBox('結局やった額', `${yen(s.gaveInAmount)}円`, 'bad')
  );
}

function renderStats() {
  const entries = loadEntries();
  const thisMonth = monthKey(new Date().toISOString());
  fillStats($('stats-month'), calcStats(entries.filter(e => monthKey(e.createdAt) === thisMonth)));
  fillStats($('stats-total'), calcStats(entries));

  // 月ごとの節約額（新しい月が上）
  const byMonth = {};
  entries.filter(e => e.result === 'kept').forEach(e => {
    const k = monthKey(e.createdAt);
    byMonth[k] = (byMonth[k] || 0) + e.amount;
  });
  const list = $('stats-monthly');
  list.innerHTML = '';
  const keys = Object.keys(byMonth).sort().reverse();
  if (!keys.length) {
    const li = el('li');
    li.append(el('span', '', 'まだデータがありません'));
    list.append(li);
  }
  keys.forEach(k => {
    const li = el('li');
    li.append(el('span', '', k.replace('-', '年') + '月'), el('strong', '', `${yen(byMonth[k])}円`));
    list.append(li);
  });
}

// ---------- フォーム ----------
function showError(message) {
  $('error-message').textContent = message;
  $('error-message').hidden = false;
}

function setPhoto(dataUrl) {
  currentImage = dataUrl;
  $('photo-preview').src = dataUrl;
  $('photo-preview').hidden = !dataUrl;
  $('photo-placeholder').hidden = !!dataUrl;
  $('photo-remove').hidden = !dataUrl;
}

function openForm(entry) {   // entryがあれば編集、なければ新規
  $('entry-form').reset();
  $('error-message').hidden = true;
  editingId = entry ? entry.id : null;
  $('share-field').hidden = !canShare();                       // グループに入っているときだけ表示
  $('share-input').checked = entry ? !!entry.shared : true;

  if (entry) {
    $('name-input').value = entry.name;
    $('amount-input').value = entry.amount;
    $('comment-input').value = entry.comment;
    document.querySelector(`input[name="result"][value="${entry.result}"]`).checked = true;
    setPhoto(entry.image);
    $('submit-button').textContent = '更新する';
  } else {
    setPhoto('');
    $('submit-button').textContent = '記録する';
  }
  showView('form');
}

// 写真を縮小する（localStorageの容量対策）
function resizeImage(file, maxSize, callback) {
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      callback(canvas.toDataURL('image/jpeg', 0.7));
    };
    img.onerror = () => callback('');
    img.src = reader.result;
  };
  reader.onerror = () => callback('');
  reader.readAsDataURL(file);
}

$('photo-input').addEventListener('change', () => {
  const file = $('photo-input').files[0];
  if (!file) return;
  resizeImage(file, 800, dataUrl => {
    if (!dataUrl) { showError('写真を読み込めませんでした。別の写真を試してください。'); return; }
    setPhoto(dataUrl);
    $('error-message').hidden = true;
  });
  $('photo-input').value = '';   // 同じ写真をもう一度選べるようにする
});
$('photo-remove').addEventListener('click', () => setPhoto(''));

$('entry-form').addEventListener('submit', event => {
  event.preventDefault();   // ページの再読み込みを止める

  const name = $('name-input').value.trim();
  const amount = Number($('amount-input').value);
  const result = document.querySelector('input[name="result"]:checked').value;

  if (!name) { showError('何を我慢したかを入力してください。'); return; }
  if ($('amount-input').value === '' || !Number.isFinite(amount) || amount < 0) {
    showError('金額は0以上の数字で入力してください。'); return;
  }

  const entries = loadEntries();
  let idToShow, savedEntry, wasShared = false;
  if (editingId) {
    const entry = entries.find(e => e.id === editingId);
    if (!entry) { showHome(); return; }
    wasShared = !!entry.shared;
    Object.assign(entry, { name, amount: Math.round(amount), result, comment: $('comment-input').value.trim(), image: currentImage });
    // 共有チェックが見えているときだけ値を反映（見えていないときは元の設定を保つ）
    if (canShare()) entry.shared = $('share-input').checked;
    idToShow = entry.id;
    savedEntry = entry;
  } else {
    idToShow = Date.now();
    savedEntry = {
      id: idToShow,
      name, amount: Math.round(amount), result,
      comment: $('comment-input').value.trim(),
      image: currentImage,
      shared: canShare() ? $('share-input').checked : false,
      createdAt: new Date().toISOString()
    };
    entries.unshift(savedEntry);   // unshift = 先頭に追加（新しい順にするため）
  }

  if (!saveEntries(entries)) {
    showError('保存できませんでした。保存容量がいっぱいかもしれません。写真を消してみてください。');
    return;
  }
  syncEntryToCloud(savedEntry, wasShared);
  syncPersonalEntryToCloud(savedEntry);
  const wasEditing = !!editingId;
  editingId = null;
  if (wasEditing) showDetail(idToShow); else showHome();
});

// ---------- ボタンの動き ----------
addButton.addEventListener('click', () => openForm(null));
$('cancel-button').addEventListener('click', () => {
  const wasEditing = editingId;
  editingId = null;
  if (wasEditing) showDetail(wasEditing); else showHome();
});
$('nav-home').addEventListener('click', () => { editingId = null; showHome(); });
$('nav-friends').addEventListener('click', showFriends);
$('nav-stats').addEventListener('click', showStats);
$('back-button').addEventListener('click', showHome);
$('edit-button').addEventListener('click', () => openForm(findEntry(currentId)));
$('delete-button').addEventListener('click', deleteCurrent);
document.querySelectorAll('.btn-result').forEach(btn => {
  btn.addEventListener('click', () => changeResult(btn.dataset.result));
});
$('filter-bar').addEventListener('click', event => {
  const chip = event.target.closest('.chip');
  if (!chip) return;
  currentFilter = chip.dataset.filter;
  document.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === chip));
  renderHome();
});

// =====================================================================
// 友人共有
// =====================================================================

function canShare() {
  return !!(Cloud && Cloud.enabled && cloudState.user && cloudState.group);
}

function toast(message) {
  const t = $('toast');
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
}

// エラーを画面に出す（共有に失敗しても、自分の記録は消えない）
function reportError(prefix, e) {
  console.error(e);
  toast(`${prefix}：${e && e.message ? e.message : '通信に失敗しました'}`);
}

// 1件の記録を、クラウドの共有に反映する
// wasShared：変更前に共有されていたか（共有をやめたときだけ、クラウドから消す）
async function syncEntryToCloud(entry, wasShared = entry && entry.shared) {
  if (!entry || !canShare()) return;
  try {
    if (entry.shared) await Cloud.publishEntry(entry);
    else if (wasShared) await Cloud.unpublishEntry(entry.id);
  } catch (e) { reportError('共有に失敗しました', e); }
}

// 個人記録を自分のGoogleアカウントのFirebaseに保存する
async function syncPersonalEntryToCloud(entry) {
  if (!entry || !Cloud || !cloudState.user) return;

  try {
    await Cloud.savePersonalEntry(entry);
  } catch (e) {
    reportError('個人記録のクラウド保存に失敗しました', e);
  }
}

// 個人記録をFirebaseから削除する
async function deletePersonalEntryFromCloud(entryId) {
  if (!Cloud || !cloudState.user) return;

  try {
    await Cloud.deletePersonalEntry(entryId);
  } catch (e) {
    reportError('個人記録のクラウド削除に失敗しました', e);
  }
}

// ログイン・グループ参加のあと、「共有する」の記録をまとめて反映する
async function syncAllShared() {
  if (!canShare()) return;
  try {
    for (const entry of loadEntries()) {
      if (entry.shared) await Cloud.publishEntry(entry);
    }
  } catch (e) { reportError('共有に失敗しました', e); }
}

async function onCloudState(state) {
  const hadGroup = cloudState.group && cloudState.group.id;
  cloudState = state;

  // ログインしていない場合
  if (!state.user) {
    setPersonalStorageKey(null);
  } else {
    // Googleアカウントごとの保存先に切り替える
    const uid = state.user.uid;
    setPersonalStorageKey(uid);

    try {
      // Firebaseから自分の記録を読み込む
      let entries = await Cloud.loadPersonalEntries();

      // Firebaseにまだ記録がなければ、以前の端末内記録を確認する
      if (entries.length === 0) {
        let oldEntries = [];

        try {
          oldEntries = JSON.parse(
            localStorage.getItem(STORAGE_KEY) || '[]'
          );
          if (!Array.isArray(oldEntries)) oldEntries = [];
        } catch (e) {
          oldEntries = [];
        }

        if (
          oldEntries.length > 0 &&
          confirm(
            `このGoogleアカウントに、以前の端末内記録 ${oldEntries.length} 件を移行しますか？`
          )
        ) {
          const result = await Cloud.migratePersonalEntries(oldEntries);

          // 移行後にFirebaseから読み直す
          entries = await Cloud.loadPersonalEntries();

          if (result.migrated) {
            alert(`${result.count} 件の記録を移行しました。`);
          }
        }
      }

      // 読み込み中に別アカウントへ切り替わっていないか確認
      if (!cloudState.user || cloudState.user.uid !== uid) return;

      saveEntries(entries);

      if (currentView === 'home') renderHome();
      if (currentView === 'detail') renderDetail();
      if (currentView === 'stats') renderStats();

    } catch (e) {
      reportError('個人記録の読み込みに失敗しました', e);
    }
  }

  const nowGroup = state.user && state.group ? state.group.id : null;

  if (unsubPosts) {
    unsubPosts();
    unsubPosts = null;
  }

  sharedPosts = [];

  if (nowGroup) {
    unsubPosts = Cloud.subscribePosts(posts => {
      sharedPosts = posts;
      if (currentView === 'friends') renderFriends();
      if (currentView === 'post') renderPost();
    });

    if (hadGroup !== nowGroup) syncAllShared();
  }

  if (currentView === 'friends') renderFriends();
  if (currentView === 'post' && !nowGroup) showFriends();
}

// ---------- みんな画面 ----------
function showFriends() {
  closeComments();
  showView('friends');
  renderFriends();
}

function button(text, className, onClick) {
  const b = el('button', className, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function panel(title, text) {
  const p = el('div', 'panel');
  if (title) p.append(el('h2', '', title));
  if (text) p.append(el('p', '', text));
  return p;
}

function renderFriends() {
  const box = $('friends-content');
  box.innerHTML = '';

  if (!Cloud || !Cloud.enabled) {
    const p = panel('共有機能はまだオフです',
      '友人と共有するには、Firebaseの設定が必要です。SETUP.md の手順に沿って、firebase-config.js を設定してください。');
    p.append(el('p', 'note', '設定するまでは、記録はこの端末だけで使えます。'));
    box.append(p);
    return;
  }
  if (!cloudState.ready) { box.append(panel('読み込み中…')); return; }

  // 1) ログイン前
  if (!cloudState.user) {
    const p = panel('友人と我慢を共有しよう', 'Googleアカウントでログインすると、グループを作ったり、招待コードで参加したりできます。');
    p.append(button('Googleでログイン', 'btn btn-primary', async () => {
      try { await Cloud.signIn(); } catch (e) { reportError('ログインできませんでした', e); }
    }));
    p.append(el('p', 'note', '共有した記録には、Googleアカウントの表示名が付きます。'));
    box.append(p);
    return;
  }

  // 2) ログイン済み・グループなし
  if (!cloudState.group) {
    const create = panel('グループを作る', '友人を招待するためのグループを作ります。');
    const nameInput = el('input'); nameInput.type = 'text'; nameInput.maxLength = 20; nameInput.placeholder = '例：我慢仲間';
    create.append(nameInput, button('作成する', 'btn btn-primary', async () => {
      const name = nameInput.value.trim();
      if (!name) { toast('グループ名を入力してください'); return; }
      try { await Cloud.createGroup(name); } catch (e) { reportError('グループを作れませんでした', e); }
    }));

    const join = panel('招待コードで参加', '友人から教えてもらった6文字のコードを入力します。');
    const codeInput = el('input'); codeInput.type = 'text'; codeInput.maxLength = 6; codeInput.placeholder = '例：K7Q2MX';
    join.append(codeInput, button('参加する', 'btn btn-primary', async () => {
      if (!codeInput.value.trim()) { toast('招待コードを入力してください'); return; }
      try { await Cloud.joinGroup(codeInput.value); } catch (e) { reportError('参加できませんでした', e); }
    }));

    const account = panel();
    account.append(el('p', 'note', `ログイン中：${cloudState.user.name}`),
      button('ログアウト', 'btn btn-secondary', () => Cloud.signOut()));
    box.append(create, join, account);
    return;
  }

  // 3) グループあり
  const g = cloudState.group;
  const head = panel();
  const row = el('div', 'group-header');
  const info = el('div');
  info.append(el('p', 'group-name', g.name), el('p', 'note', `メンバー ${g.members.length}人 / 招待コード`));
  info.append(el('p', 'invite-code', g.id));
  row.append(info, button('コピー', 'small-btn', async () => {
    try { await navigator.clipboard.writeText(g.id); toast('招待コードをコピーしました'); }
    catch (e) { toast('コピーできませんでした。コードを直接伝えてください'); }
  }));
  head.append(row);
  box.append(head);

  // 今月の節約ランキング
  const thisMonth = monthKey(new Date().toISOString());
  const totals = {};
  sharedPosts.filter(p => p.result === 'kept' && monthKey(p.createdAt) === thisMonth).forEach(p => {
    totals[p.ownerUid] = totals[p.ownerUid] || { name: p.ownerName, sum: 0 };
    totals[p.ownerUid].sum += p.amount;
  });
  const ranked = Object.values(totals).sort((a, b) => b.sum - a.sum);
  const rank = panel('今月の我慢ランキング');
  if (!ranked.length) rank.append(el('p', 'note', 'まだ誰も「我慢できた」を共有していません。'));
  const ul = el('ul', 'ranking');
  ranked.forEach((r, i) => {
    const li = el('li');
    li.append(el('span', '', `${i + 1}位 ${r.name}`), el('strong', '', `${yen(r.sum)}円`));
    ul.append(li);
  });
  rank.append(ul);
  box.append(rank);

  // タイムライン
  box.append(el('h2', 'section-title', 'みんなの記録'));
  if (!sharedPosts.length) box.append(el('p', 'empty-message', 'まだ共有された記録がありません。記録するときに「友人に共有する」をオンにしてみましょう。'));
  const list = el('ul', 'entry-list');
  sharedPosts.forEach(post => {
    const li = el('li', 'entry-card');
    li.addEventListener('click', () => showPost(post.id));
    if (post.image) { const img = el('img', 'entry-thumb'); img.src = post.image; img.alt = ''; li.append(img); }
    else li.append(el('div', 'entry-thumb-empty', '💪'));
    const main = el('div', 'entry-main');
    main.append(el('p', 'entry-owner', post.ownerName), el('p', 'entry-name', post.name),
      el('p', 'entry-amount', `${yen(post.amount)}円`), el('p', 'entry-date', formatDate(post.createdAt)));
    li.append(main, makeBadge(post.result));
    list.append(li);
  });
  box.append(list);

  const acc = panel();
  acc.append(el('p', 'note', `ログイン中：${cloudState.user.name}`),
    button('ログアウト', 'btn btn-secondary', () => Cloud.signOut()),
    button('このグループを抜ける', 'btn btn-text', async () => {
      if (!confirm('このグループから抜けます。共有した記録はグループに残ります。よろしいですか？')) return;
      try { await Cloud.leaveGroup(); } catch (e) { reportError('抜けられませんでした', e); }
    }));
  box.append(acc);
}

// ---------- 共有投稿の詳細（リアクション・コメント） ----------
function closeComments() {
  if (unsubComments) { unsubComments(); unsubComments = null; }
  postComments = [];
}

function showPost(id) {
  closeComments();
  currentPostId = id;
  showView('post');
  renderPost();
  unsubComments = Cloud.subscribeComments(id, list => {
    postComments = list;
    if (currentView === 'post') renderComments();
  });
}

function renderPost() {
  const post = sharedPosts.find(p => p.id === currentPostId);
  const box = $('post-content');
  if (!post) { showFriends(); return; }

  // コメント入力中に再描画されて入力が消えないよう、一覧と入力欄は別々に作る
  const keepInput = $('comment-input-shared') ? $('comment-input-shared').value : '';
  box.innerHTML = '';

  const card = el('div', 'detail-card');
  if (post.image) { const img = el('img'); img.src = post.image; img.alt = post.name; card.append(img); }
  const body = el('div', 'detail-body');
  body.append(el('p', 'entry-owner', post.ownerName), el('h2', 'detail-name', post.name),
    el('p', 'detail-amount', `${yen(post.amount)}円`), makeBadge(post.result));
  if (post.comment) body.append(el('p', 'detail-comment', post.comment));
  body.append(el('p', 'detail-date', formatDate(post.createdAt)));
  card.append(body);
  box.append(card);

  // リアクション（1人1つ。もう一度押すと取り消し）
  const mine = cloudState.user ? (post.reactions || {})[cloudState.user.uid] : null;
  const bar = el('div', 'reaction-bar');
  REACTIONS.forEach(r => {
    const count = Object.values(post.reactions || {}).filter(t => t === r.type).length;
    const b = button(count ? `${r.label} ${count}` : r.label, 'reaction-btn' + (mine === r.type ? ' mine' : ''), async () => {
      try { await Cloud.setReaction(post.id, mine === r.type ? null : r.type); }
      catch (e) { reportError('リアクションできませんでした', e); }
    });
    bar.append(b);
  });
  box.append(bar);

  // コメント
  box.append(el('h2', 'section-title', 'コメント'));
  const ul = el('ul', 'comment-list'); ul.id = 'comment-list';
  box.append(ul);

  const form = el('form', 'comment-form');
  const input = el('input'); input.type = 'text'; input.id = 'comment-input-shared';
  input.maxLength = 200; input.placeholder = 'コメントを書く'; input.value = keepInput;
  const send = el('button', 'btn btn-primary', '送信'); send.type = 'submit';
  form.append(input, send);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    try { await Cloud.addComment(post.id, text); }
    catch (e) { input.value = text; reportError('コメントできませんでした', e); }
  });
  box.append(form);

  box.append(button('一覧に戻る', 'btn btn-text', showFriends));
  renderComments();
}

function renderComments() {
  const ul = $('comment-list');
  if (!ul) return;
  ul.innerHTML = '';
  if (!postComments.length) { ul.append(el('li', 'note', 'まだコメントはありません。')); return; }
  postComments.forEach(c => {
    const li = el('li', 'comment-item');
    const meta = el('p', 'comment-meta');
    meta.append(el('span', '', `${c.authorName}・${formatDate(c.createdAt)}`));
    if (cloudState.user && c.authorUid === cloudState.user.uid) {
      meta.append(button('削除', 'small-btn', async () => {
        try { await Cloud.deleteComment(currentPostId, c.id); } catch (e) { reportError('削除できませんでした', e); }
      }));
    }
    li.append(meta, el('p', 'comment-text', c.text));
    ul.append(li);
  });
}

// ---------- 起動 ----------
showHome();

// cloud.js を読み込む。読み込めなくても（設定前・オフライン・ファイル直開きなど）、
// 自分用の機能はそのまま使える。
(window.GAMAN_CLOUD ? Promise.resolve(window.GAMAN_CLOUD) : import('./cloud.js'))
  .then(mod => {
    Cloud = mod;
    return Cloud.init(onCloudState);
  })
  .catch(e => {
    console.warn('共有機能を読み込めませんでした（自分用の機能は使えます）', e);
    Cloud = null;
    cloudState = { ready: true, user: null, group: null };
  });
