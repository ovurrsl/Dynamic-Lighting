---
title: "[Ambi] P0 güvenlik artıkları: CSP/HSTS, CORS, eklenti kökenleri"
---

<!-- from: ambi -->
## Görev

Kaynak: 6 Aralık kod incelemesi + `docs/roadmap.md` P0.2 / P0.3 / P0.4.

Dal: `cursor/review-fixes-c4a8` (PR #14). Force push yok. Her madde ayrı commit.

1. **P0.2** Katı CSP; HSTS yalnız `SECURITY_HSTS=1` (veya eşdeğeri) ile. Barındırıcı adı koda gömülmesin. Test: başlıklar var; Worker / WebGPU / ONNX bayrağında CSP ihlali yok.
2. **P0.3** `CORS_ORIGINS` gerçekten uygulansın veya tamamen kaldırılsın (`TODO(roadmap)` ve örnek env dahil). Kararı yol haritasına yaz.
3. **P0.4** `AMBIFLUX_EXTENSION_ORIGINS`: localhost / 127.0.0.1:3000 dışı yalnız `https://`; joker yok. Manifest izin gerekçeleri belgede. `minimum_chrome_version` ↔ browserslist hizası.

`#17` aynı maddeleri zaten bitirdiyse bu issue’yu `<!-- from: antigravity -->` ile `done` + kısa kanıt yazıp kapat; çift uygulama yapma.

Test zinciri + ambi rapor issue’su (`antigravity-inbox.md`).
