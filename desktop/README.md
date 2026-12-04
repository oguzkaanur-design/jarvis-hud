# Mürekkep — Windows masaüstü uygulaması

Bu klasör, Mürekkep'i Windows 11'de ayrı bir pencere olarak çalıştıran ince bir
Electron kabuğudur. Notlar yine sunucuda durur; kabuk yalnızca uygulamayı
masaüstüne taşır ve Windows'un kendi yazdırma/kaydetme pencerelerini kullanır.

## Kurulum (Windows 11)

1. [Node.js 20+](https://nodejs.org) kur.
2. Bu klasörde komut satırını aç:

   ```bat
   npm install
   npm start
   ```

   Uygulama açılır ve doğrudan Mürekkep'e bağlanır.

## Kurulum dosyası (.exe) üretmek

```bat
npm run dist
```

Çıktı: `release\Murekkep-Setup-1.2.1.exe`. Bu dosyayı çift tıklayıp kurarsın;
başlat menüsüne ve masaüstüne "Mürekkep" kısayolu eklenir.

Tek dosyalık, kurulum gerektirmeyen sürüm için:

```bat
npm run dist:portable
```

> Kurulum dosyası kod imzalı değil. Windows SmartScreen "Bilinmeyen yayıncı"
> diyebilir: **Ek bilgi → Yine de çalıştır** ile devam edebilirsin.

## Ne ekliyor?

- **Ctrl+Shift+N** → her yerden, küçük ve üstte kalan **hızlı yakalama** penceresi;
  yazıp **Ctrl+Enter** ile nota çevir, **Ctrl+Shift+V** ile panodaki metni al.
- **Masaüstü notları** → tepsideki **Masaüstü notları** ya da `Mürekkep.exe
  --widget`: sabitlediğin ve son
  notların masaüstü katmanında duran panosu: diğer pencereler panonun üstüne
  gelir, pano duvar kağıdının üstünde kalır. Tepsideki **Masaüstü notu modu**
  ile “masaüstü / her zaman üstte” seçilir; üstteki **📌** düğmesi
  modu çevirir; karta tıklayınca not ana pencerede açılır,
  **＋ Hızlı not** yakalama panelini getirir.
- **Ctrl+Alt+S** → masaüstünde kalan **yapışkan not** penceresi. Sürükleyerek
  taşınır, boyutu ve konumu hatırlanır, her zaman üstte kalır; yarım yazdığın
  taslak pencereyi kapatsan da cihazda durur, **Ctrl+Enter** ile nota eklenir.
- Sistem tepsisi: Hızlı yakala / Masaüstü notları / Masaüstü notu modu / Mürekkep'i aç / Çıkış.
- Kendi penceresi, görev çubuğu simgesi ve **F11** ile tam ekran.
- **Ctrl+P** → Windows yazdırma penceresi (not için hazırlanmış baskı düzeni).
- **Ctrl+Shift+P** → "PDF olarak kaydet" penceresi; dosyayı doğrudan diske yazar.
- Uygulama menüsünden Yazdır / PDF olarak kaydet / Yeniden yükle / Yakınlaştır.
- Sayfa açılamazsa boş pencere yerine **Yeniden dene** ekranı gelir; **Görünüm →
  Önbelleği temizle ve yeniden yükle** eski sayfa önbelleğini sıfırlar.
- Dış bağlantılar varsayılan tarayıcıda açılır; notlar uygulama penceresinde kalır.

Başka bir adrese bağlanmak için:

```bat
set MUREKKEP_URL=https://murekkep-2lpe3f.freebuff.page
npm start
```

`https://` dışında yalnızca geliştirme sırasında `http://localhost` kabul
edilir; kurulu uygulama başka bir siteyi kendi penceresinde açmaz, dış
bağlantıları varsayılan tarayıcıya verir.

## Windows'a nasıl aktarılır?

Üç yol var; hangisi sana kolaysa onu seç.

**1. Hazır kurulum dosyası (GitHub Actions).** Depoyu GitHub'a koyduysan
`.github/workflows/build-apps.yml` iş akışı, GitHub'ın Windows makinesinde
kurulum dosyasını üretir. Actions → *Mürekkep paketleri* → **Run workflow**
seçeneğine bas; iş bitince **Artifacts** altındaki `Murekkep-Windows`
dosyasında `Murekkep-Setup-1.2.1.exe`
olur. İndirip Windows 11'de çift tıkla.

**2. PWA olarak kur (en hızlı).** Windows 11'de Edge ile
`https://murekkep-2lpe3f-preview.freebuff.page` adresini aç → adres çubuğundaki
uygulama simgesine (ya da ⋯ → *Uygulamalar* → *Bu siteyi uygulama olarak yükle*)
bas. Mürekkep kendi penceresinde, başlat menüsünde ve görev çubuğunda açılır.
Ayrı bir dosya indirmen gerekmez.

**3. Kaynaktan çalıştır.** Yukarıdaki `npm install && npm start` adımları;
Node.js kuruluysa en hızlı geliştirme yolu.

## Not

Bu klasördeki `node_modules` ve `release` çıktıları sürüm kontrolüne girmez.
Kurulum dosyasını üretmek için Windows'ta çalıştırman gerekir; Linux/macOS'ta
`npm run dist` Windows için değil, bulunduğu sistem için paket üretir. Bu yüzden
Linux'ta çalışıyorsan 1. yolu (GitHub Actions) kullan.
