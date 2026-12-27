"use strict";

importScripts("./data/buckets.js");

const scope = self.registration.scope;
const cachePrefix = "yibiyihua:" + scope + ":";
const cacheName = cachePrefix + "v5";
const indexURL = new URL("index.html", scope).href;
const assets = [
  "index.html", "app.js", "style-v3.css", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "data/buckets.js", "data/ARPHICPL.TXT",
  ...self.hanziStrokeBuckets.map(bucket => "data/" + bucket + ".js"),
].map(path => new URL(path, scope).href);
const precached = new Set(assets);

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(assets.map(url => new Request(url, { cache: "reload" })))
  ).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(cachePrefix) && key !== cacheName)
      .map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || !request.url.startsWith(scope)) return;

  const url = new URL(request.url);
  url.search = "";
  const asset = request.mode === "navigate" && url.href === scope ? indexURL : url.href;
  if (!precached.has(asset)) return;

  event.respondWith(caches.open(cacheName).then(cache =>
    cache.match(asset).then(response => response || fetch(request))
  ));
});
