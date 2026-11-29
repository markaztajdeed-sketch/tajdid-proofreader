// يمحو الملفات المدقّقة التي مضى عليها 30 يوماً، ويُبقي اسم المستند وتاريخه في القائمة.
// يُشغَّل مرة كل يوم من pg_cron. لا يقبل أي مدخلات ولا يمحو إلا ما انتهت مدته، فلا ضرر من تشغيله في أي وقت.
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(async () => {
  const { data: rows, error } = await db.from("documents").select("id, file_path")
    .lt("expires_at", new Date().toISOString()).not("file_path", "is", null).limit(500);
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  let removed = 0;
  if (rows.length) {
    const { error: e1 } = await db.storage.from("outputs").remove(rows.map((r) => r.file_path));
    if (e1) return new Response(JSON.stringify({ error: e1.message }), { status: 500 });
    const { error: e2 } = await db.from("documents").update({ file_path: null }).in("id", rows.map((r) => r.id));
    if (e2) return new Response(JSON.stringify({ error: e2.message }), { status: 500 });
    removed = rows.length;
  }
  // مستندات بقيت «جارٍ العمل» أكثر من يوم: أُغلقت صفحتها قبل أن تنتهي
  await db.from("documents").update({ status: "failed", error: "أُغلقت الصفحة قبل انتهاء التدقيق" })
    .eq("status", "processing").lt("created_at", new Date(Date.now() - 86400000).toISOString());
  return new Response(JSON.stringify({ removed }), { headers: { "Content-Type": "application/json" } });
});
