# Jarvis · Komuta Merkezi (HUD)

Notlar modülünün görünümü sıfırdan yeniden yazıldı. Uygulama artık "sol menü +
içerik" değil, bir kokpit: ortada canlı bir enstrüman paneli, etrafında cam not
pencereleri ve ekranın altında yüzen bir dock.

Not ekleme, listeleme, arama, seçim, çöp/arşiv, eşitleme ve Supabase katmanı
aynen korundu; yalnızca HTML/CSS/React kabuğu değişti.

## Yeni iskelet

```
.app--hud
 ├─ .hud                      (tam ekran tuval, ince kokpit ızgarası)
 │   └─ .hud__ring            3 × 3 ızgara
 │       ├─ .hud-slot--a…h    6 not widget'ı + Defterler + Görev özeti
 │       └─ .hud-core         KOMUTA MERKEZİ (2. satır, 2. sütun)
 ├─ .list-pane.hud-library   Kitaplık: alttan açılan cam panel (eski liste)
 ├─ .hud-scrim               Panel açıkken arkayı karartır
 └─ .hud-dock                Alt kenarda yüzen macOS tarzı navigasyon
```

- **Sol menü kaldırıldı.** `Rail` artık render edilmiyor; `.app--hud .rail`
  CSS'te de gizli. Navigasyon tamamen `.hud-dock` içinde.
- **Kitaplık** ayrı bir sayfa değil: dock'taki "Notlar" ile alttan açılan cam
  bir panel. Arama, sıralama, toplu seçim, defter/etiket filtreleri, kart
  menüleri ve yeni not şablonları bu panelin içinde çalışmaya devam ediyor.
- **Editör** tam ekran açılıyor; dock üstte kalıyor, "Komuta" ile HUD'a
  dönülüyor. (Editörün kendi geri düğmesi de çalışıyor.)

## Komuta merkezi

`src/client/jarvis/HudHome.tsx`

| Öğe | Davranış |
| --- | --- |
| Karşılama | Saate göre "Günaydın / İyi günler / İyi akşamlar" + kullanıcı adı (`gezginler78` → **Gezginler**). |
| Saat | `setInterval` ile her saniye güncellenen dijital saat; saniye ayrı ve vurgulu, iki nokta yanıp sönüyor. |
| Tarih | `Intl.DateTimeFormat('tr-TR')` — "29 Kasım Pazar · İstanbul". |
| Hava durumu | Open-Meteo (anahtarsız) İstanbul; sıcaklık, WMO kodundan durum ve rüzgâr. 15 dakikada bir yenilenir, çevrimdışıysa "—" gösterir. |
| Sayaçlar | Not / açık görev / defter sayısı. |
| Eylemler | Yeni not · Ara · Kitaplık. |
| Durum | Eşitleme durumu nokta + metin (çevrimdışıysa bekleyen değişiklik sayısı). |

## Notlar widget olarak

- `visible` notlarından **sabitlenenler önce**, sonra en son güncellenen 6 not
  HUD'un çevresindeki 8 yuvaya dağıtılıyor.
- Her widget: defter/sabit etiketi, yaş ("2 sa önce"), başlık, 3 satır özet,
  etiketler ve açma oku. Tıklayınca editör açılıyor.
- 6'dan fazla not varsa sağ altta "+N not daha" düğmesi kitaplığı açıyor.
- "Defterler" widget'ı ilk üç defteri ve not sayılarını; "Görev özeti"
  widget'ı açık görev/sabit/arşiv sayılarını gösteriyor.

## Enstrüman şeridi (yeni)

HUD'un altında dört cam mini widget var (`hud__strip`, geniş ekranda 4'lü,
orta ekranda 2'li, mobilde tek sütun).

- **Takvim** — Münih'in bugünkü ayı (Pazartesi başlangıçlı), bugün vurgu
  renginde dolu bir kare. Ay/yıl etiketi `tr-TR`.
- **Hızlı görevler** — `noteTasks()` ile tüm notlardaki `- [ ]` satırları;
  açıklar önce, ilk 4 tanesi. Tıklayınca `toggleTaskAt()` + `store.updateNote`
  ile gerçek not gövdesindeki kutu çevrilir. Alttaki alandan yeni görev
  eklenir ("Görevler" notuna yazılır).
- **Sistem durumu** — Supabase bağlantısı, tarayıcı çevrimiçiliği, bekleyen
  eşitleme ve hava verisi; yeşil/amber/kırmızı noktalarla.
- **Dünya saatleri** — München · New York · Tokyo, saniyelik; Berlin'e göre
  gün farkı rozeti (ör. Tokyo `+1 gün`).

## Modüller ve hızlı erişim

- **E-posta:** HUD'da ayrı bir e-posta sekmesi/butonu yok. Komuta merkezinde
  iki büyük cam kart var: **Gmail'e Git** (`https://mail.google.com`) ve
  **Outlook'a Git** (`https://outlook.live.com`). İkisi de yeni sekmede açılır.
- **Takvim:** Hızlı erişim kartı ve dock ikonu Outlook Takvim'i
  (`https://outlook.live.com/calendar/`) yeni sekmede açar.
- **Drive:** Hızlı erişim kartı ve dock ikonu Google Drive'ı
  (`https://drive.google.com/`) yeni sekmede açar.
- **Hızlı erişim:** Notlar · Drive · Takvim. Notlar kitaplığı açar; diğerleri
  yeni sekmede ilgili web uygulamasını açar.
- **Metis / TinyCld:** HUD'da kullanılmıyor. "Çok Yakında" modalı ve yerel
  TinyCld bağlantısı kaldırıldı; HUD ücretsiz bulut PWA olarak çalışıyor.

## Konum ve saat dilimi

- **Ayarlar → Konum ve saat → Şehir** seçimi `prefs.city` olarak saklanır
  (cihazda ve hesapta). Şehir listesi `src/client/cities.ts` içindedir;
  her giriş ad, IANA saat dilimi ve hava durumu koordinatlarını taşır.
- Seçim; karşılama saatini, canlı saati, tarih başlığını, takvimdeki “bugün”
  işaretini, dünya saatlerindeki ev saati satırını ve Open-Meteo sorgusunu
  birlikte değiştirir. Yeni şehir eklemek için yalnızca `cities.ts`'e bir satır
  eklenir; HUD kodu değişmez.
- Bilinmeyen/eski bir şehir kimliği München'e düşer; notlar ve defterler bu
  ayardan etkilenmez.

## Tema

`jarvis.css` içindeki zorla karanlık palet **kaldırıldı**. Tüm cam yüzeyler
artık temanın kendi değişkenlerinden türetiliyor:

```css
--jv-glass: color-mix(in srgb, var(--panel) 78%, transparent);
--hud-line: color-mix(in srgb, var(--ink) 11%, transparent);
--jv-accent-glow: 0 18px 44px -24px color-mix(in srgb, var(--accent) 76%, transparent);
```

Aurora lekeleri `--accent` ve `--gold`'dan, dock/widget vurguları `--accent`'tan
besleniyor. Ayarlardan tema değiştirilince arka plan, metin, cam ve vurgular
birlikte değişiyor. Koyu temalarda aurora `screen` karışımıyla, açık temalarda
normal karışımla çiziliyor.

## Animasyon

- Dock, sayfa açılışında `y: 90 → 0` spring ile yükseliyor.
- Her widget `y: 46, scale: .96` → yerine spring; gecikmeler sırayla artıyor.
- Widget hover: `y: -5, scale: 1.025`, cam parlaması (`__shine`) soldan sağa
  süpürülüyor, kenarlık ve gölge vurgu rengine dönüyor.
- Dock ikonları hover'da `scale: 1.22, y: -9`; üstlerinde cam etiket.
- Widget'tan nota girince editör `scale: 0.945 → 1` spring'i ile büyüyerek açılıyor.
- HUD'daki sayaç/başlık vurguları `--accent`; hareket azaltma tercihinde
  animasyonlar kapanıyor.

## Doğrulama

- `bun x tsc --noEmit` temiz; `bun run build` başarılı.
- Cloud preview yayında: https://murekkep-2lpe3f-preview.freebuff.page
- Canlı pakette "Gmail'e Git", "Outlook'a Git", `https://mail.google.com` ve
  `https://outlook.live.com` doğrulandı; service worker `murekkep-shell-v5`.
- HUD'da e-posta girişi yok; hızlı erişim Notlar · Drive · Takvim olarak kaldı.
