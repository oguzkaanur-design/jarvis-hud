# Mürekkep

Samsung Notes'tan esinlenen, kendi hesaplarıyla çalışan bir not defteri:
metin, el yazısı, fotoğraf, PDF, defterler, etiketler, renkli notlar ve yedi
tema. Telefon, tablet ve bilgisayarda aynı hesaba girince notlar otomatik
eşitlenir.

## İndir

- **Android APK:** [Mürekkep 2.6.0](https://murekkep-2lpe3f-preview.freebuff.page/Murekkep-2.6.0.apk)
  — imzalı, 46 KB'lık WebView kabuğu (Android 10+). Sesle yazma, kayıt
  düzeltmesinin yanında telefonun kendi konuşma tanımasıyla canlı dikte de
  yapıyor: söyledikçe metin imlecin olduğu yere yazılır. Dosya repoda
  `public/Murekkep-2.6.0.apk` olarak izlenir ve sitenin kökünden servis edilir.
- **Kurulum notu:** 2.6.0, 2.3.0 ile aynı anahtarla imzalandı (sertifika SHA-256
  `28a465a1…73dd3b90`, dosya SHA-256 `3d8fb75b…06a4a664`, versionCode 25), bu
  yüzden 2.3.0 ve sonrası kurulu cihaza üzerine güncelleme olarak geçer. 2.2.0
  ya da daha eski bir Mürekkep kuruluysa Android imza uyuşmazlığı verir: önce
  eski uygulamayı kaldır (notları kaldırmadan önce eşitle), sonra kur. Anahtar
  `android/murekkep.keystore` dosyasında; sonraki sürümler onunla imzalanırsa
  üzerine güncelleme çalışır.
- **Eski sürümler:** [2.5.1](https://murekkep-2lpe3f-preview.freebuff.page/Murekkep-2.5.1.apk) ·
  [2.5.0](https://murekkep-2lpe3f-preview.freebuff.page/Murekkep-2.5.0.apk) ·
  [2.4.0](https://github.com/oguzkaanur-design/jarvis-hud/releases/tag/v2.4.0) ·
  [2.3.0](https://github.com/oguzkaanur-design/jarvis-hud/releases/tag/v2.3.0) ·
  [2.2.0](https://github.com/oguzkaanur-design/jarvis-hud/releases/tag/v2.2.0) ·
  [2.0.0](https://github.com/oguzkaanur-design/jarvis-hud/releases/tag/v2.0.0) —
  2.5.x ve sonrası sitenin kökünde; 2.2.0 ve öncesi eski imzayla, yalnızca
  temiz kurulumda.
- **Not:** APK bir WebView kabuğu; içeriği yayındaki adresten gelir, bu yüzden
  her web güncellemesi yeni APK gerektirmez.
- **Web:** [murekkep-2lpe3f-preview.freebuff.page/?app=notes](https://murekkep-2lpe3f-preview.freebuff.page/?app=notes)

## Neler var

- **Hesaplar:** Supabase Auth ile e-posta + şifre. Oturum Supabase istemcisi
  tarafından yönetilir; şifre ve onay e-postası Supabase projesinde tutulur.
  Aynı hesapla istediğin cihazdan giriş yaparsın, Google hesabı gerekmez.
  Onay e-postasının doğru adrese gitmesi için Supabase **Site URL** production
  adresine ayarlanmalıdır; ayrıntılar [PRODUCTION.md](PRODUCTION.md).
- **Senkronizasyon:** her tuş vuruşu önce cihazın önbelleğine yazılır, 650 ms
  sonra tek bir `POST /api/sync` isteğiyle sunucuya gönderilir; aynı istek o
  sırada başka cihazlarda değişen notları geri getirir. Uygulama açılışında,
  sekmeye dönüşte, pencere odağında ve 7 saniyede bir otomatik çalışır. Açık
  sekmeler `BroadcastChannel` ile birbirini uyarır. Çevrimdışıyken değişiklikler
  sırada bekler; silinen notlar mezar taşı (tombstone) olarak yayılır.
  Her notun revision kontrolü ve yazması Supabase'deki `public.sync_note`
  fonksiyonunda tek işlemde yapılır; aynı revision'ı okuyan iki cihazdan
  ikincisi sunucudaki notu ezmez, kendi metni “(çakışan kopya)” olarak ayrı
  bir notta saklanır.
- **El yazısı:** basınca duyarlı kalem, fosforlu kalem ve silgi; vektör olarak
  (normalize koordinatlar) saklandığı için her ekranda net kalır ve eşitlenir.
  "Sadece kalem" modu avuç içi dokunuşlarını yok sayar.
- **Ekler:** 10 MB'a kadar görsel ve PDF yükleme, uygulama içi görüntüleyici,
  indirme ve silme. Dosyalar R2'de kullanıcıya özel anahtarla tutulur ve yalnızca
  oturum açmış sahibine sunulur.
- **Dışa aktarma:** PDF (yazdır → PDF olarak kaydet, not için ayrı baskı
  düzeni), TXT indirme, panoya kopyalama, Web Share ile paylaşma.
- **Sesle yaz (APK):** mikrofon izni Android tarafında istenir; APK kaydı kendi
  kaydedicisiyle alır ve Groq Whisper ile yazıya çevirir. **Sesli komut
  denemesi (APK 1.7.0):** platformun ses tanımasıyla not oluştur veya
  zamanlayıcı başlat; tanınan metin onaylanmadan hiçbir şey kaydedilmez.
  **Hatırlatıcı:** editör ⋯ menüsünden nota saat kurulur; uygulama kapalıyken
  bile telefon bildirimi gelir ve notu açar. İstersen hatırlatıcı telefonun
  alarm sesiyle çalar ve ekranı uyandırır.
- **Düzen:** masaüstünde menü + not listesi + editör yan yana; telefonda tek
  sütun ve çekmece menü. Ayarlardan "Masaüstü" düzeni seçilirse 880 px'ten
  itibaren üç bölme açılır.
- **Temalar:** Kâğıt, Kar, Gül, Gece, Grafit, Orman, Okyanus; ayrıca serif/sans
  yazı tipi, üç punto ve son açık notu hatırlama.
- **Düzenleme:** başlık, markdown gövde, tablo, görev listesi, vurgu, kod,
  alıntı, etiketler, defter (not kitabı), not rengi, sayfa stili, sayfa rengi,
  sabitleme, arşiv, çöp kutusu, arama ve sıralama. Varsayılan editör biçimli
  metin gösterir; editör ⋯ menüsünden **Markdown kaynağı** açılırsa gövde ham
  `#`, `**`, `-` işaretleriyle düzenlenir.

## Liste görünümü

Notlar Samsung Notes'taki gibi tarih başlıklı kart ızgarasında: **Bugün**,
**Dün**, **Bu hafta**, **Bu ay** ve ay adı. Kartlar not rengini taşır; başlık,
özet, defter, etiket, çizim sayısı ve zamanı gösterir. Arama eşleşmeleri
kartın içinde vurgulanır.

Kartlara **sağ tıklayınca** (ya da dokunmatik ekranda basılı tutunca) hızlı işlem
menüsü açılır: sabitle, arşivle, **deftere taşı**, **etiket ekle**, çoğalt,
metni kopyala, çöpe taşı. Çöpteki kartlarda geri yükle ve kalıcı sil bulunur.

**Defterler:** kenar çubuğundaki **＋** boş bir defter açar; defter satırındaki
**⋯** ile defteri yeniden adlandırabilir veya silebilirsin. Adı değiştirmek
içindeki notları da taşır, silmek notları silmez (Tüm notlar'da kalırlar).
Boş defterler de notlar gibi hesabına bağlı olarak cihazlar arası eşitlenir.

Klavye: **Ctrl/Cmd+N** yeni boş not, **Ctrl/Cmd+F** aramaya odaklan.

## Sayfa stilleri ve sayfa rengi

Samsung Notes'un “Note style” sayfası gibi: boş sayfa; çizgili, kareli ve
noktalı desenlerin dar/orta/geniş hâlleri; Oxford; kontrol listesi; haftalık ve
aylık planlayıcı. Ayrıca altı pastel sayfa rengi ve “Sayfa rengi” paneli.

Şablon ve renk notun kendi alanlarıdır (`template`, `pageColor`), bu yüzden
otomatik olarak tüm cihazlara eşitlenir. Çizgi aralığı yazı boyutuna göre
hesaplanır (`--editor-size × 1.78`), böylece satırlar metinle hizalanır.
Pastel bir sayfa seçildiğinde yazı rengi kendiliğinden koyulaşır; karanlık
temada da okunur kalır.

## Yazdırmak ve dışa aktarmak

- Düzenleyicinin sağ üstünde **PDF** düğmesi; ⋯ menüsünde “PDF olarak dışa
  aktar”, “Yazdır”, “TXT olarak indir”, “Markdown (.md) indir”, “Metni kopyala”
  ve “Paylaş”.
- Baskı için ayrı bir katman var (`#print-root`): başlık, tarih, defter,
  etiketler, markdown gövde ve el yazısı görsel olarak kâğıda yerleşir.
- ⋯ menüsündeki “Tam ekran” düzenleyiciyi tam ekrana alır.
- Windows kabuğunda PDF, Windows'un kaydetme penceresiyle doğrudan diske
yazılır.

## Windows masaüstü uygulaması

`desktop/` klasörü Mürekkep'i ayrı bir pencerede çalıştıran ince bir Electron
kabuğudur: kendi görev çubuğu simgesi, **Ctrl+Shift+N** ile hızlı yakalama,
**Ctrl+Alt+S** ile masaüstünde kalan yapışkan not, tepside **Masaüstü notları**
ile sabitlenen notların masaüstü katmanındaki kart panosu (tepsiden “masaüstü / üstte”), **Ctrl+P** ile Windows
yazdırma penceresi, **Ctrl+Shift+P** ile “PDF olarak kaydet”, F11 tam ekran.

```bat
cd desktop
npm install
npm start        \ uygulamayı açar
npm run dist     \ release\Murekkep-Setup-1.0.0.exe üretir
```

Kurulum dosyası yalnızca Windows'ta üretilebilir; ayrıntılar
[`desktop/README.md`](desktop/README.md). Tarayıcıdan “Uygulama olarak yükle”
(PWA) seçeneği de çalışır: manifest `standalone` olarak ayarlıdır, Windows 11
ayrı bir pencere açar.

## Başlat ve kontrol et

```sh
bun install
bun run dev
bun test
bun run typecheck
bun run build
```

Yeni köprü ve hızlı yakalama değişikliklerini hızlıca denetlemek için:

```sh
bun run test:fast
```

Bu komut yalnızca `tests/jarvisBridge.test.ts` ve `tests/capture.test.ts`
dosyalarını çalıştırır. Tip denetimi, tüm birim testleri ve derlemeyi birlikte
çalıştıran daha kapsamlı yerel kontrol:

```sh
bun run test:full
```

Tarayıcıyı ve test ortamı değişkenlerini gerektiren E2E katmanı ayrıdır:
`bun run test:e2e`.

`bun run dev` önce uygulamayı derler, sonra `wrangler dev` ile istemciyi ve
Worker API'sini tek adreste açar: <http://127.0.0.1:8090>. Notlar, defterler ve
ekler Supabase'de tutulur; sunucu bağlantı bilgilerini `.dev.vars` dosyasından
okur (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, ekler için
`SUPABASE_SECRET_KEY`). Kendi projenin değerlerini buraya koy; dosya yoksa
`/api/config` 503 döner ve giriş yapılamaz. E2E koşuları için
`bun run e2e/env.ts` taklit değerlerle bir dosya yazar.

**Node gerekir (20 ya da üzeri).** `wrangler dev`, Bun altında istekleri
Worker'a iletemiyor (Bun'un `fetch`'i Miniflare'ın kullandığı dispatcher'ı yok
sayıyor, [oven-sh/bun#39247](https://github.com/oven-sh/bun/issues/39247)); bu
yüzden `dev` ve E2E sunucusu `node` ile başlar. `bun run build`, `bun test` ve
`bun run typecheck` Bun ile çalışmaya devam eder. Giriş Google ile yapılır.

## Uçtan uca testler (E2E)

`e2e/` klasörü derlenmiş uygulamayı `wrangler dev` ile (Node üzerinde), gerçek
Chromium'u ve gerçek Supabase projesini birlikte çalıştırır. Google'ın onay
ekranı otomatikleştirilemediği için paket, ayrılmış test hesabıyla uygulamanın
kendi e-posta/şifre formundan giriş yapar; oturumu supabase-js kendisi saklar ve
sonrasında uygulamanın normal yolu izlenir.

### Gerekli ortam değişkenleri

| Değişken | Zorunlu | Ne için |
| --- | --- | --- |
| `E2E_EMAIL`, `E2E_PASSWORD` | evet | test hesabı |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | evet | proje adresi ve public anahtar (`E2E_SUPABASE_URL` / `E2E_SUPABASE_KEY` adları da kabul edilir) |
| `SUPABASE_SECRET_KEY` | ek testi için | imzalı ek adresi üretimi (`E2E_SUPABASE_SECRET` de olur) |
| `E2E_EMAIL_2`, `E2E_PASSWORD_2` | opsiyonel | ikinci hesap izolasyon testi |

Dört zorunlu değer tamamsa paket gerçek projeye gider. Eksikse yerel GoTrue
taklidine (`e2e/mock-supabase.ts`) düşer: oturum testi yine koşar, hesap
gerektiren altı test gerekçesiyle atlanır. Değerleri CI'da repo secret'ı, yerelde
ortam değişkeni olarak ver; anahtarları koda veya depoya koyma.

### Test kullanıcısını oluşturma ve onaylama

1. Supabase panelinde **Authentication → Users → Add user**.
2. E-posta ve güçlü bir şifre gir, **Auto Confirm User** seçeneğini işaretle.
   İşaretlemezsen kullanıcı doğrulanmamış kalır ve giriş `Email not confirmed`
   ile düşer.
3. Seçenek yoksa kullanıcıyı oluşturduktan sonra **Users** listesindeki satır
   menüsünden **Confirm email**'i seç.
4. **Authentication → Providers → Email** açık olmalı; şifreyle giriş için
   Google sağlayıcısı gerekmez.
5. Paket bu hesapta not, blok ve ek oluşturup siler; kişisel hesabını kullanma.

### Çalıştırma

```sh
bunx playwright install chromium
bun run test:e2e
```

`test:e2e` önce `e2e/env.ts` ile `.dev.vars` dosyasını yazar (git'te ignore'lı),
sonra sunucuları başlatır: hesap tanımlıysa yalnızca `wrangler dev`
(`http://127.0.0.1:4173`), değilse ek olarak yerel GoTrue taklidi (54321).
Değerleri tek seferlik vermek için:

```sh
E2E_EMAIL=... E2E_PASSWORD=... \
SUPABASE_URL=https://<proje>.supabase.co \
SUPABASE_PUBLISHABLE_KEY=... \
bun run test:e2e
```

## API

| Yol | Açıklama |
| --- | --- |
| `POST /api/auth/signup` · `signin` · `signout` | Hesap ve oturum işlemleri |
| `POST /api/auth/forgot` | Hesap varlığını söylemeyen sıfırlama e-postası isteği |
| `POST /api/auth/reset/inspect` · `reset` | Bağlantıyı denetle / yeni şifreyi kaydet |
| `GET /api/auth/me` | Oturumdaki kullanıcı |
| `POST /api/sync` | Bekleyen değişiklikleri gönder + yenileri çek |
| `GET /api/blocks` · `POST /api/blocks/sync` | Hesap blok kitaplığını oku / eşitle |
| `POST /api/search` | Sunucu tarafı tam metin arama |
| `GET /api/attachments?noteId=` | Notun ekleri |
| `POST /api/attachments/:noteId` | Ham gövde + `Content-Type` + `X-File-Name` |
| `GET /api/files/:id` | Dosyayı sahibine sunar |
| `DELETE /api/attachments/:id` | Eki siler |
| `POST /api/ai/ask` | Notlardan anlamsal soru-cevap |
| `POST /api/ai/ocr` | Görsel/PDF metnini Gemini ile çıkarır |
| `POST /api/ai/transcribe` | Groq Whisper ses transkripsiyonu |
| `GET/PUT/DELETE /api/vault` | Uçtan uca şifreli kasa |
| `POST /api/share` · `GET /api/share?noteId=` | Süreli paylaşım bağlantısı oluştur / bağlantıları listele |
| `DELETE /api/share/:token` · `DELETE /api/share/note/:id` | Tek bağlantıyı / notun tüm bağlantılarını iptal et |
| `GET /s/:token` | Herkese açık, salt okunur paylaşım sayfası |

Notlar 300 karakter başlık, 100.000 karakter gövde, 24 etiket ve 480 KB'a kadar
el yazısı verisiyle sınırlı. Bir turda en fazla 8 değişiklik gönderilir, en fazla
200 not çekilir. Ekler dosya başına 10 MB, hesap başına 250 MB ile sınırlıdır.
Tüm sorgular parametre bağlar, kayıtları `user.id` ile ayırır, yazma isteklerinde
kaynak (origin) kontrolü yapar ve `private, no-store` döner. API gövdeleri uç
noktasına göre 16 KB–12 MB arasında sınırlandırılır.

## E-posta onayı ve şifre sıfırlama

Onay ve şifre sıfırlama e-postaları Supabase Auth tarafından gönderilir.
Preview'da bağlantıların `localhost`'a düşmemesi için Supabase
**Authentication → URL Configuration → Site URL** production adresine
ayarlanmalıdır. Markalı gönderim için Supabase SMTP ayarlarında Resend
kullanılabilir; `RESEND_API_KEY` ve `EMAIL_FROM` Worker secret'ı değildir.
Ayrıntılar: [PRODUCTION.md](PRODUCTION.md).

## AI editörü

Düzenleyicinin **⋯ → AI ile düzenle** girişi notu Gemini ile dört şekilde işler:
yazım ve noktalama, düzenleme, tabloya çevirme, madde listesi. Sonuç önce
önizlemede görünür; **Uygula** denmeden not değişmez, uygulandıktan sonra
**Geri al** eski metni getirir.

İstek tarayıcıdan değil Worker'dan gider, anahtar istemciye hiç inmez. Tek
değişken gerekir:

- `GEMINI_API_KEY`: [Google AI Studio](https://aistudio.google.com/apikey)
  anahtarı. İsteğe bağlı `GEMINI_MODEL` modeli sabitler; tanımlı değilse sırayla
  `gemini-3.8-flash`, `gemini-2.5-flash` denenir.

Anahtar yoksa panel "GEMINI_API_KEY tanımlı değil" der, uygulamanın geri kalanı
çalışmaya devam eder. Notlar en fazla 24.000 karakterde işlenir.

Rota yalnızca uygulamanın kendi sayfalarından çağrılır: `Origin` isteğin kendi
adresiyle eşleşmeli, `Sec-Fetch-Site` gönderilmişse `same-origin` olmalıdır;
aksi hâlde `403` döner. Ardından Worker, `Authorization: Bearer <access_token>`
başlığındaki Supabase oturumunu `/auth/v1/user` üzerinden doğrular; oturum yoksa
veya süresi dolmuşsa istek Gemini'ye hiç gönderilmeden `401` döner, böylece
kotasız ziyaretçi kotayı tüketemez. `curl` ile denerken bu yüzden Origin,
`Sec-Fetch-Site` ve geçerli bir token birlikte gerekir.

Giriş yapmış hesap başına dakikada 10 istek sınırı vardır (`429` +
`Retry-After`); panel bu sürede düğmeleri kapatıp geri sayım gösterir. Sayaç
Worker örneği başına tutulur, yani kalıcı bir kota değil, kaba bir frendir.

## Güvenlik sertleştirmesi

Tüm yanıtlar `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`
ve production'da `Strict-Transport-Security` ile döner. HTML/API yanıtlarına
`default-src 'self'`, `object-src 'none'`, kısıtlı `connect-src` ve platform
yerleşimlerine izin veren `frame-ancestors` içeren bir CSP eklenir. Ek dosyaları
`private, no-store` ile sunulur; oturum çerezi `httpOnly`, `SameSite=Lax` ve
HTTPS'te `Secure` işaretlidir. Giriş, kayıt, şifre sıfırlama ve blok/arama/yedek
gövdeleri ayrı hız ve boyut sınırlarına tabidir. Bir hesap başka hesabın notuna
ek ekleyemez; her hesabın toplam ek alanı 250 MB'tır. Çıkışta not, blok, son not
ve arama önbellekleri cihazdan temizlenir.

Ayarlar → Güvenlik; şifre değiştirme, iki adımlı doğrulama, cihaz/oturum listesi
ve uzaktan oturum kapatmayı içerir. İki adımlı doğrulama açıkken şifre değişikliği
authenticator kodu ya da tek kullanımlık yedek kod ister; eski şifreyle açılmış
bekleyen giriş challenge'ları ve sıfırlama bağlantıları şifre değişince iptal
edilir. Oturum listesi cihaz, IP, giriş ve geçerlilik zamanını gösterir; diğer
tüm cihazlar tek işlemle kapatılabilir.

Hız sınırları Worker isolate'i başına bellekte tutulur; Cloudflare'in dağıtık
rate-limit ürünü ayrıca etkinleştirilirse daha güçlü olur.

## Yayın

Preview ortamı yayında: <https://murekkep-2lpe3f-preview.freebuff.page>

- Site kimliği: `2f8c1d64-7b3a-4e59-9c2d-5a6f0b7e3c91`
- Bağlı kaynaklar: `DB` (D1) ve `FILES` (R2)

`bun run build` hem `dist/client` statik dosyalarını hem de
`dist/web_app/index.js` Worker paketini üretir; `deploy.json` bu iki çıktıyı
tarif eder. D1 tabloları ilk kullanımda kendiliğinden kurulur; ayrı bir migration
adımı gerekmez. Kimlik doğrulama Supabase Auth ile yapıldığı için
`sites_enable_auth` gerekmez.

### Production yayın kontrolü

Ayrıntılı, güncel adımlar: **[PRODUCTION.md](PRODUCTION.md)**.

1. Sites panelinde **production** ortamına `DB` (D1) ve `FILES` (R2) bağlayın.
2. `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`,
   `GEMINI_API_KEY` ve `GROQ_API_KEY` secret'larını girin; `APP_ORIGIN` değerini
   gerçek HTTPS adresine ayarlayın.
3. Supabase **Authentication → URL Configuration → Site URL** değerini
   production adresine çekin; Resend SMTP'sini kurup onay e-postasını test edin.
   Worker'da `RESEND_API_KEY`/`EMAIL_FROM` kullanılmıyor.
4. `bun test`, `bun run typecheck` ve `bun run build` temiz olmalı.
5. Yayından sonra iki hesapla giriş, iki cihaz eşitlemesi, dosya yükleme/indirme,
   onay e-postası, kasa, paylaşım, OCR, ses ve “Notlarımda sor” akışlarını
   gerçek tarayıcıda deneyin.
6. Android `MainActivity.java` ve `shortcuts.xml` ile Windows
   `desktop/main.cjs` içindeki preview adresini production adresine çevirip
   uygulamaları yeniden paketleyin.

## Yayın öncesi doğrulama

`bun test` gerçek bir yerel D1 veritabanıyla (Miniflare) hesap açma/giriş/çıkış,
yanlış şifre, iki hesabın birbirini görememesi, mezar taşları, kaynak kontrolü,
doğrulama sınırları ve depolama eksikliğinde verilen hataları sınar. Yayından
sonra gerçek bir tarayıcıda iki hesapla giriş, dosya yükleme/indirme ve iki
cihaz arasında not/çizim eşitlemesi ayrıca denenmelidir.

## Son eklenenler

- **Şablonlar ve yeniden kullanılabilir bloklar:** Kenar çubuğundaki **Yeni
  not** düğmesi ve küçük **＋** menüsü aynı seçimi açar: **Boş not**, Toplantı,
  Ders, Yapılacaklar, Günlük, Kitap özeti, Haftalık plan ve **Fikir** şablonları;
  her şablon başlık, sayfa stili ve hazır başlıklarla
  açılır. Editörde ⋯ → **Bloğu kaydet** seçili Markdown aralığını yeniden
  kullanılabilir bir blok yapar; başlık, liste, görev kutuları ve satır içi
  biçimler korunur. Bloklar aynı menüde **Bloklarım** altında görünür,
  tıklayınca ilk satırı başlık olan yeni bir not açar, × ile silinir. Blok kitaplığı hesap
  başına sunucuda saklanır ve cihazlar arasında eşitlenir (en fazla 30 blok);
  bu cihazdaki bloklar ilk eşitlemede hesaba taşınır.

- **Toplu PDF:** Not listesinde **Not seç** → istediğin kartları işaretle → **PDF**,
  ya da bir defterin **⋯ → Defteri PDF yap**. Kapak, sayfa numaralı
  **içindekiler**, isteğe bağlı sayfa numarası ve **oluşturulma tarihi aralığı**
  seçilebilir; notlar eskiden yeniye tek PDF'te birleşir. Kapak başlığı ve not
  sayısı/tarih aralığı otomatik yazılır. **PDF indir** dosyayı kaydeder,
  **Yazdır** aynı PDF'i yazdırma görünümünde açar. Renkler ve el yazısı korunur,
  metin seçilebilir kalır (Türkçe serif gömülür).

- **Ek yönetimi:** Görseller yüklenmeden **önce tarayıcıda** en fazla 2000 piksel
  uzun kenara küçültülüp **WebP**'ye çevrilir (kalite 0.82); küçültme dosyayı
  büyütüyorsa özgün dosya kalır, PDF'ler olduğu gibi yüklenir. Ek listesinde
  görsel küçük resmi ve boyutu görünür, kaydetme bildirimi eski → yeni boyutu
  yazar. Ayarlar → **Depolama** toplam ek sayısını ve boyutunu gösterir; notu
  çöpe taşınmış veya 10 dakikadır hiçbir notla eşleşmeyen ekler
  **Kullanılmayanları temizle** ile hem veritabanından hem R2'den silinir.

- **Sunucu tarafı arama:** D1'deki FTS5 dizini bütün notları kapsar; cihazın
  son 200 notluk penceresi aramayı sınırlamaz. Türkçe için **İ/ı**, büyük/küçük
  harf, aksan ve ek toleransı vardır: “istanbul” → “İstanbul”, “isik” → “ışık”,
  “kitap” → “kitaplar/kitaplık”. Sonuçlar başlık > etiket > defter > gövde
  ağırlığıyla sıralanır, her sonuçta eşleşen parça ve **nerede eşleştiği**
  (Başlıkta / Etikette / Defterde / Metinde) gösterilir. Bağlantı yoksa arama
  cihazdaki notlarla sürer. Yeni notlar dizine yazımla birlikte girer; eski
  notlar ilk aramada bir defalık geriye dönük dizinlenir.

- **Hızlı yakalama:** Webde **Ctrl/⌘+Shift+Space** ya da kenar çubuğundaki
  **Hızlı yakalama** düğmesi küçük yakalama panelini açar. Tarayıcılar
  **Ctrl/⌘+Shift+N**'yi gizli pencere için ayırdığından bu kısayol yalnızca
  masaüstü kabuğunda kullanılır. Android'de **Hızlı not** ana ekran widget'ı
  (2×1) tek dokunuşla aynı paneli açar. Metni yaz, istersen defter/etiket seç,
  **Ctrl/⌘+Enter** ile nota çevir. **Panodan al** düğmesi ya da
  **Ctrl/⌘+Shift+V** panodaki metni ekler. Masaüstü kabuğu aynı paneli global
  kısayol ve sistem tepsisiyle açar; Android'de **Paylaş → Mürekkep** ve
  **Hızlı not** kısayolu `?capture=1` ile aynı paneli getirir.

- **Haftalık sunucu yedeği:** uygulama açıldığında en son yedek 7 günden eskiyse
  notlar ve defterler R2'ye sürümlü olarak yazılır (son 12 sürüm). Ayarlar →
  *Yedekleme* bölümü son yedeğin tarihini, boyutunu ve sürümleri gösterir;
  **Şimdi yedekle** elle sürüm ekler; bir sürümün **Prova** düğmesi SHA-256
  özetini ve geri yüklemenin neyi değiştireceğini hiçbir şey yazmadan denetler.
  Prova sağlamsa onayla gerçek geri yükleme yapılır: yalnızca yedekteki daha yeni
  notlar ve defterler yazılır, cihazdaki daha yeni kayıtlar korunur ve üzerine
  yazılan notun önceki hâli sürüm geçmişine eklenir. Eksik/bozuk not veya defter,
  sayı uyuşmazlığı ya da geçersiz alan varsa yedek “sağlam” sayılmaz. Haftalık
  deneme başarısız olursa Ayarlar son deneme zamanını ve hata nedenini gösterir;
  son başarılı yedek 7 günü geçtiyse gecikme uyarısı çıkar. Yedek boyutu **16 MB**
  ile sınırlıdır; daha büyük nesneler bellek tüketmeden 413 hatasıyla reddedilir.
  Ek dosyaların yalnızca listesi yedeğe girer, ikili içerikleri girmez.

- **Yapılacaklar:** kenar çubuğundaki *Yapılacaklar* görünümü tüm notlardaki
  açık görev kutularını defterlere göre gruplar; defter ve etiketle süzülebilir,
  kutuya tıklayınca görev notun içinde işaretlenir. Editördeki görev kutuları da
  artık doğrudan tıklanabilir.

- **Hesap güvenliği:** Ayarlar → *Güvenlik*. Şifre değiştirme (diğer cihazların
  oturumları kapanır), iki adımlı doğrulama (TOTP; authenticator uygulaması +
  8 yedek kod) ve aktif oturumların listesi. Oturumlar tek tek ya da “Diğerlerini
  kapat” ile uzaktan kapatılabilir.
- **E-posta ile şifre sıfırlama:** girişte **Şifremi unuttum**; Resend ile
tek kullanımlık bağlantı, TOTP açık hesaplarda ikinci faktör ve tüm oturumların
kapatılması. Geliştirmede bağlantı yalnızca açıkça etkinleştirilirse loglanır.

- **Çakışma koruması:** Aynı not iki cihazda düzenlenirse sunucudaki sürüm korunur;
  gelen metin “(çakışan kopya)” başlıklı ayrı bir not olarak kaydedilir, hiçbir yazı
  sessizce ezilmez.
- **Sürüm geçmişi:** Editör ⋯ menüsü → *Sürüm geçmişi*. Notun metni veya çizimi
  değiştikçe önceki hâli saklanır (not başına son 20 sürüm) ve tek tıkla geri
  yüklenebilir.
- **Şablonla yeni not:** listedeki **＋** düğmesi Boş sayfa, Toplantı, Ders,
  Yapılacaklar, Günlük ve Fikir şablonlarını açar; şablon kendi sayfa stilini
  ve rengini getirir.
- **Bul ve değiştir:** editör araç çubuğundaki **Bul** ya da Ctrl/⌘+F;
  eşleşme sayacı, önceki/sonraki, **Değiştir** ve **Tümü**.
- **Yedekleme:** Ayarlar → *Yedeği indir (.json)* ve *Yedekten geri yükle*.
  Geri yükleme yalnızca daha yeni kayıtları ekler, mevcut notları silmez.
- **Toplu Markdown:** Ayarlar → *Tüm notları Markdown indir*; tek dosyada
  defterlere göre gruplu.
- **İstatistikler:** Ayarlar → *Defterin* (not, defter, etiket, kelime, çizim,
  sabit sayıları).
- **Kısayol paneli:** listedeki **?** düğmesi ya da klavyeden **?**.
- **Çöp otomatik temizliği:** 30 günden eski çöp notları açılışta temizlenir.
- Kenar çubuğunda defter/etiket listesi kayar, hesap bölümü ekranda kalır.

## Paketler

- **Android APK:** `android/` klasörü yayındaki adresi açan ince bir WebView
  kabuğu. JDK 17 + Android SDK 34 ile `bash android/build.sh`; çıktı
  `artifacts/Murekkep-2.6.0.apk` ve indirilebilir kopyası
  `public/Murekkep-2.6.0.apk` (repoda izlenir, `bun run build` sitenin köküne
  de kopyalar; sürüm adı `AndroidManifest.xml` ile eşleşmeli). Ayrıntı:
  `android/README.md`.
- **Windows:** `desktop/` klasöründeki Electron kabuğu. `.exe` üretimi için
  `.github/workflows/build-apps.yml` (GitHub Actions) ya da Windows'ta
  `npm run dist`. Ayrıntı: `desktop/README.md`.
