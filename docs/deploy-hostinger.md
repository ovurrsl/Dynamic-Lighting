# Hostinger

Bu dosya panelde sizin yapacağınız iştir. Depoda Hostinger'a özel `.htaccess`,
cPanel betiği veya başlık algılama kodu yoktur.

## Panel

1. Node.js uygulaması olarak kök dizini seçin. Node 26 (`.nvmrc`).
2. Kurulum: `npm install`
3. Derleme: `npm run build`
4. Başlatma: `npm start` (`next start`). Framework algılama `.next/` arıyorsa
   bu komut onu kullanır. Docker imajı ayrıdır ve `node server.js` çalıştırır;
   paylaşımlı panelde Docker şart değildir.
5. Ortam değişkenlerini hPanel'de girin. Adlar `.env.example` ile aynıdır.
   İmza anahtarı ve Supabase artık yoktur.
6. Vekil istemci adresini bir başlığa yazıyorsa `CLIENT_IP_HEADER` o başlık olsun.
   Hostinger genelde `x-forwarded-for` ekler; o zaman `CLIENT_IP_HOPS=1` sağdaki
   adresi alır. Başlığı siz seçersiniz, uygulama Hostinger diye bir dal çalıştırmaz.
7. Alan adını ve SSL'i panelden bağlayın. HTTPS yönlendirmesini de panelden açın.
   Web Serial ve ekran yakalama güvenli bağlam ister.

Eski bir Supabase lisans şeması duruyorsa
`supabase/migrations/20261206000004_drop_licensing.sql` dosyasını SQL editöründe
bir kez uygulayın. Uygulama bu veritabanına bağlanmaz.
