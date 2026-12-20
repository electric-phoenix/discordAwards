// 1) Searches IMDb for cover art. 2) Turns a Klipy or Tenor page link into its direct media link, read from the page's og: tags.
// Only those two sites are fetched, so this can't be used to fetch anything else.
const OK = /^https:\/\/(www\.)?(klipy\.com|tenor\.com)\/[\w\-\/.%]+$/;
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const { url, imdb } = await req.json().catch(() => ({}));
  // IMDb's suggestion feed blocks browsers (no CORS), so the site asks through here.
  if (typeof imdb === 'string' && imdb.trim()) {
    const k = imdb.toLowerCase().trim().slice(0, 60);
    const r = await fetch(`https://v3.sg.media-imdb.com/suggestion/${encodeURIComponent(k[0])}/${encodeURIComponent(k)}.json`);
    return new Response(r.ok ? await r.text() : '{"d":[]}', { headers: { ...cors, 'Content-Type': 'application/json' } });
  }
  if (typeof url !== 'string' || !OK.test(url)) return Response.json({ error: 'Unsupported link' }, { status: 400, headers: cors });
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; awards-gif-resolver)' } });
  if (!res.ok) return Response.json({ error: 'Page not found' }, { status: 404, headers: cors });
  const html = (await res.text()).slice(0, 300_000);
  const meta = (p: string) =>
    html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]*content=["']([^"']+)`, 'i'))?.[1] ??
    html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${p}["']`, 'i'))?.[1];
  const media = meta('og:video:secure_url') || meta('og:video:url') || meta('og:video') || meta('og:image') || null;
  return Response.json({ media: media?.replace(/&amp;/g, '&') ?? null }, { headers: cors });
});
