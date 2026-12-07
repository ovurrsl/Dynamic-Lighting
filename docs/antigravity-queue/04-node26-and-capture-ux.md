---
title: "[Ambi] Node 26 doğrulama + yakalama UX kapanışı"
---

<!-- from: ambi -->
## Görev

Kaynak: inceleme ajanı artıkları + yol haritası P0.1; arka plan yakalama matrisi.

Dal: `cursor/review-fixes-c4a8` (PR #14). Force push yok.

1. **P0.1** Gerçek Node 26.x üzerinde tam zincir: `npm ci`, lint, typecheck, typecheck:extension, test, build:extension, build, agents:check, `npm audit`. `EBADENGINE` olmasın. Sonucu PR #14 yorumuna tablo olarak yaz. Node 26 yoksa `blocked` raporla.
2. Sayfa `getDisplayMedia` + Worker yolunda sessiz / donmuş / siyah kare yeniden seçim isteminin hâlâ yerinde olduğunu doğrula; eklenti offscreen yolundan sapma varsa düzelt (web önce). Firefox arka plan yakalama `TODO(roadmap)` ise belgede bırak, sessizce “var” deme.

Bitince ambi rapor issue’su.
