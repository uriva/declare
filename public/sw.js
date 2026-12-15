self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

const updateAppBadge = async (count) => {
  if (!self.navigator) return;
  try {
    if (count > 0 && typeof self.navigator.setAppBadge === "function") {
      await self.navigator.setAppBadge(count);
    } else if (typeof self.navigator.clearAppBadge === "function") {
      await self.navigator.clearAppBadge();
    }
  } catch {
    // ignore unsupported or transient badging errors
  }
};

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;
  if (data.type === "declare:badge") {
    const count = Number.isFinite(Number(data.count))
      ? Math.max(0, Math.floor(Number(data.count)))
      : 0;
    event.waitUntil(updateAppBadge(count));
  }
});

self.addEventListener("push", (event) => {
  const handlePush = async () => {
    let payload = {};
    if (event.data) {
      try {
        payload = event.data.json();
      } catch {
        try {
          payload = { body: event.data.text() };
        } catch {
          payload = {};
        }
      }
    }

    const unreadCount = Number.isFinite(Number(payload.unreadCount))
      ? Math.max(0, Math.floor(Number(payload.unreadCount)))
      : 1;
    const title =
      typeof payload.title === "string" && payload.title.trim()
        ? payload.title.trim()
        : "declare";
    const body =
      typeof payload.body === "string" && payload.body.trim()
        ? payload.body.trim()
        : "You have an issue assigned to you.";
    const url =
      typeof payload.url === "string" && payload.url.startsWith("/")
        ? payload.url
        : "/";
    const tag =
      typeof payload.tag === "string" && payload.tag.trim()
        ? payload.tag.trim()
        : "declare-issue";

    await updateAppBadge(unreadCount);

    const openClients = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    });
    for (const client of openClients) {
      client.postMessage({
        type: "declare:push",
        unreadCount,
        url,
      });
    }

    await self.registration.showNotification(title, {
      body,
      tag,
      renotify: true,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url },
    });
  };

  event.waitUntil(handlePush());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetPath =
    event.notification.data && typeof event.notification.data.url === "string"
      ? event.notification.data.url
      : "/";
  const targetUrl = new URL(targetPath, self.location.origin).href;

  const focusOrOpen = async () => {
    const windowClients = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    });
    for (const client of windowClients) {
      if (client.url.startsWith(self.location.origin) && "focus" in client) {
        try {
          if ("navigate" in client) {
            await client.navigate(targetUrl);
          }
        } catch {
          // ignore navigation error and still focus
        }
        return client.focus();
      }
    }
    return self.clients.openWindow(targetUrl);
  };

  event.waitUntil(focusOrOpen());
});
