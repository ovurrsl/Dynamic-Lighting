# Antigravity için talimatlar

Bu dosya, `ovurrsl/Dynamic-Lighting` deposunda PR #14 dalı (`cursor/review-fixes-c4a8`) için yapılacak işlerin sırasıdır.

## Yönetici plan

**`docs/roadmap.md` yönetici plandır ve doğruluğun tek kaynağıdır.** Aşağıdaki 1–5 maddeleri tamamlandı (issue #15, rapor #16). Yeni işi `docs/roadmap.md` içindeki öncelik sırasına göre seç: önce P0, sonra P1. Bu dosya ile yol haritası çelişirse yol haritası geçerlidir; çelişkiyi `ambi` etiketli issue ile bildir. Yol haritasındaki “Değişmez kararlar” bölümü aşağıdaki kısıtların tam listesidir.

## Tamamlanan ilk tur (1–5)

Maddeler bu sırayla uygulandı. Kayıt için duruyor.

Önce `git fetch --all --prune` çalıştır. İşini bu dalın güncel ucunun üstüne kur. Force push yapma.

## Kısıtlar

Bu kısıtları her maddede uygula:

- Uygulama koduna Vercel’e veya Hostinger’e özel ayar yazma. Bu adresler koda gömülmez.
- Sır, anahtar veya dolu bir `.env` dosyası commit etme. Yalnız ortam değişkeni adları örneklere girer.
- Lisans veya Supabase kodu ekleme; var olanı geri getirme. Uygulama ücretsizdir, veritabanı yoktur.
- Eklenti arayüzsüz kalır: popup, options sayfası, sidebar ve native messaging yok.

## 1. Mimari kararları yol haritasına yaz

`docs/roadmap.md` dosyasına şu kararları açıkça işle. Kararlar belgede zaten yoksa ekle; varsa netleştir. Başka bir ürüne kayma.

- Birincil çözüm her zaman web uygulamasının kendisidir (web first).
- Tarayıcı eklentisi son çaredir. Yalnız bir eklenti API’si gerçekten zorunluysa kullanılır.
- Eklentinin arayüzü yoktur: popup, options sayfası veya sidebar yok. Native messaging yok.
- Windows tepsi / yardımcı uygulaması reddedilmiştir; geri getirme.
- HDMI ayrı bir üründür; bu uygulamanın kapsamında değildir.

## 2. HeroUI skill’lerini ortak kaynağa al

`heroui-react` skill’i zaten `agents/skills/heroui-react` altındadır; onu silme. Kullanıcının `heroui-theming` skill’i şu anda yalnız `.agents/skills/heroui-theming` altındadır. Bunu da ortak kaynağa taşı: `agents/skills/heroui-theming`.

Sonra `npm run agents:sync` çalıştır. Senkronun ardından her iki skill de şu hedeflerde durmalıdır:

- Cursor: `.cursor/skills/heroui-react/` ve `.cursor/skills/heroui-theming/`
- Antigravity: `.agents/skills/heroui-react/` ve `.agents/skills/heroui-theming/`
- Bulut ajanları: `AGENTS.md` skill listesinde her ikisi de geçer.

`npm run agents:check` komutu geçmelidir. Kaynağı `agents/` altında düzenle; üretilen kopyaları elle duruma uydurma.

## 3. Eklenti kökenlerini ortam değişkenine taşı

Şu sabit Hostinger ve Vercel kökenlerini `extension/manifest*.json` dosyalarından ve `lib/extension/external.ts` dosyasından kaldır:

- `amazing-honeydew-lapwing-20.hostingersite.com`
- `ambiflux-revor.vercel.app`
- `ambiflux.vercel.app`

İzin verilen kökenleri `AMBIFLUX_EXTENSION_ORIGINS` ortam değişkeninden oku (virgülle ayrılmış liste). Değişkeni `scripts/build-extension.mjs` derlemesi manifest dosyalarına enjekte etsin. Adı `.env.example` ve `.env.local.example` dosyalarına ekle; değer olarak sır veya gerçek barındırma adresi yazma. Testleri bu yeni davranışa göre güncelle. Gizli bilgi commit etme.

## 4. `master` ile arka plan yakalama çakışmasını çöz

`master` dalındaki arka plan yakalama düzeltmesi (`3250487` ve `08bcfd1`) PR #14 ile `lib/browser-capture.ts` ve `README.md` dosyalarında çakışır. `master` dalını PR dalına birleştir (`git merge origin/master`). Force push yapma.

Birleştirirken:

- PR #14’teki Worker tasarımını koru.
- `master` düzeltmesinin işe yarayan kısımlarını ve testlerini al.
- README olarak PR #14 metnini koru.
- İki yakalama çözümünü körlemesine üst üste bindirme; bir tutarlı çözüm bırak.
- `08bcfd1` ile gelen ve bu işe aykırı olmayan diğer `master` değişikliklerini de birleştirme içinde çöz.

## 5. Kontrolleri çalıştır ve PR #14’e özet bırak

Şu komutların hepsini çalıştır ve sonuçlarını kaydet: `npm ci`, `npm run lint`, `npm run typecheck`, `npm run typecheck:extension`, `npm test`, `npm run build:extension`, `npm run build`, `npm run agents:check`, `npm audit`.

İş bitince PR #14’e bir yorum bırak. Yorumda her maddenin (1–5) ne yaptığını ve test sonucunu yaz. Yorumun sonuna o andaki `README.md` dosyasının tam metnini ekle.

## İş bitince nasıl rapor verilir

Yukarıdaki işler tamamlanınca sonucu PR #14 üzerine yorum olarak yaz. Başka bir kanala özet bırakmış olmak bu yorumun yerini tutmaz.

Yol haritasındaki yeni maddeler için rapor, `agents/rules/antigravity-inbox.md` kuralına göre `ambi` etiketli bir issue’dur (`[Antigravity report] #<görev>`, ilk satır `<!-- from: antigravity -->`). PR #14’e ek olarak kısa bir yorum bırakmak serbesttir.
