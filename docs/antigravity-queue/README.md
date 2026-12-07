# Antigravity kuyruk taslakları (inceleme artıkları)

Bu klasör, Cursor bulut ajanının `cursor[bot]` olarak açamadığı (Antigravity güven kuralı: yazar `ovurrsl` + etiket `antigravity` + `<!-- from: ambi -->`) işleri `ovurrsl` hesabıyla enqueue etmek içindir.

## Hızlı yol

```bash
export GITHUB_PAT=ghp_…   # ovurrsl, repo scope
./scripts/enqueue-antigravity-leftovers.sh
```

Script:

1. `#17` issue’suna `antigravity` etiketi ekler (yol haritası mega-görevi).
2. Bu klasördeki `*.md` dosyalarından yeni `antigravity` issue’ları açar (zaten açık aynı başlık varsa atlar).
3. `cursor[bot]` deneme issue’ları `#18` `#19` `#20` kapatır.

## Kurallar

- Gövde ilk satırı her zaman `<!-- from: ambi -->`.
- Yalnız `antigravity` etiketi; `ambi` koyma.
- `#17` / `docs/roadmap.md` ile birebir çakışan maddeleri tekrar açma; taslaklar inceleme ajanına özgü artıkları ve eksik etiketi hedefler.
