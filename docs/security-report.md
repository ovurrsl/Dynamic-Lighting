# Güvenlik raporu

Tarih: 7 Aralık 2026 (P0.5 rutini eklendi; tablo ilk kez 6 Aralık 2026 yükseltmesinde alındı). Bu makinede `npm audit` ve `npm run audit` (`npm audit --omit=dev --audit-level=high`) çalıştırılmıştır.

## Denetim

| | info | low | moderate | high | critical |
|---|---|---|---|---|---|
| Önce (6 Ara 2026) | 0 | 0 | 0 | 0 | 0 |
| Sonra (6 Ara 2026) | 0 | 0 | 0 | 0 | 0 |
| Rutin doğrulama (7 Ara 2026, `npm audit` & `npm run audit`) | 0 | 0 | 0 | 0 | 0 |

Kalan uyarı yok. Düzeltilecek GHSA yok.

## Sürümler

| Paket | Eski | Yeni | Not |
|---|---|---|---|
| react | 19.3.0 | 19.3.1 | Aralık içi güncelleme |
| react-dom | 19.3.0 | 19.3.1 | Aynı |
| @types/node | 22.20.2 | 26.6.11 | Node 26 ile |
| @types/chrome | 0.2.9 | 0.3.10 | Eklenti tip denetimi geçti |
| @types/react | 19.3.0 | 19.3.x | Aralık |
| next | 16.5.0 | 16.5.0 | npm’deki son kararlı |
| zod | 4.6.7 | 4.6.7 | Son kararlı |
| tailwindcss | 4.3.5 | 4.3.5 | Son kararlı |
| esbuild | 0.28.2 | 0.28.2 | Son kararlı |
| onnxruntime-web | 1.31.1 | 1.31.1 | MIT, yeni eklendi |
| @heroui/react | 3.2.5 | 3.2.5 | 3.2.8 kurulmadı |
| @heroui/styles | 3.2.5 | 3.2.5 | Aynı |
| typescript | 5.9.3 | 5.9.3 | 7.0.2 kurulmadı |
| Node | 22.x | 26.x | Hedef Active LTS (`v26.14.0`); yerel doğrulama Node `v22.14.0` (P0.1 açık) |

## Tutulan sürümler ve yeniden deneme koşulları

- **`@heroui/react` / `@heroui/styles` (`3.2.5`, 3.2.8 tutuldu):** `@heroui/react@3.2.8`, kendi geçiş bağımlılığı `@react-spectrum/color` üzerinden `react-aria@3.52.1` ile çakışıp `react-aria@^3.53.1` istiyor; `npm install` `ERESOLVE` ile duruyor. `3.2.5` temiz kuruluyor.
  - *Yeniden deneme koşulu:* `@heroui/react` `>= 3.2.9` çıktığında veya `npm view @heroui/react peerDependencies` uyuşmazlığı kalktığında `npm ci` + tam kontrol zinciriyle tekrar dene.
- **`typescript` (`5.9.3`, `7.0.2` tutuldu):** `typescript-eslint@8.74` TypeScript 7’yi reddediyor (`>=4.8.4 <6.1.0`), `npm run lint` açılmıyor. Ayrıca 7.0.2 `lib/web-serial.ts` içindeki `Serial` ve `SerialPort` adlarını görmüyor.
  - *Yeniden deneme koşulu:* `typescript-eslint` TS `7.x` desteği yayımlayıp `@types/w3c-web-serial` küresel `Serial`/`SerialPort` uyumu sağlandığında tekrar dene.

## Rutin denetim ve yeni bağımlılık politikası

1. **PR kontrol zinciri:** Her değişiklikte `npm run audit` (`npm audit --omit=dev --audit-level=high`, yüksek ve kritik üretim açığında sıfır dışı çıkış verir) ve `npm audit` koşulur.
2. **Lockfile:** `package-lock.json` her zaman commit edilir.
3. **Yeni bağımlılık:** Eklenmeden önce lisansı (Apache-2.0 ile uyumlu; örn. MIT, BSD, ISC, Apache-2.0) ve son bakım/sürüm durumu yukarıdaki tabloya not edilir.
4. **Rapor güncellemesi:** Her bağımlılık yükseltmesinde bu belgedeki tarih, önce/sonra denetim tablosu ve tutulan sürüm koşulları güncellenir.
