// ===== 友人共有（Firebase）担当のファイル =====
// app.js から呼び出される。Firebaseに関する処理はすべてここに集めている。
//
// データの構造（Firestore）
//   users/{uid}                          … { groupId }               自分が入っているグループ
//   groups/{招待コード}                   … { name, members:[uid] }   グループ（招待コード＝ドキュメントID）
//   groups/{コード}/posts/{uid_記録id}    … 共有された記録（reactionsも持つ）
//   groups/{コード}/posts/{id}/comments/{自動ID} … コメント

import { firebaseConfig } from './firebase-config.js';

const V = '10.12.2';   // Firebase SDKのバージョン
export const enabled = !!firebaseConfig.apiKey && !String(firebaseConfig.apiKey).startsWith('YOUR');

let F = null;                 // Firebaseの関数をまとめて持つ
let auth = null, db = null;
let user = null;              // ログイン中のユーザー
let groupInfo = null;         // 入っているグループ { id, name, members }
let notify = () => {};

function getState() {
  return {
    ready: true,
    user: user ? { uid: user.uid, name: user.displayName || '名無し' } : null,
    group: groupInfo
  };
}

// ---------- 起動 ----------
export async function init(onState) {
  notify = onState;
  if (!enabled) { onState(getState()); return; }

  const [appMod, authMod, fsMod] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`)
  ]);
  F = { ...authMod, ...fsMod };
  const app = appMod.initializeApp(firebaseConfig);
  auth = F.getAuth(app);
  db = F.getFirestore(app);

  F.onAuthStateChanged(auth, async u => {
    user = u;
    groupInfo = null;
    if (u) {
      try { await loadGroup(); } catch (e) { console.error(e); }
    }
    notify(getState());
  });
}

async function loadGroup() {
  const userSnap = await F.getDoc(F.doc(db, 'users', user.uid));
  const gid = userSnap.exists() ? userSnap.data().groupId : null;
  if (!gid) return;
  const gSnap = await F.getDoc(F.doc(db, 'groups', gid));
  if (!gSnap.exists()) return;
  const g = gSnap.data();
  if (!g.members.includes(user.uid)) return;
  groupInfo = { id: gid, name: g.name, members: g.members };
}

// ---------- ログイン ----------
export async function signIn() {
  await F.signInWithPopup(auth, new F.GoogleAuthProvider());
}
export async function signOut() {
  await F.signOut(auth);
}

// ---------- グループ ----------
function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // 紛らわしい文字(0,O,1,Iなど)は除く
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, b => chars[b % chars.length]).join('');
}

export async function createGroup(name) {
  const code = makeCode();
  await F.setDoc(F.doc(db, 'groups', code), {
    name, members: [user.uid], createdBy: user.uid, createdAt: new Date().toISOString()
  });
  await F.setDoc(F.doc(db, 'users', user.uid), { groupId: code });
  groupInfo = { id: code, name, members: [user.uid] };
  notify(getState());
}

export async function joinGroup(rawCode) {
  const code = rawCode.trim().toUpperCase();
  const ref = F.doc(db, 'groups', code);
  const snap = await F.getDoc(ref);
  if (!snap.exists()) throw new Error('招待コードが見つかりません');
  const g = snap.data();
  if (!g.members.includes(user.uid)) {
    await F.updateDoc(ref, { members: F.arrayUnion(user.uid) });
  }
  await F.setDoc(F.doc(db, 'users', user.uid), { groupId: code });
  groupInfo = { id: code, name: g.name, members: [...new Set([...g.members, user.uid])] };
  notify(getState());
}

export async function leaveGroup() {
  // 自分の画面から外れるだけ（グループ自体と過去の投稿は残る）
  await F.setDoc(F.doc(db, 'users', user.uid), { groupId: null });
  groupInfo = null;
  notify(getState());
}

// ---------- 記録の共有 ----------
const postRef = id => F.doc(db, 'groups', groupInfo.id, 'posts', id);
const myPostId = entryId => `${user.uid}_${entryId}`;

export async function publishEntry(e) {
  const data = {
    ownerUid: user.uid,
    ownerName: user.displayName || '名無し',
    name: e.name, amount: e.amount, result: e.result,
    comment: e.comment || '',
    // Firestoreは1件1MBまで。大きすぎる写真は共有しない
    image: e.image && e.image.length < 700000 ? e.image : '',
    createdAt: e.createdAt,
    reactions: {}     // merge:true なので、すでに付いたリアクションは消えない
  };
  await F.setDoc(postRef(myPostId(e.id)), data, { merge: true });
}

export async function unpublishEntry(entryId) {
  await F.deleteDoc(postRef(myPostId(entryId)));
}

export function subscribePosts(callback) {
  const q = F.query(
    F.collection(db, 'groups', groupInfo.id, 'posts'),
    F.orderBy('createdAt', 'desc'), F.limit(100)
  );
  return F.onSnapshot(q,
    snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
    err => console.error(err));
}

// ---------- リアクション・コメント ----------
export async function setReaction(postId, type) {
  // type が null なら自分のリアクションを取り消す
  const value = type === null ? F.deleteField() : type;
  await F.updateDoc(postRef(postId), { [`reactions.${user.uid}`]: value });
}

export function subscribeComments(postId, callback) {
  const q = F.query(F.collection(postRef(postId), 'comments'), F.orderBy('createdAt', 'asc'));
  return F.onSnapshot(q,
    snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
    err => console.error(err));
}

export async function addComment(postId, text) {
  await F.addDoc(F.collection(postRef(postId), 'comments'), {
    authorUid: user.uid,
    authorName: user.displayName || '名無し',
    text, createdAt: new Date().toISOString()
  });
}

export async function deleteComment(postId, commentId) {
  await F.deleteDoc(F.doc(postRef(postId), 'comments', commentId));
}
// ===== 個人記録（Googleアカウントごとに保存） =====

export async function loadPersonalEntries() {
  if (!user || !db) return [];

  const ref = F.collection(db, 'users', user.uid, 'entries');
  const snap = await F.getDocs(ref);

  return snap.docs.map(d => d.data());
}

export async function savePersonalEntry(entry) {
  if (!user || !db) throw new Error('ログインが必要です');

  await F.setDoc(
    F.doc(db, 'users', user.uid, 'entries', String(entry.id)),
    entry
  );
}

export async function deletePersonalEntry(entryId) {
  if (!user || !db) throw new Error('ログインが必要です');

  await F.deleteDoc(
    F.doc(db, 'users', user.uid, 'entries', String(entryId))
  );
}

// ===== 既存の端末内記録をFirebaseへ移行 =====

export async function migratePersonalEntries(entries) {
  if (!user || !db) throw new Error('ログインが必要です');

  const ref = F.collection(db, 'users', user.uid, 'entries');
  const snap = await F.getDocs(ref);

  // Firebaseにすでに記録がある場合は上書きしない
  if (!snap.empty) {
    return { migrated: false, reason: 'already-exists' };
  }

  for (const entry of entries) {
    await savePersonalEntry(entry);
  }

  return { migrated: true, count: entries.length };
}
