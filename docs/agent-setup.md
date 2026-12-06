# Ajan kurulumu

Tek kaynak `agents/`. Üretilen dosyalar kopyadır, sembolik bağ değildir. Başları `GENERATED from agents/ — edit there, run npm run agents:sync` der. JSON dosyalarında yorum satırı geçersiz olduğu için MCP JSON’u olduğu gibi yazılır.

```bash
npm run agents:sync
npm run agents:check
```

`postinstall` yok. İsterseniz commit öncesi `npm run agents:check` çalıştırın. Husky yok.

## Üç ortam

Cursor, 6 Aralık 2026 belgesi: kurallar `.cursor/rules/*.mdc`, skill’ler `.cursor/skills/<ad>/SKILL.md`, MCP `.cursor/mcp.json`. [Rules](https://docs.grok.com/build/agents-window/rules), [Skills](https://docs.grok.com/build/agents-window/skills), [MCP](https://docs.grok.com/build/agents-window/mcp).

Google Antigravity, aynı gün okunan belgeler:

- Kurallar `.agents/rules/*.md`. Ön bilgi `trigger` ister: `always_on`, `glob` veya `model_decision`. Eski yol `.agent/rules/` hâlâ taranır. [Rules](https://antigravity.google/docs/rules)
- Skill’ler `.agents/skills/<ad>/SKILL.md`. Eski yol `.agent/skills`. [Skills](https://antigravity.google/docs/skills)
- Workflow’lar kullanımdan kalktı. Eski yol `.agents/workflows/<ad>.md` idi. Yeni iş skill’e taşınır. [Migration](https://antigravity.google/docs/migration/workflows-to-skills)
- MCP `.agents/mcp_config.json`, kök `mcpServers`. `url` kabul edilir. [MCP](https://antigravity.google/docs/mcp)
- `AGENTS.md` ve `GEMINI.md` ön bilgisiz, sürekli açık.

Bulut ajanları kök `AGENTS.md` dosyasını ve `.cursor` ağacını okur. `CLAUDE.md` ve `GEMINI.md` yalnız `AGENTS.md`’ye işaret eder.

Cursor’daki Vercel MCP kaydı geliştirici aracıdır. Uygulama dağıtımı değildir.
