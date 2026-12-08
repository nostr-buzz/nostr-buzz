// Runs on the nostr.buzz page in the desktop app, before the site's own code.
//
// The app's web view has no web notifications, so the site's notifications (new Notification()
// and the service worker's showNotification()) become the computer's own, through the
// notification plugin. Web push can't reach a desktop app either; the app keeps running in the
// background instead, so the site shows its notifications itself.
(() => {
  const invoke = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
  const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : undefined);
  /** The app's own page a notification opens when clicked, if it names one. */
  const pageOf = (options) => {
    const url = options && options.data && options.data.url;
    return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') && url.length < 2048 ? url : undefined;
  };

  const notify = (title, options) => {
    const path = pageOf(options);
    return invoke('plugin:notification|notify', {
      options: {
        title: text(String(title), 200) || 'nostr.buzz',
        body: text(options && options.body, 1000),
        silent: Boolean(options && options.silent),
        extra: path ? { path } : {},
      },
    }).catch(() => {});
  };

  class DesktopNotification extends EventTarget {
    constructor(title, options = {}) {
      super();
      this.title = String(title);
      this.body = options.body || '';
      this.tag = options.tag || '';
      this.data = options.data ?? null;
      this.onclick = null;
      this.onclose = null;
      this.onerror = null;
      this.onshow = null;
      notify(title, options);
    }
    close() {}
    static get permission() {
      return 'granted';
    }
    static requestPermission(callback) {
      if (typeof callback === 'function') callback('granted');
      return Promise.resolve('granted');
    }
  }

  // Kept even when the plugin's own stand-in is set later.
  Object.defineProperty(window, 'Notification', {
    configurable: false,
    get: () => DesktopNotification,
    set: () => {},
  });

  if (window.ServiceWorkerRegistration) {
    const registration = window.ServiceWorkerRegistration.prototype;
    registration.showNotification = (title, options) => notify(title, options);
    registration.getNotifications = () => Promise.resolve([]);
  }

  try {
    delete window.PushManager;
  } catch {
    // Not removable here: the site then finds push unavailable on its own.
  }
})();
