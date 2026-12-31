// Weather module: Open-Meteo (no API key, free for non-commercial use).
// Location from edgedeck.config.json -> weather.location (name) or weather.latitude/longitude.

const WMO_DE = {
  0: "Klar", 1: "Überwiegend klar", 2: "Teilweise bewölkt", 3: "Bedeckt", 45: "Nebel", 48: "Reifnebel",
  51: "Leichter Nieselregen", 53: "Nieselregen", 55: "Starker Nieselregen", 56: "Gefrierender Niesel", 57: "Gefrierender Niesel",
  61: "Leichter Regen", 63: "Regen", 65: "Starker Regen", 66: "Gefrierender Regen", 67: "Gefrierender Regen",
  71: "Leichter Schneefall", 73: "Schneefall", 75: "Starker Schneefall", 77: "Schneegriesel",
  80: "Regenschauer", 81: "Regenschauer", 82: "Heftige Regenschauer", 85: "Schneeschauer", 86: "Starke Schneeschauer",
  95: "Gewitter", 96: "Gewitter mit Hagel", 97: "Schweres Gewitter", 99: "Gewitter mit Hagel",
};
function kind(code) {
  if (code === 0 || code === 1) return "clear";
  if (code === 2) return "partly";
  if (code === 3) return "cloudy";
  if (code === 45 || code === 48) return "fog";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "snow";
  if (code >= 95) return "storm";
  return "rain";
}

export default function create(ctx) {
  const c = ctx.config;
  let place = null;
  let timer = null;
  let last = null;

  async function resolvePlace() {
    if (c.latitude != null && c.longitude != null) return { name: c.location || "Standort", latitude: c.latitude, longitude: c.longitude };
    const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
    url.searchParams.set("name", c.location || "Berlin");
    url.searchParams.set("count", "1");
    url.searchParams.set("language", "de");
    if (c.countryCode) url.searchParams.set("countryCode", c.countryCode);
    const res = await fetch(url);
    const json = await res.json();
    const r = json.results?.[0];
    if (!r) throw new Error(`Ort "${c.location}" nicht gefunden`);
    ctx.log.info(`location ${r.name} (${r.admin1 || ""}) ${r.latitude},${r.longitude}`);
    return { name: r.name, region: r.admin1 || null, latitude: r.latitude, longitude: r.longitude };
  }

  // Air quality: European AQI from CAMS via Open-Meteo (attribution: CAMS + Open-Meteo)
  async function airQuality() {
    const url = new URL("https://air-quality-api.open-meteo.com/v1/air-quality");
    url.searchParams.set("latitude", place.latitude);
    url.searchParams.set("longitude", place.longitude);
    url.searchParams.set("current", "european_aqi,pm2_5,pm10,nitrogen_dioxide,ozone");
    url.searchParams.set("timezone", "Europe/Berlin");
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Luftqualität HTTP ${res.status}`);
    const j = await res.json();
    const c = j.current || {};
    if (c.european_aqi == null) throw new Error("Luftqualität: kein Wert");
    return { aqi: c.european_aqi, pm2_5: c.pm2_5, pm10: c.pm10, no2: c.nitrogen_dioxide, o3: c.ozone, time: c.time || null, source: "CAMS · Open-Meteo" };
  }

  async function update() {
    try {
      if (!place) place = await resolvePlace();
      const url = new URL("https://api.open-meteo.com/v1/forecast");
      url.searchParams.set("latitude", place.latitude);
      url.searchParams.set("longitude", place.longitude);
      url.searchParams.set("current", "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day");
      url.searchParams.set("hourly", "temperature_2m,weather_code,precipitation_probability");
      url.searchParams.set("daily", "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max");
      url.searchParams.set("timezone", "Europe/Berlin");
      url.searchParams.set("forecast_days", "5");
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
      const w = await res.json();
      const cur = w.current || {};
      const nowIso = cur.time;
      const hIdx = Math.max(0, (w.hourly?.time || []).findIndex((t) => t >= nowIso));
      const hours = (w.hourly?.time || []).slice(hIdx, hIdx + 12).map((t, i) => ({
        time: t,
        temp: w.hourly.temperature_2m[hIdx + i],
        code: w.hourly.weather_code[hIdx + i],
        kind: kind(w.hourly.weather_code[hIdx + i]),
        rain: w.hourly.precipitation_probability?.[hIdx + i] ?? null,
      }));
      const dayHours = {};
      (w.hourly?.time || []).forEach((t, i) => {
        const d = t.slice(0, 10);
        (dayHours[d] ||= []).push({
          time: t,
          temp: w.hourly.temperature_2m[i],
          code: w.hourly.weather_code[i],
          kind: kind(w.hourly.weather_code[i]),
          rain: w.hourly.precipitation_probability?.[i] ?? null,
        });
      });
      const days = (w.daily?.time || []).map((d, i) => ({
        date: d,
        code: w.daily.weather_code[i],
        kind: kind(w.daily.weather_code[i]),
        text: WMO_DE[w.daily.weather_code[i]] || "",
        max: w.daily.temperature_2m_max[i],
        min: w.daily.temperature_2m_min[i],
        rain: w.daily.precipitation_probability_max?.[i] ?? null,
        sunrise: w.daily.sunrise?.[i] || null,
        sunset: w.daily.sunset?.[i] || null,
      }));
      let air = last?.air || null;
      try {
        air = await airQuality();
      } catch (err) {
        ctx.log.warn(err.message);
      }
      last = {
        available: true,
        place,
        air,
        current: {
          temp: cur.temperature_2m,
          feels: cur.apparent_temperature,
          humidity: cur.relative_humidity_2m,
          wind: cur.wind_speed_10m,
          code: cur.weather_code,
          kind: kind(cur.weather_code),
          text: WMO_DE[cur.weather_code] || "",
          isDay: cur.is_day === 1,
        },
        hours,
        days,
        dayHours,
        updatedAt: Date.now(),
        source: "Open-Meteo",
      };
      ctx.publish(last);
    } catch (err) {
      ctx.log.warn(err.message);
      ctx.publish({ ...(last || {}), available: Boolean(last), error: err.message });
    }
  }

  return {
    async start() {
      await update();
      timer = setInterval(update, (c.refreshMinutes || 10) * 60 * 1000);
    },
    async stop() {
      clearInterval(timer);
    },
    async command(action) {
      if (action === "refresh") return update();
      throw new Error(`Unknown action ${action}`);
    },
  };
}
