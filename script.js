const POLL_INTERVAL_MS = 3000;
const MAX_POINTS = 30;

const statusEl = document.getElementById("connectionStatus");
const connectionHintEl = document.getElementById("connectionHint");
const ipInput = document.getElementById("espIp");
const connectBtn = document.getElementById("connectBtn");
const cropSelect = document.getElementById("cropSelect");
const thresholdInfo = document.getElementById("thresholdInfo");
const selectedCropEl = document.getElementById("selectedCrop");
const moistureValueEl = document.getElementById("moistureValue");
const moistureLiveEl = document.getElementById("moistureLive");
const thresholdStatusEl = document.getElementById("thresholdStatus");
const motorStatusEl = document.getElementById("motorStatus");
const lightStatusEl = document.getElementById("lightStatus");
const ultrasonicCardValueEl = document.getElementById("ultrasonicCardValue");
const waterFlowEl = document.getElementById("waterFlow");
const lightCardEl = document.querySelector(".light-card");
const classificationEl = document.getElementById("classification");
const buzzerFreqEl = document.getElementById("buzzerFreq");
const objectStatusEl = document.getElementById("objectStatus");
const pirStatusEl = document.getElementById("pirStatus");
const distanceValueEl = document.getElementById("distanceValue");
const livingStatusEl = document.getElementById("livingStatus");
const manualTextEl = document.getElementById("manualText");
const manualMotorEl = document.getElementById("manualMotor");
const manualLightEl = document.getElementById("manualLight");
const resumeAutoEl = document.getElementById("resumeAuto");

const appState = {
  ip: "",
  connected: false,
  everConnected: false,
  poller: null,
  manualOverride: false,
  fetchInProgress: false,
  currentMoisture: null,
  motor: 0,
  light: 0,
  buzzer: 0
};

function setHint(text) {
  if (connectionHintEl) {
    connectionHintEl.textContent = text;
  }
}

function normalizeIp(rawValue) {
  let cleaned = rawValue.trim();
  if (!cleaned) return "";

  cleaned = cleaned.replace(/^https?:\/\//i, "");
  cleaned = cleaned.replace(/\/.*/, "");
  return cleaned;
}

function setStatus(text) {
  statusEl.textContent = text;
  statusEl.className = "status";

  if (text === "Awaiting") statusEl.classList.add("awaiting");
  if (text === "Connecting...") statusEl.classList.add("connecting");
  if (text === "Connected") statusEl.classList.add("connected");
  if (text === "Not Connected") statusEl.classList.add("not-connected");
  if (text === "Failed to Fetch Data") statusEl.classList.add("fetch-failed");
}

function initCrops() {
  Object.keys(window.CROP_PROFILES).forEach((cropName) => {
    const option = document.createElement("option");
    option.value = cropName;
    option.textContent = cropName;
    cropSelect.appendChild(option);
  });
  cropSelect.value = "Paddy";
  updateCropInfo();
}

function updateCropInfo() {
  const crop = cropSelect.value;
  const range = window.CROP_PROFILES[crop];
  thresholdInfo.textContent = `Threshold: ${range.min}% to ${range.max}%`;
  selectedCropEl.textContent = crop;
}

function getBaseUrl() {
  return `http://${appState.ip}`;
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);
  const response = await fetch(url, { cache: "no-store", signal: controller.signal });
  clearTimeout(timeoutId);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const raw = await response.text();

  try {
    return JSON.parse(raw);
  } catch (firstErr) {
    const normalized = raw
      .replace(/\r?\n/g, "")
      .replace(/;(?=\s*\")/g, ",")
      .replace(/,\s*}/g, "}");

    try {
      return JSON.parse(normalized);
    } catch (secondErr) {
      throw new Error(`Invalid JSON from ESP32: ${raw.slice(0, 120)}`);
    }
  }
}

async function fetchText(url) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);
  const response = await fetch(url, { cache: "no-store", signal: controller.signal });
  clearTimeout(timeoutId);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

function explainConnectionError(err) {
  if (err && err.name === "AbortError") {
    return "Request timeout. Check ESP32 power and hotspot signal.";
  }

  if (window.location.protocol === "https:") {
    return "Open dashboard in HTTP or local file mode, not HTTPS, for ESP32 HTTP access.";
  }

  return `Fetch failed: ${err && err.message ? err.message : "Unknown error"}`;
}

function classifyObject(pir, distance) {
  const objectDetected = Number.isFinite(distance) && distance > 0 && distance <= 300;

  if (!objectDetected && !pir) {
    return {
      label: "No movement",
      buzzer: 0,
      objectStatus: "No object detected",
      pirStatus: "No motion",
      livingStatus: "No living being",
      distanceText: "No echo"
    };
  }

  if (objectDetected && !pir) {
    return {
      label: "Non-living object",
      buzzer: 0,
      objectStatus: "Object detected",
      pirStatus: "No motion",
      livingStatus: "Non-living",
      distanceText: `${distance.toFixed(1)} cm`
    };
  }

  if (objectDetected && distance <= 40) {
    return {
      label: "Elephant",
      buzzer: 2500,
      objectStatus: "Object detected",
      pirStatus: "Motion detected",
      livingStatus: "Living being",
      distanceText: `${distance.toFixed(1)} cm`
    };
  }

  if (objectDetected && distance <= 100) {
    return {
      label: "Animal",
      buzzer: 1700,
      objectStatus: "Object detected",
      pirStatus: "Motion detected",
      livingStatus: "Living being",
      distanceText: `${distance.toFixed(1)} cm`
    };
  }

  return {
    label: "Human",
    buzzer: 1000,
    objectStatus: objectDetected ? "Object detected" : "Motion only",
    pirStatus: "Motion detected",
    livingStatus: "Likely human/living",
    distanceText: objectDetected ? `${distance.toFixed(1)} cm` : "No echo"
  };
}

function computeAutoControl(moisture, crop) {
  const range = window.CROP_PROFILES[crop];

  if (moisture < range.min) {
    return { motor: 1, light: 0, thresholdLabel: "Dry" };
  }

  if (moisture > range.max) {
    return { motor: 0, light: 1, thresholdLabel: "Wet" };
  }

  return { motor: 0, light: 0, thresholdLabel: "Optimal" };
}

async function sendControl() {
  if (!appState.connected) return;

  const url = `${getBaseUrl()}/control?motor=${appState.motor}&light=${appState.light}&buzzer=${appState.buzzer}`;
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);
    await fetch(url, { method: "GET", cache: "no-store", signal: controller.signal });
    clearTimeout(timeoutId);
  } catch (err) {
    setHint("Connected, but control update failed once. Retrying on next cycle.");
  }
}

function applyVisualStates() {
  const motorOn = appState.motor === 1;
  const lightOn = appState.light === 1;

  motorStatusEl.textContent = motorOn ? "ON" : "OFF";
  lightStatusEl.textContent = lightOn ? "ON" : "OFF";

  waterFlowEl.classList.toggle("active", motorOn);
  lightCardEl.classList.toggle("glow", lightOn);

  manualTextEl.textContent = appState.manualOverride
    ? "Manual override active"
    : "Automatic logic active";
}

function updateDetectionUi(classification) {
  classificationEl.textContent = classification.label;
  buzzerFreqEl.textContent = `${classification.buzzer} Hz`;
  objectStatusEl.textContent = classification.objectStatus;
  pirStatusEl.textContent = classification.pirStatus;
  distanceValueEl.textContent = classification.distanceText;
  livingStatusEl.textContent = classification.livingStatus;
}

const ctx = document.getElementById("moistureChart");
const moistureChart = new Chart(ctx, {
  type: "line",
  data: {
    labels: [],
    datasets: [
      {
        label: "Moisture %",
        data: [],
        borderColor: "#1f7a3f",
        backgroundColor: "rgba(31, 122, 63, 0.12)",
        fill: true,
        tension: 0.28
      },
      {
        label: "Min Threshold",
        data: [],
        borderColor: "#f7b731",
        borderDash: [6, 6],
        pointRadius: 0,
        tension: 0
      },
      {
        label: "Max Threshold",
        data: [],
        borderColor: "#e66767",
        borderDash: [6, 6],
        pointRadius: 0,
        tension: 0
      }
    ]
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    scales: {
      y: {
        beginAtZero: true,
        max: 100,
        ticks: {
          stepSize: 10,
          callback(value) {
            return `${value}%`;
          }
        },
        title: { display: true, text: "Moisture (%)" }
      },
      x: {
        ticks: {
          maxTicksLimit: 8
        }
      }
    },
    plugins: {
      legend: {
        labels: {
          boxWidth: 14
        }
      }
    }
  }
});

function pushChartPoint(moisture, min, max) {
  const now = new Date();
  const label = `${now.getHours().toString().padStart(2, "0")}:${now
    .getMinutes()
    .toString()
    .padStart(2, "0")}:${now.getSeconds().toString().padStart(2, "0")}`;

  const labels = moistureChart.data.labels;
  const moistureData = moistureChart.data.datasets[0].data;
  const minData = moistureChart.data.datasets[1].data;
  const maxData = moistureChart.data.datasets[2].data;

  labels.push(label);
  moistureData.push(moisture);
  minData.push(min);
  maxData.push(max);

  if (labels.length > MAX_POINTS) {
    labels.shift();
    moistureData.shift();
    minData.shift();
    maxData.shift();
  }

  moistureChart.update("none");
}

async function processSensorData(data) {
  const moisture = Number(data.moisture);
  const pir = Number(data.pir) === 1;
  const distance = Number(data.distance);

  if (!Number.isFinite(moisture)) {
    throw new Error("Invalid moisture value");
  }

  appState.currentMoisture = moisture;
  moistureValueEl.textContent = `${moisture.toFixed(1)} %`;
  moistureLiveEl.textContent = `${moisture.toFixed(1)} % now`;
  ultrasonicCardValueEl.textContent =
    Number.isFinite(distance) && distance > 0 ? `${distance.toFixed(1)} cm` : "No echo";

  const crop = cropSelect.value;
  const range = window.CROP_PROFILES[crop];
  const classification = classifyObject(pir, distance);

  appState.buzzer = classification.buzzer;
  updateDetectionUi(classification);

  if (appState.manualOverride) {
    appState.motor = manualMotorEl.checked ? 1 : 0;
    appState.light = manualLightEl.checked ? 1 : 0;
    thresholdStatusEl.textContent = "Manual";
  } else {
    const control = computeAutoControl(moisture, crop);
    appState.motor = control.motor;
    appState.light = control.light;
    thresholdStatusEl.textContent = control.thresholdLabel;
  }

  pushChartPoint(moisture, range.min, range.max);
  applyVisualStates();
  await sendControl();
}

async function fetchAndUpdate() {
  if (appState.fetchInProgress) return;
  appState.fetchInProgress = true;

  try {
    const data = await fetchJson(`${getBaseUrl()}/data`);
    appState.connected = true;
    appState.everConnected = true;
    setStatus("Connected");
    setHint("Live data stream active.");
    await processSensorData(data);
  } catch (err) {
    if (appState.everConnected) {
      setStatus("Failed to Fetch Data");
    } else {
      setStatus("Not Connected");
    }
    setHint(explainConnectionError(err));
    appState.connected = false;
  } finally {
    appState.fetchInProgress = false;
  }
}

function stopPolling() {
  if (appState.poller) {
    clearInterval(appState.poller);
    appState.poller = null;
  }
}

function startPolling() {
  stopPolling();
  appState.poller = setInterval(fetchAndUpdate, POLL_INTERVAL_MS);
}

connectBtn.addEventListener("click", async () => {
  const ip = normalizeIp(ipInput.value);
  if (!ip) {
    setStatus("Not Connected");
    return;
  }

  ipInput.value = ip;
  appState.ip = ip;
  appState.connected = false;
  appState.everConnected = false;
  stopPolling();
  setStatus("Connecting...");
  setHint("Checking ESP32 reachability...");

  try {
    await fetchText(`${getBaseUrl()}/`);
  } catch (err) {
    setStatus("Not Connected");
    setHint(explainConnectionError(err));
    return;
  }

  await fetchAndUpdate();
  if (appState.connected) {
    startPolling();
  }
});

cropSelect.addEventListener("change", () => {
  updateCropInfo();
  if (appState.currentMoisture !== null) {
    if (!appState.manualOverride) {
      const control = computeAutoControl(appState.currentMoisture, cropSelect.value);
      thresholdStatusEl.textContent = control.thresholdLabel;
      appState.motor = control.motor;
      appState.light = control.light;
      applyVisualStates();
      sendControl();
    } else {
      setHint("Manual override is ON. Click Resume Auto to apply crop thresholds.");
    }
  }
});

manualMotorEl.addEventListener("change", () => {
  appState.manualOverride = true;
  appState.motor = manualMotorEl.checked ? 1 : 0;
  appState.light = manualLightEl.checked ? 1 : 0;
  thresholdStatusEl.textContent = "Manual";
  applyVisualStates();
  sendControl();
});

manualLightEl.addEventListener("change", () => {
  appState.manualOverride = true;
  appState.motor = manualMotorEl.checked ? 1 : 0;
  appState.light = manualLightEl.checked ? 1 : 0;
  thresholdStatusEl.textContent = "Manual";
  applyVisualStates();
  sendControl();
});

resumeAutoEl.addEventListener("click", () => {
  appState.manualOverride = false;
  if (appState.currentMoisture !== null) {
    const control = computeAutoControl(appState.currentMoisture, cropSelect.value);
    appState.motor = control.motor;
    appState.light = control.light;
    thresholdStatusEl.textContent = control.thresholdLabel;
  }
  applyVisualStates();
  sendControl();
});

initCrops();
setStatus("Awaiting");
setHint("Enter ESP32 IP and click Connect.");
applyVisualStates();
