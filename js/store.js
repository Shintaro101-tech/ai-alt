import { DEFAULT_LEVEL, levelKey } from './levels.js';
// Lessons are kept in this browser (IndexedDB, so pictures fit) and can be exported
// as JSON files to keep or move to another computer.

import { uid } from './util.js';

const DB = 'ai-alt';
const STORE = 'lessons';
let dbp = null;

function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error);
  });
}

export async function listLessons() {
  const all = (await tx('readonly', (s) => s.getAll())) || [];
  return all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
export const getLesson = (id) => tx('readonly', (s) => s.get(id));
export const deleteLesson = (id) => tx('readwrite', (s) => s.delete(id));
export async function saveLesson(lesson) {
  lesson.updatedAt = Date.now();
  await tx('readwrite', (s) => s.put(lesson));
  return lesson;
}

export function blankLesson() {
  return {
    id: uid(),
    title: '新しいレッスン',
    alt: 'emma',
    cefr: DEFAULT_LEVEL,
    level: '',
    plan: '',
    slides: [blankSlide()],
    pictures: [],
  };
}
export const blankSlide = () => ({ id: uid(), title: '', body: '', image: '', note: '' });

// Turns an imported JSON file (or a copy) into a lesson with fresh ids.
export function normalizeLesson(raw, { fresh = true } = {}) {
  const l = { ...blankLesson(), ...raw };
  l.cefr = levelKey(l.cefr);
  if (fresh) l.id = uid();
  l.slides = (Array.isArray(raw.slides) ? raw.slides : []).map((s) => ({ ...blankSlide(), ...s, id: uid() }));
  if (!l.slides.length) l.slides = [blankSlide()];
  l.pictures = (Array.isArray(raw.pictures) ? raw.pictures : []).filter((p) => p?.src)
    .map((p) => ({ id: uid(), name: String(p.name || ''), note: String(p.note || ''), src: p.src }));
  return l;
}

// The example lesson (Unit 8, Second Conditional: slides with PowerPoint animations, closing music and
// the ALT's script). It is a file of its own (about 22 MB), added once on the first visit.
// Change ?v= when the file changes, so browsers don't keep the old one.
const EXAMPLE_URL = 'assets/examples/unit8-second-conditional.aialt.json?v=3';
export async function addExample() {
  const res = await fetch(EXAMPLE_URL);
  if (!res.ok) throw new Error(`例のレッスンを読み込めませんでした（${res.status}）。`);
  return saveLesson(normalizeLesson(await res.json()));
}
export async function seedExample() {
  let seeded = false;
  try { seeded = localStorage.getItem('aialt:seeded') === '1'; } catch {}
  if (seeded) return false;
  try { localStorage.setItem('aialt:seeded', '1'); } catch {}
  try {
    await addExample();
  } catch (err) {
    try { localStorage.removeItem('aialt:seeded'); } catch {}
    throw err;
  }
  return true;
}

// Deletes everything AI-ALT keeps in this browser: the lessons, the API key and the settings
// (microphone, speaker, volume). Used by "このブラウザのデータをすべて削除".
export async function clearAllData() {
  for (const s of [localStorage, sessionStorage]) {
    try { Object.keys(s).filter((k) => k.startsWith('aialt:')).forEach((k) => s.removeItem(k)); } catch {}
  }
  if (dbp) { try { (await dbp).close(); } catch {} dbp = null; }
  await new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve(); // finishes once other tabs of AI-ALT close
  });
}
