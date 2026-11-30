import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Konteyner artık `wrangler dev` ile çalışıyor: Vite dev sunucusu ve
// @cloudflare/vite-plugin'in iç haberleşmesi (fetchWorkerExportTypes /
// __vite_plugin_cloudflare_get_export_types__) çalışma zamanında hiç devreye
// girmiyor — `wrangler dev` bu dosyayı okumaz.
//
// Eklenti yalnızca `vite build` sırasında gerekiyor: istemci varlıklarını
// dist/client altına, yayınlanabilir Worker'ı dist/web_app altına o yazar.
// Bu yüzden varsayılan olarak AÇIK bırakıldı.
//
// Tamamen kapatmak isterseniz: MUREKKEP_NO_CF_PLUGIN=1
// Uyarı: o durumda `vite build` yalnızca dist/ üretir; deploy.json akışının
// beklediği dist/web_app/index.js oluşmaz ve mevcut Cloudflare yayını bozulur.
const cfPlugin = process.env.MUREKKEP_NO_CF_PLUGIN !== '1'

export default defineConfig({
  plugins: [
    react(),
    ...(cfPlugin ? [cloudflare({ inspectorPort: false })] : []),
  ],
  // Yalnızca `bun run dev` (Vite dev sunucusu) için geçerli.
  // Konteynerde kullanılmıyor; orada wrangler dev 8090'ı dinliyor.
  server: {
    host: '0.0.0.0',
    port: 8090,
    strictPort: true,
  },
})
