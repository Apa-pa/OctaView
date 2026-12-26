// OctaView Web版 サービスワーカー（オフライン起動・静的アセットキャッシュ用）
const CACHE_NAME = 'octaview-web-v4';

// 初回インストール時に事前キャッシュする基本アセット
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

// 初回インストール時に基本アセットと index.html が参照する ./assets/* を事前キャッシュする
async function precacheAppShell() {
  const cache = await caches.open(CACHE_NAME);
  await cache.addAll(PRECACHE_URLS);

  try {
    const indexResponse = await fetch('./index.html', { cache: 'no-cache' });
    if (!indexResponse || !indexResponse.ok) return;

    const indexClone = indexResponse.clone();
    await cache.put('./index.html', indexClone);

    const htmlText = await indexResponse.text();
    const assetPattern = /(?:src|href)=["'](\.\/assets\/[^"']+)["']/g;
    const assetUrlSet = new Set();
    let match;
    while ((match = assetPattern.exec(htmlText)) !== null) {
      assetUrlSet.add(match[1]);
    }

    const assetUrls = Array.from(assetUrlSet);
    if (assetUrls.length > 0) {
      await cache.addAll(assetUrls);
    }
  } catch {
    // 取得に失敗してもインストール自体は完了させ、次回アクセス時にキャッシュする
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheAppShell().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // GET 以外のメソッドや blob:/data: などのスキームは対象外
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // 同一オリジンの http/https リクエストのみキャッシュ対象にする
  if (url.origin !== self.location.origin) return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // 画面遷移（HTML）は Network-First、失敗時はキャッシュ済み index.html にフォールバック
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          }
          return response;
        })
        .catch(() =>
          caches.match('./index.html').then((cached) => cached || caches.match('./'))
        )
    );
    return;
  }

  // JS/CSS/アイコン等の静的アセットは Stale-While-Revalidate
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkPromise = fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkPromise;
    })
  );
});
