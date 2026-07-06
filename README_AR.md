# ⚔ Warhex Online Arena — نسخة كاملة

ساحة ألعاب أونلاين متعددة اللاعبين بغرف حقيقية، مايك، حسابات، قاعدة بيانات، ونشر.

## 🎮 الألعاب الخمس — جاهزة للعب

| اللعبة | اللاعبون | القواعد |
|--------|---------|---------|
| **♟ شطرنج** | 2 | قواعد كاملة: قلعة (king/queen side)، ترقية، en passant، كش، كش ملك، ستيل ميت، تعادل (50 نقلة، تكرار 3×، مادة ناقصة) |
| **🎲 لودو** | 2–4 | دخول بـ6، أسر، خلايا آمنة، عمود المنزل، ثلاث ستات = غرامة، دور إضافي بـ6 أو أسر أو وصول |
| **🃏 جاكارو** | 2–4 | أوراق كاملة (52+جوكر)، A/K إخراج، J تبديل، 7 تقسيم، 4 رجوع، جوكر wild، سحب بعد اللعب، خلط عند النفاد |
| **⬡ Warhex** | 2 | رقعة سداسية، جنود + قائد، الفوز بأسر القائد أو وصوله للقلب |
| **🔴 Connect 4** | 2 | 6×7، أربعة في صف |

## 🏗️ المعمارية

```
warhex_full/
├── server.js              # الخادم: Express + Socket.IO + JWT + WebRTC signaling
├── db.js                  # طبقة البيانات: PostgreSQL + JSON fallback
├── database/
│   └── schema.sql         # مخطط قاعدة البيانات (users, matches, match_players, leaderboard)
├── scripts/
│   ├── init-db.js         # تهيئة قاعدة البيانات
│   └── postinstall.js     # إعداد ملفات JSON الاحتياطية
├── public/
│   ├── index.html         # الواجهة
│   ├── styles.css         # التصميم
│   ├── app.js             # منطق العميل: مصادقة، غرف، ألعاب
│   ├── webrtc.js          # مايك حقيقي WebRTC (STUN+TURN)
│   └── games/
│       ├── chess.js       # محرك شطرنج كامل
│       ├── ludo.js        # محرك لودو كامل
│       ├── jackaroo.js    # محرك جاكارو كامل
│       ├── warhex.js      # محرك Warhex
│       └── connect4.js    # محرك Connect 4
├── Dockerfile             # حاوية Docker
├── railway.json           # إعدادات Railway
├── render.yaml            # إعدادات Render
├── .env.example           # متغيرات البيئة
└── package.json
```

## 🚀 التشغيل محليًا

```bash
# 1. تثبيت الحزم
npm install

# 2. نسخ ملف البيئة
cp .env.example .env

# 3. (اختياري) تهيئة PostgreSQL
# إذا عندك PostgreSQL شغّال:
#   - ضع DATABASE_URL في .env
#   - شغّل: npm run db:init
# بدون PostgreSQL: السيرفر يستخدم ملفات JSON تلقائيًا

# 4. تشغيل
npm start
```

ثم افتح: `http://localhost:3000`

## 🌐 النشر

### Railway
```bash
# ثبّت Railway CLI
npm i -g @railway/cli
railway login
railway init
railway add postgresql
# أضف المتغيرات من .env.example
railway up
```

### Render
1. اربط مستودع GitHub
2. استخدم `render.yaml` — سيُنشئ قاعدة PostgreSQL تلقائيًا
3. أضف `JWT_SECRET` كمتغير بيئة

### Docker
```bash
docker build -t warhex-arena .
docker run -p 3000:3000 \
  -e JWT_SECRET=mysecret \
  -e DATABASE_URL=postgresql://... \
  warhex-arena
```

## 🔧 المتغيرات البيئية

| المتغير | الوصف | افتراضي |
|---------|-------|---------|
| `PORT` | منفذ السيرفر | 3000 |
| `DATABASE_URL` | رابط PostgreSQL | (فارغ = JSON) |
| `JWT_SECRET` | مفتاح التوكن | عشوائي |
| `JWT_EXPIRES_IN` | مدة صلاحية التوكن | 7d |
| `STUN_URL` | خادم STUN | Google STUN |
| `TURN_URL` | خادم TURN (للإنتاج) | (فارغ) |
| `TURN_USERNAME` | مستخدم TURN | — |
| `TURN_CREDENTIAL` | كلمة مرور TURN | — |

## 🎤 إعداد TURN server (للمايك عبر NAT)

للإنتاج، TURN ضروري لعبور NAT الصارم. خيارات مجانية:

1. **Metered** (مجاني محدود): https://www.metered.ca/stun-turn
2. **Open Relay**: `turn:openrelay.metered.ca:80` (مجاني)
3. **Coturn** (خادم خاص): شغّل على VPS

أضف القيم في `.env`:
```
TURN_URL=turn:your-turn-server:3478
TURN_USERNAME=user
TURN_CREDENTIAL=pass
```

## 🔒 الأمان

- ✅ كلمات مرور مشفّرة بـ bcrypt (12 rounds)
- ✅ JWT tokens مع انتهاء صلاحية
- ✅ Rate limiting (30 محاولة/15د للأuth، 60 طلب/د API)
- ✅ Helmet (HTTP security headers)
- ✅ CORS configurable
- ✅ Input validation
- ✅ Socket auth verification

## 📊 قاعدة البيانات

### PostgreSQL (موصى به للإنتاج)
```sql
-- الجداول:
-- users (id, username, password_hash, coins, gems, level, xp, wins, losses, draws)
-- matches (id, game_type, players, winner, state_snapshot, duration, timestamps)
-- match_players (match_id, username, color, result)
-- leaderboard (view)
```

تهيئة: `npm run db:init`

### JSON fallback (للتطوير)
ملفات في `data/` — يعمل بدون أي إعداد.

## 🎯 كيفية اللعب

1. **سجّل حساب** أو سجّل دخول
2. **اختر لعبة** من القائمة
3. **أنشئ غرفة** أو **انضم** بكود
4. شارك الكود مع أصدقائك (يعمل بين أجهزة مختلفة!)
5. المضيف يضغط **"ابدأ المباراة"**
6. العب! كل الألعاب دور بدور
7. **شغّل المايك** للدردشة الصوتية
8. النتائج تُحفظ تلقائيًا في قاعدة البيانات

## 📝 ملاحظات تقنية

- **التحقق من الألعاب**: كل محرك يتحقق من القوانين قبل تطبيق الحركة
- **مزامنة الحالة**: المضيف هو المرجع — يطبّق الحركات ويرسل الحالة
- **WebRTC**: Mesh topology، كل زوج لاعبين له اتصال مباشر
- **الأداء**: Socket.IO مع maxHttpBufferSize محدود للأمان

## 🔄 التطوير المستقبلي

- [ ] إضافة المزيد من الألعاب (Dominoes, Backgammon, Checkers)
- [ ] بطولات وغرف عامة
- [ ] ملفات لاعبين قابلة للتخصيص
- [ ] وضع المتفرج
- [ ] إشعارات PUSH
- [ ] تطبيق جوال (React Native)
