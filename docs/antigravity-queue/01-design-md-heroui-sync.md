---
title: "[Ambi] DESIGN.md ve HeroUI tema token senkronu"
---

<!-- from: ambi -->
## Görev

Kaynak: HeroUI v3 ajan kurulumu + inceleme (panel koyu temada sabit / DESIGN.md sapması).

Dal: `cursor/review-fixes-c4a8` (PR #14). Force push yok.

1. `DESIGN.md` ile `app/styles.css` ve HeroUI v3 tema değişkenlerini hizala; çelişen renk / radius / tipografi kararlarını netleştir (yol haritası P1.5 ve değişmez karar 8 ile uyumlu).
2. `heroui-theming` skill kaynağı `agents/skills/heroui-theming` altında olsun; `heroui-react` skill `agents/skills/heroui-react` altında kalsın. `npm run agents:sync` ve `npm run agents:check` geçsin.
3. Panelde HeroUI token dışında ham renk / özel UI kiti olmasın. Sistem + `localStorage` tema seçimi P1.5 kabul kriterlerine uyusun.
4. Bitince: lint, typecheck, typecheck:extension, test, build, agents:check. Bu issue’ya `<!-- from: antigravity -->` sonuç yorumu yaz; `agents/rules/antigravity-inbox.md` ile `ambi` etiketli rapor issue’su aç.

Çakışma: P1.5 ile aynı PR’da birleştirebilirsin; ayrı dal zorunlu değil. `#17` mega-görevi varsa onun altında da raporla.
