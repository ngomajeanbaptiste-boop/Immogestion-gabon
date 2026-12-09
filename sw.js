/* Service worker ImmoGestion Gabon : l'appli s'ouvre toujours depuis la copie enregistrée
   sur l'appareil (instantané, même sans internet ou avec un réseau qui ne répond plus),
   puis se met à jour en arrière-plan quand internet est disponible.
   À chaque nouvelle version de l'appli, augmentez VERSION (ex. 'v4'). */
const VERSION = 'v4';
const CACHE = 'immogestion-' + VERSION;
const PAGE_KEY = './';
const CORE = ['./', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png'];
const EXTERNAL = [
    'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css',
    'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/webfonts/fa-solid-900.woff2',
    'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/webfonts/fa-brands-400.woff2',
    'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/webfonts/fa-regular-400.woff2'
];
const EXTERNAL_HOSTS = ['cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const NETWORK_TIMEOUT = 4000;

// Une requête réseau qui abandonne au bout de quelques secondes au lieu de bloquer l'appli
function fetchWithTimeout(req, ms = NETWORK_TIMEOUT) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('délai dépassé')), ms);
        fetch(req).then(r => { clearTimeout(timer); resolve(r); }, e => { clearTimeout(timer); reject(e); });
    });
}

// Une réponse suivie d'une redirection (ex. Netlify /index.html -> /) ne peut pas servir une page : on la recopie
async function clean(res) {
    if (!res || !res.redirected) return res;
    const body = await res.blob();
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        for (const url of CORE) {
            const res = await fetch(url, { cache: 'reload' });
            if (!res.ok) throw new Error('Fichier manquant : ' + url);
            await cache.put(url === './' ? PAGE_KEY : url, await clean(res));
        }
        // Icônes : au mieux (l'appli fonctionne sans)
        await Promise.all(EXTERNAL.map(url =>
            fetchWithTimeout(new Request(url, { mode: 'cors' }), 15000)
                .then(res => res.ok ? cache.put(url, res) : null)
                .catch(() => null)));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(keys.filter(k => k.startsWith('immogestion-') && k !== CACHE).map(k => caches.delete(k)));
        await self.clients.claim();
    })());
});

async function notifyUpdate() {
    const clients = await self.clients.matchAll({ type: 'window' });
    clients.forEach(c => c.postMessage({ type: 'immo-update' }));
}

// Met à jour la copie de la page en arrière-plan ; prévient l'appli si elle a changé
async function refreshPage(cache) {
    try {
        const res = await fetchWithTimeout(new Request(PAGE_KEY, { cache: 'no-cache' }), 15000);
        if (!res.ok || !(res.headers.get('content-type') || '').includes('text/html')) return;
        const fresh = await clean(res);
        const old = await cache.match(PAGE_KEY);
        const [a, b] = await Promise.all([fresh.clone().text(), old ? old.clone().text() : Promise.resolve('')]);
        if (a !== b) {
            await cache.put(PAGE_KEY, fresh);
            if (old) await notifyUpdate();
        }
    } catch (_) { /* pas de réseau : on garde la copie actuelle */ }
}

self.addEventListener('fetch', event => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);

    // Page de l'appli : copie enregistrée d'abord (ouverture immédiate), mise à jour ensuite
    if (req.mode === 'navigate') {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE);
            const cached = await cache.match(PAGE_KEY);
            if (cached) {
                event.waitUntil(refreshPage(cache));
                return cached;
            }
            try {
                const res = await fetchWithTimeout(req, 15000);
                if (res.ok) cache.put(PAGE_KEY, (await clean(res)).clone()).catch(() => {});
                return clean(res);
            } catch (_) {
                return new Response('<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><p style="font-family:sans-serif;padding:24px">ImmoGestion Gabon doit être ouvert une première fois avec internet pour fonctionner ensuite hors connexion.</p>',
                    { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
            }
        })());
        return;
    }

    // Fichiers de l'appli et icônes externes : copie enregistrée d'abord, réseau avec délai sinon
    if (url.origin === self.location.origin || EXTERNAL_HOSTS.includes(url.hostname)) {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE);
            const cached = await cache.match(req);
            if (cached) return cached;
            try {
                const res = await fetchWithTimeout(req);
                if (res.ok || res.type === 'opaque') cache.put(req, res.clone()).catch(() => {});
                return res;
            } catch (_) {
                return new Response('', { status: 504, statusText: 'Hors connexion' });
            }
        })());
    }
});
