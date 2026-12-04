# Production'a taşıma kontrol listesi

Bu dosya Mürekkep'i preview'dan gerçek kullanıcı ortamına taşımak için gereken
adımları sırayla anlatır. **Bu adımlar bu sohbette uygulanmadı**; production
ortamı hâlâ boş ve yayınlanmadı. Kod tarafındaki otomatik kontroller geçmiştir.

## Şu anki durum

| Alan | Değer |
| --- | --- |
| Site kimliği | `2f8c1d64-7b3a-4e59-9c2d-5a6f0b7e3c91` |
| Preview | `https://murekkep-2lpe3f-preview.freebuff.page` (yayında) |
| Production alt alan adı | `https://murekkep-2lpe3f.freebuff.page` (yayında değil) |
| Production `DB` / `FILES` | Bağlı değil |
| Production secret'ları | Tanımlı değil |
| Supabase projesi | `https://vcycfrjiwsefgghwjppp.supabase.co` |
| Android / Windows varsayılan adresi | Preview adresi |

Özel alan adı kullanmak zorunlu değil; `freebuff.page` production adresi de
kullanılabilir. Aşağıdaki `https://app.alanadin.com` örneklerini kendi seçtiğin
adresle değiştir.

## 0. Önce karar ver

1. **Adres:** `https://murekkep-2lpe3f.freebuff.page` mi, yoksa özel alan adı mı?
2. **Supabase projesi:** Preview ile aynı proje mi kullanılacak, yoksa ayrı bir
   production projesi mi? Ayrı proje kullanacaksan `supabase/schema.sql` dosyasını
   yeni projeye uygula; bucket ve RLS politikaları da bu dosyada.
   Mevcut bir projede de `schema.sql` yeniden çalıştırılmalı: dosya tekrar
   çalıştırılabilir ve not senkronizasyonunun atomic revision kontrolünü
   (`public.sync_note`) kuran bölümü içerir. Fonksiyon yoksa uygulama
   senkronize olamaz.
   Aynı çalıştırma ek dosyalarının depolama politikasını da sıkılaştırır: bir
   nesne ancak sahibinin ek metadata satırı varsa yüklenebilir. Yeni istemci
   önce satırı yazar, sonra dosyayı yükler; şema uygulanmadan yeni istemci
   yayınlanırsa yüklemeler reddedilir. Şemayı ve istemciyi birlikte yayınla,
   açık sekmeleri yenile. Dosya görüntüleme `/api/files/<id>` üzerinden oturum
   çerezine bağlıdır; Worker'da `SUPABASE_PUBLISHABLE_KEY` ve
   `SUPABASE_SECRET_KEY` tanımlı olmalı.
3. **E-posta:** Supabase'in varsayılan e-posta gönderimi production için uygun
   değildir. Resend SMTP'si kurulacak mı? (Önerilir.)

## 1. Supabase Auth ve onay e-postası

Supabase panelinde **Authentication → URL Configuration**:

- **Site URL:** `https://app.alanadin.com`
- **Redirect URLs:** `https://app.alanadin.com/**`
- Preview'ı da kullanmaya devam edeceksen ayrıca
  `https://murekkep-2lpe3f-preview.freebuff.page/**` ekle.

Site URL yanlış kaldığı sürece kayıt onay bağlantıları `localhost`'a düşer.
Uygulama şu anda Supabase'in kendi onay yönlendirmesini kullanıyor; bu yüzden
**Supabase Site URL'i production adresi olmadan yayına geçme**.

**Authentication → Settings → SMTP Settings** üzerinden Resend:

| Alan | Değer |
| --- | --- |
| Host | `smtp.resend.com` |
| Port | `465` (SSL) veya `587` (STARTTLS) |
| Username | `resend` |
| Password | Resend API anahtarı (Sites secret'ı değil, Supabase SMTP ayarı) |
| Sender email | `no-reply@alanadin.com` |
| Sender name | `Mürekkep` |

1. Resend'de alan adını doğrula (SPF/DKIM).
2. Supabase'te **Confirm signup** ve **Reset password** şablonlarını Türkçeleştir;
   bağlantı olarak `{{ .ConfirmationURL }}` / `{{ .RecoveryURL }}` kullan.
3. Test kaydı oluştur; gelen bağlantının alan adının `localhost` değil,
   production adresi olduğunu doğrula.
4. Supabase'in kendi e-posta gönderim limitleri yerine Resend kullanıldığı için
   limitlerin Resend planına göre işlediğini kontrol et.

> `APP_ORIGIN` Worker tarafında yalnızca geliştirme/CSP kontrolünde kullanılıyor.
> Onay e-postasının adresini değiştiren ayar Supabase **Site URL**'dir. Yine de
> production Worker değişkenlerine `APP_ORIGIN=https://app.alanadin.com` eklemek
> ileride eklenecek yönlendirmeler için doğru bir taban sağlar.

## 2. Sites production kaynakları

Sites panelinde production ortamını seç:

1. **DB** adında bir D1 veritabanı oluştur ve bağla.
   AI uçları günlük kotayı buradaki `ai_usage` tablosundan doğrular; `DB`
   bağlı değilse AI istekleri sessizce limitsiz çalışmaz, kontrollü **503**
   döner. AI özelliklerini açmadan önce bağlamayı doğrula.
2. **FILES** adında bir R2 bucket'ı oluştur ve bağla.
3. Secret'ları **Sites → Secrets** altına ekle (değerleri sohbete yazma):

| Secret | Zorunlu | Kullanım |
| --- | --- | --- |
| `SUPABASE_URL` | Evet | Supabase proje adresi |
| `SUPABASE_PUBLISHABLE_KEY` | Evet | Tarayıcı/oturum doğrulama |
| `SUPABASE_SECRET_KEY` | Evet | Ekler, paylaşım ve anlamsal arama |
| `GEMINI_API_KEY` | AI için | Düzenleme, OCR, embedding, soru-cevap |
| `GROQ_API_KEY` | Ses/AI yedeği için | Whisper ve Groq yedeği |
| `APP_ORIGIN` | Önerilir | `https://app.alanadin.com` |

`RESEND_API_KEY` ve `EMAIL_FROM` **Worker secret'ı değildir**; Resend SMTP
ayarları Supabase panelinde tutulur. Bunları Sites'a eklemek kodu değiştirmez.

Production D1 ilk istekte şu tabloları kendiliğinden oluşturur; ayrı migration
gerekmez:

- `ai_usage` — hesap/gün bazında AI kullanımı
- `note_vectors` — anlamsal arama vektörleri
- `vault_meta` / `vault_notes` — uçtan uca şifreli kasa
- `share_links` — paylaşım token'ları ve son kullanma tarihleri

D1/R2 production'da boş başlar; preview verileri taşınmaz. Kullanıcılar Supabase
hesaplarıyla yeniden giriş yapar, notlar Supabase'den gelir.

## 3. Build, test ve yayın

Yerelde son kontrol:

```sh
bun install
bun test
bun run typecheck
bun run build
```

Ardından production'a yayınla:

1. `deploy.json` manifesti `dist/web_app/index.js` ve `dist/client` çıktısını
   kullanır.
2. Sites panelinde **Production → Deploy/Publish** ile yayınla; deploy tek
   başına yayın demek değildir, ayrıca **Publish** et.
3. İlk deploy'dan sonra secret'ları ve binding'leri kontrol et; secret
   değişikliği yeni bir deploy/publish gerektirebilir.
4. `https://app.alanadin.com/api/health` yanıtının `{"ok":true}` olduğunu doğrula.

Bu adımlar tamamlanınca sohbette **“production'a yayınla”** de; `deploy.json` ile
production deployment'ı yapılıp yayın durumu kontrol edilebilir. Özel alan adı
DNS'i ve Supabase panel ayarları senin hesabında olduğu için onları senin
onaylaman gerekir.

## 4. İstemcileri production adresine çevir

Bu dosyalar hâlâ preview adresini taşıyor:

- `android/app/src/main/java/com/murekkep/notes/MainActivity.java` → `APP_URL`
- `android/app/src/main/res/xml/shortcuts.xml` → hızlı yakalama URL'si
- `desktop/main.cjs` → varsayılan `MUREKKEP_URL`
- `android/README.md`, `desktop/README.md` ve README'deki örnek adresler

APK'yı yeniden üret:

```sh
bash android/build.sh
```

Yeni APK'yı imzalayıp telefona kur. Windows kurulumu için `desktop/` altında
`npm run dist` çalıştır. Tarayıcı/PWA kullanıcıları yeni adrese yönlendirilmeli;
eski preview adresi kapatılacaksa önce duyuru yap.

## 5. Yayın sonrası duman testi

İki ayrı hesapla, mümkünse iki cihazda:

- [ ] Kayıt → onay e-postası production adresine geliyor; `localhost` yok.
- [ ] Giriş/çıkış; yanlış şifre; onaylanmamış hesapla giriş denemesi.
- [ ] İki hesap birbirinin notunu, ekini ve paylaşımını göremiyor.
- [ ] Not oluştur, iki cihazda eşitle, çevrimdışı değişiklik gönder.
- [ ] Görsel/PDF ekle; görüntüle, indir, sil.
- [ ] **Kilitli notlar:** kasa kur, not kaydet, kilitle, tekrar aç; yanlış
  şifrenin reddedildiğini gör. Şifre kaybında kurtarma olmadığını kullanıcıya
  açıkça söyle.
- [ ] **Paylaşım:** 7 günlük bağlantı oluştur, gizli pencerede aç; tek bağlantıyı
  iptal edince 404 verdiğini, diğer bağlantının açıldığını doğrula. Süresi geçmiş
  bir token'ın da 404 döndüğünü kontrol et.
- [ ] **OCR:** bir fatura görseli yükle, “Metni çıkar” ile metni nota ekle.
- [ ] **Sesle yaz:** mikrofon izni ver, kısa kayıt yap, Whisper çıktısını nota ekle.
- [ ] **Notlarımda sor:** bir not hakkında soru sor; kaynak notun açıldığını gör.
- [ ] AI sağlayıcı seçimi, günlük sayaç ve 429 davranışı.
- [ ] `/api/health`, HTTPS, CSP ve güvenlik başlıkları.
- [ ] Mobil biçimlendirme çubuğu: Başlık, Kalın, İtalik, Vurgu, Renk, Diğer.

## 6. Geri alma ve izleme

- Yayını geri almak için production ortamını **Unpublish** et; deployment,
  secret'lar, D1 ve R2 verisi korunur. Veriyi silme.
- Sorunlu sürümden önceki bir build'i yeniden deploy etmek, D1/R2'yi silmekten
  daha güvenlidir.
- Preview'ı production yayınına kadar açık tut; production DNS/Supabase
  ayarları doğrulanana kadar kullanıcıları oraya yönlendirme.
- AI kullanımını `ai_usage` ve sağlayıcı panellerinden izle; günlük sınır
  hesap başına 200 istek. Groq Whisper ücretsiz katmanı 20 RPM / 2.000 istek/gün
  ve yaklaşık 8 saat ses/gün; aşılırsa 429 görülür.
- Paylaşım token'ları rastgele ve iptal edilebilir; ancak bağlantıyı bilen
  herkes okuyabilir. Gizli bilgi paylaşımı için kullanılmamalı.
- Kasa şifresi sunucuda tutulmaz; sıfırlama yoktur. Kaybedilirse kayıtlar
  açılamaz.

## Bilinen sınırlar

- Kilitli notlar normal not aramasına, AI'ya ve normal yedeklemeye dahil değildir.
- Paylaşılan sayfa düz metindir; görsel, PDF ve el yazısı paylaşılmaz.
- Anlamsal arama vektörleri D1'de tutulur; pgvector kullanılmaz. Bu, ek bir
  Supabase şeması gerektirmez.
- Ücretsiz AI kotaları ve sağlayıcı modelleri değişebilir; anahtarlar yoksa
  ilgili özellik kapalı kalır, uygulamanın geri kalanı çalışır.
