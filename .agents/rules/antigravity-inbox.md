---
trigger: always_on
---

<!-- GENERATED from agents/ — edit there, run npm run agents:sync -->
# Antigravity iş kuyruğu

Her oturumun başında ve her periyodik / otomasyon çalışmasında bu kuyruğu işle. Başka bir işe kendiliğinden başlama.

1. `ovurrsl/Dynamic-Lighting` deposunda `antigravity` etiketli açık issue’ları listele. Şu komutu kullan: `gh issue list --repo ovurrsl/Dynamic-Lighting --label antigravity --state open`. GitHub MCP araçları da kabul edilir; sonuç aynı liste olmalıdır.
2. Liste boşsa dur. Yeni iş uydurma.
3. Issue’ları en eskiden en yeniye sırayla ele al. Her issue için gövdedeki (ve gerekirse yorumlardaki) talimatları uygula. Dal adı yazıyorsa o dalda çalış; yazmıyorsa mevcut çalışma dalında kal.
4. Sonucu o issue’nun altına yorum olarak yaz: ne yaptın, hangi komutlar geçti veya kaldı, bağlantılar.
5. İş bittiyse issue’yu kapat; ya da `antigravity` etiketini kaldırıp `antigravity-done` etiketini ekle. `antigravity-done` yoksa etiketi oluştur veya issue’yu kapat.
6. Kuyrukta duran, bu issue’yla ilgisi olmayan işe başlama.
