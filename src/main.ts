import { createClient, type Session } from '@supabase/supabase-js';
import './style.css';
import { rank } from './rank';
import { search, setImdb, topSong, SOURCES, type Hit } from './art';

type Phase = 'closed' | 'nominate' | 'vote' | 'results';
type Cat = { id: string; name: string; sort: number; image_url: string | null; subtitle: string | null; kind: 'text' | 'gif'; source: string | null };
type Entry = { id: number; category_id: string; title: string; hidden: boolean; merged_into: number | null; media_url: string | null; image_url: string | null; audio_url: string | null };
type Match = { w: number; l: number };

const sb = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY, { auth: { flowType: 'pkce' } });
setImdb(async q => { const { data, error } = await sb.functions.invoke('resolve-gif', { body: { imdb: q } }); if (error) throw error; return typeof data === 'string' ? JSON.parse(data) : data; });
const $ = (s: string) => document.querySelector(s) as HTMLElement;
const app = $('#app');
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const shuffle = <T>(a: T[]) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

let session: Session | null = null, admin = false, voted = false;
// Admin preview: view any phase without changing what everyone else sees.
let preview = (() => { try { return sessionStorage.getItem('aw-preview') as Phase | null; } catch { return null; } })();
const P = (): Phase => (admin && preview) || phase;
let stopShow: (() => void) | null = null;
let phase: Phase = 'closed', year = 2026, cats: Cat[] = [], entries: Entry[] = [];

const live = (c: string) => entries.filter(e => e.category_id === c && !e.hidden && e.merged_into == null);
const byId = (id: number) => entries.find(e => e.id === id);
const root = (id: number): number => { let e = byId(id), g = 0; while (e?.merged_into != null && g++ < 20) e = byId(e.merged_into); return e?.id ?? id; };

// GIFs: only links that don't expire. Page links from Giphy and Imgur are turned into direct media links.
const GIF_OK = /^https:\/\/(media\d*\.tenor\.com|media\d*\.giphy\.com|i\.giphy\.com|i\.imgur\.com|[a-z0-9-]+\.klipy\.com)\/\S+$/i;
async function gifUrl(raw: string): Promise<string> {
  let u = raw.trim().replace(/[.,;)]+$/, '');
  // Discord's "Copy Media Link" wraps the real link in its image proxy: unwrap it.
  const px = u.match(/^https:\/\/(?:images|media)-ext-\d+\.discordapp\.net\/external\/[^/]+\/(https?)\/(.+)$/);
  if (px) u = `${px[1]}://${px[2]}`;
  const g = u.match(/^https:\/\/giphy\.com\/gifs\/(?:\S*-)?([A-Za-z0-9]+)\/?$/); if (g) u = `https://media.giphy.com/media/${g[1]}/giphy.gif`;
  const i = u.match(/^https:\/\/imgur\.com\/([A-Za-z0-9]+)$/); if (i) u = `https://i.imgur.com/${i[1]}.gif`;
  if (/^https:\/\/i\.imgur\.com\/\w+\.gifv$/.test(u)) u = u.replace(/\.gifv$/, '.mp4');
  if (/^https:\/\/(www\.)?(klipy\.com|tenor\.com)\//.test(u)) {
    const { data, error } = await sb.functions.invoke('resolve-gif', { body: { url: u } });
    if (error || !data?.media) throw new Error("Couldn't read that GIF page. In Discord, right-click the GIF and choose \"Copy Media Link\" instead.");
    u = data.media;
  }
  if (/discordapp\.(com|net)|discord\.com/.test(u)) throw new Error("That's a Discord upload link, which expires after a day. Use a GIF from Discord's GIF picker, Klipy, Tenor, Giphy or Imgur instead.");
  if (!GIF_OK.test(u)) throw new Error('Paste a GIF link from Klipy, Tenor, Giphy or Imgur.');
  return u;
}
const caption = (e: Entry) => e.media_url && (e.title === e.media_url || e.title.startsWith('gif:')) ? '' : e.title;
function show(id: number, big = false) {
  const e = byId(id); if (!e) return '';
  if (!e.media_url) return e.image_url ? `<span class="art${big ? ' big' : ''}"><img src="${esc(e.image_url)}" alt="" loading="lazy"><span>${esc(e.title)}</span></span>` : esc(e.title);
  const u = esc(e.media_url), cap = caption(e);
  const m = /\.(mp4|webm)(\?|$)/i.test(e.media_url) ? `<video src="${u}" autoplay loop muted playsinline></video>` : `<img src="${u}" alt="${esc(cap || 'GIF')}" loading="lazy">`;
  return `<span class="gif${big ? ' big' : ''}">${m}${cap ? `<span>${esc(cap)}</span>` : ''}</span>`;
}
const sub = (c: Cat) => c.subtitle ? `<p class="subt">${esc(c.subtitle)}</p>` : '';
const addForm = (c: Cat, ph: string) => c.kind === 'gif'
  ? `<form data-c="${esc(c.id)}" class="gform"><input name="u" inputmode="url" placeholder="Paste a GIF link" required><input name="t" maxlength="80" placeholder="Caption (optional)"><button class="gold">Add</button></form>`
  : `<form data-c="${esc(c.id)}" class="sform"><div class="row0"><input name="t" maxlength="80" placeholder="${c.source && c.source !== 'none' ? 'Search to add a nominee' : ph}" autocomplete="off" required><button class="gold">Add</button></div><div class="sugg"></div></form>`;

// Wires every add-entry form on the page: GIF links, plain titles, and search-with-cover-art.
function wireForms(after: () => void) {
  app.querySelectorAll<HTMLFormElement>('form[data-c]').forEach(f => {
    const go = async (pick?: Hit) => { try { await addEntry(f, pick); } catch (e: any) { return alert(e.message); } await load(); after(); };
    f.onsubmit = ev => { ev.preventDefault(); go(); };
    const c = cats.find(x => x.id === f.dataset.c)!, box = f.querySelector('.sugg') as HTMLElement | null, inp = f.querySelector('input[name=t]') as HTMLInputElement;
    if (!box || !c.source || c.source === 'none') return;
    let t: number | undefined, seq = 0;
    inp.oninput = () => {
      clearTimeout(t); const q = inp.value.trim();
      if (q.length < 2) { box.innerHTML = ''; return; }
      t = window.setTimeout(async () => {
        const my = ++seq, low = q.toLowerCase();
        const have = live(c.id).filter(e => e.title.toLowerCase().includes(low)).slice(0, 3);
        let hits: Hit[] = [];
        try { hits = await search(c.source!, q); } catch { /* offline or blocked: typed title still works */ }
        if (my !== seq) return;
        box.innerHTML = have.map(e => `<div class="hit have">${show(e.id)}<small>Already nominated</small></div>`).join('') +
          hits.map((h, i) => `<button type="button" class="hit" data-i="${i}">${h.image ? `<img src="${esc(h.image)}" alt="" loading="lazy">` : '<i></i>'}<span>${esc(h.title)}<small>${esc(h.sub)}</small></span></button>`).join('') +
          `<button type="button" class="hit plain" data-i="-1"><i></i><span>Add "${esc(q)}" without a picture</span></button>`;
        box.querySelectorAll<HTMLButtonElement>('button.hit').forEach(b => b.onclick = () => { const i = +b.dataset.i!; go(i < 0 ? undefined : hits[i]); });
      }, 350);
    };
  });
}
async function addEntry(f: HTMLFormElement, pick?: Hit) {
  const c = cats.find(x => x.id === f.dataset.c)!, fd = new FormData(f);
  const t = String(fd.get('t') || '').trim().replace(/\s+/g, ' ');
  let row: Partial<Entry>;
  if (c.kind === 'gif') { const u = await gifUrl(String(fd.get('u') || '')); row = { category_id: c.id, title: t || 'gif:' + u.slice(-70), media_url: u }; }
  else {
    const title = (pick ? pick.title : t).slice(0, 80); if (!title) return;
    const { error } = await sb.rpc('nominate_entry', { c: c.id, t: title, img: pick?.image ?? null });
    if (error) throw error;
    return;
  }
  const { error } = await sb.from('entries').insert(row);
  if (error && error.code !== '23505') throw error;
}

async function load() {
  const [{ data: s, error: se }, { data: c }, { data: e }] = await Promise.all([
    sb.from('settings').select('phase,year').single(),
    sb.from('categories').select('*').order('sort'),
    sb.from('entries').select('*').order('title'),
  ]);
  if (se) throw new Error(`Couldn't read settings (${se.message}). Check the database setup.`);
  phase = s?.phase ?? 'closed'; year = s?.year ?? 2026; cats = c ?? []; entries = e ?? [];
  if (session) {
    const [{ data: a }, { data: v }] = await Promise.all([
      sb.from('admins').select('user_id').eq('user_id', session.user.id).maybeSingle(),
      sb.from('voters').select('user_id').eq('user_id', session.user.id).maybeSingle(),
    ]);
    admin = !!a; voted = !!v;
  }
  $('#title').textContent = `The ${year} Awards`;
  document.title = `The ${year} Awards`;
}

function header() {
  const name = session?.user.user_metadata?.full_name || session?.user.user_metadata?.name;
  $('#who').innerHTML = session
    ? `${admin ? '<a href="#admin">Admin</a>' : ''}<span>${esc(name)}</span><button class="link" id="out">Log out</button>`
    : '<button class="link" id="hli">Log in with Discord</button>';
  const hl = document.getElementById('hli'); if (hl) hl.onclick = login;
  const o = document.getElementById('out'); if (o) o.onclick = async () => { await sb.auth.signOut(); location.reload(); };
}

const login = () => sb.auth.signInWithOAuth({ provider: 'discord', options: { redirectTo: location.origin + location.pathname } });
function loginCard(what: string) {
  app.innerHTML = `<section class="hero"><h1>The ${year} Awards</h1><p>${what}</p>
    <button class="gold" id="li">Log in with Discord</button>
    <p class="muted small">Login is only used to make sure everyone votes once. Your ballot is stored with no link to your account, so nobody can see who voted for what.</p></section>`;
  $('#li').onclick = login;
}

/* ---------- nominations ---------- */
function nominate() {
  if (!session) return loginCard('Nominations are open. Add your favourite releases of the year.');
  app.innerHTML = `<section class="hero"><h1>Nominations are open</h1><p>Add anything <b>released in ${year}</b> that deserves a shot. Everything here goes into the head-to-head vote, so check the list before adding to avoid duplicates.</p></section>
    <div class="grid">${cats.map(c => `<section class="card"><h2>${esc(c.name)}</h2>${sub(c)}
      <ul class="list">${live(c.id).map(e => `<li>${show(e.id)}</li>`).join('') || '<li class="muted">No nominees yet</li>'}</ul>
      ${addForm(c, 'Add a nominee')}</section>`).join('')}</div>`;
  wireForms(nominate);
}

/* ---------- voting ---------- */
type CatRun = { round: number[]; next: number[]; i: number; done: boolean };
type VoteState = { ci: number; runs: Record<string, CatRun>; res: Match[] };
const vKey = () => `aw-vote-${session?.user.id}${admin && preview ? '-preview' : ''}`;
let V: VoteState;

function startRun(c: string): CatRun { const ids = shuffle(live(c).map(e => e.id)); return { round: ids, next: [], i: 0, done: ids.length < 2 }; }
function advance(r: CatRun, winner: number) {
  r.next.push(winner); r.i += 2;
  if (r.i === r.round.length - 1) { r.next.push(r.round[r.i]); r.i++; } // odd one out gets a bye
  if (r.i >= r.round.length) { if (r.next.length < 2) r.done = true; else { r.round = shuffle(r.next); r.next = []; r.i = 0; } }
}
const roundName = (n: number) => n === 2 ? 'Final' : n <= 4 ? 'Semi-final' : n <= 8 ? 'Quarter-final' : `Round of ${n}`;

function vote() {
  if (!session) return loginCard('Voting is open. Pick your favourites in quick head-to-head matchups.');
  if (voted && !(admin && preview)) return void (app.innerHTML = `<section class="hero"><h1>Your ballot is in</h1><p>Thanks for voting. Winners are revealed after the new year.</p></section>`);
  try { V = JSON.parse(localStorage.getItem(vKey()) || 'null'); } catch { V = null as any; }
  if (!V) V = { ci: 0, runs: {}, res: [] };
  const vc = cats.filter(c => live(c.id).length >= 2);
  const save = () => { try { localStorage.setItem(vKey(), JSON.stringify(V)); } catch { /* ignore */ } };
  const draw = () => {
    const c = vc[V.ci];
    if (!c) {
      app.innerHTML = `<section class="hero"><h1>All done</h1><p>You made ${V.res.length} picks across ${vc.length} categories. Submit to lock in your ballot. You can't change it afterwards.</p>
        <div class="row"><button class="gold" id="sub">Submit my ballot</button><button class="ghost" id="redo">Start over</button></div></section>`;
      $('#sub').onclick = async () => {
        ($('#sub') as HTMLButtonElement).disabled = true;
        if (admin && preview) { localStorage.removeItem(vKey()); app.innerHTML = '<section class="hero"><h1>Preview ballot finished</h1><p>Nothing was submitted. Switch back to Voting to try again.</p></section>'; return; }
        const { error } = await sb.rpc('submit_ballot', { results: V.res });
        if (error) { alert(error.message); ($('#sub') as HTMLButtonElement).disabled = false; return; }
        localStorage.removeItem(vKey()); voted = true; vote();
      };
      $('#redo').onclick = () => { V = { ci: 0, runs: {}, res: [] }; save(); draw(); };
      return;
    }
    const r = V.runs[c.id] ??= startRun(c.id);
    if (r.done || r.round.length < 2) { r.done = true; V.ci++; save(); return draw(); }
    const a = byId(r.round[r.i])!, b = byId(r.round[r.i + 1])!;
    app.innerHTML = `<section class="vote">
      <p class="muted">Category ${V.ci + 1} of ${vc.length} · ${roundName(r.round.length)}</p>
      <h1>${esc(c.name)}</h1>${sub(c)}
      <div class="vs"><button class="pick" data-w="${a.id}" data-l="${b.id}">${show(a.id)}</button><span>vs</span><button class="pick" data-w="${b.id}" data-l="${a.id}">${show(b.id)}</button></div>
      <div class="row"><button class="ghost" id="idk">Can't decide</button><button class="ghost" id="skip">Skip category</button></div></section>`;
    app.querySelectorAll<HTMLButtonElement>('.pick').forEach(btn => btn.onclick = () => {
      const w = +btn.dataset.w!, l = +btn.dataset.l!; V.res.push({ w, l }); advance(r, w); save(); draw();
    });
    $('#idk').onclick = () => { advance(r, Math.random() < .5 ? a.id : b.id); save(); draw(); };
    $('#skip').onclick = () => { r.done = true; save(); draw(); };
  };
  draw();
}

/* ---------- results ---------- */
async function ranked() {
  const { data, error } = await sb.rpc('get_matchups');
  if (error) throw error;
  const m = (data as Match[]).map(x => ({ w: root(x.w), l: root(x.l) }));
  return cats.map(c => ({ cat: c, list: rank(live(c.id).map(e => e.id), m).map(x => ({ ...x, title: byId(x.id)!.title })) }));
}
async function results() {
  const R = await ranked();
  app.innerHTML = `<section class="hero"><h1>The winners</h1><p>Full rankings from every head-to-head matchup.</p></section>
    <div class="grid">${R.map(({ cat, list }) => `<section class="card"><h2>${esc(cat.name)}</h2>
      <ol class="rank">${list.map(x => `<li><span>${show(x.id)}</span><small>${x.wins}–${x.losses}</small></li>`).join('')}</ol></section>`).join('')}</div>`;
}

/* ---------- admin ---------- */
async function adminView() {
  if (!admin) { app.innerHTML = '<p>Admins only.</p>'; return; }
  const { data: n } = await sb.rpc('voter_count');
  const phases: [Phase, string][] = [['closed', 'Closed'], ['nominate', 'Nominations'], ['vote', 'Voting'], ['results', 'Results']];
  app.innerHTML = `<section class="hero"><h1>Admin</h1>
    <div class="row">${phases.map(([p, l]) => `<button class="${p === phase ? 'gold' : 'ghost'}" data-p="${p}">${l}</button>`).join('')}</div>
    <p class="muted">Live phase: <b>${phase}</b> (what everyone sees) · Use "View as" at the bottom to preview any phase without changing it · ${n ?? 0} ballots submitted · <a href="#present">Open presenter</a></p>
    <div class="row"><button class="ghost danger" id="wipe">Delete all votes</button></div>
    <p class="muted small">Tidy entries before you switch to Voting: the list people vote on is what's live at that moment.</p></section>
    <div class="grid">${cats.map(c => {
      const all = entries.filter(e => e.category_id === c.id);
      return `<section class="card"><form class="catf" data-cat="${esc(c.id)}">
        <input name="name" value="${esc(c.name)}" maxlength="60" aria-label="Category name" required>
        <input name="subtitle" value="${esc(c.subtitle)}" maxlength="140" placeholder="Subheading (optional)" aria-label="Subheading">
        <div class="row"><select name="kind" aria-label="Category type"><option value="text"${c.kind === 'text' ? ' selected' : ''}>Titles</option><option value="gif"${c.kind === 'gif' ? ' selected' : ''}>GIFs</option></select>
        <select name="source" aria-label="Cover art lookup">${Object.entries(SOURCES).map(([v, l]) => `<option value="${v}"${(c.source || 'none') === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <input name="sort" type="number" value="${c.sort}" aria-label="Order" style="width:80px"><button class="ghost">Save</button></div></form>
        <ul class="list adm">${all.map(e => `<li class="${e.hidden || e.merged_into ? 'off' : ''}">
        <span>${show(e.id)}${e.merged_into ? ` <small>→ ${esc(byId(e.merged_into)?.title)}</small>` : ''}${e.hidden ? ' <small>hidden</small>' : ''}</span>
        <button class="link" data-a="ren" data-id="${e.id}">Rename</button>
        ${e.media_url ? '' : `<button class="link" data-a="img" data-id="${e.id}">Picture</button>`}
        ${c.source === 'album' ? `<button class="link" data-a="song" data-id="${e.id}">${e.audio_url ? 'Song ✓' : 'Song'}</button>` : ''}
        <button class="link" data-a="del" data-id="${e.id}">Delete</button>
        <button class="link" data-a="hide" data-id="${e.id}">${e.hidden ? 'Unhide' : 'Hide'}</button>
        ${e.merged_into ? `<button class="link" data-a="unmerge" data-id="${e.id}">Unmerge</button>` : `<select data-a="merge" data-id="${e.id}" aria-label="Merge into"><option value="">Merge into…</option>${all.filter(o => o.id !== e.id && !o.merged_into).map(o => `<option value="${o.id}">${esc(caption(o) || o.media_url)}</option>`).join('')}</select>`}
      </li>`).join('') || '<li class="muted">No entries</li>'}</ul>
      ${addForm(c, 'Add entry')}</section>`;
    }).join('')}</div>
    <section class="card" style="margin-top:16px"><h2>New category</h2><form id="newcat" class="row"><input name="name" maxlength="60" placeholder="e.g. Song of the Year" required><select name="kind" aria-label="Category type"><option value="text">Titles</option><option value="gif">GIFs</option></select><button class="gold">Add category</button></form></section>`;
  const redo = async (p: PromiseLike<{ error: any }>) => { const { error } = await p; if (error) alert(error.message); await load(); adminView(); };
  app.querySelectorAll<HTMLButtonElement>('[data-p]').forEach(b => b.onclick = () => {
    if (b.dataset.p === 'vote' && !confirm('Start voting? Nominations close and the list freezes.')) return;
    redo(sb.from('settings').update({ phase: b.dataset.p }).eq('id', 1));
  });
  app.querySelectorAll<HTMLElement>('[data-a]').forEach(el => {
    const id = +el.dataset.id!, e = byId(id)!;
    if (el.dataset.a === 'merge') return void ((el as HTMLSelectElement).onchange = () => {
      const t = +(el as HTMLSelectElement).value; if (t) redo(sb.from('entries').update({ merged_into: t }).eq('id', id));
    });
    el.onclick = () => {
      if (el.dataset.a === 'ren') { const t = prompt(e.media_url ? 'New caption' : 'New title', caption(e))?.trim(); if (t) redo(sb.from('entries').update({ title: t }).eq('id', id)); }
      if (el.dataset.a === 'img') { const u = prompt('Picture link (https://…). Leave empty to remove.', e.image_url || ''); if (u !== null) { if (u.trim() && !/^https:\/\/\S+$/.test(u.trim())) return alert('That needs to be an https:// link.'); redo(sb.from('entries').update({ image_url: u.trim() || null }).eq('id', id)); } }
      if (el.dataset.a === 'del' && confirm(`Delete "${caption(e) || 'this GIF'}" for good? Votes it already received are dropped too. Hide it instead if you might want it back.`)) redo(sb.from('entries').delete().eq('id', id));
      if (el.dataset.a === 'song') {
        const q = prompt('Song to preview for this album (leave empty to go back to the automatic pick):', ''); if (q === null) return;
        if (!q.trim()) return redo(sb.from('entries').update({ audio_url: null }).eq('id', id));
        topSong(e.title, q.trim()).then(u => u ? redo(sb.from('entries').update({ audio_url: u }).eq('id', id)) : alert("Couldn't find that song on Apple Music for this artist."));
      }
      if (el.dataset.a === 'hide') redo(sb.from('entries').update({ hidden: !e.hidden }).eq('id', id));
      if (el.dataset.a === 'unmerge') redo(sb.from('entries').update({ merged_into: null }).eq('id', id));
    };
  });
  wireForms(adminView);
  $('#wipe').onclick = async () => {
    if (!confirm(`Delete all ${n ?? 0} ballots? Everyone will be able to vote again. This can't be undone.`)) return;
    if (prompt('Type DELETE to confirm') !== 'DELETE') return;
    const { error } = await sb.rpc('reset_votes'); if (error) return alert(error.message);
    adminView();
  };
  app.querySelectorAll<HTMLFormElement>('form.catf').forEach(f => f.onsubmit = ev => {
    ev.preventDefault(); const d = new FormData(f);
    redo(sb.from('categories').update({ name: String(d.get('name')).trim(), subtitle: String(d.get('subtitle')).trim() || null, kind: d.get('kind'), source: d.get('source'), sort: +d.get('sort')! || 0 }).eq('id', f.dataset.cat!));
  });
  const nc = document.getElementById('newcat') as HTMLFormElement;
  nc.onsubmit = ev => {
    ev.preventDefault(); const d = new FormData(nc), name = String(d.get('name')).trim();
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cat-' + Date.now();
    redo(sb.from('categories').insert({ id, name, kind: d.get('kind'), sort: Math.max(0, ...cats.map(c => c.sort)) + 1 }));
  };
}

/* ---------- presenter ---------- */
async function present() {
  if (!admin && phase !== 'results') { app.innerHTML = '<p>The show hasn\'t started yet.</p>'; return; }
  const R = await ranked();
  const S: { h: string; img?: string | null; audio?: { id: number; url: string }[] }[] = [{ h: `<p class="kicker">Welcome to</p><h1 class="mega">The ${year} Awards</h1>` }];
  // Pieces for the slides: a cover (image or GIF) and a plain name, laid out separately so long titles can wrap and clamp.
  const cover = (id: number) => { const e = byId(id); if (!e) return ''; const u = e.media_url || e.image_url; if (!u) return '';
    return /\.(mp4|webm)(\?|$)/i.test(u) ? `<video src="${esc(u)}" autoplay loop muted playsinline></video>` : `<img src="${esc(u)}" alt="">`; };
  const name = (id: number) => esc(byId(id) ? caption(byId(id)!) : '');
  // Album categories: find each entry's song clip (stored override first, else Apple's top song).
  const clip = new Map<number, string>();
  await Promise.all(R.filter(r => r.cat.source === 'album').flatMap(r => r.list.slice(0, 10)).map(async x => {
    const e = byId(x.id)!; const u = e.audio_url || await topSong(e.title).catch(() => null); if (u) clip.set(x.id, u);
  }));
  const au = (...ids: number[]) => ids.filter(id => clip.has(id)).map(id => ({ id, url: clip.get(id)! }));
  R.forEach(({ cat, list }) => {
    if (!list.length) return;
    const img = cat.image_url, gif = cat.kind === 'gif', max = gif ? 10 : 8;
    // Nominees slide: the top `max` by votes, shuffled so the order gives nothing away.
    const noms = shuffle(list.slice(0, max)), more = list.length - noms.length;
    S.push({ img, audio: au(...noms.map(x => x.id)), h: `<p class="kicker">The nominees for</p><h1 class="ttl">${esc(cat.name)}</h1>${sub(cat)}
      <ul class="noms${gif ? ' g' : ''}" style="--n:${noms.length}">${noms.map(x => `<li data-id="${x.id}">${cover(x.id) ? `<div class="cv">${cover(x.id)}</div>` : ''}${name(x.id) ? `<span>${name(x.id)}</span>` : ''}</li>`).join('')}</ul>
      ${more > 0 ? `<p class="subt">+ ${more} more nominee${more > 1 ? 's' : ''}</p>` : ''}` });
    const place = (i: number, label: string, cls = '') => S.push({ img, audio: au(list[i].id), h: `<p class="kicker">${esc(cat.name)} · ${label}</p>${cover(list[i].id) ? `<div class="hero-cv">${cover(list[i].id)}</div>` : ''}${name(list[i].id) ? `<h1 class="mega ${cls}">${name(list[i].id)}</h1>` : ''}` });
    if (list[2]) place(2, 'Third');
    if (list[1]) place(1, 'Runner-up');
    S.push({ img, h: `<p class="kicker">And the ${esc(cat.name)} goes to…</p>` });
    place(0, 'Winner', 'gold-t');
    S.push({ img, h: `<p class="kicker">${esc(cat.name)} · Full results</p><ol class="final">${list.map(x => `<li>${cover(x.id) ? `<span class="th">${cover(x.id)}</span>` : ''}<span class="nm">${name(x.id) || 'GIF'}</span><small>${x.wins}–${x.losses}</small></li>`).join('')}</ol>` });
  });
  S.push({ h: `<h1 class="mega">Thanks for voting</h1><p class="kicker">See you next year</p>` });
  const st = $('#stage'); let i = 0;
  // One audio element; clips fade in and out. The nominee slide cycles through each album's clip.
  const A = new Audio(); A.loop = true; let muted = false, fadeT = 0, cycT = 0, playing = '';
  const fade = (to: number, then?: () => void) => { clearInterval(fadeT); fadeT = window.setInterval(() => {
    const v = A.volume + (to > A.volume ? .08 : -.08); if (Math.abs(to - A.volume) <= .08) { A.volume = to; clearInterval(fadeT); then?.(); } else A.volume = Math.max(0, Math.min(1, v)); }, 40); };
  const playUrl = (u: string) => { if (u === playing) return; playing = u; fade(0, () => { A.src = u; A.volume = 0; A.play().then(() => fade(muted ? 0 : .9)).catch(() => {}); }); };
  const audioFor = (s: typeof S[number]) => {
    clearInterval(cycT); st.querySelectorAll('.noms li.on').forEach(li => li.classList.remove('on'));
    const list = s.audio || [];
    if (!list.length) { playing = ''; fade(0, () => A.pause()); return; }
    let k = 0; const step = () => { const c = list[k++ % list.length]; playUrl(c.url);
      st.querySelectorAll('.noms li').forEach(li => li.classList.toggle('on', (li as HTMLElement).dataset.id === String(c.id))); };
    step(); if (list.length > 1) cycT = window.setInterval(step, 8000);
  };
  const paint = () => { const s = S[i]; st.style.backgroundImage = s.img ? `url("${encodeURI(s.img)}")` : ''; st.innerHTML = `<div class="slide">${s.h}</div><div class="count">${i + 1} / ${S.length}</div><button class="ghost exit" id="sx">Exit</button>${clip.size ? `<button class="ghost exit mute" id="sm">${muted ? 'Unmute' : 'Mute'}</button>` : ''}`; $('#sx').onclick = ev => { ev.stopPropagation(); exit(); };
    const sm = document.getElementById('sm'); if (sm) sm.onclick = ev => { ev.stopPropagation(); muted = !muted; sm.textContent = muted ? 'Unmute' : 'Mute'; fade(muted ? 0 : .9); };
    audioFor(s); };
  const go = (d: number) => { i = Math.max(0, Math.min(S.length - 1, i + d)); paint(); };
  const exit = () => { stop(); location.hash = admin ? '#admin' : ''; };
  const stop = () => { clearInterval(cycT); clearInterval(fadeT); A.pause(); A.src = ''; playing = ''; st.hidden = true; st.innerHTML = ''; removeEventListener('keydown', key); stopShow = null; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
  stopShow = stop;
  const key = (e: KeyboardEvent) => { if (['ArrowRight', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); go(1); } else if (e.key === 'ArrowLeft') go(-1); else if (e.key === 'Escape') exit(); };
  st.hidden = false; st.onclick = e => { if ((e.target as HTMLElement).closest('.final')) return; go(e.clientX < innerWidth / 3 ? -1 : 1); }; addEventListener('keydown', key);
  st.requestFullscreen?.().catch(() => {});
  app.innerHTML = ''; paint();
}

/* ---------- routing ---------- */
function modeBar() {
  let bar = document.getElementById('mode');
  if (!admin) return bar?.remove();
  if (!bar) { bar = document.createElement('div'); bar.id = 'mode'; document.body.append(bar); }
  const cur = location.hash === '#admin' ? 'admin' : location.hash === '#present' ? 'present' : preview || 'live';
  const opts: [string, string][] = [['live', `Live site (${phase})`], ['closed', 'Closed'], ['nominate', 'Nominations'], ['vote', 'Voting'], ['results', 'Results'], ['present', 'Presenter'], ['admin', 'Admin']];
  bar.innerHTML = `<label for="modesel">View as</label><select id="modesel">${opts.map(([v, l]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
  (bar.querySelector('select') as HTMLSelectElement).onchange = ev => {
    const v = (ev.target as HTMLSelectElement).value;
    if (v === 'admin' || v === 'present') { location.hash = v; return; }
    preview = v === 'live' ? null : v as Phase;
    try { preview ? sessionStorage.setItem('aw-preview', preview) : sessionStorage.removeItem('aw-preview'); } catch { /* ignore */ }
    if (location.hash) location.hash = ''; else route();
  };
}

async function route() {
  header();
  if (location.hash !== '#present') stopShow?.();
  modeBar();
  const h = location.hash;
  try {
    if (h === '#admin') return await adminView();
    if (h === '#present') return await present();
    ({ closed: () => { app.innerHTML = `<section class="hero"><h1>The ${year} Awards</h1><p>Nominations open soon. Keep this link handy.</p></section>`; },
       nominate, vote, results } as Record<Phase, () => unknown>)[P()]();
  } catch (e: any) { app.innerHTML = `<p>Something went wrong: ${esc(e.message)}</p>`; }
}
addEventListener('hashchange', route);
(async () => {
  session = (await sb.auth.getSession()).data.session;
  try { await load(); } catch (e: any) { app.innerHTML = `<p>${esc(e.message)}</p>`; return; }
  route();
})();
