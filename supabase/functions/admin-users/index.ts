// خادم إدارة المستخدمين لموقع أدوات مركز تجديد.
// - كل العمليات للمسؤول فقط، ما عدا «bootstrap» (إنشاء أول مسؤول) المحمي برمز ACCESS_CODE ولا يعمل إلا مرة واحدة.
// - لا يرسل إيميلات: يعيد رمز الرابط، والصفحة تبني الرابط والمسؤول يرسله بنفسه.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const TOOLS = ["proofreader"]; // الأدوات الموجودة في الموقع؛ تُضاف الأدوات الجديدة هنا
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function sameCode(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const cleanEmail = (e: unknown) => String(e ?? "").trim().toLowerCase();
const okEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

// رابط دعوة لمستخدم جديد، أو رابط دخول لمرة واحدة لمستخدم موجود (بعده يعيّن كلمة سر جديدة)
async function linkFor(email: string, kind: "invite" | "magiclink") {
  const { data, error } = await admin.auth.admin.generateLink({ type: kind, email });
  if (error) throw new Error(error.message);
  return { user_id: data.user.id, token: data.properties.hashed_token, kind };
}

async function adminCount() {
  const { count } = await admin.from("profiles").select("id", { count: "exact", head: true }).eq("role", "admin").eq("disabled", false);
  return count ?? 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  const action = String(body.action ?? "");

  try {
    // إنشاء أول مسؤول: مرة واحدة فقط، وبرمز الدخول الموجود في أسرار Supabase
    if (action === "bootstrap") {
      const expected = (Deno.env.get("ACCESS_CODE") ?? "").trim();
      if (!sameCode(String(body.code ?? "").trim(), expected)) return json({ error: "رمز الإعداد غير صحيح" }, 401);
      if (await adminCount() > 0) return json({ error: "يوجد مسؤول من قبل. اطلب منه رابط دخول." }, 409);
      const email = cleanEmail(body.email);
      if (!okEmail(email)) return json({ error: "الإيميل غير صحيح" }, 400);
      const { data: found } = await admin.from("profiles").select("id").eq("email", email).maybeSingle();
      const l = await linkFor(email, found ? "magiclink" : "invite");
      const { error } = await admin.from("profiles").upsert({ id: l.user_id, email, name: String(body.name ?? "").trim(), role: "admin", tools: TOOLS, disabled: false });
      if (error) throw new Error(error.message);
      return json(l);
    }

    // باقي العمليات: يجب أن يكون الطالب مسؤولاً فعّالاً
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: u } = await admin.auth.getUser(token);
    if (!u?.user) return json({ error: "يجب تسجيل الدخول" }, 401);
    const { data: me } = await admin.from("profiles").select("*").eq("id", u.user.id).maybeSingle();
    if (!me || me.role !== "admin" || me.disabled) return json({ error: "هذه العملية للمسؤول فقط" }, 403);

    if (action === "list") {
      const { data: rows, error } = await admin.from("profiles").select("*").order("created_at");
      if (error) throw new Error(error.message);
      // آخر دخول يأتي من جدول المصادقة: من لم يدخل قط ما زالت دعوته معلّقة
      const { data: au } = await admin.auth.admin.listUsers({ perPage: 1000 });
      const last = new Map((au?.users ?? []).map((x) => [x.id, x.last_sign_in_at ?? null]));
      return json({ users: rows.map((r) => ({ ...r, last_sign_in_at: last.get(r.id) ?? null })), tools: TOOLS });
    }

    if (action === "invite") {
      const email = cleanEmail(body.email);
      if (!okEmail(email)) return json({ error: "الإيميل غير صحيح" }, 400);
      const { data: found } = await admin.from("profiles").select("id").eq("email", email).maybeSingle();
      if (found) return json({ error: "هذا الإيميل مضاف من قبل. استعمل «رابط دخول جديد» من الجدول." }, 409);
      const tools = (Array.isArray(body.tools) ? body.tools : ["proofreader"]).map(String).filter((t) => TOOLS.includes(t));
      const l = await linkFor(email, "invite");
      const { error } = await admin.from("profiles").insert({ id: l.user_id, email, name: String(body.name ?? "").trim(), role: "proofreader", tools: tools.length ? tools : ["proofreader"] });
      if (error) throw new Error(error.message);
      return json(l);
    }

    const id = String(body.user_id ?? "");
    const { data: target } = await admin.from("profiles").select("*").eq("id", id).maybeSingle();
    if (!target) return json({ error: "المستخدم غير موجود" }, 404);

    if (action === "link") {
      // رابط دخول لمرة واحدة، يعيّن بعده المستخدم كلمة سر جديدة (للدعوة المنتهية ولنسيان كلمة السر)
      if (target.disabled) return json({ error: "الحساب معطّل. فعّله أولاً." }, 400);
      return json(await linkFor(target.email, "magiclink"));
    }

    if (action === "set_tools") {
      const tools = (Array.isArray(body.tools) ? body.tools : []).map(String).filter((t) => TOOLS.includes(t));
      if (!tools.length) return json({ error: "اختر أداة واحدة على الأقل" }, 400);
      const { error } = await admin.from("profiles").update({ tools }).eq("id", id);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    if (action === "set_disabled") {
      if (id === me.id) return json({ error: "لا يمكنك تعطيل حسابك" }, 400);
      const disabled = !!body.disabled;
      // الحظر في المصادقة يمنع الدخول وتجديد الجلسة، والعلامة في الجدول تمنع الوصول إلى البيانات
      const { error: e1 } = await admin.auth.admin.updateUserById(id, { ban_duration: disabled ? "876000h" : "none" });
      if (e1) throw new Error(e1.message);
      const { error } = await admin.from("profiles").update({ disabled }).eq("id", id);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    if (action === "transfer_admin") {
      // مسؤول واحد فقط: ينتقل الدور إلى المستخدم المختار ويصبح الحالي مدققاً
      if (id === me.id || target.disabled) return json({ error: "اختر مستخدماً آخر فعّالاً" }, 400);
      const { error: e1 } = await admin.from("profiles").update({ role: "admin", tools: TOOLS }).eq("id", id);
      if (e1) throw new Error(e1.message);
      const { error } = await admin.from("profiles").update({ role: "proofreader" }).eq("id", me.id);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    return json({ error: "عملية غير معروفة" }, 400);
  } catch (e) {
    console.error("admin-users:", action, e instanceof Error ? e.message.slice(0, 300) : String(e));
    return json({ error: e instanceof Error ? e.message : "error" }, 500);
  }
});
