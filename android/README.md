# Mürekkep — Android

Uygulamanın Android kabuğu. İçinde ayrı bir kopya değil, yayındaki Mürekkep
adresi açılıyor (`https://murekkep-2lpe3f-preview.freebuff.page/`).

## Sadece notlar (2.3.0)

Bu kabuk **sadece notlar** uygulamasıdır: site `?app=notes` ile açılır ve web
tarafı Jarvis HUD'ını (ana ekran, arama, takvim, finans, alışveriş, Drive)
hiç göstermez. Açılış doğrudan not listesidir; dock'ta yalnızca notlar,
ayarlar, eşitleme ve hesap kalır. `e2e/notes-only.e2e.ts` bunu kilitler.

Alışveriş bu uygulamanın parçası değildir: ayrı **Korb** uygulaması
(`com.shoppingapp`) kendi alışveriş listesiyle açılır. Bu sayede
telefon, tablet ve bilgisayar aynı hesapla aynı notları görür; sitede yaptığımız
her güncelleme APK'yı yeniden kurmadan telefona da yansır.

Kabuk neler yapıyor:

- Tam ekran, tarayıcı çubuğu olmayan WebView.
- Android geri tuşu uygulama içinde geri gider: açık not, panel veya menü önce
  kapanır; uygulama ancak kapatacak katman kalmadıysa kapanır. Android 13+
  jest geri hareketi de aynı davranışı kullanır.
- **Dosya seçici**: sayfanın istediği dosya tipleriyle açılır; sabit bir
  fotoğraf/PDF filtresi yok. Böylece ayarlardaki **Google Keep (.zip)**
  aktarımı da telefondan çalışır (2.2.0 ile geldi; 2.1.0 zip'i göstermiyordu).
- **Mikrofon**: izin Android penceresinden istenir; kayıt WebView'e
  bırakılmaz. Uygulama kendi `MediaRecorder`'ıyla kaydeder ve klibi yazıya
  çevrilmek üzere sayfaya verir; bazı WebView'ler izin verilse bile ses
  kaynağını açamıyor. İzin reddedilirse hata kartındaki **Uygulama ayarlarını
  aç** düğmesi mikrofonu yeniden açmayı sağlar.
- **Sesli komut denemesi**: sağ alttaki **🎙 Sesli komut** düğmesi telefonun
  kendi ses tanımasını açar. İlk sürümde yalnızca **not oluştur** ve
  **zamanlayıcı başlat** var. Tanınan metin ve algılanan komut, **Onayla**'ya
  basılmadan hiçbir yere kaydedilmez veya başlatılmaz. Tanıma yoksa, sonuç
  boşsa ya da yanlışsa **Yazarak dene** alanı aynı onay akışını kullanır.
  Sesli komut listesinde alışveriş yok; ürün eklemek için **Alışveriş**
  düğmesiyle Korb açılır (`MurekkepNative.addShoppingItem` bu kabukta yok).
- **Hatırlatıcı bildirimleri**: notun ⋯ menüsünden saat kurulur. AlarmManager,
  uygulama kapalıyken ve yeniden başlatmadan sonra da çalışır; bildirime
  dokununca ilgili not açılır. Bildirimdeki **10 dk ertele** eylemi notu
  açmadan hatırlatıcıyı on dakika sonraya taşır. Bunun yanında gelen sessiz
  onay bildirimindeki **Geri al** eylemi, yanlış dokunuşta ertelemeyi iptal
  eder. İlk kurulumda Android 13+ bildirim izni istenir; izin reddedilirse
  hatırlatıcı kurulur ama bildirim gösterilmez, uygulamanın geri kalanı normal
  çalışmaya devam eder. İsteğe bağlı **Alarm sesiyle çal** seçeneği, saatinde
  telefonun alarm sesini çalar, ekranı uyandırır ve **Kapat**'a dokunana kadar
  (en fazla bir dakika) susmaz. Telefonda çalınabilir bir alarm sesi yoksa
  uygulama sesi kendisi açamaz; bu durumda bildirim sessiz kalmaz, yedek
  kanalın kendi sesi ve titreşimi devreye girer.
- **Alışveriş**: Korb ayrı bir uygulamadır (`com.shoppingapp`). Web
  tarafındaki **Alışveriş** düğmeleri `MurekkepNative.openShopping()` çağırır
  ve kabuk Korb'un kendi alışveriş ekranını açar; geri tuşu Mürekkep'e döner.
- Dış bağlantılar (mailto:, tel:, başka site) cihazın kendi uygulamasında açılır.
- Çerez ve yerel depolama açık; oturum cihazda kalır.

## APK üretmek

Gereken: JDK 17 ve Android SDK (platform 34 + build-tools 34.0.0).

```bash
export JAVA_HOME=/yol/jdk-17
export ANDROID_HOME=/yol/android-sdk
bash android/build.sh
```

Çıktı: `android/build/Murekkep.apk` ve `artifacts/Murekkep-<sürüm>.apk`. Sürüm
adı `AndroidManifest.xml` içindeki `versionName` değerinden okunur.

İmza anahtarı olmayan makineler (GitHub Actions) için `bash android/build.sh
--unsigned` imzasız APK üretir (`artifacts/Murekkep-<sürüm>-unsigned.apk`). Bu
dosya telefona kurulamaz; yalnızca derlemenin geçtiğini doğrular.

`artifacts/` git'e girmez ama `bun run build` (postbuild) içindeki APK'ları
`dist/client` klasörüne kopyalar; site yayınlandığında dosya
`https://<site>/Murekkep-<sürüm>.apk` adresinden tek dokunuşla indirilir ve
tarayıcı `application/vnd.android.package-archive` olarak servis eder.
`public/` altındaki eski APK'lar yine kendi adreslerinden açılır.

Derleme Gradle kullanmıyor; `aapt2 → javac → d8 → zipalign → apksigner`
sırasıyla doğrudan SDK araçlarıyla paketliyor. Bu yüzden ilk derleme saniyeler
sürüyor.

İmzalama `android/murekkep.keystore` ile yapılır; parolalar `MUREKKEP_STORE_PASS` ve
`MUREKKEP_KEY_PASS` ortam değişkenlerinden, yoksa `android/keystore.properties`
dosyasından okunur. Keystore yoksa `build.sh` ilk derlemede yeni bir anahtar
üretir. İkisi de repoda tutulmaz; yedekle, çünkü yeni APK'lar ancak aynı
anahtarla imzalanınca eskisinin üzerine kurulur. Yan yükleme için bu anahtar
yeterli; Play Store'a yüklenecekse kendi anahtarın kullanılmalı.

**İmza durumu:** yayınlanmış 2.2.0 başka bir anahtarla imzalanmıştı
(SHA-256 `839eac2e…`); 2.3.0'dan 2.6.0'a kadar bütün sürümler yeni anahtarla
çıktı (SHA-256 `28a465a1…73dd3b90`). Bu yüzden 2.6.0, 2.3.0 ve sonrasının
üzerine güncelleme olarak geçer; 2.2.0 ve öncesi kurulu cihazlarda ise APK'dan
önce uygulamayı kaldırmak gerekir. Eski imzayla güncelleme zincirini sürdürmek
için `android/murekkep.keystore` yerine eski anahtarı koyup `versionCode`'u
artırarak yeniden derle. 2.3.0–2.6.0 APK'ları repoda `public/` altında izlenir;
en günceli `public/Murekkep-2.6.0.apk`.

## Telefona kurmak

1. APK'yı telefona aktar (Drive, USB ya da doğrudan indirme).
2. Dosyaya dokun; Android "bilinmeyen kaynaklardan yüklemeye izin ver" derse
   izin ver.
3. Kurulumdan sonra Mürekkep simgesi ana ekranda görünür; uygulama içinde
   e-posta ve şifreyle giriş yap.
4. Sesle yazmayı ilk kez açınca Android mikrofon izni sorar. Hatırlatıcı
   kurunca Android 13+ bildirim izni sorar; ikisi de reddedilirse aynı
   ekrandaki **Uygulama ayarlarını aç** düğmesinden düzeltilebilir.

> 1.5.0'dan önceki APK'larda ses kaydı WebView'e bırakılıyordu ve bazı
> telefonlarda izin verilse bile başlamıyordu; alarmlı hatırlatıcı da yoktu. Bu
> özellikler için APK'nın yeniden kurulması gerekir. **10 dk ertele** ve
> **Geri al** eylemleri 1.6.1 APK'sıyla gelir; **Alışveriş** düğmesinin Korb'u
> açması 1.8.0 APK'sıyla gelir; ertelemenin uygulama yeniden
> açıldığında korunması için güncel web içeriği de yayında olmalıdır. Web
> içeriğinin geri kalanı
> eskisi gibi sunucudan gelir.

## Ana ekran widget'ı

Ana ekranda boş bir alana basılı tut → **Widget'lar** → **Mürekkep** →
**Hızlı not** widget'ını sürükle. 2×1'lik kart tek dokunuşla hızlı yakalama
panelini açar; imleç yazmaya hazırdır. Widget'ın kendisi metin alamaz (Android
widget'ları metin kutusu barındıramaz), bu yüzden dokunuş uygulamayı
`?capture=1` ile açar. Widget değişikliği yeni APK ister; panelin kendisi yine
sunucudan gelir.

## Hızlı yakalama (paylaşım ve kısayol)

- Başka bir uygulamada metni seç → **Paylaş → Mürekkep**: uygulama açılır ve
  metin hazır hâlde hızlı yakalama paneli gelir.
- Ana ekranda Mürekkep simgesine uzun bas → **Hızlı not** kısayolu aynı paneli açar.
- Panelde ilk satır notun başlığı olur; defter/etiket seçip kaydedebilirsin.

Bu özellikler `AndroidManifest.xml` ve `res/xml/shortcuts.xml` içinde tanımlı;
 telefonda görünmeleri için APK'nın yeniden üretilip kurulması gerekir. Web
 içeriği aynı adresten geldiği için panelin kendisi yeni APK beklemez.

## Alışveriş (Korb)

Alışveriş listesi bu kabukta tutulmaz; Korb ayrı bir uygulamadır
(`com.shoppingapp`). Web tarafındaki **Alışveriş** düğmeleri
`MurekkepNative.openShopping()` çağırır ve kabuk Korb'un kendi
`com.shoppingapp.MainActivity` ekranını aynı görevde açar; geri tuşu
Mürekkep'e döner.

- Korb telefonda kurulu değilse kabuk **Korb (com.shoppingapp) bu telefonda
  kurulu değil.** uyarısını gösterir; sayfa da eklenemedi bildirimini görür.
- Paket görünürlüğü `AndroidManifest.xml` içindeki `<queries>` girdisiyle
  bildirilir; Android 11+ bunu istiyor.
- Bu köprü 1.8.0 APK'sıyla gelir. Daha eski kabuklarda düğme yalnızca
  "Alışveriş telefonundaki Korb uygulamasında açılır." uyarısını gösteriyordu.
- `addShoppingItem` bu kabukta yoktur: telefondaki hızlı yakalamada
  **Alışveriş** seçilirse ürün "Alışveriş" notuna yazılır, kaybolmaz.

## Sesli komut denemesi

APK 1.7.0 ile gelen küçük deneme, telefonun platform ses tanımasını kullanır;
ayrı bir ses/AI servisi veya API anahtarı yoktur. Sağ alttaki düğmeye dokunun:

- **Not oluştur:** “not oluştur: yarın toplantı” gibi bir cümle. İlk satır not
  başlığı, kalanı gövde olur; mevcut hızlı not kuralları kullanılır.
- **Zamanlayıcı başlat:** “zamanlayıcı başlat 5 dakika” gibi bir cümle. Süre
  söylenmezse o an seçili süre başlar.

Tanınan metin ve algılanan komut onay penceresinde gösterilir; **Onayla**'ya
basılmadan not oluşturulmaz veya sayaç başlamaz. Platform tanıması yoksa veya
sonuç boşsa uygulama içi metin kutusu açılır. Düğmeye uzun basmak da metin
yedeğini açar. Not ve zamanlayıcı işlerini sayfadaki mevcut eylemler yapar;
bu nedenle güncel web içeriği yayında olmalıdır. Alışveriş komutu sesli
listede yoktur; ürün eklemek için dock'taki **Alışveriş** düğmesi Korb'u açar.
`MurekkepNative.addShoppingItem` bu kabukta bulunmuyor.

## Sürüm yükseltmek

`AndroidManifest.xml` içindeki `versionCode` ve `versionName` değerlerini
artırıp `build.sh`'ı yeniden çalıştır. Uygulamanın web içeriği zaten sunucudan
geldiği için çoğu geliştirme yeni APK gerektirmez.
