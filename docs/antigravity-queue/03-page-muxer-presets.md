---
title: "[Ambi] Sayfa yolu PriorityMuxer + profil içe/dışa aktarma"
---

<!-- from: ambi -->
## Görev

Kaynak: inceleme fırsatları + `docs/roadmap.md` P1.9 / P1.6.

Dal: `cursor/review-fixes-c4a8` (PR #14). Force push yok. Her madde ayrı commit.

1. **P1.9** Sayfa yakalama yolunda eklentideki gibi `PriorityMuxer`: kaynak susunca / siyah-sessiz N sn sonra arka plan rengine veya kapalıya düş. Sahte saatli test.
2. **P1.6** Profiller için JSON içe/dışa aktarma; Zod şemasında `version` + göç; bozuk dosya reddi. Sunucuya gitmez (`localStorage` kalır).

`#17` bitirdiyse tekrarlama; raporda bağla.

Test zinciri + ambi rapor issue’su.
