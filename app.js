// SoCal Slush Puppie Map
// The spots live in spots.csv. To add a spot, add a row there (Excel or VS Code both work).

const STATUS = {
  "Confirmed":   { css: "confirmed", color: "#1f9d55" },
  "Online lead": { css: "lead",      color: "#f08c00" },
  "Gone":        { css: "gone",      color: "#8a8f98" }
};

// Start the map centered on La Palma, between LA and OC.
const map = L.map("map").setView([33.85, -118.05], 10);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "&copy; OpenStreetMap contributors"
}).addTo(map);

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

// Keeps text from the spreadsheet from being read as HTML.
function esc(s) {
  return String(s).replace(/[&<>"']/g, ch =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

function popupHTML(s) {
  const st = STATUS[s.status] || STATUS["Online lead"];
  const maps = "https://www.google.com/maps/search/?api=1&query=" +
    encodeURIComponent(s.approximate === "yes" ? s.name + " " + s.city : s.address);
  return `<div class="popup">
    <h3>${esc(s.name)}</h3>
    <p><span class="badge ${st.css}" style="background:${st.color};margin:0">${esc(s.status)}</span></p>
    <p>${esc(s.address)}</p>
    ${s.hours ? `<p>Hours: ${esc(s.hours)}</p>` : ""}
    ${s.phone ? `<p>Phone: ${esc(s.phone)}</p>` : ""}
    ${s.evidence ? `<p>${esc(s.evidence)}</p>` : ""}
    ${s.last_seen ? `<p>Last seen: ${esc(s.last_seen)}</p>` : ""}
    ${/^https:\/\//.test(s.source || "") ? `<p><a href="${esc(s.source)}" target="_blank" rel="noopener">Source</a></p>` : ""}
    ${s.approximate === "yes" ? `<p class="note">Pin is approximate. Exact spot not confirmed yet.</p>` : ""}
    <p><a href="${maps}" target="_blank" rel="noopener">Directions</a></p>
  </div>`;
}

fetch("spots.csv", { cache: "no-store" })
  .then(r => r.text())
  .then(text => {
    const spots = parseCSV(text).filter(s => s.lat && s.lng);
    const list = document.getElementById("list");
    document.getElementById("count").textContent = `(${spots.length})`;

    spots.forEach(s => {
      const st = STATUS[s.status] || STATUS["Online lead"];
      const marker = L.circleMarker([+s.lat, +s.lng], {
        radius: 9, color: "#fff", weight: 2, fillColor: st.color, fillOpacity: 0.95,
        dashArray: s.approximate === "yes" ? "3" : null
      }).addTo(map).bindPopup(popupHTML(s));

      const li = document.createElement("li");
      li.innerHTML = `<div class="spot-name">${esc(s.name)}
          <span class="badge" style="background:${st.color}">${esc(s.status)}</span></div>
        <div class="spot-meta">${esc(s.type)} · ${esc(s.city)}</div>`;
      li.addEventListener("click", () => {
        map.setView([+s.lat, +s.lng], 14);
        marker.openPopup();
        document.getElementById("map").scrollIntoView({ behavior: "smooth" });
      });
      list.appendChild(li);
    });
  })
  .catch(err => {
    document.getElementById("list").innerHTML = "<li>Could not load the spots. Try refreshing.</li>";
    console.error(err);
  });
