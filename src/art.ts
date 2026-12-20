// Free, key-less lookups for cover art. Each returns up to 6 suggestions.
export type Hit = { title: string; sub: string; image: string | null };
export const SOURCES: Record<string, string> = { none: 'No lookup', album: 'Albums (Apple Music)', anime: 'Anime (AniList)', manga: 'Manga (AniList)', tv: 'TV (TVMaze)', movie: 'Movies (IMDb)', game: 'Games (IMDb)', wiki: 'Anything (Wikipedia)' };

const j = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error(String(r.status)); return r.json(); };
const yr = (d?: string | null) => (d || '').slice(0, 4);

let imdb: (q: string) => Promise<any> = async () => ({ d: [] });
export const setImdb = (f: typeof imdb) => { imdb = f; };

export async function search(source: string, q: string): Promise<Hit[]> {
  const e = encodeURIComponent(q);
  switch (source) {
    case 'album': {
      // Apple's album index misses some new releases that its song index has, so search both and merge.
      const [al, so] = await Promise.all([
        j(`https://itunes.apple.com/search?term=${e}&entity=album&limit=6`).catch(() => ({ results: [] })),
        j(`https://itunes.apple.com/search?term=${e}&entity=song&limit=25`).catch(() => ({ results: [] })),
      ]);
      const seen = new Set<number>(), out: Hit[] = [];
      for (const r of [...al.results, ...so.results]) {
        if (!r.collectionId || seen.has(r.collectionId) || out.length >= 8) continue;
        seen.add(r.collectionId);
        out.push({ title: `${r.collectionName.replace(/ - (Single|EP)$/, '')} — ${r.artistName}`, sub: yr(r.releaseDate), image: r.artworkUrl100?.replace('100x100bb', '600x600bb') ?? null });
      }
      return out;
    }
    case 'anime': case 'manga': {
      const r = await fetch('https://graphql.anilist.co', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query: 'query($q:String,$t:MediaType){Page(perPage:6){media(search:$q,type:$t,isAdult:false){title{english romaji} format startDate{year} coverImage{large}}}}', variables: { q, t: source.toUpperCase() } }) });
      if (!r.ok) throw new Error(String(r.status));
      const d = await r.json();
      return d.data.Page.media.map((m: any) => ({ title: m.title.english || m.title.romaji, sub: [m.format, m.startDate?.year].filter(Boolean).join(' · '), image: m.coverImage?.large ?? null }));
    }
    case 'tv': {
      const d = await j(`https://api.tvmaze.com/search/shows?q=${e}`);
      return d.slice(0, 6).map(({ show: s }: any) => ({ title: s.name, sub: yr(s.premiered), image: s.image?.original || s.image?.medium || null }));
    }
    case 'movie': case 'game': {
      // IMDb's public search-suggestion feed (unofficial). Falls back to Wikipedia if it fails.
      try {
        const d = await imdb(q);
        const want = source === 'game' ? /video ?game/i : /feature|movie|film/i;
        const hits = (d.d || []).filter((r: any) => want.test(r.q || r.qid || '')).slice(0, 6)
          .map((r: any) => ({ title: r.l, sub: [r.y, r.s].filter(Boolean).join(' · '), image: r.i?.imageUrl ? r.i.imageUrl.replace(/\._V1_.*\.jpg$/, '._V1_SX400.jpg') : null }));
        if (hits.length) return hits;
      } catch { /* fall through */ }
      return search('wiki', q + (source === 'movie' ? ' film' : ' video game'));
    }
    case 'wiki': {
      // pageimages caps the thumbnail at the original size, so small poster files still load.
      const hint = '';
      const d = await j(`https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${encodeURIComponent(q + hint)}&gsrlimit=6&prop=pageimages|description&piprop=thumbnail&pithumbsize=400`);
      return Object.values(d.query?.pages ?? {}).sort((a: any, b: any) => a.index - b.index)
        .map((p: any) => ({ title: p.title.replace(/ \([^)]*\)$/, ''), sub: p.description || '', image: p.thumbnail?.source ?? null }));
    }
    default: return [];
  }
}

// The 30-second Apple preview of an album's top song. Apple ranks popular tracks first in song search.
// `song` picks a specific track instead (admin override). Album titles look like "Album — Artist".
const clean = (s: string) => s.toLowerCase().replace(/ - (single|ep)$/, '').replace(/\s*[([].*?[)\]]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
export async function topSong(title: string, song?: string): Promise<string | null> {
  const [album, artist = ''] = title.split(' — ');
  const d = await j(`https://itunes.apple.com/search?term=${encodeURIComponent(`${song || album} ${artist}`)}&entity=song&limit=50`);
  const a = clean(album), ar = clean(artist);
  const ok = (r: any) => r.previewUrl && (!ar || clean(r.artistName).includes(ar) || ar.includes(clean(r.artistName)));
  const hit = song
    ? d.results.find((r: any) => ok(r) && clean(r.trackName).includes(clean(song)))
    : d.results.find((r: any) => ok(r) && clean(r.collectionName) === a) || d.results.find((r: any) => ok(r) && clean(r.collectionName).startsWith(a));
  if (hit || song) return hit?.previewUrl ?? null;
  // Fallback: find the album itself and take its first track that has a preview.
  const al = await j(`https://itunes.apple.com/search?term=${encodeURIComponent(`${album} ${artist}`)}&entity=album&limit=10`);
  const c = al.results.find((r: any) => clean(r.collectionName) === a) || al.results.find((r: any) => clean(r.collectionName).startsWith(a));
  if (!c) return null;
  const tr = await j(`https://itunes.apple.com/lookup?id=${c.collectionId}&entity=song`);
  return tr.results.find((r: any) => r.wrapperType === 'track' && r.previewUrl)?.previewUrl ?? null;
}
