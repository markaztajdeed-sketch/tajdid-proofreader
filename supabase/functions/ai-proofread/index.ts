// خادم وسيط لطبقة الذكاء الاصطناعي في أداة تدقيق تجديد.
// - يحفظ مفتاح Anthropic في أسرار Supabase (ANTHROPIC_API_KEY)، ولا يصل إلى المتصفح أبداً.
// - يقبل الطلب من مستخدم داخل بحسابه ومسموح له بأداة التدقيق (Authorization: Bearer)،
//   أو برمز الدخول المؤقت ACCESS_CODE في الترويسة x-access-code (لصفحة التجربة فقط، يُحذف عند التسكير).
// - يمرّر النص إلى النموذج ويعيد الجواب، ولا يخزّن أي نص ولا يسجّله.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const MODELS: Record<string, string> = {
  opus: "claude-opus-5-5",
  sonnet: "claude-sonnet-5-5",
};
const MAX_INPUT_CHARS = 80_000;   // حدّ أقصى لحجم الطلب (نحو مقالة طويلة كاملة)
const MAX_OUTPUT_TOKENS = 32_000; // حدّ أقصى لطول الجواب

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-access-code",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// مقارنة بزمن ثابت حتى لا يُخمَّن الرمز حرفاً حرفاً
function sameCode(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// هل الطالب مستخدم فعّال مسموح له بأداة التدقيق؟
async function allowedUser(req: Request) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token || token.startsWith("sb_")) return false;
  const { data: u } = await db.auth.getUser(token);
  if (!u?.user) return false;
  const { data: p } = await db.from("profiles").select("tools, disabled").eq("id", u.user.id).maybeSingle();
  return !!p && !p.disabled && (p.tools ?? []).includes("proofreader");
}

const client = new Anthropic({ apiKey: (Deno.env.get("ANTHROPIC_API_KEY") ?? "").trim() });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  // المسافات والأسطر الفارغة في أول الرمز أو آخره لا تُحسب (قد تُلصق بالخطأ في Supabase)
  const expected = (Deno.env.get("ACCESS_CODE") ?? "").trim();
  const byCode = !!expected && sameCode((req.headers.get("x-access-code") ?? "").trim(), expected);
  if (!byCode && !(await allowedUser(req))) {
    return json({ error: "يجب تسجيل الدخول بحساب مسموح له بالتدقيق" }, 401);
  }

  let body: { model?: string; system?: string; text?: string; effort?: string };
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }

  const model = MODELS[body.model ?? ""];
  if (!model) return json({ error: "النموذج غير مسموح" }, 400);
  const system = String(body.system ?? "");
  const text = String(body.text ?? "");
  if (!text) return json({ error: "لا يوجد نص" }, 400);
  if (system.length + text.length > MAX_INPUT_CHARS) return json({ error: "النص أطول من المسموح" }, 413);
  const effort = ["low", "medium", "high"].includes(body.effort ?? "") ? body.effort : "medium";

  try {
    const started = Date.now();
    const stream = client.beta.messages.stream({
      model,
      max_tokens: MAX_OUTPUT_TOKENS,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort },
      // الدليل والتعليمات ثابتة بين الدفعات، فنحفظها في ذاكرة الطلبات لتخفيض الكلفة
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: text }],
    } as any);
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") return json({ error: "refusal" }, 422);
    const out = msg.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
    return json({ text: out, model: msg.model, stop_reason: msg.stop_reason, usage: msg.usage, ms: Date.now() - started });
  } catch (e) {
    // نسجّل سبب الخطأ فقط (بلا أي نص من المقالة) لنعرف ما حدث
    console.error("anthropic error:", e instanceof Anthropic.APIError ? e.status : "", e instanceof Error ? e.message.slice(0, 500) : String(e));
    // خطأ 401 من Anthropic يعني أن مفتاح الـAPI غير صحيح، لا رمز الدخول، فنعيده برقم آخر حتى لا يختلط الأمران
    if (e instanceof Anthropic.APIError && e.status === 401) return json({ error: "مفتاح ANTHROPIC_API_KEY غير صحيح" }, 502);
    const status = e instanceof Anthropic.APIError ? (e.status ?? 502) : 502;
    return json({ error: e instanceof Error ? e.message : "error" }, status);
  }
});
