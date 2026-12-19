// Rainbow Keys: finds a song's key with Claude + web search.
// Secret needed: ANTHROPIC_API_KEY (set in Supabase > Edge Functions > Secrets).
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const DAILY_LIMIT = 100; // searches per day for everyone together
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const client = new Anthropic(); // reads ANTHROPIC_API_KEY
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "use POST" }, 405);

  let q = "";
  try { q = String((await req.json()).q ?? "").trim().slice(0, 300); } catch { /* bad body */ }
  if (!q) return json({ error: "empty" }, 400);
  if (!Deno.env.get("ANTHROPIC_API_KEY")) return json({ error: "no_api_key" }, 503);

  const { data: ok, error } = await db.rpc("rk_take_search", { daily_limit: DAILY_LIMIT });
  if (error) return json({ error: "limit check failed" }, 500);
  if (!ok) return json({ error: "daily_limit" }, 429);

  const yt = q.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})/i)?.[1];
  const prompt = `You help a young teen jam along to songs on a piano. They entered: """${q}"""
${yt ? `This is a YouTube video with id ${yt}. You cannot open videos, so search the web for "${yt}" and the link to find the video's title and which song it is.` : "This should be a song title, maybe with the artist."}
Find the key the song is commonly published in (for example on Tunebat, SongBPM, Hooktheory or sheet music sites). If the input isn't a song, or you can't tell which song it is, set is_song to false and explain briefly in note.
Reply with JSON only, no prose:
{"is_song":true,"title":"song title","artist":"artist","tonic":"one of C C# Db D D# Eb E F F# Gb G G# Ab A A# Bb B","mode":"major or minor","confidence":"high or medium or low","note":"one short sentence for a 13-year-old about the key or mood, no lyrics","sources":[{"title":"page title","url":"https://..."}]}`;

  try {
    const messages: Anthropic.MessageParam[] = [{ role: "user", content: prompt }];
    let msg: Anthropic.Message | undefined;
    for (let i = 0; i < 3; i++) {
      msg = await client.messages.create({
        model: "claude-opus-5-5",
        max_tokens: 16000,
        output_config: { effort: "low" },
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 4 }],
        messages,
      } as Anthropic.MessageCreateParamsNonStreaming);
      if (msg.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: msg.content });
    }
    if (!msg || msg.stop_reason === "refusal") return json({ is_song: false, note: "I couldn't look that one up. Try the song name and artist." });
    const text = msg.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("");
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return json({ is_song: false, note: "I couldn't tell which song that is. Try the song name and artist." });
    return json({ ...JSON.parse(m[0]), searched: true });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ error: "rate_limited" }, 429);
    if (e instanceof Anthropic.AuthenticationError) return json({ error: "no_api_key" }, 500);
    console.error(e);
    return json({ error: "failed" }, 500);
  }
});
