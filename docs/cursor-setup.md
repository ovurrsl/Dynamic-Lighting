# Cursor kurulumu

Bu depo Grok Build / Cursor ajan penceresi içindir. `.cursor/` geliştirici aracıdır, uygulama dağıtımı değildir. Oradaki Vercel MCP kaydı uygulamayı Vercel’e bağlamaz.

Kaynaklar, 6 Aralık 2026’da okundu:

- [Kurallar](https://docs.grok.com/build/agents-window/rules)
- [Skill’ler](https://docs.grok.com/build/agents-window/skills)
- [MCP](https://docs.grok.com/build/agents-window/mcp)
- [Özelleştir](https://docs.grok.com/build/agents-window/customize-cursor)
- [Modeller](https://docs.grok.com/build/agents-window/models-and-pricing)
- [Bulut ajanları](https://docs.grok.com/build/agents-window/cloud-agent)

## Model

Model listesi ve fiyat [Models & pricing](https://docs.grok.com/build/agents-window/models-and-pricing) sayfasındadır. Aynı sayfa model seçiciden (model picker) hâlâ seçilebilen modelleri yazar. Grok 4.7, Grok 4.6 ve Grok 4.5 bu listenin içindedir. Üçüncü parti modeller plana bağlıdır; Plus yalnız Grok Build modellerini içerir.

## Dosyalar

| Yol | Ne |
|---|---|
| `AGENTS.md` | Kök yönerge. Ajan bunu okur. |
| `.cursor/rules/*.mdc` | Proje kuralları. Düz `.md` yok sayılır. Ön bilgi: `description`, `globs`, `alwaysApply`. |
| `.cursor/skills/<ad>/SKILL.md` | Skill. Ön bilgi: `name`, `description`. |
| `.cursor/mcp.json` | Bu projenin MCP sunucuları. |
| `~/.cursor/mcp.json` | Her projede açılan genel sunucular. |

Skill’ler açılışta bulunur. Sohbette `/` yazınca adıyla çağrılır. Oturum boyu tutmak için macOS’ta Option+Enter, Windows ve Linux’ta Alt+Enter. Ayrıntı skill belgesinde.

## MCP

Proje sunucuları `.cursor/mcp.json` içindedir: `heroui-react` (stdio, `npx`), `next-devtools` (stdio, `npx`), `vercel` (HTTP, OAuth). Dosyada gizli anahtar yok. Değişkenler `command`, `args`, `env`, `url`, `headers` alanlarında çözülür.

Genel sunucu için `~/.cursor/mcp.json`. Bulut ajanları ev dizinindeki bu dosyayı okumaz; [cursor.com/agents](https://cursor.com/agents) ve takım sunucularını kullanır. Belge bunu açık yazar.

Eklemek ve OAuth için kenar çubuktan **Customize**. Aynı sayfa MCP sunucularını yönetir.

## Kuralların uygulanması

`alwaysApply: true` her sohbette gelir. `globs` eşleşen dosya açıkken gelir. Ayrıntı [Rules](https://docs.grok.com/build/agents-window/rules).

## Bulut ajanı

Kaynak kontrolü bağlandıktan sonra masaüstünde ajan girişinin altındaki açılır menüden **Cloud** seçilir. Web için [cursor.com/agents](https://cursor.com/agents). Bu deponun `AGENTS.md` ve `.cursor` dosyaları o VM’de de durur.

## Doğrulama

1. Depoyu açın. `.cursor/rules` içinde `.mdc` dosyaları görünün.
2. Sohbette `/` yazın. `heroui-react`, `engine`, `design-hero` listede olsun.
3. Customize sayfasında `heroui-react`, `next-devtools` ve `vercel` görünsün. Vercel OAuth isteyebilir.
4. `AGENTS.md` kökte duruyor olsun.

Üç ortamın ortak kaynağı [`docs/agent-setup.md`](agent-setup.md). Eski belge: [`docs/cursor.md`](cursor.md).
