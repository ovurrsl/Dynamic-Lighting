# Cursor

Adım adım kurulum: [`docs/cursor-setup.md`](cursor-setup.md).

Bu depoda Claude Code `.mcp.json`, `.claude/skills` ve `.agents/skills` ile çalışıyor. Cursor aynı sunucuları ve aynı iş akışlarını okur. Ajan penceresinin okuduğu dosyalar aşağıda. Cursor'un yok saydığı bir dosya eklenmedi. `.cursor/mcp.json` içindeki Vercel kaydı geliştirici aracıdır; uygulama dağıtımı değildir.

## Ne yüklenir

| Dosya | Ne işe yarar |
|---|---|
| `AGENTS.md` | Kök yönerge. Cursor bunu zaten okur. HeroUI bileşen dizini burada. |
| `DESIGN.md` | Görsel sözleşme. Kurallar dosyayı kopyalamaz, ona işaret eder. |
| `.cursor/rules/*.mdc` | Proje kuralları. `ambiflux.mdc` her sohbette; diğerleri ilgili dosya açıkken. |
| `.cursor/mcp.json` | Proje MCP sunucuları. Kökteki `.mcp.json` Claude Code içindir; Cursor onu okumaz. |
| `.cursor/skills/<ad>/SKILL.md` | Bu deponun iş akışları. `/` menüsünden çağrılır. |
| `.claude/skills/`, `.agents/skills/` | HeroUI ve `next-dev-loop`. Cursor bunları uyumluluk için ayrıca yükler. `.cursor/skills` altına kopyalanmadı; iki kez görünmesinler. |

`.claude/commands` ve `.claude/agents` bu depoda yok. Taşınacak komut veya alt ajan yoktu.

## Kurallar

Kurallar `.mdc` ve ön bilgi bloğu ister. `.cursor/rules` içindeki düz `.md` ajan penceresinde yok sayılır, o yüzden kullanılmadı.

| Kural | Ne zaman |
|---|---|
| `ambiflux.mdc` | Her sohbet |
| `design.mdc` | `components/`, `app/` arayüzü ve `app/styles.css` |
| `api.mdc` | `lib/api` ve route adaptörleri. Uygulama ücretsizdir; lisans yoktur |
| `engine.mdc` | `lib/engine` ve motor testleri |
| `extension.mdc` | Eklenti, mesaj sözleşmesi, tarayıcı yakalama, seri port |

## MCP

`.cursor/mcp.json` şu üçünü tanımlar. Değer olarak gizli anahtar yok. İleride bir anahtar gerekirse düz metin yazmayın; `${env:AD}` kullanın (Cursor `command`, `args`, `env`, `url` ve `headers` alanlarında çözer).

| Sunucu | Taşıma | Kimlik |
|---|---|---|
| `heroui-react` | stdio, `npx @heroui/react-mcp@latest` | Yok |
| `next-devtools` | stdio, `npx next-devtools-mcp@latest` | Yok. Yalnız `next dev` ayaktayken `/_next/mcp` köprüsü |
| `vercel` | `https://mcp.vercel.com` | OAuth. Dosyaya token konmaz; Cursor hesabı sorar |

Sunucu, dosyaya yazılmakla kendi kendine başlamaz. Cursor onay ister. Onaylayın. Üçüncü parti React veya Tailwind MCP'si eklenmez; gerekçe `docs/tooling.md`.

`next-devtools` ve `heroui-react` paketleri kök `.mcp.json` ile aynı şekilde `@latest` kullanır. `docs/tooling.md` denetlenen sürümleri yazar; major değişiklik olursa orayı güncelleyin.

## Skill'ler ve modlar

Cursor'da ayrı bir `modes.json` yok. Özel mod, bir skill'dir: sohbette `/` yazın, skill'i seçin, macOS'ta Option+Enter, Windows ve Linux'ta Alt+Enter. Rozet durduğu sürece skill oturum boyunca bağlamda kalır. Tek mesaj için Enter yeter.

| Skill | Ne zaman | Mod rozeti |
|---|---|---|
| `/api` yok | Lisans skill'i kaldırıldı. Uygulama ücretsizdir | — |
| `/engine` | `lib/engine`, örnekleme, protokol | beher, camgöbeği |
| `/extension-build` | MV3 eklenti, yakalama, seri | uçbirim, mor |
| `/firmware` | `.ino`, ESP32, HID. Eskiz emekli HID yoludur | kod, turuncu |
| `/design-hero` | Panel görünümü ve hero | kitap, marka |
| `/ambiflux-review` | Bitirmeden önce test ve tarayıcı | böcek, sarı |

`/review` Cursor'un kendi yerleşik skill'i. Bu depodaki karşılık `/ambiflux-review`; ikisi birbiriyle çakışmasın diye adı böyle.

HeroUI bileşen işi için `/heroui-react` ve tema işi için `/heroui-theming` zaten `.claude/skills` ve `.agents/skills` içinden gelir. Arayüz değişince `/next-dev-loop` `next dev` üstünden doğrular; `agent-browser` kurulu değilse skill'in tarayıcı yarısı çalışmaz, `/_next/mcp` yarısı çalışır.

## Hero notu

Ayrı bir "V3" hero spesifikasyonu yok. `components/PanelHero.tsx` başındaki yorum bunu etiketler: bant, `DESIGN.md` HeroUI v3 sözleşmesinin yorumudur.
