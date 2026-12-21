// Share one wake-up across link hover, focus, navigation and session restore.
// No periodic traffic: the next visit after inactivity can wake the API again.
export function createApiWarmer(api, now = Date.now) {
  let lastStart = -Infinity;
  return function warmApi() {
    const started = now();
    if (!api || started - lastStart < 60000) return;
    lastStart = started;
    fetch(`${api.replace(/\/$/, "")}/health`, {
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    }).catch(() => {
      if (lastStart === started) lastStart = -Infinity;
    });
  };
}

export const warmApi = createApiWarmer(process.env.GATSBY_API_URL);
