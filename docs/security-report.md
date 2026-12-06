# Güvenlik raporu

Tarih: 6 Aralık 2026. `npm audit` bu makinede, yükseltmeden önce ve sonra.

## Denetim

| | info | low | moderate | high | critical |
|---|---|---|---|---|---|
| Önce | 0 | 0 | 0 | 0 | 0 |
| Sonra | 0 | 0 | 0 | 0 | 0 |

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
| Node | 22.x | 26.x | Active LTS, `v26.14.0` Lithium |

## Tutulan sürümler

`@heroui/react@3.2.8` kendi geçiş bağımlılığı `@react-spectrum/color` üzerinden `react-aria@3.52.1` istiyor, paket ise `react-aria@^3.53.1` istiyor. `npm install` ERESOLVE ile duruyor. 3.2.5 temiz kuruluyor. Bu bir anahtar sızıntısı değil, yayın hatası.

`typescript@7.0.2` kararlı. `typescript-eslint@8.74` TypeScript 7’yi reddediyor (`>=4.8.4 <6.1.0`), `npm run lint` açılmıyor. Ayrıca 7.0.2 `lib/web-serial.ts` içindeki `Serial` ve `SerialPort` adlarını görmüyor. 5.9.3 ikisini de geçiyor.
