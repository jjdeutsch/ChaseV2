
require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");

app.disable("x-powered-by");

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "'self'", "'unsafe-inline'",
        "https://unpkg.com",
        "https://cdnjs.cloudflare.com",
        "https://cdn.jsdelivr.net"
      ],
      styleSrc: [
        "'self'", "'unsafe-inline'",
        "https://unpkg.com",
        "https://cdn.jsdelivr.net",
        "https://fonts.googleapis.com"
      ],
      fontSrc: [
        "'self'",
        "https://fonts.gstatic.com",
        "data:"
      ],
      imgSrc: [
        "'self'", "data:", "https:", "blob:"
      ],
      connectSrc: [
        "'self'",
        "https://api.weather.gov",
        "https://tilecache.rainviewer.com",
        "https://api.rainviewer.com",
        "https://www.googleapis.com",
        "https://www.youtube.com",
        "https://www.youtube-nocookie.com",
        "https://api.open-meteo.com",
        "https://geocoding-api.open-meteo.com",
        "https://www.spc.noaa.gov",
        "https://basemap.nationalmap.gov",
        "https://geocode-api.arcgis.com"
      ],
      frameSrc: [
        "'self'",
        "https://www.youtube.com",
        "https://www.youtube-nocookie.com"
      ],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: []
    }
  }
}));

app.use(express.json({ limit: "1mb" }));

// --------------------------------------------------
// ADMIN LOGIN AND PROTECTED OBS CONTROL PANEL
// --------------------------------------------------

const ADMIN_COOKIE = "ssc_admin";
const ADMIN_SESSION_HOURS = 8;

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET;

const adminLoginAttempts = new Map();

function createAdminToken() {
  const expires =
    Date.now() + ADMIN_SESSION_HOURS * 60 * 60 * 1000;

  const payload = Buffer.from(
    JSON.stringify({ expires })
  ).toString("base64url");

  const signature = crypto
    .createHmac("sha256", ADMIN_SESSION_SECRET)
    .update(payload)
    .digest("base64url");

  return `${payload}.${signature}`;
}

function verifyAdminToken(token) {
  if (!token || !ADMIN_SESSION_SECRET) return false;

  const parts = token.split(".");
  if (parts.length !== 2) return false;

  const [payload, signature] = parts;

  const expected = crypto
    .createHmac("sha256", ADMIN_SESSION_SECRET)
    .update(payload)
    .digest("base64url");

  const a = Buffer.from(signature);
  const b = Buffer.from(expected);

  if (a.length !== b.length) return false;

  if (!crypto.timingSafeEqual(a, b)) return false;

  try {
    const data = JSON.parse(
      Buffer.from(payload, "base64url").toString()
    );

    return Number(data.expires) > Date.now();
  } catch {
    return false;
  }
}

function isAdmin(req) {
  const cookie = req.headers.cookie || "";
  const match = cookie.match(
    new RegExp(`(?:^|;\\s*)${ADMIN_COOKIE}=([^;]+)`)
  );

  try {
    return !!match &&
      verifyAdminToken(decodeURIComponent(match[1]));
  } catch {
    return false;
  }
}

function requireAdmin(req, res, next) {
  if (isAdmin(req)) return next();

  return res.redirect("/admin");
}

// --------------------------------------------------
// ADMIN LOGIN PAGE
// --------------------------------------------------

app.get("/admin", (req, res) => {
  if (isAdmin(req)) {
    return res.redirect("/admin/overlay");
  }

  res.set("Cache-Control", "no-store");

  res.type("html").send(`
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SSC Admin Login</title>
<style>
*{box-sizing:border-box}
body{
  margin:0;
  background:#080d16;
  color:#fff;
  font-family:Arial,sans-serif;
  display:grid;
  place-items:center;
  min-height:100vh;
  padding:20px
}
.panel{
  width:100%;
  max-width:420px;
  background:#111b2b;
  border:1px solid #293b52;
  border-radius:14px;
  padding:30px
}
h1{margin-top:0;font-size:24px}
p{color:#aab8c9;line-height:1.5}
input{
  width:100%;
  padding:14px;
  margin:12px 0;
  background:#080d16;
  color:white;
  border:1px solid #40536b;
  border-radius:7px
}
button{
  width:100%;
  padding:14px;
  background:#d5a62e;
  color:#080d16;
  font-weight:bold;
  border:0;
  border-radius:7px;
  cursor:pointer
}
#error{color:#ff7777;min-height:22px}
</style>
</head>
<body>
<div class="panel">
<h1>STOP SPOT CHASE</h1>
<p>Administrator access only. Enter your admin password.</p>

<form id="loginForm">
<input
  id="password"
  type="password"
  placeholder="Admin password"
  required
  autocomplete="current-password"
>
<button type="submit">ADMIN LOGIN</button>
</form>

<p id="error"></p>
</div>

<script>
document.getElementById("loginForm")
.addEventListener("submit", async function(e) {
  e.preventDefault();

  const error = document.getElementById("error");
  error.textContent = "Checking password...";

  try {
    const response = await fetch("/api/admin/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        password: document.getElementById("password").value
      })
    });

    const data = await response.json();

    if (data.ok) {
      location.href = "/admin/overlay";
    } else {
      error.textContent = data.error || "Login failed.";
    }
  } catch (err) {
    error.textContent = "Unable to contact the server.";
  }
});
</script>
</body>
</html>
`);
});

// --------------------------------------------------
// ADMIN PASSWORD VERIFICATION
// --------------------------------------------------

app.post("/api/admin/login", (req, res) => {
  if (!ADMIN_PASSWORD || !ADMIN_SESSION_SECRET) {
    console.error(
      "Admin login unavailable: ADMIN_PASSWORD or ADMIN_SESSION_SECRET is missing."
    );

    return res.status(503).json({
      ok: false,
      error: "Admin login is not configured on the server."
    });
  }

  const password = String(req.body?.password || "");
  const ip = req.ip || "unknown";
  const now = Date.now();

  const attempts = adminLoginAttempts.get(ip) || {
    count: 0,
    reset: now + 15 * 60 * 1000
  };

  if (now > attempts.reset) {
    attempts.count = 0;
    attempts.reset = now + 15 * 60 * 1000;
  }

  if (attempts.count >= 10) {
    return res.status(429).json({
      ok: false,
      error: "Too many login attempts. Try again later."
    });
  }

  const suppliedHash = crypto
    .createHash("sha256")
    .update(password)
    .digest();

  const expectedHash = crypto
    .createHash("sha256")
    .update(ADMIN_PASSWORD)
    .digest();

  if (!crypto.timingSafeEqual(suppliedHash, expectedHash)) {
    attempts.count++;
    adminLoginAttempts.set(ip, attempts);

    return res.status(401).json({
      ok: false,
      error: "Incorrect admin password."
    });
  }

  adminLoginAttempts.delete(ip);

  const secure =
    process.env.NODE_ENV === "production" ? "; Secure" : "";

  res.setHeader(
    "Set-Cookie",
    `${ADMIN_COOKIE}=${createAdminToken()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${ADMIN_SESSION_HOURS * 3600}${secure}`
  );

  res.json({ ok: true });
});

// --------------------------------------------------
// PROTECTED GPS / OBS CONTROL PANEL
// --------------------------------------------------

app.get("/admin/overlay", requireAdmin, (req, res) => {
  res.set("Cache-Control", "no-store");

  res.type("html").send(`
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>SSC GPS / OBS Control Panel</title>
<style>
*{box-sizing:border-box}
body{
  margin:0;
  background:#080d16;
  color:#fff;
  font-family:Arial,sans-serif;
  padding:22px
}
header{
  display:flex;
  justify-content:space-between;
  align-items:center;
  gap:15px;
  flex-wrap:wrap
}
h1{font-size:24px}
p{color:#aab8c9}
button,a{
  padding:12px 16px;
  border:0;
  border-radius:6px;
  font-weight:bold;
  cursor:pointer;
  text-decoration:none
}
button{
  background:#d5a62e;
  color:#080d16
}
a{
  background:#263a52;
  color:#fff;
  display:inline-block
}
.panel{
  background:#111b2b;
  border:1px solid #293b52;
  border-radius:10px;
  padding:18px;
  margin:18px 0
}
#gpsStatus{
  font-weight:bold;
  color:#e8b83e
}
#coordinates{line-height:1.8}
iframe{
  width:100%;
  height:650px;
  border:1px solid #40536b;
  border-radius:8px;
  background:#080d16
}
</style>
</head>
<body>

<header>
<div>
<h1>STOP SPOT CHASE</h1>
<p>ADMINISTRATION / GPS & OBS OPERATIONS</p>
</div>
<button id="logout">LOG OUT</button>
</header>

<section class="panel">
<h2>GPS LOCATION</h2>
<p id="gpsStatus">Waiting for GPS permission...</p>

<div id="coordinates">
Latitude: --<br>
Longitude: --<br>
Accuracy: --
</div>

<button id="requestGPS">REQUEST LOCATION</button>
</section>

<section class="panel">
<h2>OBS OVERLAY</h2>
<p>Your existing overlay is displayed below.</p>
<p>
<a href="/overlay.html" target="_blank" rel="noopener">
OPEN OVERLAY IN NEW TAB
</a>
</p>
</section>

<section class="panel">
<h2>LIVE OVERLAY PREVIEW</h2>
<iframe
  src="/overlay.html"
  allow="geolocation"
  title="OBS overlay preview"
></iframe>
</section>

<script>
let gpsWatchId = null;

document.getElementById("requestGPS")
.addEventListener("click", () => {
  const status = document.getElementById("gpsStatus");
  const coordinates = document.getElementById("coordinates");

  if (!navigator.geolocation) {
    status.textContent = "Geolocation is not supported.";
    return;
  }

  status.textContent = "Requesting location permission...";

  if (gpsWatchId !== null) {
    navigator.geolocation.clearWatch(gpsWatchId);
  }

  gpsWatchId = navigator.geolocation.watchPosition(
    position => {
      const c = position.coords;

      status.textContent = "GPS LOCATION ACTIVE";

      coordinates.innerHTML =
        "Latitude: " + c.latitude.toFixed(6) + "<br>" +
        "Longitude: " + c.longitude.toFixed(6) + "<br>" +
        "Accuracy: " + Math.round(c.accuracy) + " meters";
    },
    error => {
      status.textContent =
        error.code === 1
          ? "Location permission denied. Allow location in Chrome."
          : error.code === 2
          ? "GPS position unavailable."
          : "GPS request timed out.";
    },
    {
      enableHighAccuracy: true,
      maximumAge: 1000,
      timeout: 20000
    }
  );
});

document.getElementById("logout")
.addEventListener("click", async () => {
  await fetch("/api/admin/logout", {
    method: "POST"
  });

  location.href = "/admin";
});
</script>

</body>
</html>
`);
});

// --------------------------------------------------
// ADMIN LOGOUT
// --------------------------------------------------

app.post("/api/admin/logout", (req, res) => {
  const secure =
    process.env.NODE_ENV === "production" ? "; Secure" : "";

  res.setHeader(
    "Set-Cookie",
    `${ADMIN_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`
  );

  res.json({ ok: true });
});

// --------------------------------------------------
// SERVE PUBLIC WEBSITE FILES
// --------------------------------------------------

app.use(express.static(PUBLIC_DIR, {
  extensions: ["html"]
}));

// --------------------------------------------------
// CACHE SETTINGS
// --------------------------------------------------

const CACHE_MS = 5 * 60 * 1000;
const YOUTUBE_CACHE_MS = 15 * 60 * 1000;

let alertCache = { at: 0, data: null };
let youtubeCache = { at: 0, data: null };
let reportCache = { at: 0, data: null };

// --------------------------------------------------
// SHARED FETCH FUNCTIONS
// --------------------------------------------------

async function fetchJson(url, headers = {}) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "StopSpotChase/2.0 (weather operations website)",
      ...headers
    },
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(`Upstream request failed: ${response.status}`);
  }

  return response.json();
}

async function fetchText(url, headers = {}) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "StopSpotChase/2.0 (weather operations website)",
      ...headers
    },
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(`Upstream request failed: ${response.status}`);
  }

  return response.text();
}

// --------------------------------------------------
// HEALTH AND STATUS
// --------------------------------------------------

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "Stop Spot Chase",
    version: "2.0.0",
    time: new Date().toISOString()
  });
});

app.get("/api/status", (_req, res) => {
  res.json({
    ok: true,
    service: "Stop Spot Chase",
    environment: process.env.NODE_ENV || "development",
    time: new Date().toISOString()
  });
});

// --------------------------------------------------
// NATIONAL WEATHER SERVICE ALERTS
// --------------------------------------------------

app.get("/api/weather/alerts", async (_req, res) => {
  try {
    if (alertCache.data && Date.now() - alertCache.at < CACHE_MS) {
      return res.json({ ...alertCache.data, cached: true });
    }

    const data = await fetchJson(
      "https://api.weather.gov/alerts/active",
      { Accept: "application/geo+json" }
    );

    const features = Array.isArray(data.features)
      ? data.features
      : [];

    const alerts = features.map(feature => {
      const p = feature.properties || {};

      return {
        id: feature.id || p.id || `${p.event}-${p.sent}`,
        event: p.event || "Weather Alert",
        headline: p.headline || p.event || "Weather alert",
        description: p.description || "",
        instruction: p.instruction || "",
        area: p.areaDesc || "Area not specified",
        severity: p.severity || "Unknown",
        urgency: p.urgency || "Unknown",
        certainty: p.certainty || "Unknown",
        effective: p.effective || null,
        expires: p.expires || null,
        sender: p.senderName || "National Weather Service",
        url: p.web || feature.id || "https://www.weather.gov/"
      };
    });

    const result = {
      ok: true,
      count: alerts.length,
      updated: new Date().toISOString(),
      features,
      alerts
    };

    alertCache = { at: Date.now(), data: result };
    res.json(result);

  } catch (error) {
    console.error("NWS alert error:", error);

    res.status(502).json({
      ok: false,
      error: "Unable to retrieve National Weather Service alerts.",
      details: error.message
    });
  }
});

// --------------------------------------------------
// WEATHER SUMMARY
// --------------------------------------------------

app.get("/api/weather/summary", async (_req, res) => {
  try {
    const data = await fetchJson(
      "https://api.weather.gov/alerts/active",
      { Accept: "application/geo+json" }
    );

    const alerts = (data.features || []).map(
      feature => feature.properties || {}
    );

    const count = fn => alerts.filter(fn).length;

    res.json({
      ok: true,
      total: alerts.length,
      tornadoWarnings: count(a =>
        /Tornado Warning/i.test(a.event || "")
      ),
      severeWarnings: count(a =>
        /Severe Thunderstorm Warning/i.test(a.event || "")
      ),
      tornadoWatches: count(a =>
        /Tornado Watch/i.test(a.event || "")
      ),
      severeWatches: count(a =>
        /Severe Thunderstorm Watch/i.test(a.event || "")
      ),
      winterAlerts: count(a =>
        /(Winter Storm|Blizzard|Ice Storm|Snow Squall|Winter Weather|Lake Effect Snow)/i.test(a.event || "")
      ),
      updated: new Date().toISOString()
    });

  } catch (error) {
    console.error("Weather summary error:", error);

    res.status(502).json({
      ok: false,
      error: "Weather summary unavailable.",
      details: error.message
    });
  }
});

// --------------------------------------------------
// SPC STORM REPORTS
// --------------------------------------------------

function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];

    if (char === '"' && quoted && next === '"') {
      field += '"';
      i++;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(field.trim());
      field = "";
    } else if (
      (char === "\n" || char === "\r") &&
      !quoted
    ) {
      if (char === "\r" && next === "\n") i++;

      row.push(field.trim());

      if (row.some(value => value !== "")) {
        rows.push(row);
      }

      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (field || row.length) {
    row.push(field.trim());
    rows.push(row);
  }

  if (!rows.length) return [];

  const headers = rows.shift().map(
    value => value.toLowerCase().replace(/[^a-z0-9]/g, "")
  );

  return rows.map(values => {
    const record = {};

    headers.forEach((header, index) => {
      record[header] = values[index] || "";
    });

    return record;
  });
}

function findCSVValue(record, possibleNames) {
  for (const name of possibleNames) {
    if (record[name] !== undefined && record[name] !== "") {
      return record[name];
    }
  }

  return "";
}

function dateStamp(date) {
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0")
  ].join("");
}

app.get("/api/weather/reports", async (_req, res) => {
  try {
    if (
      reportCache.data &&
      Date.now() - reportCache.at < 5 * 60 * 1000
    ) {
      return res.json({
        ...reportCache.data,
        cached: true
      });
    }

    const today = new Date();
    const yesterday = new Date(today);

    yesterday.setUTCDate(yesterday.getUTCDate() - 1);

    const dates = [
      dateStamp(today),
      dateStamp(yesterday)
    ];

    const reports = [];
    const sources = [];

    for (const date of dates) {
      const year = date.slice(0, 4);

      const url =
        `https://www.spc.noaa.gov/climo/reports/${year}/${date}_rpts_filtered.csv`;

      try {
        const csv = await fetchText(url);
        const records = parseCSV(csv);

        for (const record of records) {
          const lat = Number(
            findCSVValue(record, ["lat", "latitude"])
          );

          const lon = Number(
            findCSVValue(record, ["lon", "long", "longitude"])
          );

          if (
            !Number.isFinite(lat) ||
            !Number.isFinite(lon) ||
            Math.abs(lat) > 90 ||
            Math.abs(lon) > 180
          ) {
            continue;
          }

          const type = findCSVValue(
            record,
            ["type", "event", "reporttype"]
          );

          const location = [
            findCSVValue(record, ["location", "city"]),
            findCSVValue(record, ["county"]),
            findCSVValue(record, ["state"])
          ].filter(Boolean).join(", ");

          reports.push({
            type: type || "Storm Report",
            event: type || "Storm Report",
            latitude: lat,
            longitude: lon,
            location: location || "Location not listed",
            comments: findCSVValue(
              record,
              ["comments", "remark", "remarks"]
            ),
            time: findCSVValue(record, ["time", "timeutc"]),
            date
          });
        }

        sources.push(date);

      } catch (error) {
        console.warn(
          `SPC report file unavailable for ${date}:`,
          error.message
        );
      }
    }

    const result = {
      ok: true,
      count: reports.length,
      reports,
      source: "NOAA Storm Prediction Center",
      datesChecked: dates,
      datesAvailable: sources,
      updated: new Date().toISOString()
    };

    reportCache = { at: Date.now(), data: result };
    res.json(result);

  } catch (error) {
    console.error("Storm reports error:", error);

    res.status(502).json({
      ok: false,
      error: "Unable to retrieve SPC storm reports.",
      details: error.message
    });
  }
});

// --------------------------------------------------
// YOUTUBE LIVE STATUS
// --------------------------------------------------

async function checkYoutubeChannel(channelId, name) {
  if (!channelId) {
    return {
      name,
      live: false,
      status: "unconfigured",
      url: "https://www.youtube.com/"
    };
  }

  const apiKey = process.env.YOUTUBE_API_KEY;

  if (!apiKey) {
    return {
      name,
      live: false,
      status: "manual",
      url: `https://www.youtube.com/channel/${channelId}`,
      note: "Add YOUTUBE_API_KEY in Render environment variables to enable automatic live detection."
    };
  }

  const search = new URL(
    "https://www.googleapis.com/youtube/v3/search"
  );

  search.search = new URLSearchParams({
    part: "snippet",
    channelId,
    eventType: "live",
    type: "video",
    maxResults: "1",
    key: apiKey
  }).toString();

  try {
    const result = await fetchJson(search.toString());
    const item = result.items && result.items[0];

    if (item) {
      return {
        name,
        live: true,
        status: "live",
        title: item.snippet?.title || "Live broadcast",
        videoId: item.id?.videoId || null,
        url: item.id?.videoId
          ? `https://www.youtube.com/watch?v=${item.id.videoId}`
          : `https://www.youtube.com/channel/${channelId}`
      };
    }

    return {
      name,
      live: false,
      status: "offline",
      url: `https://www.youtube.com/channel/${channelId}`
    };

  } catch (error) {
    return {
      name,
      live: false,
      status: "unavailable",
      url: `https://www.youtube.com/channel/${channelId}`,
      error: error.message
    };
  }
}

app.get("/api/youtube/status", async (_req, res) => {
  try {
    if (
      youtubeCache.data &&
      Date.now() - youtubeCache.at < YOUTUBE_CACHE_MS
    ) {
      return res.json({
        ...youtubeCache.data,
        cached: true
      });
    }

    const [chase, main] = await Promise.all([
      checkYoutubeChannel(
        process.env.STOPSPOTCHASE_CHANNEL_ID ||
          "UC5a3b573uIkbTW7TSZ4bo9w",
        "Stop Spot Chase"
      ),
      checkYoutubeChannel(
        process.env.JOSHDEUTSCH_CHANNEL_ID ||
          "UCRPbPO52nNrJk4vrOfAduw",
        "Josh Deutsch Official"
      )
    ]);

    const result = {
      ok: true,
      updated: new Date().toISOString(),
      channels: { chase, main }
    };

    youtubeCache = { at: Date.now(), data: result };
    res.json(result);

  } catch (error) {
    console.error("YouTube status error:", error);

    res.status(502).json({
      ok: false,
      error: "YouTube status unavailable.",
      details: error.message
    });
  }
});

// --------------------------------------------------
// ARCGIS REVERSE GEOCODING
// --------------------------------------------------

const ARCGIS_GEOCODE_CACHE_MS = 60 * 1000;
const ARCGIS_GEOCODE_CACHE_MAX = 300;
const arcgisGeocodeCache = new Map();

app.get("/api/arcgis/reverse-geocode", async (req, res) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180
  ) {
    return res.status(400).json({
      ok: false,
      error: "Valid lat and lon query parameters are required."
    });
  }

  const apiKey = process.env.ARCGIS_API_KEY;

  if (!apiKey) {
    return res.status(503).json({
      ok: false,
      error: "ArcGIS reverse geocoding is not configured."
    });
  }

  const cacheKey = `${lat.toFixed(5)},${lon.toFixed(5)}`;
  const cached = arcgisGeocodeCache.get(cacheKey);

  if (
    cached &&
    Date.now() - cached.at < ARCGIS_GEOCODE_CACHE_MS
  ) {
    return res.json({
      ok: true,
      address: cached.address,
      cached: true
    });
  }

  try {
    const url = new URL(
      "https://geocode-api.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode"
    );

    url.search = new URLSearchParams({
      f: "json",
      location: `${lon},${lat}`,
      token: apiKey
    }).toString();

    const response = await fetch(url.toString(), {
      headers: {
        "User-Agent": "StopSpotChase/2.0 (weather operations website)",
        "Referer": process.env.ARCGIS_REFERER ||
          "https://chasev2.onrender.com/"
      },
      signal: AbortSignal.timeout(12000)
    });

    if (!response.ok) {
      throw new Error(
        `ArcGIS request failed: ${response.status}`
      );
    }

    const data = await response.json();

    if (data.error) {
      throw new Error(
        data.error.message || "ArcGIS geocoding failed."
      );
    }

    const address =
      data.address?.Match_addr ||
      data.address?.LongLabel ||
      data.address?.ShortLabel ||
      "";

    if (!address) {
      return res.status(404).json({
        ok: false,
        error: "No address was found for these coordinates."
      });
    }

    if (arcgisGeocodeCache.size >= ARCGIS_GEOCODE_CACHE_MAX) {
      const oldestKey =
        arcgisGeocodeCache.keys().next().value;

      if (oldestKey) {
        arcgisGeocodeCache.delete(oldestKey);
      }
    }

    arcgisGeocodeCache.set(cacheKey, {
      at: Date.now(),
      address
    });

    res.json({
      ok: true,
      address,
      cached: false
    });

  } catch (error) {
    console.error("ArcGIS reverse geocode error:", error);

    res.status(502).json({
      ok: false,
      error: "ArcGIS reverse geocoding is temporarily unavailable."
    });
  }
});

// --------------------------------------------------
// NWS LOCATION FORECAST
// --------------------------------------------------

app.get("/api/weather/point", async (req, res) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180
  ) {
    return res.status(400).json({
      ok: false,
      error: "Valid lat and lon query parameters are required."
    });
  }

  try {
    const point = await fetchJson(
      `https://api.weather.gov/points/${lat},${lon}`,
      { Accept: "application/geo+json" }
    );

    const forecastUrl = point.properties?.forecast;

    if (!forecastUrl) {
      return res.status(404).json({
        ok: false,
        error: "Forecast endpoint unavailable for this location."
      });
    }

    const forecast = await fetchJson(forecastUrl, {
      Accept: "application/geo+json"
    });

    res.json({
      ok: true,
      location:
        point.properties?.relativeLocation?.properties || {},
      periods: (forecast.properties?.periods || [])
        .slice(0, 6)
        .map(p => ({
          name: p.name,
          temperature: p.temperature,
          temperatureUnit: p.temperatureUnit,
          windSpeed: p.windSpeed,
          windDirection: p.windDirection,
          shortForecast: p.shortForecast,
          detailedForecast: p.detailedForecast,
          icon: p.icon
        }))
    });

  } catch (error) {
    console.error("NWS point forecast error:", error);

    res.status(502).json({
      ok: false,
      error: "Forecast unavailable.",
      details: error.message
    });
  }
});

// --------------------------------------------------
// 404 HANDLER
// --------------------------------------------------

app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({
      ok: false,
      error: "API endpoint not found"
    });
  }

  res.status(404).sendFile(
    path.join(PUBLIC_DIR, "404.html")
  );
});

// --------------------------------------------------
// ERROR HANDLER
// --------------------------------------------------

app.use((error, _req, res, _next) => {
  console.error("Server error:", error);

  res.status(500).json({
    ok: false,
    error: "Internal server error."
  });
});

// --------------------------------------------------
// START SERVER
// --------------------------------------------------

app.listen(PORT, "0.0.0.0", () => {
  console.log(
    `Stop Spot Chase 2.0 listening on port ${PORT}`
  );

  console.log(
    `Admin login configured: ${Boolean(ADMIN_PASSWORD && ADMIN_SESSION_SECRET)}`
  );
});
