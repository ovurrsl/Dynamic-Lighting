# Yığın seçenekleri

HeroUI v3 ve bugünkü özellikler dururken daha hızlı bir yığın olur mu. Ölçülen şey bu deponun `next build` çıktısıdır (Next.js 16.5.0, Turbopack): `/` statik, API rotaları dinamik, derleme yaklaşık bir saniye. Ayrı bir Preact veya Vite denemesi bu makinede çalıştırılmadı; o sayılar kaynaklardan.

HeroUI v3 React ve React Aria üstündedir ([HeroUI v3](https://www.heroui.com/), paket `@heroui/react`). Solid ve Svelte bu kiti kullanamaz. Preact için `preact/compat` iddiası var; HeroUI’nin React 19 ve React Aria bağlılıkları bu depoda doğrulanmadı. Uyumsuzluk riski yüksek.

## Arayüz

| Seçenek | HeroUI | Efor | Not |
|---|---|---|---|
| React 19 (bugün) | Doğrudan | Yok | Panel, önizleme, yakalama |
| Preact + preact/compat | Doğrulanmadı | Yüksek | React Aria uyumu belirsiz |
| Solid | Yok | Yeniden yazım | HeroUI düşer |
| Svelte | Yok | Yeniden yazım | HeroUI düşer |

## Çatı

| Seçenek | Taşınabilirlik | Efor | Özellik etkisi |
|---|---|---|---|
| Next.js 16 (bugün) | `next build` + `next start`, Docker standalone | Yok | SSR hero, API `lib/api`, aynı kod |
| Vite SPA + Hono/Fastify | İki süreç | Yüksek | Hero kabuğu ayrı, API taşınır |
| React Router 7 | Node | Yüksek | HeroUI kalabilir, yönlendirme yeniden |
| Astro adaları | Statik + adalar | Yüksek | Etkileşimli panel ada olur |
| TanStack Start | Node | Yüksek | Yeni çatı, HeroUI teoride kalır |

Kaynaklar: [Next.js self-hosting](https://nextjs.org/docs/app/guides/self-hosting), [HeroUI](https://www.heroui.com/).

Ekran yakalama, Worker, Web Serial ve eklenti çatıdan bağımsızdır. Lisans API’si kalktı. Veritabanı yoktur.

## Öneri

Next.js 16 ve React 19’da kalın. HeroUI v3 bu ikisine bağlı; Solid veya Svelte kiti bırakır, Preact ise doğrulanmamış bir risk. Vite veya ikinci bir API süreci bugünkü tek `next start` dağıtımını böler. Kazanç, ölçülmemiş bir paket küçülmesi; bedel, hero, panel ve API’nin ayrılması.
