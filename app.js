// SoCal Slush Puppie Map
// Mike's spots live in spots.csv. To add a spot yourself, add a row there (Excel or VS Code both work).
// Spots that visitors send in, and the "Still here?" votes, live in Supabase (see SETUP-SUPABASE.md).

const STATUS = {
  "Confirmed":      { css: "confirmed", color: "#1f9d55" },
  "Crowd verified": { css: "crowd",     color: "#1e5bd8" },
  "Online lead":    { css: "lead",      color: "#f08c00" },
  "Reported gone":  { css: "reported",  color: "#8a8f98" },
  "Gone":           { css: "gone",      color: "#8a8f98" }
};

// ---------- Supabase connection (optional) ----------
const CFG = window.SLUSH_CONFIG || {};
const db = (CFG.supabaseUrl && CFG.supabaseKey && window.supabase)
  ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey)
  : null;
if (db) document.querySelectorAll(".crowd-only").forEach(el => { el.hidden = false; });

// A random id for this browser, so one person counts once per spot.
function deviceId() {
  let id = localStorage.getItem("sp_device");
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());
    localStorage.setItem("sp_device", id);
  }
  return id;
}
function myVotes() {
  try { return JSON.parse(localStorage.getItem("sp_votes") || "{}"); } catch { return {}; }
}

// ---------- Map ----------
// Start the map centered on La Palma, between LA and OC.
const map = L.map("map").setView([33.85, -118.05], 10);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "&copy; OpenStreetMap contributors"
}).addTo(map);
const markerLayer = L.layerGroup().addTo(map);

// Everything currently on the map.
const state = {
  spots: [],
  votes: {},
  verifyAt: 3,
  goneAt: 3,
  markers: {}
};

// Reads CSV text into a list of objects, one per row. Handles "quoted, values".
function parseCSV(text) {
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') { inQuotes = false; }
      else { field += c; }
    } else if (c === '"') { inQuotes = true; }
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some(v => v.trim() !== "")) rows.push(row);
      row = [];
    } else { field += c; }
  }
  row.push(field);
  if (row.some(v => v.trim() !== "")) rows.push(row);

  const headers = rows.shift().map(h => h.trim());
  return rows.map(r => Object.fromEntries(headers.map((h, i) => [h, (r[i] || "").trim()])));
}

// Keeps text from the spreadsheet or from visitors from being read as HTML.
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, ch =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

// Stable id for a spots.csv row, used to count its votes. Example: "csv:chevron-la-habra".
function csvKey(s) {
  return "csv:" + (s.name + " " + s.city).toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100);
}

// Rough distance in meters between two points.
function meters(a, b) {
  const dLat = a.lat - b.lat;
  const dLng = (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180);
  return 111320 * Math.sqrt(dLat * dLat + dLng * dLng);
}

function fmtDate(iso) {
  return iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";
}

// Mike's own statuses (Confirmed, Gone) always win. Votes only change Online leads.
function shownStatus(s) {
  if (s.status === "Confirmed" || s.status === "Gone") return s.status;
  const v = state.votes[s.key];
  if (v && v.yes >= state.verifyAt && v.yes > v.no) return "Crowd verified";
  if (v && v.no >= state.goneAt && v.no > v.yes) return "Reported gone";
  return s.status in STATUS ? s.status : "Online lead";
}
function canVote(s) {
  return !!db && s.status !== "Confirmed" && s.status !== "Gone";
}

function voteHTML(s) {
  if (!canVote(s)) return "";
  const v = state.votes[s.key] || { yes: 0, no: 0 };
  const mine = myVotes()[s.key];
  const status = shownStatus(s);
  let line;
  if (status === "Crowd verified") {
    line = `Crowd verified: ${v.yes} visitors saw it` + (v.last_yes ? `, latest ${esc(fmtDate(v.last_yes))}.` : ".");
  } else if (status === "Reported gone") {
    line = `${v.no} visitors say the machine is gone.`;
  } else {
    line = `${v.yes} of ${state.verifyAt} visitors confirmed it so far.`;
  }
  return `<div class="still-here" data-key="${esc(s.key)}">
    <p><b>Still here?</b> ${line}</p>
    <div class="vote-buttons">
      <button type="button" data-vote="yes" class="${mine === "yes" ? "picked" : ""}">Yes, I saw it</button>
      <button type="button" data-vote="no" class="${mine === "no" ? "picked" : ""}">No, it's gone</button>
    </div>
    <p class="vote-msg">${mine ? `You said: ${mine === "yes" ? "still here" : "gone"}. Tap the same button again to take your vote back.` : ""}</p>
  </div>`;
}

function popupHTML(s) {
  const status = shownStatus(s);
  const st = STATUS[status];
  const maps = "https://www.google.com/maps/search/?api=1&query=" +
    encodeURIComponent(s.approximate === "yes" || !s.address ? s.name + " " + s.city : s.address);
  return `<div class="popup">
    <h3>${esc(s.name)}</h3>
    <p><span class="badge ${st.css}" style="background:${st.color};margin:0">${esc(status)}</span></p>
    ${s.address ? `<p>${esc(s.address)}</p>` : `<p>${esc(s.city)}</p>`}
    ${s.hours ? `<p>Hours: ${esc(s.hours)}</p>` : ""}
    ${s.phone ? `<p>Phone: ${esc(s.phone)}</p>` : ""}
    ${s.evidence ? `<p>${esc(s.evidence)}</p>` : ""}
    ${s.fromVisitor ? `<p class="note">Sent in by a visitor on ${esc(fmtDate(s.created_at))}. Not checked by Mike yet.</p>` : ""}
    ${s.last_seen ? `<p>Last seen: ${esc(s.last_seen)}</p>` : ""}
    ${/^https:\/\//.test(s.source || "") ? `<p><a href="${esc(s.source)}" target="_blank" rel="noopener nofollow">Source</a></p>` : ""}
    ${s.approximate === "yes" ? `<p class="note">Pin is approximate. Exact spot not confirmed yet.</p>` : ""}
    <p><a href="${maps}" target="_blank" rel="noopener">Directions</a></p>
    ${voteHTML(s)}
  </div>`;
}

function render(openKey) {
  markerLayer.clearLayers();
  state.markers = {};
  const list = document.getElementById("list");
  list.innerHTML = "";
  document.getElementById("count").textContent = `(${state.spots.length})`;
  document.querySelectorAll(".threshold").forEach(el => { el.textContent = state.verifyAt; });

  state.spots.forEach(s => {
    const status = shownStatus(s);
    const st = STATUS[status];
    const marker = L.circleMarker([s.lat, s.lng], {
      radius: 9, color: "#fff", weight: 2, fillColor: st.color, fillOpacity: 0.95,
      dashArray: s.approximate === "yes" ? "3" : null
    }).addTo(markerLayer).bindPopup(() => popupHTML(s));
    marker.spotKey = s.key;
    state.markers[s.key] = marker;

    const li = document.createElement("li");
    li.innerHTML = `<div class="spot-name">${esc(s.name)}
        <span class="badge" style="background:${st.color}">${esc(status)}</span></div>
      <div class="spot-meta">${esc(s.type || "Spot")} · ${esc(s.city)}${s.fromVisitor ? " · sent in by a visitor" : ""}</div>`;
    li.addEventListener("click", () => {
      map.setView([s.lat, s.lng], 14);
      marker.openPopup();
      document.getElementById("map").scrollIntoView({ behavior: "smooth" });
    });
    list.appendChild(li);
  });

  if (openKey && state.markers[openKey]) state.markers[openKey].openPopup();
}

// ---------- "Still here?" buttons ----------
// Leaflet keeps clicks inside popups to itself, so hook up the buttons each time a popup opens.
map.on("popupopen", e => {
  const box = e.popup.getElement().querySelector(".still-here");
  if (!box) return;
  box.querySelectorAll("[data-vote]").forEach(btn => {
    btn.addEventListener("click", () => vote(box.dataset.key, btn.dataset.vote === "yes", box));
  });
});

async function vote(key, stillThere, box) {
  const msg = box.querySelector(".vote-msg");
  box.querySelectorAll("button").forEach(b => { b.disabled = true; });
  msg.textContent = "Saving...";
  try {
    // Tapping the same button you already picked takes your vote back (undo a misclick).
    // Tapping the other button switches your vote.
    const sameAsBefore = myVotes()[key] === (stillThere ? "yes" : "no");
    const { data, error } = sameAsBefore
      ? await db.rpc("unvote_spot", { p_spot_key: key, p_device: deviceId() })
      : await db.rpc("vote_spot", { p_spot_key: key, p_still_there: stillThere, p_device: deviceId() });
    if (error) throw error;
    // The server also spots a repeat tap (say this browser forgot your vote) and removes it.
    const undo = sameAsBefore || data.removed === true;
    if (!data.ok) {
      msg.textContent = data.reason === "too_many"
        ? "That's a lot of votes for one day. Try again tomorrow."
        : "Couldn't save that vote. Try refreshing the page.";
      box.querySelectorAll("button").forEach(b => { b.disabled = false; });
      return;
    }
    state.votes[key] = { yes: data.yes, no: data.no, last_yes: data.last_yes };
    const mine = myVotes();
    if (undo) delete mine[key]; else mine[key] = stillThere ? "yes" : "no";
    localStorage.setItem("sp_votes", JSON.stringify(mine));
    render(key);  // redraw so the pin color and badge update, then reopen this popup
    if (undo) {
      const m = document.querySelector(".leaflet-popup-content .vote-msg");
      if (m) m.textContent = "Vote removed.";
    }
  } catch (err) {
    console.error(err);
    msg.textContent = "Couldn't reach the server. Check your connection and try again.";
    box.querySelectorAll("button").forEach(b => { b.disabled = false; });
  }
}

// ---------- Loading data ----------
async function loadCrowd() {
  if (!db) return null;
  const { data, error } = await db.rpc("get_crowd_data");
  if (error) throw error;
  return data;
}

function applyCrowd(crowd, csvSpots) {
  const visitorSpots = crowd ? crowd.submissions.map(s => ({
    key: s.key, name: s.name, type: s.type, address: s.address, city: s.city, county: s.county,
    status: "Online lead", evidence: s.notes ? "Visitor's note: " + s.notes : "", source: s.source,
    lat: +s.lat, lng: +s.lng, created_at: s.created_at, fromVisitor: true
  })) : [];
  if (crowd) {
    state.votes = crowd.votes || {};
    state.verifyAt = crowd.verify_threshold || 3;
    state.goneAt = crowd.gone_threshold || 3;
  }
  state.spots = csvSpots.concat(visitorSpots);
}

let csvSpots = [];
Promise.all([
  fetch("spots.csv", { cache: "no-store" }).then(r => r.text()),
  loadCrowd().catch(err => { console.error("Crowd data failed to load", err); return null; })
]).then(([text, crowd]) => {
  csvSpots = parseCSV(text).filter(s => s.lat && s.lng).map(s => ({
    ...s, key: csvKey(s), lat: +s.lat, lng: +s.lng
  }));
  applyCrowd(crowd, csvSpots);
  render();
}).catch(err => {
  document.getElementById("list").innerHTML = "<li>Could not load the spots. Try refreshing.</li>";
  console.error(err);
});

// ---------- "Send us a spot" form ----------
if (db) setupForm();

function setupForm() {
  const form = document.getElementById("spot-form");
  const msg = document.getElementById("form-msg");
  const pinStatus = document.getElementById("pin-status");
  const dupBox = document.getElementById("dup-warning");
  const openedAt = Date.now();
  let pin = null, pinMarker = null, allowNear = false;

  const pick = L.map("pick-map").setView([33.85, -118.05], 10);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: "&copy; OpenStreetMap contributors"
  }).addTo(pick);

  function setPin(lat, lng, zoom) {
    pin = { lat, lng };
    if (pinMarker) pinMarker.setLatLng(pin); else pinMarker = L.marker(pin).addTo(pick);
    if (zoom) pick.setView(pin, zoom);
    pinStatus.textContent = "Pin set. Drag the map and tap again to move it.";
    allowNear = false; dupBox.hidden = true;
  }
  pick.on("click", e => setPin(e.latlng.lat, e.latlng.lng));

  document.getElementById("use-location").addEventListener("click", () => {
    if (!navigator.geolocation) { pinStatus.textContent = "Your browser can't share location."; return; }
    pinStatus.textContent = "Finding you...";
    navigator.geolocation.getCurrentPosition(
      p => setPin(p.coords.latitude, p.coords.longitude, 17),
      () => { pinStatus.textContent = "Couldn't get your location. Tap the map instead."; },
      { enableHighAccuracy: true, timeout: 10000 });
  });

  // Address search with OpenStreetMap's free search (light use only).
  document.getElementById("find-address").addEventListener("click", async () => {
    const q = [form.address.value, form.city.value].filter(Boolean).join(", ");
    if (!q) { pinStatus.textContent = "Type the address or city first."; return; }
    pinStatus.textContent = "Searching...";
    try {
      const url = "https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us" +
        "&viewbox=-121,35.8,-114,32.5&bounded=1&q=" + encodeURIComponent(q);
      const res = await (await fetch(url)).json();
      if (!res.length) { pinStatus.textContent = "Couldn't find that address. Tap the map instead."; return; }
      setPin(+res[0].lat, +res[0].lon, 17);
      pinStatus.textContent = "Found it. Check the pin is on the store and tap to adjust.";
    } catch {
      pinStatus.textContent = "Search isn't working right now. Tap the map instead.";
    }
  });

  form.addEventListener("submit", async e => {
    e.preventDefault();
    msg.className = ""; msg.textContent = "";
    const f = form.elements;

    // Spam traps: bots fill the hidden box or submit instantly. Pretend it worked.
    if (f.website.value || Date.now() - openedAt < 4000) { showThanks(true); return; }

    const name = f.name.value.trim(), city = f.city.value.trim(), source = f.source.value.trim();
    if (name.length < 2) return fail("Add the place's name.");
    if (city.length < 2) return fail("Add the city.");
    if (!pin) return fail("Drop a pin on the map so people can find it.");
    if (source && !/^https:\/\//.test(source)) return fail("Links need to start with https://");

    // Already on the map? Offer to confirm that spot instead.
    const near = state.spots.find(s => meters(s, pin) < 150);
    if (near && !allowNear) {
      dupBox.hidden = false;
      dupBox.innerHTML = `<p>Looks like <b>${esc(near.name)}</b> (${esc(near.city)}) is already on the map right there.</p>
        <button type="button" id="dup-same">Same place: show it</button>
        <button type="button" id="dup-diff">Different place: send mine anyway</button>`;
      document.getElementById("dup-same").onclick = () => showSpot(near.key);
      document.getElementById("dup-diff").onclick = () => { allowNear = true; dupBox.hidden = true; form.requestSubmit(); };
      return;
    }

    const btn = document.getElementById("send");
    btn.disabled = true; btn.textContent = "Sending...";
    try {
      let photoPath = null, photoFailed = false;
      if (f.photo.files[0]) {
        try { photoPath = await uploadPhoto(f.photo.files[0]); }
        catch (err) { console.error(err); photoFailed = true; }
      }
      const { data, error } = await db.rpc("submit_spot", {
        p_name: name, p_city: city, p_lat: pin.lat, p_lng: pin.lng,
        p_type: f.type.value, p_address: f.address.value.trim(), p_county: f.county.value,
        p_notes: f.notes.value.trim(), p_source_url: source, p_photo_path: photoPath
      });
      if (error) throw error;
      if (!data.ok) {
        if (data.reason === "duplicate") {
          fail(`Someone already sent in ${data.name} at that spot. Tap "Still here?" on it instead.`);
          showSpot(data.spot_key);
        } else if (data.reason === "too_many") {
          fail("Thanks for all the spots! That's the limit for today. Try again tomorrow.");
        } else {
          fail("Something in the form doesn't look right. Spots need to be in Southern California.");
        }
        return;
      }
      const crowd = await loadCrowd().catch(() => null);
      if (crowd) { applyCrowd(crowd, csvSpots); render(); }
      showThanks(data.published, data.spot_key, photoFailed);
    } catch (err) {
      console.error(err);
      fail("Couldn't reach the server. Check your connection and try again.");
    } finally {
      btn.disabled = false; btn.textContent = "Send spot";
    }
  });

  function fail(text) { msg.className = "error"; msg.textContent = text; }

  function showThanks(published, key, photoFailed) {
    form.reset();
    pin = null; allowNear = false;
    if (pinMarker) { pick.removeLayer(pinMarker); pinMarker = null; }
    pinStatus.textContent = "No pin yet";
    msg.className = "ok";
    msg.textContent = (published
      ? `Thanks! It's on the map as an Online lead. Once ${state.verifyAt} people say it's still there, it turns Crowd verified.`
      : "Thanks! We'll check it before it goes on the map.") +
      (photoFailed ? " (The photo didn't upload, but the spot did.)" : "");
    if (key) showSpot(key);
  }

  function showSpot(key) {
    const m = state.markers[key];
    if (!m) return;
    map.setView(m.getLatLng(), 15);
    m.openPopup();
    document.getElementById("map").scrollIntoView({ behavior: "smooth" });
  }
}

// Shrinks the photo to at most 1600px and re-saves it as JPEG. This also strips
// hidden location data (EXIF) from the visitor's phone photo.
async function uploadPhoto(file) {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.8));
  const path = "uploads/" + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + String(Math.random()).slice(2, 12)) + ".jpg";
  const { error } = await db.storage.from("spot-photos").upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw error;
  return path;
}
