// Free, key-less lookups for cover art. Each returns up to 6 suggestions.
export type Hit = { title: string; sub: string; image: string | null };
export const SOURCES: Record<string, string> = { none: 'No lookup', album: 'Albums (Apple Music)', anime: 'Anime (MyAnimeList)', manga: 'Manga (MyAnimeList)', tv: 'TV (TVMaze)', movie: 'Movies (Wikipedia)', game: 'Games (Wikipedia)', wiki: 'Anything (Wikipedia)' };

const j = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error(String(r.status)); return r.json(); };
const yr = (d?: string | null) => (d || '').slice(0, 4);

export async function search(source: string, q: string): Promise<Hit[]> {
  const e = encodeURIComponent(q);
  switch (source) {
    case 'album': {
      const d = await j(`https://itunes.apple.com/search?term=${e}&entity=album&limit=6`);
      return d.results.map((r: any) => ({ title: `${r.collectionName} — ${r.artistName}`, sub: yr(r.releaseDate), image: r.artworkUrl100?.replace('100x100bb', '600x600bb') ?? null }));
    }
    case 'anime': case 'manga': {
      const d = await j(`https://api.jikan.moe/v4/${source}?q=${e}&limit=6&sfw=true`);
      return d.data.map((r: any) => ({ title: r.title_english || r.title, sub: [r.type, yr((r.aired || r.published)?.from)].filter(Boolean).join(' · '), image: r.images?.webp?.large_image_url || r.images?.jpg?.large_image_url || null }));
    }
    case 'tv': {
      const d = await j(`https://api.tvmaze.com/search/shows?q=${e}`);
      return d.slice(0, 6).map(({ show: s }: any) => ({ title: s.name, sub: yr(s.premiered), image: s.image?.original || s.image?.medium || null }));
    }
    case 'movie': case 'game': case 'wiki': {
      const hint = source === 'movie' ? ' film' : source === 'game' ? ' video game' : '';
      const d = await j(`https://en.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(q + hint)}&limit=6`);
      return d.pages.map((p: any) => ({ title: p.title.replace(/ \([^)]*\)$/, ''), sub: p.description || '', image: p.thumbnail?.url ? 'https:' + p.thumbnail.url.replace(/\/\d+px-/, '/400px-') : null }));
    }
    default: return [];
  }
}
