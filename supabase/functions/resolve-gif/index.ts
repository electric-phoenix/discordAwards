// Turns a Klipy or Tenor page link into its direct media link, read from the page's og: tags.
// Only those two sites are fetched, so this can't be used to fetch anything else.
const OK = /^https:\/\/(www\.)?(klipy\.com|tenor\.com)\/[\w\-\/.%]+$/;
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const { url } = await req.json().catch(() => ({}));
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
