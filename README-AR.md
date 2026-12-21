# Wella SEO Cloud — زاحف + داشبورد على Cloudflare و Supabase

الزاحف (Worker) بيزحف على الموقع لوحده كل 24 ساعة، وبيكمّل على دفعات كل دقيقتين، وبيحفظ النتايج في Supabase، والداشبورد بتتخدم من نفس الـ Worker وتتحمي بـ Cloudflare Access.
بيفحص: الأكواد، التحويلات، العناوين والأوصاف، H1، المحتوى الرفيع، canonical/OG، الصور (أبعاد وalt)، السرعة، روابط واتساب، الروابط الداخلية اللي بتشاور على تحويلات، الـ sitemap، تحويل الجذر، robots للذكاء الاصطناعي، llms.txt، وPageSpeed (اختياري).
مش بيعمل Lighthouse (Workers مفيهاش Chrome) — درجات Lighthouse بتيجي من PageSpeed API.

## 1) Supabase (5 دقايق)
1. أنشئ مشروع جديد.
2. SQL Editor ← الصق محتوى `supabase/schema.sql` ← Run.
3. Project Settings ← API: انسخ **Project URL** و **service_role key** (سرّي، ماتحطهوش في أي صفحة).

## 2) Cloudflare Worker
```
cd cloud\worker
npx wrangler login
```
- افتح `wrangler.toml`، شيل علامة # من سطر `routes` وحط الدومين اللي عايز الداشبورد عليه (مثلًا `seo.wellainternational.com` — لازم الدومين يكون على حسابك في Cloudflare).
```
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_KEY
npx wrangler secret put PSI_KEY        (اختياري: مفتاح PageSpeed مجاني من Google Cloud)
npx wrangler deploy
```

## 3) الحماية (لازم قبل ما تفتح الرابط)
Zero Trust ← Access ← Applications ← Add ← Self-hosted ← الدومين نفسه ← Policy: Allow ← Emails = إيميلك.
بعدها انسخ **Application Audience (AUD) Tag** و **اسم الـ Team** (الجزء قبل .cloudflareaccess.com):
```
npx wrangler secret put ACCESS_AUD
npx wrangler secret put ACCESS_TEAM
npx wrangler deploy
```
لو ماحطيتش دول، الـ Worker بيرد 503 ومبيعرضش حاجة (حماية افتراضية).
بديل أبسط: `npx wrangler secret put DASH_TOKEN` وافتح `https://دومينك/?k=الكلمة` مرة واحدة.

## 4) الاستخدام
افتح الدومين ← «افحص الآن». أول زحف (حوالي 300 صفحة) يخلص في ~20 دقيقة. بعدها بيتكرر كل يوم لوحده.
زرار CSV بينزّل كل الصفحات. تغيير الحدود (عدد الصفحات/العمق) في `worker/src/crawl.js` ← `CFG`.

## ملاحظات
- الخطة المجانية في Workers: 50 طلب خارجي في الـ invocation، فالدفعة 30 صفحة. لو عندك خطة مدفوعة ارفع `batch`.
- الاختبارات: `npm test` (5 اختبارات، Node 20+).
